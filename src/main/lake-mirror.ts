// The desktop app's own copy of the history lake (DT1, 2026-12-19; design: C:/uct-runs/builders/dt1/DESIGN.md).
//
// WHY. A chart jumped to an old date reads deep intraday history from the edge (`/api/hist/v1/`): an index, then up to
// 24 pieces in parallel. On the desktop that network hop is the floor of a date switch. The lake is built as PERIOD
// PACKS (one object per series and period holding every symbol's piece: tools/history_lake/FORMAT.md section 9), and the
// edge serves them whole (`/api/hist/v1/packs/<series>.json`, `/api/hist/v1/packs/<series>/<period>.pack`, flag
// HIST_PACKS). This keeps them under userData/lake and answers the page's piece reads from them.
//
// ⛔ NEVER A SECOND AUTHORITY. The page asks for a piece by its place in the CURRENT index (series, symbol, period, the
// piece's column CRC `c`, its offset `o` and length `n`: the same numbers the edge URL carries). A piece is answered only
// when the bytes this copy holds at (o, n) are a whole piece whose own header CRC checks and whose symbol, series, period
// and column CRC are exactly the asked ones (the edge's own check, edge/bars-edge-router/history.js `thisPiece`). A pack
// replaced since this copy was made (the daily build, a repair, a junk removal) holds other bytes there: null, the page
// reads the edge. The page then checks the answer exactly as an edge answer (source.js loadPiece + the column CRC).
//
// FILES: <dir>/<series>/<period>.pack (+ `.ok`: {etag, bytes}, written only after the whole file is on disk with the
// listed size and ETag). `.part` + `.part.json` ({etag}) while a download runs: a restart resumes it with a Range when the
// pack's ETag is still the one it started from, else starts over. A pack without `.ok` is never read.
//
// ⛔ OFF in every production build (config LAKE_MIRROR_ENABLED). The bridge's getLakePiece answers null then.

import { join } from 'node:path'
import { LAKE_SERIES, MAX_PIECE_BYTES, periodOk, toLakeAsk, uint, type LakeAsk, type LakePiece, type LakeSeries } from '../shared/lake-ask'

export { LAKE_SERIES, MAX_PIECE_BYTES, toLakeAsk, type LakeAsk, type LakePiece, type LakeSeries }
export interface PackListing { period: string; bytes: number; etag: string }
export interface PackMarker { etag: string; bytes: number }

/** piece.js encodeSymbol: `s-` + the ticker, every byte outside A-Z / 0-9 as `_` + two upper-case hex digits. */
export function encodeSymbol(symbol: string): string {
  let out = 's-'
  for (const b of new TextEncoder().encode(String(symbol))) {
    out += (b >= 48 && b <= 57) || (b >= 65 && b <= 90) ? String.fromCharCode(b) : '_' + b.toString(16).toUpperCase().padStart(2, '0')
  }
  return out
}

let CRC_TABLE: Uint32Array | null = null
export function crc32(bytes: Uint8Array): number {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      CRC_TABLE[n] = c >>> 0
    }
  }
  let crc = 0xffffffff
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

export interface SplitPiece { headerJson: string; header: Record<string, unknown>; body: Uint8Array }
/** A whole version 1 piece's header (its CRC checked) and its Brotli body, or null (edge history.js splitPiece). */
export function splitPiece(bytes: Uint8Array): SplitPiece | null {
  if (!(bytes instanceof Uint8Array) || bytes.length < 10) return null
  if (bytes[0] !== 0x55 || bytes[1] !== 0x42 || bytes[2] !== 0x48 || bytes[3] !== 1) return null
  const end = 6 + bytes[4] + 256 * bytes[5]
  if (bytes.length <= end + 4) return null
  const stored = (bytes[end] + 256 * bytes[end + 1] + 65536 * bytes[end + 2] + 16777216 * bytes[end + 3]) >>> 0
  if (crc32(bytes.subarray(0, end)) !== stored) return null
  let headerJson: string
  let header: Record<string, unknown>
  try {
    headerJson = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(6, end))
    header = JSON.parse(headerJson)
  } catch {
    return null
  }
  if (!header || typeof header !== 'object' || !Number.isSafeInteger(header.crc)) return null
  if (!/^[\x20-\x7e]+$/.test(headerJson)) return null
  return { headerJson, header, body: bytes.subarray(end + 4) }
}

