// 0.1.22 phone parity: the taskbar badge, alert notifications through the shell, opened paths (Jump List, a clicked
// notification), the app's user-agent marker, and the hidden relaunch after an install residency started.
import { describe, expect, it, vi } from 'vitest'
import { createAlertNotifier, SHOWN_TAGS_KEPT } from '../src/main/alert-notifier'
import { badgeBitmap, badgeDescription, badgeLabel, BADGE_SIZE } from '../src/main/badge'
import { leaveHiddenMarker, MARKER_TTL_MS, takeHiddenMarker } from '../src/main/hidden-relaunch'
import { JUMP_TASKS, userTasks } from '../src/main/jump-list'
import { withAppMarker } from '../src/main/user-agent'
import { registerBridgeHandlers } from '../src/main/bridge/handlers'
import { trayResidencyEnabled } from '../src/main/config'
import { createAppUpdateHub } from '../src/main/app-update'
import { buildBridge, type IpcRendererLike } from '../src/preload/bridge'
import { openPathFromArgv, toAppPath } from '../src/shared/app-path'
import { CHANNELS } from '../src/shared/contract'
import { toAlertNotification, toBadgeCount } from '../src/shared/notify-shape'

const O = 'https://uctintelligence.com'

describe('app paths (a notification target, a Jump List task)', () => {
  it('keeps a same-origin app path, query included', () => {
    for (const p of ['/charts', '/today?qa=search', '/charts?sym=NVDA&tf=D&alert=12', '/research/BRK.B']) expect(toAppPath(p)).toBe(p)
  })
  it('refuses anything that could leave the app or reach the server', () => {
    for (const p of ['', 'charts', '//evil.example/x', '/\\evil.example', 'https://evil.example/', '/a\\b', '/a\nb', '/api/alerts', '/API/x', '/api', '/api?x=1', 'x'.repeat(2), `/${'a'.repeat(600)}`, 7, null, undefined, { path: '/x' }])
      expect(toAppPath(p as never)).toBeNull()
  })
  it('reads the Jump List switch from argv', () => {
    expect(openPathFromArgv(['C:\\UCT.exe', '--uct-open=/today?qa=alerts'])).toBe('/today?qa=alerts')
    expect(openPathFromArgv(['C:\\UCT.exe', '--uct-open=//evil.example'])).toBeNull()
    expect(openPathFromArgv(['C:\\UCT.exe', '--hidden'])).toBeNull()
  })
})

describe('the Jump List', () => {
  it('carries the phone apps\' quick actions and Morning Wire, each a valid app path', () => {
    expect(JUMP_TASKS.map((t) => t.title)).toEqual(['Search', 'Alerts', 'Today', 'Morning Wire', 'Charts'])
    for (const t of JUMP_TASKS) expect(toAppPath(t.path)).toBe(t.path)
    const tasks = userTasks('C:\\Program Files\\UCT\\UCT Intelligence.exe')
    expect(tasks).toHaveLength(5)
    for (const t of tasks) {
      expect(t.program).toBe('C:\\Program Files\\UCT\\UCT Intelligence.exe')
      expect(openPathFromArgv([t.arguments])).not.toBeNull()
    }
  })
})

