// DT1: the desktop lake mirror (src/main/lake-mirror.ts). A piece is answered only when the bytes held at the asked place
// are exactly the asked piece; packs are downloaded whole, resumed by ETag, marked only when complete; the plan keeps the
// budget and the free-disk floor.
import { describe, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brotliCompressSync, brotliDecompressSync } from 'node:zlib'
import {
  createLakeReader, crc32, downloadPack, encodeSymbol, heldPacks, planSync, splitPiece, syncLake, toLakeAsk,
  type FetchLike, type PackListing,
} from '../src/main/lake-mirror'
import { nodeMirrorFs, nodeSyncFs } from '../src/main/lake-mirror-node'
import { registerBridgeHandlers, type IpcMainLike } from '../src/main/bridge/handlers'
import { buildBridge, toLakePiecePage, type IpcRendererLike } from '../src/preload/bridge'
import { CHANNELS, hasDesktopFeature } from '../src/shared/contract'

const O = 'https://uctintelligence.com'

/** A version 1 piece (FORMAT.md section 3) with a real header CRC and a Brotli body of `cols`. */
function makePiece(h: { symbol: string; series: string; period: string; crc: number }, cols: Uint8Array): Uint8Array {
  const header = JSON.stringify({ bars: 1, basis: 'raw', body: cols.length, crc: h.crc, first: 0, last: 0, period: h.period, pscale: 1, series: h.series, symbol: h.symbol, tunit: 60, v: 1, vscale: 1 })
  const hb = new TextEncoder().encode(header)
  const pre = new Uint8Array(6 + hb.length)
  pre.set([0x55, 0x42, 0x48, 1, hb.length & 0xff, hb.length >> 8])
  pre.set(hb, 6)
  const c = crc32(pre)
  const crcBytes = new Uint8Array([c & 0xff, (c >>> 8) & 0xff, (c >>> 16) & 0xff, (c >>> 24) & 0xff])
  const body = new Uint8Array(brotliCompressSync(cols))
  const out = new Uint8Array(pre.length + 4 + body.length)
  out.set(pre); out.set(crcBytes, pre.length); out.set(body, pre.length + 4)
  return out
}
const colsOf = (n: number, seed: number) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = (i * 7 + seed) & 0x7f; return b }