export interface ReadHandle {
  read(buf: Uint8Array, offset: number, length: number, position: number): Promise<{ bytesRead: number }>
  close(): Promise<void>
}
export interface MirrorFs {
  open(path: string): Promise<ReadHandle>
  readText(path: string): Promise<string | null>
}

export interface LakeMirrorDeps {
  dir: string
  fs: MirrorFs
  /** Brotli inflate (node:zlib brotliDecompress, promisified: off the main thread). */
  inflate(body: Uint8Array): Promise<Uint8Array>
}

/** The piece reader. Never throws, never rejects: anything but the exact asked piece is null. */
export function createLakeReader({ dir, fs, inflate }: LakeMirrorDeps) {
  const stats = { asked: 0, local: 0, noPack: 0, mismatch: 0, errors: 0 }
  async function readPiece(raw: unknown): Promise<LakePiece | null> {
    const ask = toLakeAsk(raw)
    if (!ask) return null
    stats.asked++
    const base = join(dir, ask.series, `${ask.period}.pack`)
    let handle: ReadHandle | null = null
    try {
      // a pack is held only once its marker exists (written after the whole file was checked)
      const marker = await fs.readText(`${base}.ok`)
      if (!marker) { stats.noPack++; return null }
      handle = await fs.open(base)
      const buf = new Uint8Array(ask.n)
      const { bytesRead } = await handle.read(buf, 0, ask.n, ask.o)
      if (bytesRead !== ask.n) { stats.mismatch++; return null }
      const pc = splitPiece(buf)
      const h = pc?.header
      if (!pc || !h || h.series !== ask.series || h.period !== ask.period || typeof h.symbol !== 'string' ||
        encodeSymbol(h.symbol) !== ask.enc || h.crc !== ask.c) { stats.mismatch++; return null }
      const cols = await inflate(pc.body)
      if (cols.length !== h.body) { stats.mismatch++; return null }
      stats.local++
      return { header: pc.headerJson, body: cols.buffer.slice(cols.byteOffset, cols.byteOffset + cols.byteLength) as ArrayBuffer }
    } catch {
      stats.errors++
      return null
    } finally {
      if (handle) { try { await handle.close() } catch { /* nothing to release */ } }
    }
  }
  return { readPiece, stats }
}

// ── WHAT TO HOLD (the disk budget) ───────────────────────────────────────────────────────────────────
/** Per series, how many of the NEWEST periods to hold (Infinity: every period to the lake's floor). In this order: the
 *  coarse series whole first (a date jump on 1h/4h/D-like views), then recent years of the finer ones. */
export const LAKE_POLICY: ReadonlyArray<{ series: LakeSeries; periods: number }> = Object.freeze([
  { series: '60', periods: Infinity },
  { series: '60e', periods: Infinity },
  { series: '30', periods: 3 },
  { series: '15', periods: 3 },
  { series: '5', periods: 8 },
  { series: '1', periods: 3 },
])
export const LAKE_BUDGET_BYTES = 12 * 1024 ** 3

export interface SyncPlan { fetch: Array<{ series: LakeSeries } & PackListing>; drop: Array<{ series: LakeSeries; period: string }>; wantBytes: number }

/**
 * Which packs to download and which to remove. `remote`: each series' listing (a series absent = not listed this time:
 * nothing of it is dropped). `held`: the markers on disk. Wanted packs are taken in policy order, newest first, while the
 * total stays within `budget` and the free disk would stay above `floor` (`free` null = unknown: the budget alone).
 * A held pack whose ETag is the listed one is kept without a download; one with another ETag is fetched again (the
 * period was rebuilt); a held pack no longer wanted (out of policy, out of budget, gone from the listing) is dropped.
 */
