import { BRIDGE_VERSION, CAPABILITIES, CHANNELS, SITE_EVENTS, type AppUpdate, type DeskVisibility, type DesktopInfo, type DiskSpace, type UctDesktop, type Unsubscribe, type WindowState } from '../shared/contract'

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

/** The error page's own tiny bridge: just `retry`, and only on the app-shell origin. */
export function buildShellBridge(ipc: IpcRendererLike, locationOrigin: string): { retry(): void } | null {
  if (locationOrigin !== 'app-shell://shell') return null
  return { retry: () => ipc.send(CHANNELS.retry) }
}

/** The title bar page's own bridge: just `back()`, no arguments, only on the app-shell origin. */
export function buildBarBridge(ipc: IpcRendererLike, locationOrigin: string): { back(): void } | null {
  if (locationOrigin !== 'app-shell://shell') return null
  return { back: () => ipc.send(CHANNELS.barBack) }
}

/** Null unless the page is on the app origin: the preload exposes nothing anywhere else. */
export function buildBridge(ipc: IpcRendererLike, locationOrigin: string, appOrigin: string): UctDesktop | null {
  if (!appOrigin || locationOrigin !== appOrigin) return null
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
  }
}
