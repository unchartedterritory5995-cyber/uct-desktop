import { BRIDGE_VERSION, CAPABILITIES, CHANNELS, SITE_EVENTS, type AppUpdate, type DeskVisibility, type DesktopInfo, type DiskSpace, type LakePiece, type OpenPath, type UctDesktop, type Unsubscribe, type WindowState } from '../shared/contract'
import { toAppPath } from '../shared/app-path'
import { toRecentSymbols } from '../shared/deep-links'
import { toAlertNotification, toBadgeCount } from '../shared/notify-shape'
import { toLakeAsk, toLakeEnc } from '../shared/lake-ask'
import { pageKeyAction, type KeyPress } from '../shared/page-keys'

export interface IpcRendererLike {
  invoke(channel: string, ...args: unknown[]): Promise<unknown>
  send(channel: string, ...args: unknown[]): void
  on(channel: string, listener: (event: unknown, ...args: unknown[]) => void): unknown
  removeListener(channel: string, listener: (event: unknown, ...args: unknown[]) => void): unknown
}

function subscribe(ipc: IpcRendererLike, channel: string, cb: (...args: unknown[]) => void): Unsubscribe {
  const listener = (_event: unknown, ...args: unknown[]): void => cb(...args)
  ipc.on(channel, listener)
  return () => {
    ipc.removeListener(channel, listener)
  }
}

/** Only `{ version: string }` or null reaches the page, whatever the main process sent. */
export function toAppUpdate(u: unknown): AppUpdate {
  const v = u && typeof u === 'object' ? (u as { version?: unknown }).version : undefined
  return typeof v === 'string' && /^\d+\.\d+\.\d+$/.test(v) ? { version: v } : null
}

/** Only `{ free, total, at }` (two finite byte counts, free <= total, and the measure's finite time) or null reaches the page. */
export function toDiskSpacePage(d: unknown): DiskSpace {
  if (!d || typeof d !== 'object') return null
  const { free, total, at } = d as { free?: unknown; total?: unknown; at?: unknown }
  if (typeof free !== 'number' || typeof total !== 'number' || typeof at !== 'number' || !Number.isFinite(free) || !Number.isFinite(total) || !Number.isFinite(at)) return null
  return free >= 0 && total > 0 && free <= total ? { free, total, at } : null
}

/** Only `{ header: string, body: ArrayBuffer }` (a piece's header JSON and its inflated columns) or null reaches the page. */
export function toLakePiecePage(p: unknown): LakePiece | null {
  if (!p || typeof p !== 'object') return null
  const { header, body } = p as { header?: unknown; body?: unknown }
  return typeof header === 'string' && body instanceof ArrayBuffer ? { header, body } : null
}

/** The shell pages' tiny bridge, only on the app-shell origin: the error page's `retry`, and the new-tab
 * page's `openPage(key)` (a short key from the shell's own list; the main process maps it to a path and
 * checks the sender is the new-tab page). Neither accepts a URL. */
export function buildShellBridge(ipc: IpcRendererLike, locationOrigin: string): { retry(): void; openPage(key: string): void } | null {
  if (locationOrigin !== 'app-shell://shell') return null
  return {
    retry: () => ipc.send(CHANNELS.retry),
    openPage: (key) => {
      if (typeof key === 'string' && /^[a-z]{1,20}$/.test(key)) ipc.send(CHANNELS.newTabOpen, key)
    },
  }
}

export interface BarBridge {
  back(): void
  forward(): void
  newTab(): void
  selectTab(id: number): void
  closeTab(id: number): void
  /** A tab dragged to `index` (0-based) in the strip. */
  moveTab(id: number, index: number): void
  /** A tab right-clicked, `x` px from the window's left: the app shows its menu there. */
  tabMenu(id: number, x: number): void
  /** A tab double-clicked: the app gives the bar the keyboard and starts its rename. */
  renameStart(id: number): void
  /** The name typed for a tab; '' gives the page's own name back. */
  renameTab(id: number, name: string): void
}

const tabId = (id: unknown): id is number => typeof id === 'number' && Number.isInteger(id) && id > 0

/** The title bar page's own bridge, only on the app-shell origin: navigation and tabs, by tab id only. */
export function buildBarBridge(ipc: IpcRendererLike, locationOrigin: string): BarBridge | null {
  if (locationOrigin !== 'app-shell://shell') return null
  return {
    back: () => ipc.send(CHANNELS.barBack),
    forward: () => ipc.send(CHANNELS.barForward),
    newTab: () => ipc.send(CHANNELS.barNewTab),
    selectTab: (id) => {
      if (tabId(id)) ipc.send(CHANNELS.barSelectTab, id)
    },
    closeTab: (id) => {
      if (tabId(id)) ipc.send(CHANNELS.barCloseTab, id)
    },
    moveTab: (id, index) => {
      if (tabId(id) && Number.isInteger(index) && index >= 0 && index < 64) ipc.send(CHANNELS.barMoveTab, id, index)
    },
    tabMenu: (id, x) => {
      if (tabId(id) && Number.isFinite(x)) ipc.send(CHANNELS.barTabMenu, id, Math.round(x))
    },
    renameStart: (id) => {
      if (tabId(id)) ipc.send(CHANNELS.barRenameStart, id)
    },
    renameTab: (id, name) => {
      if (tabId(id) && typeof name === 'string') ipc.send(CHANNELS.barRenameTab, id, name.slice(0, 200))
    },
  }
}

export interface FindBridge {
  /** The text in the find box: `next` false while typing, true for Enter / F3 / an arrow; `forward` false = previous. */
  query(text: string, forward: boolean, next: boolean): void
  /** Esc or the X. */
  close(): void
}

