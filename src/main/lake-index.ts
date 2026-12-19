// The lake's per-symbol INDEXES on the member's disk (DT1 step 3, 2026-12-19), so a date jump on the desktop needs no
// network at all: the pieces come from the pack copy (lake-mirror.ts), and with this the index that names them too.
//
// SOURCE: the lake publisher's bulk index (website tools/history_lake/publish.py BULK_INDEX_KEY, behind LAKE_BULK_INDEX):
// every symbol's index document in one gzip object, written after every per-symbol index of the same publish, served at
// /api/hist/v1/packs/index.json.gz (HIST_PACKS). These are the very documents the edge serves one by one: nothing here is
// derived.
//
// ⛔ FRESH OR NOTHING. Each pass asks the edge for the bulk's ETag (HEAD). The copy answers only while that check is recent
// (INDEX_FRESH_MS) and named the ETag the copy holds; past that, or while a newer copy is being built, every ask answers
// null and the page reads the edge's index exactly as before. A local index one publish behind costs at most one retry:
// the page re-asks the edge after a piece's 409 (website desktopMirror.js INDEX_REASK_MS).
//
// FILES: <dir>/index/current.json {etag, gen, checkedAt, asOf, count}; <dir>/index/g<gen>/<s-SYMBOL>.json, one per symbol,
// written in a worker thread (a ~100 MB JSON parse must never stall the app's main process) into a NEW generation folder;
// only then does current.json name it, and the old folder is removed.

import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { encodeSymbol, type FetchLike, type SyncFs } from './lake-mirror'

export const INDEX_FRESH_MS = 45 * 60_000
export const BULK_INDEX_PATH = '/api/hist/v1/packs/index.json.gz'
const ENC_RE = /^s-(?:[A-Z0-9]|_[0-9A-F]{2}){1,64}$/

export interface IndexCurrent { etag: string; gen: number; checkedAt: number; asOf: string | null; count: number }
export type IndexFs = SyncFs & { removeTree(path: string): Promise<void> }
export type Explode = (gz: string, out: string) => Promise<{ count: number; asOf: string | null }>

/** The worker's code (eval'd: the main process is one bundle). Inflates the bulk, writes one file per symbol into `out`
 *  named by the edge's own spelling of the symbol, answers {count, asOf} or {error}. Refuses a document whose count
 *  disagrees with what it wrote. */
export const EXPLODE_WORKER = `
const { parentPort, workerData } = require('node:worker_threads')
const { gunzipSync } = require('node:zlib')
const { mkdirSync, writeFileSync, readFileSync } = require('node:fs')
const { join } = require('node:path')
const enc = (s) => { let o = 's-'; for (const b of Buffer.from(String(s), 'utf8')) o += (b >= 48 && b <= 57) || (b >= 65 && b <= 90) ? String.fromCharCode(b) : '_' + b.toString(16).toUpperCase().padStart(2, '0'); return o }
try {
  const doc = JSON.parse(gunzipSync(readFileSync(workerData.gz)).toString('utf8'))
  if (!doc || doc.v !== 1 || !doc.indexes || typeof doc.indexes !== 'object') throw new Error('not a bulk index')
  mkdirSync(workerData.out, { recursive: true })
  let count = 0
  for (const [sym, d] of Object.entries(doc.indexes)) {
    if (!d || d.symbol !== sym || !d.series || typeof d.series !== 'object') throw new Error('bad index for ' + sym)
    writeFileSync(join(workerData.out, enc(sym) + '.json'), JSON.stringify(d))
    count++
  }
  if (count !== doc.count) throw new Error('count ' + count + ' != ' + doc.count)
  parentPort.postMessage({ count, asOf: doc.as_of || null })
} catch (e) { parentPort.postMessage({ error: String((e && e.message) || e) }) }
`

export const explodeInWorker: Explode = (gz, out) =>
  new Promise((resolve, reject) => {
    const w = new Worker(EXPLODE_WORKER, { eval: true, workerData: { gz, out } })
    w.once('message', (m: { count?: number; asOf?: string | null; error?: string }) => {
      void w.terminate()
      if (m.error || typeof m.count !== 'number') reject(new Error(m.error || 'no answer'))
      else resolve({ count: m.count, asOf: m.asOf ?? null })
    })
    w.once('error', reject)
  })