export function planSync(
  remote: Partial<Record<LakeSeries, PackListing[]>>,
  held: Map<string, PackMarker>,
  { budget = LAKE_BUDGET_BYTES, free = null as number | null, floor = 0, policy = LAKE_POLICY } = {},
): SyncPlan {
  const keyOf = (s: string, p: string) => `${s}/${p}`
  const wanted = new Set<string>()
  const fetch: SyncPlan['fetch'] = []
  let total = 0
  let newBytes = 0
  let full = false
  for (const { series, periods } of policy) {
    const list = remote[series]
    if (!list) {   // not listed this time: what is held stays held, and counts
      for (const [k, m] of held) if (k.startsWith(`${series}/`)) { wanted.add(k); total += m.bytes }
      continue
    }
    const newest = [...list].filter((p) => periodOk(series, p.period) && uint(p.bytes) && typeof p.etag === 'string' && p.etag)
      .sort((a, b) => (a.period < b.period ? 1 : a.period > b.period ? -1 : 0))
      .slice(0, periods === Infinity ? undefined : periods)
    for (const p of newest) {
      if (full) break
      const k = keyOf(series, p.period)
      const h = held.get(k)
      const same = !!h && h.etag === p.etag && h.bytes === p.bytes
      const extra = same ? 0 : p.bytes
      if (total + p.bytes > budget || (free != null && free - newBytes - extra < floor)) { full = true; break }
      total += p.bytes
      wanted.add(k)
      if (!same) { fetch.push({ series, ...p }); newBytes += extra }
    }
  }
  const drop: SyncPlan['drop'] = []
  for (const k of held.keys()) {
    if (wanted.has(k)) continue
    const [series, period] = k.split('/')
    drop.push({ series: series as LakeSeries, period })
  }
  return { fetch, drop, wantBytes: total }
}

// ── THE DOWNLOAD (one pass; the caller schedules passes) ─────────────────────────────────────────────
export interface FetchLike {
  (url: string, init?: { method?: 'GET' | 'HEAD'; headers?: Record<string, string>; signal?: AbortSignal }): Promise<{
    status: number
    headers: { get(name: string): string | null }
    json(): Promise<unknown>
    body: ReadableStream<Uint8Array> | null
  }>
}
export interface SyncFs {
  readText(path: string): Promise<string | null>
  writeText(path: string, text: string): Promise<void>
  size(path: string): Promise<number | null>
  append(path: string, chunk: Uint8Array): Promise<void>
  rename(from: string, to: string): Promise<void>
  remove(path: string): Promise<void>
  mkdir(path: string): Promise<void>
  list(dir: string): Promise<string[]>
}
export interface SyncDeps {
  dir: string
  /** The app's origin (https://uctintelligence.com): the member's session cookies ride on `fetch` (the partition's). */
  origin: string
  fetch: FetchLike
  fs: SyncFs
  /** The free disk now ({free} bytes) or null (unknown). */
  diskFree?(): Promise<number | null>
  /** Bytes that must stay free (the device store's own floor: min(2 GiB, 10% of the disk)). */
  floor?: number
  budget?: number
  policy?: typeof LAKE_POLICY
  /** Stop between chunks / packs (the app quitting, the mirror switched off). */
  stopped?(): boolean
}
export interface SyncResult { listed: number; fetched: string[]; dropped: string[]; failed: string[]; heldBytes: number; reason?: string }

