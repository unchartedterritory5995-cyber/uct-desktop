// The lake mirror on the real disk and the real clock (src/main/lake-mirror.ts is the logic; this is the plumbing).
// Started only when config LAKE_MIRROR_ENABLED (a dev build with UCT_DESKTOP_LAKE=1): OFF in every production build.

import { appendFile, mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { brotliDecompress } from 'node:zlib'
import { createLakeReader, heldPacks, syncLake, LAKE_BUDGET_BYTES, type FetchLike, type MirrorFs, type SyncFs, type SyncResult } from './lake-mirror'
import type { LakeDiag } from './diagnostics'
import { createIndexReader, readCurrent, syncIndex, type IndexFs, type IndexSyncResult } from './lake-index'

const inflateBr = promisify(brotliDecompress)

const readText = async (p: string): Promise<string | null> => {
  try { return await readFile(p, 'utf8') } catch { return null }
}

export const nodeMirrorFs: MirrorFs = {
  open: async (p) => {
    const h = await open(p, 'r')
    return {
      read: (buf, offset, length, position) => h.read(buf, offset, length, position),
      close: () => h.close(),
    }
  },
  readText,
}

export const nodeIndexFs = (): IndexFs => ({ ...nodeSyncFs, removeTree: (p) => rm(p, { recursive: true, force: true }) })

export const nodeSyncFs: SyncFs = {
  readText,
  writeText: (p, t) => writeFile(p, t, { encoding: 'utf8', flush: true }),
  size: async (p) => { try { return (await stat(p)).size } catch { return null } },
  append: (p, chunk) => appendFile(p, chunk),
  rename: (a, b) => rename(a, b),
  remove: (p) => rm(p, { force: true }),
  mkdir: async (p) => { await mkdir(p, { recursive: true }) },
  list: async (d) => { try { return await readdir(d) } catch { return [] } },
}

/** Reset app data removes the lake copy too, whether or not this build runs the mirror (a dev run may have left one).
 *  Never throws. */
export async function clearLakeDir(dir: string, remove: (p: string) => Promise<void> = (p) => rm(p, { recursive: true, force: true })): Promise<boolean> {
  try { await remove(dir); return true } catch { return false }
}

/** The first pass waits this long after launch (the member's own first charts go first), then one pass every
 *  PASS_EVERY_MS; one pass at a time. */
export const FIRST_PASS_MS = 2 * 60_000
export const PASS_EVERY_MS = 30 * 60_000

export interface LakeMirrorOptions {
  dir: string
  origin: string
  fetch: FetchLike
  diskFree(): Promise<number | null>
  floor(): Promise<number>
  budgetGb?: number
  record(event: string, fields?: Record<string, unknown>): void
}

export function startLakeMirror(o: LakeMirrorOptions) {
  const reader = createLakeReader({ dir: o.dir, fs: nodeMirrorFs, inflate: async (b) => new Uint8Array(await inflateBr(b)) })
  let stopped = false
  let running: Promise<SyncResult | null> | null = null
  let paused = false
  let lastPass: LakeDiag['lastPass'] = null
  let lastIndex: IndexSyncResult | null = null
  const index = createIndexReader({ dir: o.dir, fs: nodeSyncFs })
  const budget = Number.isFinite(o.budgetGb) && (o.budgetGb as number) > 0 ? (o.budgetGb as number) * 1024 ** 3 : LAKE_BUDGET_BYTES
  async function pass(): Promise<SyncResult | null> {
    if (stopped || paused || running) return running
    running = (async () => {
      try {
        // the index first: a HEAD that keeps the held copy fresh (INDEX_FRESH_MS) however long the packs take
        lastIndex = await syncIndex({ dir: o.dir, origin: o.origin, fetch: o.fetch, fs: nodeIndexFs(), stopped: () => stopped || paused })
        const r = await syncLake({ dir: o.dir, origin: o.origin, fetch: o.fetch, fs: nodeSyncFs, diskFree: o.diskFree, floor: await o.floor(), budget, stopped: () => stopped || paused })
        lastPass = { at: Date.now(), fetched: r.fetched.length, failed: r.failed.length, ...(r.reason ? { reason: r.reason } : {}) }
        o.record('lake-mirror-pass', { listed: r.listed, fetched: r.fetched.length, dropped: r.dropped.length, failed: r.failed.length, heldMb: Math.round(r.heldBytes / 1048576), reason: r.reason ?? '', index: lastIndex ?? '' })
        return r
      } catch (e) {
        o.record('lake-mirror-error', { message: String((e as Error)?.message ?? e).slice(0, 120) })
        return null
      } finally {
        running = null
      }
    })()
    return running
  }
  const first = setTimeout(() => void pass(), FIRST_PASS_MS)
  const every = setInterval(() => void pass(), PASS_EVERY_MS)
  return {
    readPiece: reader.readPiece,
    readIndex: index.readIndex,
    stats: reader.stats,
    pass,
    /** Reset app data: stop between chunks, wait for the pass in flight, remove the whole copy, carry on (the next pass
     *  starts over from an empty directory). */
    async reset(): Promise<boolean> {
      paused = true
      try {
        if (running) await running
        return await clearLakeDir(o.dir)
      } finally {
        paused = false
      }
    },
    async summary(): Promise<LakeDiag> {
      const held = await heldPacks(o.dir, nodeSyncFs)
      const bySeries: Record<string, number> = {}
      let heldBytes = 0
      for (const [k, m] of held) { const s = k.split('/')[0]; bySeries[s] = (bySeries[s] ?? 0) + 1; heldBytes += m.bytes }
      const cur = await readCurrent(o.dir, nodeSyncFs)
      return { packs: held.size, heldBytes, bySeries, stats: { ...reader.stats }, lastPass,
        index: { last: lastIndex, etag: cur?.etag ?? null, count: cur?.count ?? 0, asOf: cur?.asOf ?? null, checkedAt: cur?.checkedAt ?? null, ...index.stats } }
    },
    stop() {
      stopped = true
      clearTimeout(first)
      clearInterval(every)
    },
  }
}