const unq = (etag: string | null) => (etag || '').replace(/^W\//, '').replace(/^"|"$/g, '')

export async function readCurrent(dir: string, fs: SyncFs): Promise<IndexCurrent | null> {
  try {
    const c = JSON.parse((await fs.readText(join(dir, 'index', 'current.json'))) || 'null')
    return c && typeof c.etag === 'string' && c.etag && Number.isSafeInteger(c.gen) && Number.isFinite(c.checkedAt) ? c : null
  } catch {
    return null
  }
}

export interface IndexSyncDeps {
  dir: string
  origin: string
  fetch: FetchLike
  fs: IndexFs
  now?: () => number
  explode?: Explode
  stopped?: () => boolean
}
export type IndexSyncResult = 'confirmed' | 'built' | 'off' | 'failed'

/** One pass: confirm the held copy (fresh again), or download the new one and build its files. Never throws. */
export async function syncIndex(d: IndexSyncDeps): Promise<IndexSyncResult> {
  const now = d.now ?? Date.now
  const url = `${d.origin}${BULK_INDEX_PATH}`
  const idir = join(d.dir, 'index')
  try {
    const cur = await readCurrent(d.dir, d.fs)
    const head = await d.fetch(url, { method: 'HEAD' })
    if (head.status === 404) return 'off'
    if (head.status !== 200) return 'failed'
    const etag = unq(head.headers.get('etag'))
    if (!etag) return 'failed'
    if (cur && cur.etag === etag) {
      await d.fs.writeText(join(idir, 'current.json'), JSON.stringify({ ...cur, checkedAt: now() }))
      return 'confirmed'
    }
    if (d.stopped?.()) return 'failed'
    await d.fs.mkdir(idir)
    const gz = join(idir, 'bulk.json.gz.part')
    await d.fs.remove(gz)
    const res = await d.fetch(url)
    if (res.status !== 200 || unq(res.headers.get('etag')) !== etag || !res.body) {
      try { await res.body?.cancel() } catch { /* gone */ }
      return 'failed'
    }
    const size = Number(res.headers.get('content-length'))
    const reader = res.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (d.stopped?.()) { try { await reader.cancel() } catch { /* gone */ } await d.fs.remove(gz); return 'failed' }
      if (value?.length) await d.fs.append(gz, value)
    }
    if (Number.isFinite(size) && size > 0 && (await d.fs.size(gz)) !== size) { await d.fs.remove(gz); return 'failed' }
    const gen = (cur?.gen ?? 0) + 1
    const out = join(idir, `g${gen}`)
    await d.fs.removeTree(out)
    try {
      const r = await (d.explode ?? explodeInWorker)(gz, out)
      await d.fs.writeText(join(idir, 'current.json'), JSON.stringify({ etag, gen, checkedAt: now(), asOf: r.asOf, count: r.count }))
    } catch {
      await d.fs.removeTree(out)
      return 'failed'
    } finally {
      await d.fs.remove(gz)
    }
    if (cur) await d.fs.removeTree(join(idir, `g${cur.gen}`))
    return 'built'
  } catch {
    return 'failed'
  }
}

/** The reader: one symbol's index document text, only from a FRESH copy, only the asked symbol's. Never throws. */
export function createIndexReader({ dir, fs, now = Date.now, freshMs = INDEX_FRESH_MS }: { dir: string; fs: SyncFs; now?: () => number; freshMs?: number }) {
  const stats = { asked: 0, local: 0, stale: 0, missing: 0 }
  async function readIndex(enc: unknown): Promise<string | null> {
    if (typeof enc !== 'string' || !ENC_RE.test(enc)) return null
    stats.asked++
    const cur = await readCurrent(dir, fs)
    const t = now()
    // (a check from the future, a clock set back, is no check)
    if (!cur || t - cur.checkedAt > freshMs || cur.checkedAt - t > 60_000) { stats.stale++; return null }
    let text: string | null = null
    try { text = await fs.readText(join(dir, 'index', `g${cur.gen}`, `${enc}.json`)) } catch { text = null }
    if (!text) { stats.missing++; return null }
    try {
      const doc = JSON.parse(text)
      if (!doc || typeof doc.symbol !== 'string' || encodeSymbol(doc.symbol) !== enc) { stats.missing++; return null }
    } catch {
      stats.missing++
      return null
    }
    stats.local++
    return text
  }
  return { readIndex, stats }
}