function packDir() {
  const dir = mkdtempSync(join(tmpdir(), 'lake-'))
  const a = makePiece({ symbol: 'SPY', series: '60', period: '2020', crc: 111 }, colsOf(300, 1))
  const b = makePiece({ symbol: 'BRK.B', series: '60', period: '2020', crc: 222 }, colsOf(500, 2))
  const pack = new Uint8Array(a.length + b.length)
  pack.set(a); pack.set(b, a.length)
  mkdirSync(join(dir, '60'), { recursive: true })
  writeFileSync(join(dir, '60', '2020.pack'), pack)
  writeFileSync(join(dir, '60', '2020.pack.ok'), JSON.stringify({ etag: 'e1', bytes: pack.length }))
  return { dir, a, b, pack, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}
const reader = (dir: string) => createLakeReader({ dir, fs: nodeMirrorFs, inflate: async (x) => new Uint8Array(brotliDecompressSync(x)) })

describe('the piece reader: only the exact asked piece', () => {
  it('answers the asked piece: header JSON and the INFLATED columns', async () => {
    const { dir, a, b, cleanup } = packDir()
    try {
      const r = reader(dir)
      const got = await r.readPiece({ series: '60', enc: encodeSymbol('BRK.B'), period: '2020', c: 222, o: a.length, n: b.length })
      expect(got).not.toBeNull()
      expect(JSON.parse(got!.header)).toMatchObject({ symbol: 'BRK.B', crc: 222 })
      expect(new Uint8Array(got!.body)).toEqual(colsOf(500, 2))
      const first = await r.readPiece({ series: '60', enc: 's-SPY', period: '2020', c: 111, o: 0, n: a.length })
      expect(new Uint8Array(first!.body)).toEqual(colsOf(300, 1))
      expect(r.stats.local).toBe(2)
    } finally { cleanup() }
  })
  it('another crc, symbol, place, length, series or period: null (a stale pack never answers)', async () => {
    const { dir, a, b, cleanup } = packDir()
    try {
      const r = reader(dir)
      const good = { series: '60', enc: 's-BRK_2EB', period: '2020', c: 222, o: a.length, n: b.length }
      expect(await r.readPiece(good)).not.toBeNull()
      for (const bad of [
        { ...good, c: 223 }, { ...good, enc: 's-SPY' }, { ...good, o: 0 }, { ...good, n: b.length - 1 }, { ...good, o: a.length + 1 },
        { ...good, o: a.length + b.length - 20, n: 40 },
      ]) expect(await r.readPiece(bad), JSON.stringify(bad)).toBeNull()
      expect(await r.readPiece({ ...good, series: '60e' })).toBeNull()   // no 60e pack held
      expect(await r.readPiece({ ...good, period: '2021' })).toBeNull()
    } finally { cleanup() }
  })
  it('a pack without its .ok marker is never read', async () => {
    const { dir, a, b, cleanup } = packDir()
    try {
      rmSync(join(dir, '60', '2020.pack.ok'))
      expect(await reader(dir).readPiece({ series: '60', enc: 's-BRK_2EB', period: '2020', c: 222, o: a.length, n: b.length })).toBeNull()
    } finally { cleanup() }
  })
  it('a corrupted header (its own CRC fails) or body (inflates to another length): null', async () => {
    const { dir, a, pack, cleanup } = packDir()
    try {
      const broken = pack.slice()
      broken[8] ^= 0x01   // inside SPY's header JSON
      writeFileSync(join(dir, '60', '2020.pack'), broken)
      expect(await reader(dir).readPiece({ series: '60', enc: 's-SPY', period: '2020', c: 111, o: 0, n: a.length })).toBeNull()
      const r2 = createLakeReader({ dir, fs: nodeMirrorFs, inflate: async () => new Uint8Array(5) })
      writeFileSync(join(dir, '60', '2020.pack'), pack)
      expect(await r2.readPiece({ series: '60', enc: 's-SPY', period: '2020', c: 111, o: 0, n: a.length })).toBeNull()
    } finally { cleanup() }
  })
  it('splitPiece refuses what is not a whole piece', () => {
    const p = makePiece({ symbol: 'X', series: '15', period: '2026', crc: 5 }, colsOf(10, 3))
    expect(splitPiece(p)?.header.symbol).toBe('X')
    expect(splitPiece(p.subarray(0, 9))).toBeNull()
    const q = p.slice(); q[0] = 0
    expect(splitPiece(q)).toBeNull()
  })
})

describe('toLakeAsk: the edge piece grammar, nothing else', () => {
  const ok = { series: '5', enc: 's-AAPL', period: '2015Q4', c: 1, o: 0, n: 10 }
  it('accepts a well-formed ask', () => { expect(toLakeAsk(ok)).toEqual(ok) })
  it('refuses every other shape', () => {
    for (const bad of [null, 'x', { ...ok, series: '7' }, { ...ok, period: '2015' }, { ...ok, enc: 's-aapl' }, { ...ok, enc: '../x' },
      { ...ok, c: -1 }, { ...ok, c: 2 ** 32 }, { ...ok, o: 1.5 }, { ...ok, n: 9 }, { ...ok, n: 16 * 1024 * 1024 + 1 }, { ...ok, series: '1', period: '2015Q1' }]) {
      expect(toLakeAsk(bad), JSON.stringify(bad)).toBeNull()
    }
  })
})

describe('planSync: newest first, policy order, budget and the free-disk floor', () => {
  const list = (series: string, periods: string[], bytes = 100): PackListing[] => periods.map((p) => ({ period: p, bytes, etag: `${series}-${p}` }))
  const policy = [{ series: '60' as const, periods: Infinity }, { series: '5' as const, periods: 2 }]
  it('takes every 60 period and the 2 newest 5m quarters', () => {
    const plan = planSync({ '60': list('60', ['2003', '2004', '2026']), '5': list('5', ['2026Q1', '2026Q3', '2026Q2']) }, new Map(), { policy, budget: 1e9 })
    expect(plan.fetch.map((f) => `${f.series}/${f.period}`)).toEqual(['60/2026', '60/2004', '60/2003', '5/2026Q3', '5/2026Q2'])
    expect(plan.drop).toEqual([])
  })
  it('a held pack with the listed etag is not fetched again; another etag is', () => {
    const held = new Map([['60/2026', { etag: '60-2026', bytes: 100 }], ['60/2004', { etag: 'old', bytes: 100 }]])
    const plan = planSync({ '60': list('60', ['2004', '2026']) }, held, { policy: [policy[0]], budget: 1e9 })
    expect(plan.fetch.map((f) => f.period)).toEqual(['2004'])
  })
  it('the budget stops the plan, and what no longer fits is dropped', () => {
    const held = new Map([['60/2003', { etag: '60-2003', bytes: 100 }]])
    const plan = planSync({ '60': list('60', ['2003', '2004', '2026']) }, held, { policy: [policy[0]], budget: 250 })
    expect(plan.fetch.map((f) => f.period)).toEqual(['2026', '2004'])
    expect(plan.drop).toEqual([{ series: '60', period: '2003' }])
  })
  it('the free-disk floor stops new downloads', () => {
    const plan = planSync({ '60': list('60', ['2024', '2025', '2026']) }, new Map(), { policy: [policy[0]], budget: 1e9, free: 1250, floor: 1000 })
    expect(plan.fetch.map((f) => f.period)).toEqual(['2026', '2025'])
  })
  it('a series not listed this time keeps what it holds; one gone from the listing is dropped', () => {
    const held = new Map([['5/2020Q1', { etag: 'x', bytes: 10 }], ['60/1999', { etag: 'y', bytes: 10 }]])
    const plan = planSync({ '60': list('60', ['2026']) }, held, { policy, budget: 1e9 })
    expect(plan.drop).toEqual([{ series: '60', period: '1999' }])
  })
})

// ── downloads against a stand-in edge ──
function edge(packs: Record<string, { bytes: Uint8Array; etag: string }>, { chunk = 64, cut = Infinity } = {}) {
  const asked: string[] = []
  const fetch: FetchLike = async (url, init) => {
    const range = init?.headers?.range ?? null
    asked.push(`${url}${range ? ' ' + range : ''}`)
    const u = new URL(url)
    const m = /^\/api\/hist\/v1\/packs\/(\w+)\.json$/.exec(u.pathname)
    if (m) {
      const items = Object.entries(packs).filter(([k]) => k.startsWith(`${m[1]}/`)).map(([k, v]) => ({ period: k.split('/')[1], bytes: v.bytes.length, etag: v.etag }))
      return { status: 200, headers: { get: () => null }, json: async () => ({ v: 1, series: m[1], packs: items }), body: null }
    }
    const p = /^\/api\/hist\/v1\/packs\/(\w+)\/([\w-]+)\.pack$/.exec(u.pathname)
    const v = p && packs[`${p[1]}/${p[2]}`]
    if (!v) return { status: 404, headers: { get: () => null }, json: async () => ({}), body: null }
    const start = range ? Number(/bytes=(\d+)-/.exec(range)![1]) : 0
    const data = v.bytes.subarray(start, Math.min(v.bytes.length, start + cut))
    let i = 0
    const body = new ReadableStream<Uint8Array>({ pull(c) { if (i >= data.length) { c.close(); return } c.enqueue(data.slice(i, i + chunk)); i += chunk } })
    return { status: range ? 206 : 200, headers: { get: (n: string) => (n.toLowerCase() === 'etag' ? `"${v.etag}"` : null) }, json: async () => ({}), body }
  }
  return { fetch, asked }
}
const bytesN = (n: number, s: number) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = (i + s) & 0xff; return b }