describe('the badge', () => {
  it('labels 0 as nothing, 1-9 as the digit, more as 9+', () => {
    expect(badgeLabel(0)).toBe('')
    expect(badgeLabel(-3)).toBe('')
    expect(badgeLabel(Number.NaN)).toBe('')
    expect(badgeLabel(1)).toBe('1')
    expect(badgeLabel(9)).toBe('9')
    expect(badgeLabel(10)).toBe('9+')
    expect(badgeDescription(0)).toBe('')
    expect(badgeDescription(1)).toBe('1 unread alert')
    expect(badgeDescription(12)).toBe('12 unread alerts')
  })
  it('draws nothing for 0 and a red disc with white ink otherwise', () => {
    expect(badgeBitmap(0)).toBeNull()
    for (const n of [1, 7, 42]) {
      const b = badgeBitmap(n)!
      expect(b.width).toBe(BADGE_SIZE)
      expect(b.data.length).toBe(BADGE_SIZE * BADGE_SIZE * 4)
      const px = (x: number, y: number) => Array.from(b.data.slice((y * BADGE_SIZE + x) * 4, (y * BADGE_SIZE + x) * 4 + 4))
      expect(px(0, 0)[3]).toBe(0) // a corner is outside the disc
      expect(px(BADGE_SIZE / 2, 2)).toEqual([0x4d, 0x48, 0xe5, 255]) // red near the top edge, inside
      let white = 0
      for (let i = 0; i < b.data.length; i += 4) if (b.data[i] === 255 && b.data[i + 1] === 255 && b.data[i + 2] === 255 && b.data[i + 3] === 255) white++
      expect(white).toBeGreaterThan(20)
    }
  })
  it('draws each count differently (the number is really drawn)', () => {
    const key = (n: number) => Buffer.from(badgeBitmap(n)!.data).toString('base64')
    const keys = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(key))
    expect(keys.size).toBe(10)
    expect(key(10)).toBe(key(99)) // every count above nine is the same '9+'
  })
})

describe('the alert notifier', () => {
  it('shows each tag once, whichever tab asks first, and a click opens its path', () => {
    const shown: { title: string; click: () => void }[] = []
    const open = vi.fn()
    const n = createAlertNotifier({ show: (x, click) => void shown.push({ title: x.title, click }), open })
    expect(n.notify({ title: 'NVDA crossed 140', body: 'b', path: '/charts?sym=NVDA', tag: 'uct-alert-1' })).toBe(true)
    expect(n.notify({ title: 'NVDA crossed 140', body: 'b', path: '/charts?sym=NVDA', tag: 'uct-alert-1' })).toBe(false)
    expect(shown).toHaveLength(1)
    shown[0].click()
    expect(open).toHaveBeenCalledWith('/charts?sym=NVDA')
  })
  it('an untagged alert always shows, and no path only brings the app forward', () => {
    const open = vi.fn()
    let click = () => {}
    const n = createAlertNotifier({ show: (_x, c) => { click = c }, open })
    expect(n.notify({ title: 't', body: '', path: null, tag: null })).toBe(true)
    expect(n.notify({ title: 't', body: '', path: null, tag: null })).toBe(true)
    click()
    expect(open).toHaveBeenCalledWith(null)
  })
  it('remembers a bounded number of tags (a resident app never grows)', () => {
    const n = createAlertNotifier({ show: () => {}, open: () => {} })
    for (let i = 0; i < SHOWN_TAGS_KEPT + 50; i++) n.notify({ title: 't', body: '', path: null, tag: `uct-alert-${i}` })
    expect(n.remembered()).toBe(SHOWN_TAGS_KEPT)
    expect(n.notify({ title: 't', body: '', path: null, tag: 'uct-alert-0' })).toBe(true) // the oldest was forgotten
    expect(n.notify({ title: 't', body: '', path: null, tag: `uct-alert-${SHOWN_TAGS_KEPT + 49}` })).toBe(false)
  })
})

describe('what crosses the bridge', () => {
  it('a badge count is a bounded whole number', () => {
    expect(toBadgeCount(3)).toBe(3)
    expect(toBadgeCount(3.7)).toBe(3)
    expect(toBadgeCount(-1)).toBe(0)
    expect(toBadgeCount(1e9)).toBe(9999)
    for (const bad of ['3', null, undefined, Number.NaN, Infinity]) expect(toBadgeCount(bad)).toBeNull()
  })
  it('a notification is bounded strings; a bad path becomes null, a bad tag null', () => {
    expect(toAlertNotification({ title: 'T', body: 'B', path: '/alerts', tag: 'uct-alert-9' })).toEqual({ title: 'T', body: 'B', path: '/alerts', tag: 'uct-alert-9' })
    expect(toAlertNotification({ title: 'T', path: 'https://evil.example', tag: '<script>' })).toEqual({ title: 'T', body: '', path: null, tag: null })
    expect(toAlertNotification({ title: 'x'.repeat(900), body: 'y'.repeat(900) })!.title).toHaveLength(200)
    for (const bad of [null, 'T', { body: 'B' }, { title: '   ' }, { title: 5 }]) expect(toAlertNotification(bad)).toBeNull()
  })
})

