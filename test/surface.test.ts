import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildBarBridge, buildBridge, buildShellBridge, type IpcRendererLike } from '../src/preload/bridge'
import { BRIDGE_VERSION, CAPABILITIES, CHANNELS, hasDesktopFeature } from '../src/shared/contract'

const O = 'https://uctintelligence.com'
const spec = JSON.parse(readFileSync(new URL('../contract/bridge.json', import.meta.url), 'utf8')) as {
  bridgeVersion: number
  properties: string[]
  methods: string[]
  capabilities: string[]
}

function fakeIpc() {
  const listeners = new Map<string, Set<(e: unknown, ...a: unknown[]) => void>>()
  const sent: string[] = []
  const ipc: IpcRendererLike = {
    invoke: async () => ({ appVersion: '1', platform: 'win32' }),
    send: (c) => void sent.push(c),
    on: (c, l) => void (listeners.get(c) ?? listeners.set(c, new Set()).get(c)!).add(l),
    removeListener: (c, l) => void listeners.get(c)?.delete(l),
  }
  return { ipc, listeners, sent }
}

describe('exposed surface', () => {
  it('matches contract/bridge.json exactly', () => {
    const b = buildBridge(fakeIpc().ipc, O, O)!
    expect(Object.keys(b).sort()).toEqual([...spec.properties, ...spec.methods].sort())
    expect(b.bridgeVersion).toBe(spec.bridgeVersion)
    expect(b.bridgeVersion).toBe(BRIDGE_VERSION)
    expect([...b.capabilities].sort()).toEqual([...spec.capabilities].sort())
    expect([...CAPABILITIES].sort()).toEqual([...spec.capabilities].sort())
    for (const m of spec.methods) expect(typeof (b as unknown as Record<string, unknown>)[m]).toBe('function')
  })
  it('exposes nothing off the app origin', () => {
    expect(buildBridge(fakeIpc().ipc, 'https://evil.example', O)).toBeNull()
    expect(buildBridge(fakeIpc().ipc, O, '')).toBeNull()
  })
  it('every on* unsubscribe removes its listener', () => {
    const { ipc, listeners } = fakeIpc()
    const b = buildBridge(ipc, O, O)!
    const calls: unknown[] = []
    const off1 = b.onWindowState((s) => calls.push(s))
    const off2 = b.onBeforeQuit(() => calls.push('q'))
    expect(listeners.get(CHANNELS.windowState)!.size).toBe(1)
    expect(listeners.get(CHANNELS.beforeQuit)!.size).toBe(1)
    ;[...listeners.get(CHANNELS.windowState)!][0]({}, 'maximized')
    expect(calls).toEqual(['maximized'])
    off1()
    off2()
    expect(listeners.get(CHANNELS.windowState)!.size).toBe(0)
    expect(listeners.get(CHANNELS.beforeQuit)!.size).toBe(0)
  })
  it('ackBeforeQuit sends on its channel', () => {
    const { ipc, sent } = fakeIpc()
    buildBridge(ipc, O, O)!.ackBeforeQuit()
    expect(sent).toEqual([CHANNELS.ackBeforeQuit])
  })
})

describe('the shell pages bridge', () => {
  it('exposes only retry and openPage, and only on the app-shell origin', () => {
    const { ipc, sent } = fakeIpc()
    expect(buildShellBridge(ipc, O)).toBeNull()
    const s = buildShellBridge(ipc, 'app-shell://shell')!
    expect(Object.keys(s)).toEqual(['retry', 'openPage'])
    s.retry()
    expect(sent).toEqual([CHANNELS.retry])
  })
  it('openPage sends only a short lowercase key, never a URL', () => {
    const { ipc, sent } = fakeIpc()
    const s = buildShellBridge(ipc, 'app-shell://shell')!
    for (const bad of ['https://evil.example', '/charts', 'Charts', '', 'a'.repeat(21), 7, null]) s.openPage(bad as never)
    expect(sent).toEqual([])
    s.openPage('charts')
    expect(sent).toEqual([CHANNELS.newTabOpen])
  })
})

