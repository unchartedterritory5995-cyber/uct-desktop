// The one description of what the website may call. contract/bridge.json is the released surface;
// test/surface.test.ts keeps this file and that JSON in step. No method here accepts a URL.

export const BRIDGE_VERSION = 1
export const CAPABILITIES = ['window-state', 'before-quit', 'desk-visibility', 'site-events', 'app-update', 'disk-space', 'lake-mirror', 'lake-index', 'badge', 'alert-notify', 'quick-actions', 'notification-actions', 'recent-symbols'] as const

/** The only names the website may report (telemetry plan 5.1). Anything else is dropped, in the
 * preload AND in the main process. The shell turns them into enum-only telemetry events. */
export const SITE_EVENTS = ['signed_in', 'desk_restored'] as const
export type SiteEvent = (typeof SITE_EVENTS)[number]

export const CHANNELS = {
  getInfo: 'uct:get-info',
  windowState: 'uct:window-state',
  deskVisibility: 'uct:desk-visibility',
  beforeQuit: 'uct:before-quit',
  ackBeforeQuit: 'uct:ack-before-quit',
  reportEvent: 'uct:report-event',
  appUpdate: 'uct:app-update',
  getAppUpdate: 'uct:get-app-update',
  getDiskSpace: 'uct:get-disk-space',
  // DT1: one deep-history piece from the app's own copy of the lake (src/main/lake-mirror.ts), or null
  getLakePiece: 'uct:get-lake-piece',
  // DT1 step 3: one symbol's lake index document from the app's own copy (src/main/lake-index.ts), or null
  getLakeIndex: 'uct:get-lake-index',
  restartToUpdate: 'uct:restart-to-update',
  // 0.1.22 (phone parity): the taskbar badge, alert notifications, and a path the shell asks the page to open
  setBadge: 'uct:set-badge',
  showNotification: 'uct:show-notification',
  openPath: 'uct:open-path',
  // Lane DK: the page's recently viewed tickers, for the Jump List's "Recent tickers" ([] = forget them)
  setRecentSymbols: 'uct:set-recent-symbols',
  retry: 'uct:retry',
  barBack: 'uct:bar-back',
  // Title bar tabs (2026-12-13): only bar.html may send these, only the new-tab page may send newTabOpen.
  barForward: 'uct:bar-forward',
  barNewTab: 'uct:bar-new-tab',
  barSelectTab: 'uct:bar-select-tab',
  barCloseTab: 'uct:bar-close-tab',
  // A tab dragged to a new place in the strip (owner 12-14): its id and its new 0-based index.
  barMoveTab: 'uct:bar-move-tab',
  // A tab right-clicked (its id and where, in px from the window's left), and a tab renamed (its id and the typed name; '' gives the page's name back).
  barTabMenu: 'uct:bar-tab-menu',
  barRenameTab: 'uct:bar-rename-tab',
  // A tab double-clicked (its id): rename it.
  barRenameStart: 'uct:bar-rename-start',
  // The tab menu's page: the action picked, or '' when dismissed.
  menuPick: 'uct:menu-pick',
  newTabOpen: 'uct:new-tab-open',
  // Lane D3 (shell keys; no bridge method, the site never calls these): the site preload saw a Ctrl+F the page left
  // alone (findOpen); the find bar's page sends its text (findQuery: text, forward, next) and Esc (findClose).
  findOpen: 'uct:find-open',
  findQuery: 'uct:find-query',
  findClose: 'uct:find-close',
} as const

export interface DesktopInfo {
  appVersion: string
  platform: string
}

export type WindowState = 'normal' | 'maximized' | 'minimized' | 'fullscreen' | 'hidden'
/** The WHOLE desk: 'hidden' only when every app window is hidden or minimized (pop-outs count). */
export type DeskVisibility = 'visible' | 'hidden'
export type Unsubscribe = () => void
/** A downloaded app update waiting to install, or null when there is none (or it was withdrawn). */
export type AppUpdate = { version: string } | null
/** The free and total bytes of the volume holding the app's data (the site's storage lives there), or null when the
 * shell could not measure it. The website's device store keeps a floor of it free; null means unknown = no floor.
 * `at`: when statfs answered (ms since the epoch, the main process's clock). A cached answer repeats its `at`, so the
 * page's store can tell an old measure from a new one and never lets an old one reset what it has written since. */
export type DiskSpace = { free: number; total: number; at: number } | null
/** The buttons of one alert notification (capability `notification-actions`): the descriptor the website's server
 * builds for the phone apps (uct-dashboard api/services/app_alert_actions.py `describe`), served on each bell row.
 * `category` picks the buttons (UCT_ALERT: View chart, Dismiss; UCT_ALERT_SNOOZE: View chart, Snooze 1 hour, Dismiss),
 * `chart` is where View chart goes, `alert` the bell row Dismiss marks read, `snooze` the opaque target Snooze silences. */