function fakeIpc() {
  const listeners = new Map<string, Set<(e: unknown, ...a: unknown[]) => void>>()
  const sent: unknown[][] = []
  const invoked: unknown[][] = []
  const ipc: IpcRendererLike = {
    invoke: async (c, ...a) => {
      invoked.push([c, ...a])
      return true
    },
    send: (c, ...a) => void sent.push([c, ...a]),
    on: (c, l) => void (listeners.get(c) ?? listeners.set(c, new Set()).get(c)!).add(l),
    removeListener: (c, l) => void listeners.get(c)?.delete(l),
  }
  const emit = (c: string, ...a: unknown[]) => [...(listeners.get(c) ?? [])].forEach((l) => l({}, ...a))
  return { ipc, sent, invoked, emit }
}

describe('the page bridge (preload)', () => {
  it('setBadge and showNotification send only checked values', async () => {
    const { ipc, sent, invoked } = fakeIpc()
    const b = buildBridge(ipc, O, O)!
    b.setBadge(4)
    b.setBadge('4' as never)
    expect(sent).toEqual([[CHANNELS.setBadge, 4]])
    expect(await b.showNotification({ title: 'T', body: 'B', path: '/alerts', tag: 'uct-alert-1' })).toBe(true)
    expect(await b.showNotification({ title: '' } as never)).toBe(false)
    expect(invoked).toEqual([[CHANNELS.showNotification, { title: 'T', body: 'B', path: '/alerts', tag: 'uct-alert-1' }]])
  })
  it('an opened path goes to the page\'s listeners, or loads the page while nothing listens', () => {
    const { ipc, emit } = fakeIpc()
    const load = vi.fn()
    const b = buildBridge(ipc, O, O, load)!
    emit(CHANNELS.openPath, '/today?qa=alerts')
    expect(load).toHaveBeenCalledWith('/today?qa=alerts') // the router is not listening yet
    const got: unknown[] = []
    const off = b.onOpenPath((e) => got.push(e))
    emit(CHANNELS.openPath, '/charts?sym=NVDA')
    emit(CHANNELS.openPath, '//evil.example') // never crosses
    expect(got).toEqual([{ path: '/charts?sym=NVDA' }])
    expect(load).toHaveBeenCalledTimes(1)
    off()
    emit(CHANNELS.openPath, '/alerts')
    expect(load).toHaveBeenLastCalledWith('/alerts')
    expect(got).toHaveLength(1)
  })
})

describe('the main-process handlers', () => {
  function harness(deps: Partial<Parameters<typeof registerBridgeHandlers>[1]>) {
    const on = new Map<string, (e: unknown, ...a: unknown[]) => unknown>()
    const ipcMain = { handle: (c: string, l: (e: never, ...a: unknown[]) => unknown) => void on.set(c, l as never), on: (c: string, l: (e: never, ...a: unknown[]) => void) => void on.set(c, l as never) }
    registerBridgeHandlers(ipcMain, { origin: O, getInfo: () => ({ appVersion: '0.1.22', platform: 'win32' }), onAckBeforeQuit: () => {}, ...deps })
    const trusted = { senderFrame: { url: `${O}/charts`, parent: null }, sender: { id: 7 } }
    const foreign = { senderFrame: { url: 'https://evil.example/', parent: null }, sender: { id: 8 } }
    return { call: (c: string, e: unknown, ...a: unknown[]) => on.get(c)!(e, ...a), trusted, foreign }
  }
  it('the badge is set only by the site, with a checked count', () => {
    const setBadge = vi.fn()
    const h = harness({ setBadge })
    h.call(CHANNELS.setBadge, h.foreign, 3)
    h.call(CHANNELS.setBadge, h.trusted, 'x')
    h.call(CHANNELS.setBadge, h.trusted, 3)
    expect(setBadge.mock.calls).toEqual([[3]])
  })
  it('a notification is shown only for the site, re-checked here', () => {
    const showNotification = vi.fn(() => true)
    const h = harness({ showNotification })
    expect(() => h.call(CHANNELS.showNotification, h.foreign, { title: 'T' })).toThrow()
    expect(h.call(CHANNELS.showNotification, h.trusted, { title: 'T', path: '//evil' })).toBe(true)
    expect(showNotification).toHaveBeenCalledWith({ title: 'T', body: '', path: null, tag: null }, 7)
    expect(h.call(CHANNELS.showNotification, h.trusted, 'T')).toBe(false)
  })
})

