// DT1 step 3: the lake's indexes on disk (src/main/lake-index.ts), so a desktop date jump needs no network.
import { describe, expect, it } from 'vitest'
import { gzipSync } from 'node:zlib'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createIndexReader, explodeInWorker, readCurrent, syncIndex, INDEX_FRESH_MS, BULK_INDEX_PATH, type IndexFs } from '../src/main/lake-index'
import { nodeSyncFs } from '../src/main/lake-mirror-node'

const O = 'https://app.test'
const FS: IndexFs = { ...nodeSyncFs, removeTree: (p) => rm(p, { recursive: true, force: true }) }
const DOC = (n = 2, asOf = '2026-12-18') => {
  const idx: Record<string, unknown> = {
    SPY: { v: 1, symbol: 'SPY', series: { '60': { '2026': { bars: 3, bytes: 90, crc: 7, first: 1, last: 3, off: 0 } } }, splits: [], splits_as_of: asOf },
    'BRK.B': { v: 1, symbol: 'BRK.B', series: {}, splits: [], splits_as_of: asOf },
  }
  return gzipSync(Buffer.from(JSON.stringify({ v: 1, as_of: asOf, count: n, indexes: idx })))
}

function edge(state: { gz: Buffer; etag: string; status?: number }) {
  const calls: string[] = []
  const fetch = async (url: string, init?: { method?: string }) => {
    calls.push(`${init?.method ?? 'GET'} ${url.slice(O.length)}`)
    const headers = new Headers({ etag: `"${state.etag}"`, 'content-length': String(state.gz.length) })
    if (state.status && state.status !== 200) return new Response(null, { status: state.status })
    if (init?.method === 'HEAD') return new Response(null, { status: 200, headers })
    return new Response(new Uint8Array(state.gz), { status: 200, headers })
  }
  return { fetch: fetch as never, calls }
}

describe('syncIndex + createIndexReader', () => {
  it('builds per-symbol files in a worker, answers the asked symbol only while fresh, confirms by ETag, rebuilds on a new one', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lake-idx-'))
    let t = Date.parse('2026-12-19T15:00:00Z')
    const now = () => t
    const st = { gz: DOC(), etag: 'e1' }
    const e = edge(st)
    try {
      expect(await syncIndex({ dir, origin: O, fetch: e.fetch, fs: FS, now })).toBe('built')
      expect(e.calls).toEqual([`HEAD ${BULK_INDEX_PATH}`, `GET ${BULK_INDEX_PATH}`])
      const r = createIndexReader({ dir, fs: FS, now })
      expect(JSON.parse((await r.readIndex('s-BRK_2EB'))!)).toMatchObject({ symbol: 'BRK.B' })
      expect(JSON.parse((await r.readIndex('s-SPY'))!).series['60']['2026'].bars).toBe(3)
      expect(await r.readIndex('s-QQQ')).toBeNull()
      expect(await r.readIndex('../x')).toBeNull()
      // stale: past the freshness limit, nothing
      t += INDEX_FRESH_MS + 1
      expect(await r.readIndex('s-SPY')).toBeNull()
      // the same ETag confirmed: fresh again, no download
      expect(await syncIndex({ dir, origin: O, fetch: e.fetch, fs: FS, now })).toBe('confirmed')
      expect(e.calls.filter((c) => c.startsWith('GET'))).toHaveLength(1)
      expect(await r.readIndex('s-SPY')).not.toBeNull()
      // a new publish: a new generation, the old folder gone
      st.etag = 'e2'
      st.gz = DOC(2, '2026-12-19')
      expect(await syncIndex({ dir, origin: O, fetch: e.fetch, fs: FS, now })).toBe('built')
      expect((await readCurrent(dir, FS))).toMatchObject({ etag: 'e2', gen: 2, asOf: '2026-12-19', count: 2 })
      expect(readdirSync(join(dir, 'index')).sort()).toEqual(['current.json', 'g2'])
      expect(r.stats).toMatchObject({ asked: 5, local: 3, stale: 1, missing: 1 })
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it("a file holding ANOTHER symbol's document never answers for the asked one", async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lake-idx-'))
    const t = Date.parse('2026-12-19T15:00:00Z')
    try {
      await syncIndex({ dir, origin: O, fetch: edge({ gz: DOC(), etag: 'e1' }).fetch, fs: FS, now: () => t })
      const { copyFileSync } = await import('node:fs')
      const g = join(dir, 'index', 'g1')
      copyFileSync(join(g, 's-SPY.json'), join(g, 's-QQQ.json'))
      const r = createIndexReader({ dir, fs: FS, now: () => t })
      expect(await r.readIndex('s-SPY')).not.toBeNull()
      expect(await r.readIndex('s-QQQ')).toBeNull()
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('a clock set back (a check from the future) is no check', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lake-idx-'))
    let t = Date.parse('2026-12-19T15:00:00Z')
    try {
      await syncIndex({ dir, origin: O, fetch: edge({ gz: DOC(), etag: 'e1' }).fetch, fs: FS, now: () => t })
      t -= 5 * 60_000
      expect(await createIndexReader({ dir, fs: FS, now: () => t }).readIndex('s-SPY')).toBeNull()
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('a bulk whose count disagrees, or a failed build, keeps the held copy and names nothing new', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lake-idx-'))
    const now = () => Date.parse('2026-12-19T15:00:00Z')
    const st = { gz: DOC(), etag: 'e1' }
    try {
      await syncIndex({ dir, origin: O, fetch: edge(st).fetch, fs: FS, now })
      st.etag = 'e2'
      st.gz = DOC(3)
      expect(await syncIndex({ dir, origin: O, fetch: edge(st).fetch, fs: FS, now })).toBe('failed')
      expect(await readCurrent(dir, FS)).toMatchObject({ etag: 'e1', gen: 1 })
      expect(existsSync(join(dir, 'index', 'g2'))).toBe(false)
      expect(existsSync(join(dir, 'index', 'bulk.json.gz.part'))).toBe(false)
      // ...and the held copy, unconfirmed against the new ETag, is not refreshed: it ages out
      expect(await createIndexReader({ dir, fs: FS, now: () => now() + INDEX_FRESH_MS + 1 }).readIndex('s-SPY')).toBeNull()
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('the edge has none (404, flag off): off; any other failure: failed; neither throws', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lake-idx-'))
    try {
      expect(await syncIndex({ dir, origin: O, fetch: edge({ gz: DOC(), etag: 'e', status: 404 }).fetch, fs: FS })).toBe('off')
      expect(await syncIndex({ dir, origin: O, fetch: edge({ gz: DOC(), etag: 'e', status: 503 }).fetch, fs: FS })).toBe('failed')
      expect(await syncIndex({ dir, origin: O, fetch: (async () => { throw new Error('net') }) as never, fs: FS })).toBe('failed')
      expect(await readCurrent(dir, FS)).toBeNull()
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })

  it('the worker refuses a document that is not a bulk index', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lake-idx-'))
    try {
      const { writeFileSync } = await import('node:fs')
      writeFileSync(join(dir, 'b.gz'), gzipSync(Buffer.from('{"v":2}')))
      await expect(explodeInWorker(join(dir, 'b.gz'), join(dir, 'out'))).rejects.toThrow(/not a bulk index/)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})