/** The find bar page's bridge (Lane D3), only on the app-shell origin: its text and its close, nothing else. */
export function buildFindBridge(ipc: IpcRendererLike, locationOrigin: string): FindBridge | null {
  if (locationOrigin !== 'app-shell://shell') return null
  return {
    query: (text, forward, next) => {
      if (typeof text === 'string') ipc.send(CHANNELS.findQuery, text.slice(0, 500), forward !== false, next === true)
    },
    close: () => ipc.send(CHANNELS.findClose),
  }
}

export interface KeyTarget {
  addEventListener(type: 'keydown', listener: (e: KeyboardEventLike) => void): void
}
export interface KeyboardEventLike extends KeyPress {
  readonly defaultPrevented: boolean
}

/**
 * Ctrl+F in a website page opens the app's find bar, but only if the PAGE left the key alone (Lane D3): this listener
 * is on window (bubble), and it looks again after every page listener ran, so a page with its own Find (the Notebook's
 * note editor calls preventDefault) keeps it. `later` is setTimeout in the preload.
 */
export function installFindKey(target: KeyTarget, send: () => void, later: (fn: () => void) => void): void {
  target.addEventListener('keydown', (e) => {
    if (pageKeyAction(e) !== 'find') return
    later(() => {
      if (!e.defaultPrevented) send()
    })
  })
}

export interface MenuBridge {
  /** The action picked in the tab menu, or '' when it was dismissed. */
  pick(action: string): void
}

/** The tab menu page's bridge, only on the app-shell origin. */
export function buildMenuBridge(ipc: IpcRendererLike, locationOrigin: string): MenuBridge | null {
  if (locationOrigin !== 'app-shell://shell') return null
  return {
    pick: (action) => {
      if (typeof action === 'string') ipc.send(CHANNELS.menuPick, action.slice(0, 40))
    },
  }
}

/**
 * Null unless the page is on the app origin: the preload exposes nothing anywhere else. `load(path)` is how the page is
 * sent to a path the shell asked it to open while the page has no onOpenPath listener (it has not loaded its router yet,
 * or it is an older site): a plain same-origin navigation.
 */
export function buildBridge(ipc: IpcRendererLike, locationOrigin: string, appOrigin: string, load?: (path: string) => void): UctDesktop | null {
  if (!appOrigin || locationOrigin !== appOrigin) return null
  const openPathListeners = new Set<(e: OpenPath) => void>()
  ipc.on(CHANNELS.openPath, (_event, raw) => {
    const path = toAppPath(raw)
    if (!path) return
    if (openPathListeners.size === 0) {
      load?.(path)
      return
    }
    for (const l of [...openPathListeners]) {
      try {
        l({ path })
      } catch {
        /* one listener never stops the rest */
      }
    }
  })
  return {
    bridgeVersion: BRIDGE_VERSION,
    capabilities: [...CAPABILITIES],
    getInfo: () => ipc.invoke(CHANNELS.getInfo) as Promise<DesktopInfo>,
    onWindowState: (cb) => subscribe(ipc, CHANNELS.windowState, (s) => cb(s as WindowState)),
    onDeskVisibility: (cb) => subscribe(ipc, CHANNELS.deskVisibility, (s) => cb(s as DeskVisibility)),
    onBeforeQuit: (cb) => subscribe(ipc, CHANNELS.beforeQuit, () => cb()),
    ackBeforeQuit: () => ipc.send(CHANNELS.ackBeforeQuit),
    // Only a name from SITE_EVENTS crosses; anything else (including a non-string) is dropped here.
    reportEvent: (name) => {
      if (typeof name === 'string' && (SITE_EVENTS as readonly string[]).includes(name)) ipc.send(CHANNELS.reportEvent, name)
    },
    getAppUpdate: () => ipc.invoke(CHANNELS.getAppUpdate).then(toAppUpdate, () => null),
    onAppUpdate: (cb) => subscribe(ipc, CHANNELS.appUpdate, (u) => cb(toAppUpdate(u))),
    restartToUpdate: () => ipc.send(CHANNELS.restartToUpdate),
    getDiskSpace: () => ipc.invoke(CHANNELS.getDiskSpace).then(toDiskSpacePage, () => null),
    // only a well-formed ask crosses (the main process checks it again)
    getLakePiece: (ask) => {
      const a = toLakeAsk(ask)
      return a ? ipc.invoke(CHANNELS.getLakePiece, a).then(toLakePiecePage, () => null) : Promise.resolve(null)
    },
    getLakeIndex: (enc) => {
      const e = toLakeEnc(enc)
      return e ? ipc.invoke(CHANNELS.getLakeIndex, e).then((t) => (typeof t === 'string' && t ? t : null), () => null) : Promise.resolve(null)
    },
    setBadge: (count) => {
      const n = toBadgeCount(count)
      if (n !== null) ipc.send(CHANNELS.setBadge, n)
    },
    showNotification: (n) => {
      const a = toAlertNotification(n)
      return a ? ipc.invoke(CHANNELS.showNotification, a).then((r) => r === true, () => false) : Promise.resolve(false)
    },
    // only tickers cross (the main process checks them again)
    setRecentSymbols: (symbols) => {
      const list = toRecentSymbols(symbols)
      if (list) ipc.send(CHANNELS.setRecentSymbols, list)
    },
    onOpenPath: (cb) => {
      const l = (e: OpenPath) => cb(e)
      openPathListeners.add(l)
      return () => {
        openPathListeners.delete(l)
      }
    },
  }
}