export type AlertActions = { category: 'UCT_ALERT' | 'UCT_ALERT_SNOOZE'; chart: string; alert: string | null; snooze: string | null }
/** An alert notification the page asks the shell to show. `path`: where a click takes the page (shared/app-path.ts),
 * or null to only bring the app forward. `tag`: one notification per tag, whichever tab asks first. `actions`: its
 * buttons (absent: none; a shell without `notification-actions` drops it, so the page may always send it). */
export type AlertNotification = { title: string; body: string; path: string | null; tag: string | null; actions?: AlertActions }
/** What the shell hands a page that should open a path (a clicked notification, a Jump List task). */
export type OpenPath = { path: string }
export type { LakeAsk, LakePiece } from './lake-ask'
import type { LakeAsk, LakePiece } from './lake-ask'

export interface UctDesktop {
  bridgeVersion: number
  capabilities: string[]
  getInfo(): Promise<DesktopInfo>
  onWindowState(cb: (state: WindowState) => void): Unsubscribe
  onDeskVisibility(cb: (state: DeskVisibility) => void): Unsubscribe
  onBeforeQuit(cb: () => void): Unsubscribe
  ackBeforeQuit(): void
  reportEvent(name: SiteEvent): void
  /** The update waiting now (a page that loads after the download asks instead of waiting). */
  getAppUpdate(): Promise<AppUpdate>
  onAppUpdate(cb: (update: AppUpdate) => void): Unsubscribe
  /** The member clicked "Restart to update": the shell runs the normal quit, then installs. No arguments. */
  restartToUpdate(): void
  /** The free disk now (measured at most once a minute), or null. Never rejects. */
  getDiskSpace(): Promise<DiskSpace>
  /** One deep-history piece by its place in the page's CURRENT lake index, from the app's own copy, only when the bytes
   * held there are exactly that piece (its header CRC, symbol, series, period and column CRC); else null. Never rejects.
   * No URL: the ask is checked field by field (shared/lake-ask.ts). Null in every production build until the mirror ships. */
  getLakePiece(ask: LakeAsk): Promise<LakePiece | null>
  /** One symbol's lake index (its JSON text, the very document the edge serves at /api/hist/v1/index/<enc>.json) from the
   * app's own copy of the lake's bulk index, only while that copy was confirmed current within INDEX_FRESH_MS; else null.
   * Null in every production build until the mirror ships. */
  getLakeIndex(enc: string): Promise<string | null>
  /** The unread alert count on the taskbar button (an overlay badge); 0 clears it. */
  setBadge(count: number): void
  /** Show an alert notification. True when shown now; false when this tag was already shown (another tab asked first)
   * or the input is unusable. A click brings the app forward, from the tray too, and opens `path` in the asking page.
   * With `actions` (capability `notification-actions`) the toast carries the phone apps' buttons: View chart opens the
   * chart; Dismiss and Snooze 1 hour are run by the shell (POST /api/alerts/action as the signed-in member), so they
   * work with every window closed to the tray. */
  showNotification(n: AlertNotification): Promise<boolean>
  /** Called with { path } when the shell asks this page to open a path. While nothing listens, the page loads the path. */
  onOpenPath(cb: (e: OpenPath) => void): Unsubscribe
  /** The member's recently viewed tickers, newest first (the phones' quickActions.setRecent): the Jump List shows the
   *  first six under "Recent tickers", each opening its chart. [] forgets them (sign-out). Only tickers cross. */
  setRecentSymbols(symbols: string[]): void
}

const FEATURE_METHODS: Record<string, string[]> = {
  'window-state': ['onWindowState'],
  'desk-visibility': ['onDeskVisibility'],
  'before-quit': ['onBeforeQuit', 'ackBeforeQuit'],
  'site-events': ['reportEvent'],
  'app-update': ['getAppUpdate', 'onAppUpdate', 'restartToUpdate'],
  'disk-space': ['getDiskSpace'],
  'lake-mirror': ['getLakePiece'],
  'lake-index': ['getLakeIndex'],
  badge: ['setBadge'],
  'alert-notify': ['showNotification'],
  'quick-actions': ['onOpenPath'],
  // No method (like the phone apps): the page puts the buttons on showNotification, and the shell runs them itself.
  'notification-actions': [],
  'recent-symbols': ['setRecentSymbols'],
}

/** True only when the bridge exists, lists the capability, and has the functions that back it. */
export function hasDesktopFeature(name: string, bridge: unknown = (globalThis as { uctDesktop?: unknown }).uctDesktop): boolean {
  if (!bridge || typeof bridge !== 'object') return false
  const caps = (bridge as { capabilities?: unknown }).capabilities
  if (!Array.isArray(caps) || !caps.includes(name)) return false
  const backing = FEATURE_METHODS[name]
  if (!backing) return false
  return backing.every((m) => typeof (bridge as Record<string, unknown>)[m] === 'function')
}