describe('the title bar bridge', () => {
  it('exposes only navigation and tab actions, and only on the app-shell origin', () => {
    const { ipc, sent } = fakeIpc()
    expect(buildBarBridge(ipc, O)).toBeNull()
    const b = buildBarBridge(ipc, 'app-shell://shell')!
    expect(Object.keys(b)).toEqual(['back', 'forward', 'newTab', 'selectTab', 'closeTab', 'moveTab', 'tabMenu', 'renameStart', 'renameTab'])
    expect(b.back.length).toBe(0)
    b.back()
    b.forward()
    b.newTab()
    expect(sent).toEqual([CHANNELS.barBack, CHANNELS.barForward, CHANNELS.barNewTab])
  })
  it('a tab action carries only a positive integer id', () => {
    const { ipc, sent } = fakeIpc()
    const b = buildBarBridge(ipc, 'app-shell://shell')!
    for (const bad of ['1', 0, -2, 1.5, NaN, null, { id: 1 }]) {
      b.selectTab(bad as never)
      b.closeTab(bad as never)
    }
    expect(sent).toEqual([])
    b.selectTab(2)
    b.closeTab(3)
    expect(sent).toEqual([CHANNELS.barSelectTab, CHANNELS.barCloseTab])
  })
  it('a dragged tab carries only its id and a small whole-number place', () => {
    const { ipc, sent } = fakeIpc()
    const b = buildBarBridge(ipc, 'app-shell://shell')!
    for (const [id, at] of [[0, 1], [2, -1], [2, 1.5], [2, NaN], [2, '1'], [2, 64], ['2', 0]]) b.moveTab(id as never, at as never)
    expect(sent).toEqual([])
    b.moveTab(2, 0)
    expect(sent).toEqual([CHANNELS.barMoveTab])
  })
  it('a right-click carries only the tab id, and a rename only an id and a string', () => {
    const { ipc, sent } = fakeIpc()
    const b = buildBarBridge(ipc, 'app-shell://shell')!
    for (const bad of ['1', 0, -2, 1.5, null]) {
      b.tabMenu(bad as never, 10)
      b.renameTab(bad as never, 'x')
      b.renameStart(bad as never)
    }
    for (const bad of [null, 7, { name: 'x' }, undefined]) b.renameTab(2, bad as never)
    expect(sent).toEqual([])
    for (const bad of [NaN, Infinity, '4', undefined]) b.tabMenu(2, bad as never)
    expect(sent).toEqual([])
    b.tabMenu(2, 10.4)
    b.renameTab(2, 'Watch')
    expect(sent).toEqual([CHANNELS.barTabMenu, CHANNELS.barRenameTab])
  })
})

describe('hasDesktopFeature', () => {
  it('is false and never throws when the bridge is absent or incomplete', () => {
    expect(hasDesktopFeature('before-quit', undefined)).toBe(false)
    expect(hasDesktopFeature('before-quit', null)).toBe(false)
    expect(hasDesktopFeature('before-quit', {})).toBe(false)
    expect(hasDesktopFeature('before-quit', { capabilities: 'x' })).toBe(false)
    expect(hasDesktopFeature('before-quit', { capabilities: ['before-quit'], onBeforeQuit: () => 0 })).toBe(false)
    expect(hasDesktopFeature('unknown', { capabilities: ['unknown'] })).toBe(false)
  })
  it('is true for a complete bridge', () => {
    const b = buildBridge(fakeIpc().ipc, O, O)!
    expect(hasDesktopFeature('before-quit', b)).toBe(true)
    expect(hasDesktopFeature('window-state', b)).toBe(true)
    expect(hasDesktopFeature('nope', b)).toBe(false)
  })
  it('reads globalThis.uctDesktop by default', () => {
    expect(hasDesktopFeature('window-state')).toBe(false)
  })
})

describe('reportEvent in the preload', () => {
  it('sends only a listed name, and nothing else crosses', () => {
    const { ipc, sent } = fakeIpc()
    const b = buildBridge(ipc, O, O)!
    b.reportEvent('signed_in')
    b.reportEvent('desk_restored')
    ;(b.reportEvent as (n: unknown) => void)('first_signin')
    ;(b.reportEvent as (n: unknown) => void)(42)
    ;(b.reportEvent as (n: unknown) => void)('signed_in ')
    expect(sent).toEqual([CHANNELS.reportEvent, CHANNELS.reportEvent])
    expect(hasDesktopFeature('site-events', b)).toBe(true)
  })
})

describe('app-update in the preload', () => {
  it('passes the shell update through toAppUpdate, sends restart with no arguments, and unsubscribes', async () => {
    const { ipc, sent, listeners } = fakeIpc()
    ipc.invoke = async () => ({ version: '0.1.7', file: 'C:/secret/path.exe' })
    const b = buildBridge(ipc, O, O)!
    expect(await b.getAppUpdate()).toEqual({ version: '0.1.7' })
    const got: unknown[] = []
    const off = b.onAppUpdate((u) => got.push(u))
    for (const l of listeners.get(CHANNELS.appUpdate)!) { l({}, { version: '0.1.8' }); l({}, null); l({}, { version: 'x' }) }
    expect(got).toEqual([{ version: '0.1.8' }, null, null])
    off()
    expect(listeners.get(CHANNELS.appUpdate)!.size).toBe(0)
    b.restartToUpdate()
    expect(sent).toEqual([CHANNELS.restartToUpdate])
    expect(hasDesktopFeature('app-update', b)).toBe(true)
  })
  it('a failed ask reads as no update', async () => {
    const { ipc } = fakeIpc()
    ipc.invoke = async () => { throw new Error('no handler') }
    expect(await buildBridge(ipc, O, O)!.getAppUpdate()).toBeNull()
  })
})