describe('the user-agent marker', () => {
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) uct-desktop/0.1.22 Chrome/134.0.0.0 Electron/35.1.0 Safari/537.36'
  it('appends UCTApp/desktop/<version> once, the website\'s marker', () => {
    const once = withAppMarker(UA, '0.1.22')
    expect(once.endsWith(' UCTApp/desktop/0.1.22')).toBe(true)
    expect(/\bUCTApp\/(ios|android|desktop)\/(\d{1,4}\.\d{1,4}\.\d{1,4})\b/.exec(once)?.slice(1)).toEqual(['desktop', '0.1.22'])
    expect(withAppMarker(once, '0.1.23')).toBe(`${UA} UCTApp/desktop/0.1.23`) // replaced, never doubled
    expect(withAppMarker(UA, 'dev')).toBe(`${UA} UCTApp/desktop/0.0.0`)
  })
})

describe('the hidden relaunch after an install residency started', () => {
  function memFs() {
    const files = new Map<string, string>()
    return {
      files,
      readFile: (p: string) => {
        if (!files.has(p)) throw new Error('ENOENT')
        return files.get(p)!
      },
      writeFile: (p: string, d: string) => void files.set(p, d),
      rm: (p: string) => void files.delete(p),
    }
  }
  it('comes back hidden once, only from a fresh marker', () => {
    const fs = memFs()
    expect(takeHiddenMarker(fs, 'm', 1000)).toBe(false)
    leaveHiddenMarker(fs, 'm', 1000)
    expect(takeHiddenMarker(fs, 'm', 1000 + 60_000)).toBe(true)
    expect(takeHiddenMarker(fs, 'm', 1000 + 60_000)).toBe(false) // used up
    leaveHiddenMarker(fs, 'm', 1000)
    expect(takeHiddenMarker(fs, 'm', 1000 + MARKER_TTL_MS)).toBe(false) // a failed install, a launch next morning
    expect(fs.files.size).toBe(0)
  })
})

describe('tray residency', () => {
  it('is on unless UCT_DESKTOP_TRAY=0', () => {
    expect(trayResidencyEnabled({})).toBe(true)
    expect(trayResidencyEnabled({ UCT_DESKTOP_TRAY: '1' })).toBe(true)
    expect(trayResidencyEnabled({ UCT_DESKTOP_TRAY: '0' })).toBe(false)
  })
})

describe('an install residency started and a page with unsaved text cancelled', () => {
  it('cancelRestart: no run-after install on the next ordinary quit', () => {
    const hub = createAppUpdateHub({ broadcast: () => {}, report: () => {} })
    hub.onState({ kind: 'downloaded', version: '0.1.23' })
    expect(hub.requestRestart()).toBe(true)
    expect(hub.restartRequested()).toBe(true)
    hub.cancelRestart()
    expect(hub.restartRequested()).toBe(false)
    expect(hub.get()).toEqual({ version: '0.1.23' }) // still waiting: it installs on a later quit
  })
})
