import { describe, expect, it } from 'vitest'
import { createDiskSpace, DISK_SPACE_TTL_MS, toDiskSpace, type StatfsLike } from '../src/main/disk-space'
import { registerBridgeHandlers, type IpcMainLike } from '../src/main/bridge/handlers'
import { buildBridge, toDiskSpacePage, type IpcRendererLike } from '../src/preload/bridge'
import { CHANNELS, hasDesktopFeature } from '../src/shared/contract'

const O = 'https://uctintelligence.com'
const GiB = 1024 ** 3
// 4 GiB free of a 256 GiB volume, in 4 KiB blocks
const fs4: StatfsLike = { bsize: 4096, bavail: (4 * GiB) / 4096, blocks: (256 * GiB) / 4096 }

describe('toDiskSpace (one statfs answer)', () => {
  it('free is bavail * bsize, total is blocks * bsize', () => {
    expect(toDiskSpace(fs4, 7)).toEqual({ free: 4 * GiB, total: 256 * GiB, at: 7 })
    expect(toDiskSpace({ bsize: 4096n, bavail: 10n, blocks: 20n }, 7)).toEqual({ free: 40960, total: 81920, at: 7 })
  })
  it('is null for anything that is not a real measure', () => {
    expect(toDiskSpace(null, 7)).toBeNull()
    expect(toDiskSpace({ bsize: 4096, bavail: 1, blocks: 0 }, 7)).toBeNull()
    expect(toDiskSpace({ bsize: 4096, bavail: 3, blocks: 2 }, 7)).toBeNull()
    expect(toDiskSpace({ bsize: 4096, bavail: -1, blocks: 2 }, 7)).toBeNull()
    expect(toDiskSpace({ bsize: NaN, bavail: 1, blocks: 2 }, 7)).toBeNull()
    expect(toDiskSpace(fs4, NaN)).toBeNull()
  })
})

describe('createDiskSpace (the cached measure)', () => {
  function rig(answer: () => Promise<StatfsLike>) {
    let t = 1_000
    const paths: string[] = []
    const get = createDiskSpace({ path: 'C:/u/data', now: () => t, statfs: (p) => { paths.push(p); return answer() } })
    return { get, paths, advance: (ms: number) => { t += ms } }
  }
  it('measures the userData volume once per minute, and shares a measure in flight; `at` is when statfs answered, repeated by a cached answer', async () => {
    const r = rig(async () => fs4)
    const [a, b] = await Promise.all([r.get(), r.get()])
    expect(a).toEqual({ free: 4 * GiB, total: 256 * GiB, at: 1_000 })
    expect(b).toEqual(a)
    expect(r.paths).toEqual(['C:/u/data'])
    r.advance(DISK_SPACE_TTL_MS - 1)
    expect((await r.get())!.at).toBe(1_000)
    expect(r.paths.length).toBe(1)
    r.advance(1)
    expect((await r.get())!.at).toBe(1_000 + DISK_SPACE_TTL_MS)
    expect(r.paths.length).toBe(2)
  })
  it('answers null on any error (rejected, thrown at once, nonsense) and never rejects', async () => {
    await expect(rig(async () => { throw new Error('EPERM') }).get()).resolves.toBeNull()
    await expect(rig(() => { throw new Error('sync') }).get()).resolves.toBeNull()
    await expect(rig(async () => ({ bsize: 1, bavail: 5, blocks: 1 })).get()).resolves.toBeNull()
  })
  it('a failed measure is retried after the minute (a sync throw never pins the cache)', async () => {
    let fail = true
    const r = rig(() => { if (fail) throw new Error('x'); return Promise.resolve(fs4) })
    expect(await r.get()).toBeNull()
    fail = false
    r.advance(DISK_SPACE_TTL_MS)
    expect(await r.get()).toEqual({ free: 4 * GiB, total: 256 * GiB, at: 1_000 + DISK_SPACE_TTL_MS })
  })
  it('runs the real statfs on this machine', async () => {
    const d = await createDiskSpace({ path: process.cwd() })()
    expect(d).not.toBeNull()
    expect(d!.free).toBeGreaterThan(0)
    expect(d!.total).toBeGreaterThanOrEqual(d!.free)
  })
})

describe('the bridge: getDiskSpace', () => {
  function handlers(getDiskSpace?: () => Promise<unknown>) {
    const h = new Map<string, (e: never) => unknown>()
    const ipc: IpcMainLike = { handle: (c, l) => void h.set(c, l as never), on: (c, l) => void h.set(c, l as never) }
    registerBridgeHandlers(ipc, { origin: O, getInfo: () => ({ appVersion: '1', platform: 'win32' }), onAckBeforeQuit: () => {}, getDiskSpace: getDiskSpace as never })
    return h.get(CHANNELS.getDiskSpace)!
  }
  const top = { senderFrame: { url: `${O}/charts`, parent: null } }
  const sub = { senderFrame: { url: `${O}/`, parent: {} } }
  it('answers only the trusted top frame; a failing measure is null', async () => {
    expect(await handlers(async () => ({ free: 1, total: 2, at: 3 }))(top as never)).toEqual({ free: 1, total: 2, at: 3 })
    await expect(Promise.resolve().then(() => handlers(async () => ({ free: 1, total: 2, at: 3 }))(sub as never))).rejects.toThrow()
    expect(await handlers(async () => { throw new Error('x') })(top as never)).toBeNull()
    expect(await handlers()(top as never)).toBeNull()
  })
  it('the preload passes only { free, total, at } and turns a failure into null', async () => {
    const ipc: IpcRendererLike = { invoke: async () => ({ free: 4 * GiB, total: 256 * GiB, at: 5, path: 'C:/Users/x' }), send: () => {}, on: () => {}, removeListener: () => {} }
    const b = buildBridge(ipc, O, O)!
    expect(hasDesktopFeature('disk-space', b)).toBe(true)
    expect(await b.getDiskSpace()).toEqual({ free: 4 * GiB, total: 256 * GiB, at: 5 })
    ipc.invoke = async () => { throw new Error('no handler') }
    expect(await b.getDiskSpace()).toBeNull()
    for (const bad of [null, 'x', { free: '1', total: 2, at: 1 }, { free: 3, total: 2, at: 1 }, { free: -1, total: 2, at: 1 }, { free: 1, total: Infinity, at: 1 }, { free: 1, total: 2 }, { free: 1, total: 2, at: NaN }, { free: 1, total: 2, at: '1' }]) expect(toDiskSpacePage(bad)).toBeNull()
  })
})