const unq = (etag: string | null) => (etag || '').replace(/^W\//, '').replace(/^"|"$/g, '')

/** Every `.ok` marker under `dir`: "series/period" -> {etag, bytes}. A marker that does not parse is not held. */
export async function heldPacks(dir: string, fs: SyncFs): Promise<Map<string, PackMarker>> {
  const held = new Map<string, PackMarker>()
  for (const series of LAKE_SERIES) {
    let names: string[] = []
    try { names = await fs.list(join(dir, series)) } catch { names = [] }
    for (const name of names) {
      if (!name.endsWith('.pack.ok')) continue
      const period = name.slice(0, -'.pack.ok'.length)
      if (!periodOk(series, period)) continue
      try {
        const m = JSON.parse((await fs.readText(join(dir, series, name))) || 'null')
        if (m && typeof m.etag === 'string' && uint(m.bytes)) held.set(`${series}/${period}`, { etag: m.etag, bytes: m.bytes })
      } catch { /* not held */ }
    }
  }
  return held
}

/** One pack to disk: resume a `.part` of the same ETag, check size and ETag, then rename and mark. True when held. */
export async function downloadPack(d: SyncDeps, series: LakeSeries, p: PackListing): Promise<boolean> {
  const base = join(d.dir, series, `${p.period}.pack`)
  const part = `${base}.part`
  await d.fs.mkdir(join(d.dir, series))
  let have = 0
  try {
    const meta = JSON.parse((await d.fs.readText(`${part}.json`)) || 'null')
    if (meta && meta.etag === p.etag) have = (await d.fs.size(part)) ?? 0
  } catch { have = 0 }
  if (have === 0 || have > p.bytes) {
    await d.fs.remove(part)
    await d.fs.writeText(`${part}.json`, JSON.stringify({ etag: p.etag }))
    have = 0
  }
  if (have < p.bytes) {
    const res = await d.fetch(`${d.origin}/api/hist/v1/packs/${series}/${p.period}.pack`, have > 0 ? { headers: { range: `bytes=${have}-` } } : {})
    const okStatus = have > 0 ? res.status === 206 : res.status === 200
    // the bytes must be THIS version of the pack: another ETag means the pack was rebuilt since the listing
    if (!okStatus || unq(res.headers.get('etag')) !== p.etag || !res.body) {
      try { await res.body?.cancel() } catch { /* nothing to release */ }
      if (have > 0 && res.status !== 206) { await d.fs.remove(part); await d.fs.remove(`${part}.json`) }
      return false
    }
    const reader = res.body.getReader()
    for (;;) {
      if (d.stopped?.()) { try { await reader.cancel() } catch { /* stopping */ } return false }
      const { done, value } = await reader.read()
      if (done) break
      if (value && value.length) {
        have += value.length
        if (have > p.bytes) { try { await reader.cancel() } catch { /* too long */ } break }
        await d.fs.append(part, value)
      }
    }
  }
  const size = await d.fs.size(part)
  if (size !== p.bytes) {   // short (the connection ended: resumed next pass) or long (never held)
    if (size != null && size > p.bytes) { await d.fs.remove(part); await d.fs.remove(`${part}.json`) }
    return false
  }
  // the reader opens `<period>.pack` only with its marker: remove the old marker first, so a reader never pairs the old
  // marker with the new bytes mid-swap (it would only refuse anyway: the piece check is on the bytes)
  await d.fs.remove(`${base}.ok`)
  await d.fs.rename(part, base)
  await d.fs.writeText(`${base}.ok`, JSON.stringify({ etag: p.etag, bytes: p.bytes }))
  await d.fs.remove(`${part}.json`)
  return true
}

/** One pass: list every series, plan, remove what is not wanted, download what is missing or changed (one at a time). */
export async function syncLake(d: SyncDeps): Promise<SyncResult> {
  const out: SyncResult = { listed: 0, fetched: [], dropped: [], failed: [], heldBytes: 0 }
  const remote: Partial<Record<LakeSeries, PackListing[]>> = {}
  for (const { series } of d.policy ?? LAKE_POLICY) {
    try {
      const res = await d.fetch(`${d.origin}/api/hist/v1/packs/${series}.json`)
      if (res.status !== 200) { try { await res.body?.cancel() } catch { /* ignore */ } continue }
      const doc = (await res.json()) as { series?: unknown; packs?: unknown }
      if (!doc || doc.series !== series || !Array.isArray(doc.packs)) continue
      remote[series] = (doc.packs as PackListing[]).filter((p) => p && periodOk(series, p.period) && uint(p.bytes) && typeof p.etag === 'string')
      out.listed++
    } catch { /* not listed: nothing of it changes */ }
  }
  if (out.listed === 0) return { ...out, reason: 'no-listing' }
  const held = await heldPacks(d.dir, d.fs)
  let free: number | null = null
  try { free = (await d.diskFree?.()) ?? null } catch { free = null }
  const plan = planSync(remote, held, { budget: d.budget ?? LAKE_BUDGET_BYTES, free, floor: d.floor ?? 0, policy: d.policy ?? LAKE_POLICY })
  for (const x of plan.drop) {
    const base = join(d.dir, x.series, `${x.period}.pack`)
    await d.fs.remove(`${base}.ok`)
    await d.fs.remove(base)
    out.dropped.push(`${x.series}/${x.period}`)
  }
  for (const p of plan.fetch) {
    if (d.stopped?.()) return { ...out, reason: 'stopped' }
    let ok = false
    try { ok = await downloadPack(d, p.series, p) } catch { ok = false }
    ;(ok ? out.fetched : out.failed).push(`${p.series}/${p.period}`)
  }
  for (const m of (await heldPacks(d.dir, d.fs)).values()) out.heldBytes += m.bytes
  return out
}
