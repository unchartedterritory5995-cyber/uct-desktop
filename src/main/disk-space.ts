import { statfs } from 'node:fs/promises'
import type { DiskSpace } from '../shared/contract'

/** How long one measure of the free disk is reused. The page asks at most once per device-store ingest
 * (a page load, then every 30 min), so this only bounds a burst of windows opening at once. */
export const DISK_SPACE_TTL_MS = 60_000

export interface StatfsLike {
  bavail: number | bigint
  bsize: number | bigint
  blocks: number | bigint
}

export interface DiskSpaceDeps {
  /** A folder on the volume to measure: the app's userData, which holds the site's storage (the device store). */
  path: string
  statfs?: (path: string) => Promise<StatfsLike>
  now?: () => number
  ttlMs?: number
}

/** `{ free, total, at }` (bytes, bytes, ms) from one statfs answer taken at `at`, or null when it is not a real measure.
 * `free` is what this user may still write (bavail, not bfree: the blocks reserved for the system are not ours). */
export function toDiskSpace(s: StatfsLike | null | undefined, at: number): DiskSpace {
  if (!s) return null
  const bsize = Number(s.bsize), bavail = Number(s.bavail), blocks = Number(s.blocks)
  const free = bavail * bsize, total = blocks * bsize
  if (!Number.isSafeInteger(free) || !Number.isSafeInteger(total) || free < 0 || total <= 0 || free > total || !Number.isFinite(at)) return null
  return { free, total, at }
}

/** The free disk of the volume holding `path`, measured at most once per `ttlMs` (askers inside that window, and
 * those that arrive while a measure runs, share it). statfs runs off the main thread (libuv); any error answers
 * null, which the page reads as "unknown" (every browser's answer). Never throws, never rejects. */
export function createDiskSpace({ path, statfs: stat = statfs as unknown as (p: string) => Promise<StatfsLike>, now = Date.now, ttlMs = DISK_SPACE_TTL_MS }: DiskSpaceDeps): () => Promise<DiskSpace> {
  let last: { at: number; value: DiskSpace } | null = null
  let running: Promise<DiskSpace> | null = null
  return () => {
    if (last && now() - last.at < ttlMs) return Promise.resolve(last.value)
    if (running) return running
    // every step after this line runs in a later microtask, so `running` is set before it is cleared
    const p: Promise<DiskSpace> = Promise.resolve()
      .then(() => stat(path))
      .then((s) => toDiskSpace(s, now()))   // `at`: the moment statfs answered
      .catch(() => null)
      .then((value) => {
        last = { at: now(), value }
        running = null
        return value
      })
    running = p
    return p
  }
}