describe('downloadPack / syncLake', () => {
  it('downloads whole packs, marks them, and the reader serves them', async () => {
    const { pack } = packDir()
    const dir = mkdtempSync(join(tmpdir(), 'lake-sync-'))
    try {
      const e = edge({ '60/2020': { bytes: pack, etag: 'e1' }, '60e/2020': { bytes: bytesN(50, 1), etag: 'z' } })
      const r = await syncLake({ dir, origin: O, fetch: e.fetch, fs: nodeSyncFs, policy: [{ series: '60', periods: Infinity }, { series: '60e', periods: Infinity }] })
      expect(r.fetched.sort()).toEqual(['60/2020', '60e/2020'])
      expect(new Uint8Array(readFileSync(join(dir, '60', '2020.pack')))).toEqual(pack)
      expect(JSON.parse(readFileSync(join(dir, '60', '2020.pack.ok'), 'utf8'))).toEqual({ etag: 'e1', bytes: pack.length })
      expect((await heldPacks(dir, nodeSyncFs)).size).toBe(2)
      const again = await syncLake({ dir, origin: O, fetch: e.fetch, fs: nodeSyncFs, policy: [{ series: '60', periods: Infinity }] })
      expect(again.fetched).toEqual([])   // same etags: nothing downloaded
      expect(again.dropped).toEqual(['60e/2020'])   // a series the policy no longer names is removed
      expect(existsSync(join(dir, '60e', '2020.pack'))).toBe(false)
      expect(existsSync(join(dir, '60', '2020.pack.ok'))).toBe(true)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
  it('a cut connection leaves a .part, never a marker; the next pass resumes it with a Range', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lake-resume-'))
    try {
      const data = bytesN(1000, 3)
      const p = { period: '2026', bytes: 1000, etag: 'E' }
      const cutEdge = edge({ '15/2026': { bytes: data, etag: 'E' } }, { cut: 400 })
      expect(await downloadPack({ dir, origin: O, fetch: cutEdge.fetch, fs: nodeSyncFs }, '15', p)).toBe(false)
      expect(existsSync(join(dir, '15', '2026.pack.ok'))).toBe(false)
      expect(readFileSync(join(dir, '15', '2026.pack.part')).length).toBe(400)
      const full = edge({ '15/2026': { bytes: data, etag: 'E' } })
      expect(await downloadPack({ dir, origin: O, fetch: full.fetch, fs: nodeSyncFs }, '15', p)).toBe(true)
      expect(full.asked).toEqual([`${O}/api/hist/v1/packs/15/2026.pack bytes=400-`])
      expect(new Uint8Array(readFileSync(join(dir, '15', '2026.pack')))).toEqual(data)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
  it('a pack whose etag changed since the listing is not kept; a .part of another etag starts over', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lake-etag-'))
    try {
      const data = bytesN(300, 4)
      const changed = edge({ '30/2026': { bytes: data, etag: 'NEW' } })
      expect(await downloadPack({ dir, origin: O, fetch: changed.fetch, fs: nodeSyncFs }, '30', { period: '2026', bytes: 300, etag: 'OLD' })).toBe(false)
      expect(existsSync(join(dir, '30', '2026.pack.ok'))).toBe(false)
      // a .part of OLD, then the listing says NEW: a fresh download from 0
      mkdirSync(join(dir, '30'), { recursive: true })
      writeFileSync(join(dir, '30', '2026.pack.part'), data.subarray(0, 100))
      writeFileSync(join(dir, '30', '2026.pack.part.json'), JSON.stringify({ etag: 'OLD' }))
      expect(await downloadPack({ dir, origin: O, fetch: changed.fetch, fs: nodeSyncFs }, '30', { period: '2026', bytes: 300, etag: 'NEW' })).toBe(true)
      expect(changed.asked.at(-1)).toBe(`${O}/api/hist/v1/packs/30/2026.pack`)
      expect(new Uint8Array(readFileSync(join(dir, '30', '2026.pack')))).toEqual(data)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
  it('a pack rebuilt on the edge (new etag) is downloaded again and replaces the held one', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lake-rebuilt-'))
    try {
      const pol = [{ series: '60' as const, periods: Infinity }]
      await syncLake({ dir, origin: O, fetch: edge({ '60/2026': { bytes: bytesN(200, 1), etag: 'v1' } }).fetch, fs: nodeSyncFs, policy: pol })
      const r = await syncLake({ dir, origin: O, fetch: edge({ '60/2026': { bytes: bytesN(220, 9), etag: 'v2' } }).fetch, fs: nodeSyncFs, policy: pol })
      expect(r.fetched).toEqual(['60/2026'])
      expect(new Uint8Array(readFileSync(join(dir, '60', '2026.pack')))).toEqual(bytesN(220, 9))
      expect(JSON.parse(readFileSync(join(dir, '60', '2026.pack.ok'), 'utf8')).etag).toBe('v2')
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
  it('no listing at all (the edge flag off: 404): nothing is removed', async () => {
    const { dir, cleanup } = packDir()
    try {
      const off: FetchLike = async () => ({ status: 404, headers: { get: () => null }, json: async () => ({}), body: null })
      const r = await syncLake({ dir, origin: O, fetch: off, fs: nodeSyncFs })
      expect(r.reason).toBe('no-listing')
      expect(existsSync(join(dir, '60', '2020.pack.ok'))).toBe(true)
    } finally { cleanup() }
  })
})

describe('the bridge: getLakePiece', () => {
  function rig(getLakePiece?: (a: unknown) => Promise<unknown>) {
    const handlers = new Map<string, (e: unknown, ...a: unknown[]) => unknown>()
    const ipcMain: IpcMainLike = { handle: (ch, fn) => { handlers.set(ch, fn as never) }, on: () => {} }
    registerBridgeHandlers(ipcMain, { origin: O, getInfo: () => ({ appVersion: '1', platform: 'win32' }), onAckBeforeQuit: () => {}, ...(getLakePiece ? { getLakePiece: getLakePiece as never } : {}) })
    const sent: unknown[] = []
    const ipc: IpcRendererLike = {
      invoke: async (ch, ...args) => { sent.push(args[0]); return handlers.get(ch)!({ senderFrame: { url: O + '/charts', parent: null } }, ...args) },
      send: () => {}, on: () => {}, removeListener: () => {},
    }
    return { bridge: buildBridge(ipc, O, O)!, sent }
  }
  const ask = { series: '60' as const, enc: 's-SPY', period: '2020', c: 1, o: 0, n: 100 }
  it('lists the capability and the method', () => {
    const { bridge } = rig()
    expect(hasDesktopFeature('lake-mirror', bridge)).toBe(true)
    expect(CHANNELS.getLakePiece).toBe('uct:get-lake-piece')
  })
  it('a mirror that answers: the piece reaches the page', async () => {
    const body = new Uint8Array([1, 2]).buffer
    const { bridge } = rig(async () => ({ header: '{}', body }))
    expect(await bridge.getLakePiece(ask)).toEqual({ header: '{}', body })
  })
  it('no mirror (every production build): null', async () => {
    expect(await rig().bridge.getLakePiece(ask)).toBeNull()
  })
  it('a malformed ask never crosses; a throwing mirror is null; a bad answer shape is null', async () => {
    const seen: unknown[] = []
    const r = rig(async (a) => { seen.push(a); return { header: 1, body: 'x' } })
    expect(await r.bridge.getLakePiece({ ...ask, enc: '../x' } as never)).toBeNull()
    expect(r.sent).toEqual([])
    expect(await r.bridge.getLakePiece(ask)).toBeNull()
    expect(seen).toEqual([ask])
    expect(await rig(async () => { throw new Error('x') }).bridge.getLakePiece(ask)).toBeNull()
    expect(toLakePiecePage({ header: 'h', body: new ArrayBuffer(1) })).not.toBeNull()
  })
})

describe('the bridge: getLakeIndex (DT1 step 3)', () => {
  function rig(getLakeIndex?: (e: unknown) => Promise<unknown>) {
    const handlers = new Map<string, (e: unknown, ...a: unknown[]) => unknown>()
    const ipcMain: IpcMainLike = { handle: (ch, fn) => { handlers.set(ch, fn as never) }, on: () => {} }
    registerBridgeHandlers(ipcMain, { origin: O, getInfo: () => ({ appVersion: '1', platform: 'win32' }), onAckBeforeQuit: () => {}, ...(getLakeIndex ? { getLakeIndex: getLakeIndex as never } : {}) })
    const sent: unknown[] = []
    const ipc: IpcRendererLike = {
      invoke: async (ch, ...args) => { sent.push(args[0]); return handlers.get(ch)!({ senderFrame: { url: O + '/charts', parent: null } }, ...args) },
      send: () => {}, on: () => {}, removeListener: () => {},
    }
    return { bridge: buildBridge(ipc, O, O)!, sent, handlers }
  }
  it('lists the capability and the method; the text reaches the page', async () => {
    const r = rig(async () => '{"symbol":"BRK.B"}')
    expect(hasDesktopFeature('lake-index', r.bridge)).toBe(true)
    expect(CHANNELS.getLakeIndex).toBe('uct:get-lake-index')
    expect(await r.bridge.getLakeIndex('s-BRK_2EB')).toBe('{"symbol":"BRK.B"}')
  })
  it('no mirror: null; a malformed name never crosses, and the main process refuses one sent around the preload', async () => {
    expect(await rig().bridge.getLakeIndex('s-SPY')).toBeNull()
    const seen: unknown[] = []
    const r = rig(async (e) => { seen.push(e); return 'x' })
    expect(await r.bridge.getLakeIndex('../s-SPY')).toBeNull()
    expect(await r.bridge.getLakeIndex('s-spy')).toBeNull()
    expect(r.sent).toEqual([])
    expect(await r.handlers.get(CHANNELS.getLakeIndex)!({ senderFrame: { url: O + '/charts', parent: null } }, 's-a/../b')).toBeNull()
    expect(seen).toEqual([])
    expect(await rig(async () => 42).bridge.getLakeIndex('s-SPY')).toBeNull()
    expect(await rig(async () => { throw new Error('x') }).bridge.getLakeIndex('s-SPY')).toBeNull()
  })
})

describe('reset, summary and the diagnostics row (DT1 step 2)', () => {
  it('summary counts what is held; reset removes the whole copy and the next pass starts over', async () => {
    const { startLakeMirror, clearLakeDir } = await import('../src/main/lake-mirror-node')
    const { pack } = packDir()
    const dir = mkdtempSync(join(tmpdir(), 'lake-reset-'))
    const e = edge({ '60/2020': { bytes: pack, etag: 'e1' } })
    const events: string[] = []
    const m = startLakeMirror({ dir, origin: O, fetch: e.fetch, diskFree: async () => null, floor: async () => 0, record: (ev) => events.push(ev) })
    try {
      await m.pass()
      const s = await m.summary()
      expect(s).toMatchObject({ packs: 1, heldBytes: pack.length, bySeries: { '60': 1 } })
      expect(s.lastPass).toMatchObject({ fetched: 1, failed: 0 })
      expect(events).toContain('lake-mirror-pass')
      expect(await m.reset()).toBe(true)
      expect(existsSync(dir)).toBe(false)
      expect((await m.summary()).packs).toBe(0)
      await m.pass()
      expect((await m.summary()).packs).toBe(1)
      expect(await clearLakeDir(join(tmpdir(), 'never-there-lake'))).toBe(true)
      expect(await clearLakeDir(dir, async () => { throw new Error('busy') })).toBe(false)
    } finally { m.stop(); rmSync(dir, { recursive: true, force: true }) }
  })
  it('a pass asked while a reset runs never starts (nothing is fetched into the directory being removed)', async () => {
    const { startLakeMirror } = await import('../src/main/lake-mirror-node')
    const { pack } = packDir()
    const dir = mkdtempSync(join(tmpdir(), 'lake-reset-'))
    const e = edge({ '60/2020': { bytes: pack, etag: 'e1' } })
    const m = startLakeMirror({ dir, origin: O, fetch: e.fetch, diskFree: async () => null, floor: async () => 0, record: () => {} })
    try {
      const reset = m.reset()
      const pass = m.pass()
      await reset
      await pass
      expect(e.asked).toEqual([])
      expect((await m.summary()).packs).toBe(0)
    } finally { m.stop(); rmSync(dir, { recursive: true, force: true }) }
  })
  it('the diagnostics line: off, or what is held and how reads went', async () => {
    const { formatLakeDiag, buildDiagnostics } = await import('../src/main/diagnostics')
    expect(formatLakeDiag(null)).toBe('Lake mirror: off')
    const line = formatLakeDiag({ packs: 3, heldBytes: 3 * 1048576, bySeries: { '60': 2, '60e': 1 }, stats: { asked: 9, local: 7, noPack: 1, mismatch: 1, errors: 0 }, lastPass: { at: 0, fetched: 2, failed: 0 } })
    expect(line).toBe('Lake mirror: packs=3 heldMb=3 series=60:2,60e:1 asked=9 local=7 noPack=1 mismatch=1 errors=0 lastPass=1970-01-01T00:00:00.000Z fetched=2 failed=0')
    const text = buildDiagnostics({ appVersion: '1', versions: { electron: 'e', chrome: 'c', node: 'n' }, platform: 'win32', metrics: [], cacheBytes: 0 })
    expect(text).toContain('Lake mirror: off')
  })
})
