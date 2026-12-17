// Tabs in the title bar (owner 2026-12-13). The Electron-free half: the tab list, which one is active,
// what the bar page is told about each tab, and what is remembered between launches. main-window.ts
// owns the views; everything here is plain data so it is unit-tested with no Electron.
//
// Rules:
// - At most MAX_TABS tabs. There is always at least one: closing the last tab is refused.
// - Only the active tab is on screen. Background tabs are throttled (the site goes quiet), never closed.
// - The bar page receives only BarTab objects: an integer id, a short plain label, an icon NAME from a
//   fixed list, and a boolean. Never a URL, never markup.
// - The new-tab page asks for a page by KEY (NEW_TAB_PAGES); no channel from the shell pages accepts a URL.
// - Remembered tabs (tabs.json) hold only paths that last-page.ts would remember, and the active index.

import { rememberablePath } from '../last-page'

export const MAX_TABS = 6
const LABEL_MAX = 40

// The website rail's own icons (UIcon), one per section, so a tab wears the same icon as its rail item.
export const TAB_ICONS = ['charts', 'breadth', 'terminal', 'wire', 'screener', 'flow', 'book', 'journal', 'news', 'settings', 'page', 'new', 'sparkle', 'star', 'flag', 'bolt', 'clock', 'formulas', 'desk', 'shield', 'community', 'chat'] as const
export type TabIcon = (typeof TAB_ICONS)[number]

/** The new-tab page's choices. The page sends a key; the path comes from here. */
export const NEW_TAB_PAGES: readonly { key: string; label: string; path: string; icon: TabIcon }[] = [
  { key: 'charts', label: 'Charts', path: '/charts', icon: 'charts' },
  { key: 'breadth', label: 'Breadth', path: '/breadth', icon: 'breadth' },
  { key: 'terminal', label: 'UCT Terminal', path: '/terminal', icon: 'terminal' },
  { key: 'wire', label: 'Morning Wire', path: '/morning-wire', icon: 'wire' },
  { key: 'screener', label: 'Screener', path: '/screener', icon: 'screener' },
  { key: 'flow', label: 'Options Flow', path: '/options-flow', icon: 'flow' },
  { key: 'book', label: 'Model Book', path: '/model-book', icon: 'book' },
  { key: 'journal', label: 'Journal', path: '/journal', icon: 'journal' },
]

const BY_FIRST_SEGMENT: Record<string, { label: string; icon: TabIcon }> = {
  charts: { label: 'Charts', icon: 'charts' },
  'multi-chart': { label: 'Charts', icon: 'charts' },
  breadth: { label: 'Breadth', icon: 'breadth' },
  terminal: { label: 'UCT Terminal', icon: 'terminal' },
  calendar: { label: 'Calendar', icon: 'terminal' },
  'morning-wire': { label: 'Morning Wire', icon: 'wire' },
  screener: { label: 'Screener', icon: 'screener' },
  'options-flow': { label: 'Options Flow', icon: 'flow' },
  'live-flow': { label: 'Live Flow', icon: 'bolt' },
  'live-massive': { label: 'Live Flow', icon: 'bolt' },
  'flow-scoreboard': { label: 'Flow Record', icon: 'flag' },
  'ai-search': { label: 'AI Search', icon: 'sparkle' },
  'uct-20': { label: 'UCT 20', icon: 'star' },
  catalysts: { label: 'Catalysts History', icon: 'clock' },
  formulas: { label: 'Formula Reference', icon: 'formulas' },
  desk: { label: 'The Desk', icon: 'desk' },
  'portfolio-heat': { label: 'Portfolio Risk', icon: 'shield' },
  community: { label: 'Community', icon: 'community' },
  support: { label: 'Support', icon: 'chat' },
  'model-book': { label: 'Model Book', icon: 'book' },
  'setup-library': { label: 'Setup Library', icon: 'book' },
  journal: { label: 'Journal', icon: 'journal' },
  'journal-2-0': { label: 'Journal', icon: 'journal' },
  settings: { label: 'Settings', icon: 'settings' },
  login: { label: 'Sign in', icon: 'page' },
  '': { label: 'UCT Intelligence', icon: 'page' },
}

function pathOf(url: string, origin: string): string | null {
  try {
    const u = new URL(url)
    return u.origin === origin ? u.pathname : null
  } catch {
    return null
  }
}

/** The icon for a tab showing `url` (a page off the app's origin, or the error page, is a plain page). */
export function iconFor(url: string, origin: string): TabIcon {
  const p = pathOf(url, origin)
  if (p == null) return 'page'
  return BY_FIRST_SEGMENT[p.split('/')[1] ?? '']?.icon ?? 'page'
}

const SUFFIX = /\s*[—–|·-]\s*UCT Intelligence\s*$/i
const PREFIX = /^\s*UCT Intelligence\s*[—–|·-]\s*/i
const CONTROL = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g

/**
 * A short plain label. On a page the app knows, its name ("Charts"), or the page title when the title
 * starts with that name and says more ("Charts · NVDA"). Elsewhere the page title without the app's name.
 */
export function tabLabel(title: string, url: string, origin: string): string {
  const fromTitle = String(title ?? '').replace(CONTROL, '').replace(SUFFIX, '').replace(PREFIX, '').trim()
  const p = pathOf(url, origin)
  const fromPath = p == null ? undefined : BY_FIRST_SEGMENT[p.split('/')[1] ?? '']?.label
  let label: string
  if (fromPath) label = fromTitle.toLowerCase().startsWith(fromPath.toLowerCase()) ? fromTitle : fromPath
  else label = fromTitle && !/^UCT Intelligence$/i.test(fromTitle) ? fromTitle : 'UCT Intelligence'
  if (label.length > LABEL_MAX) label = `${label.slice(0, LABEL_MAX - 1)}…`
  return label
}

/**
 * The path of a website PAGE that may open as a tab, from a link's full address; null for anything else. Server files
 * (/api/..., an image, a download) are not pages: a download would leave an empty tab behind.
 */
export function pagePath(url: string, origin: string): string | null {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return null
  }
  // A blob: address carries the site's origin too.
  if (!/^https?:$/.test(u.protocol) || u.origin !== origin || u.username || u.password) return null
  if (/^\/api(\/|$)/i.test(u.pathname) || /\.[a-z0-9]{2,5}$/i.test(u.pathname)) return null
  return u.pathname + u.search + u.hash
}

/** A tab closed by the member, as Ctrl+Shift+T brings it back. Kept in memory only, never written down. */
export interface ClosedTab {
  path: string
  name: string | null
  index: number
}
export const MAX_CLOSED = 10

/** The closed tabs, last closed first out. */
export function createClosedTabs(): { push(t: ClosedTab): void; pop(): ClosedTab | null; count(): number; clear(): void } {
  let list: ClosedTab[] = []
  return {
    push: (t) => void (list = [...list, t].slice(-MAX_CLOSED)),
    pop: () => list.pop() ?? null,
    count: () => list.length,
    clear: () => void (list = []),
  }
}

/** A name the member typed for a tab, as plain short text; null when nothing is left of it. */
export function cleanTabName(name: unknown): string | null {
  if (typeof name !== 'string') return null
  return name.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim().slice(0, LABEL_MAX).trim() || null
}

export interface BarTab {
  id: number
  label: string
  icon: TabIcon
  active: boolean
}

export interface TabModel {
  ids(): number[]
  active(): number
  count(): number
  canAdd(): boolean
  /** A new tab at the far right, after every open tab (owner 12-14, as in Chrome); returns its id, or null when full. */
  add(): number | null
  /** The same, but the tab on screen stays (a link opened in the background). */
  addBehind(): number | null
  /** Drags `id` to position `index` (0-based, clamped). False for an unknown id or a bad index. The active tab stays active. */
  move(id: number, index: number): boolean
  /** Closes `id`. Refused (false) for the last tab or an unknown id. The neighbor on the left becomes active. */
  close(id: number): boolean
  select(id: number): boolean
  /** Ctrl+Tab (+1) / Ctrl+Shift+Tab (-1): wraps around. */
  cycle(step: 1 | -1): number
  /** Ctrl+1..Ctrl+8 picks that tab; Ctrl+9 the last, as browsers do. */
  selectIndex(n: number): number | null
}

/** `count` tabs to start with (at least 1, at most MAX_TABS); `activeIndex` the one on screen. */
export function createTabModel(count = 1, activeIndex = 0): TabModel {
  let next = 1
  const n = Math.max(1, Math.min(MAX_TABS, Math.floor(count) || 1))
  let order: number[] = Array.from({ length: n }, () => next++)
  let current = order[Math.max(0, Math.min(n - 1, Math.floor(activeIndex) || 0))]
  return {
    ids: () => [...order],
    active: () => current,
    count: () => order.length,
    canAdd: () => order.length < MAX_TABS,
    add() {
      if (order.length >= MAX_TABS) return null
      const id = next++
      order = [...order, id]
      current = id
      return id
    },
    addBehind() {
      if (order.length >= MAX_TABS) return null
      const id = next++
      order = [...order, id]
      return id
    },
    move(id, index) {
      const i = order.indexOf(id)
      if (i < 0 || !Number.isInteger(index)) return false
      const rest = order.filter((x) => x !== id)
      const at = Math.max(0, Math.min(rest.length, index))
      order = [...rest.slice(0, at), id, ...rest.slice(at)]
      return true
    },
    close(id) {
      const i = order.indexOf(id)
      if (i < 0 || order.length <= 1) return false
      order = order.filter((x) => x !== id)
      if (current === id) current = order[Math.max(0, i - 1)]
      return true
    },
    select(id) {
      if (!order.includes(id)) return false
      current = id
      return true
    },
    cycle(step) {
      const i = order.indexOf(current)
      current = order[(i + step + order.length) % order.length]
      return current
    },
    selectIndex(n) {
      if (!Number.isInteger(n) || n < 1 || n > 9) return null
      const id = n === 9 ? order[order.length - 1] : order[n - 1]
      if (id === undefined) return null
      current = id
      return id
    },
  }
}

/** Remembered tabs: the plain path of each ("/" for a page not worth keeping, null for a new-tab page) and the active one. */
export interface SavedTabs {
  paths: (string | null)[]
  active: number
  /** The member's own names, one per path (null: the page's name). Left out when no tab has one. */
  names?: (string | null)[]
}

const NEW_TAB_URL = 'app-shell://shell/newtab.html'

/** What to write for these tab URLs (in bar order). Only paths last-page.ts would keep are written; any other
 * page (sign-in, a link with a query, the error page) reopens on "/", and a new-tab page stays a new-tab page. */
export function savedTabs(urls: string[], activeIndex: number, origin: string, names: (string | null)[] = []): SavedTabs {
  const paths = urls.slice(0, MAX_TABS).map((u) => (u.startsWith(NEW_TAB_URL) ? null : rememberablePath(u, origin) ?? '/'))
  return { paths, active: Math.max(0, Math.min(paths.length - 1, activeIndex)), ...keptNames(names, paths.length) }
}

/** `names` for tabs.json: one entry per tab, or nothing at all when no tab has a name. */
function keptNames(names: unknown, count: number): { names?: (string | null)[] } {
  const list = Array.isArray(names) ? names : []
  const clean = Array.from({ length: count }, (_, i) => cleanTabName(list[i]))
  return clean.some((n) => n !== null) ? { names: clean } : {}
}

/** Reads tabs.json back. Anything malformed, or a path last-page.ts would not keep, is dropped to null. */
export function parseSavedTabs(text: string, origin: string): SavedTabs | null {
  let j: unknown
  try {
    j = JSON.parse(text)
  } catch {
    return null
  }
  if (!j || typeof j !== 'object') return null
  const { paths, active, names } = j as { paths?: unknown; active?: unknown; names?: unknown }
  if (!Array.isArray(paths) || paths.length === 0) return null
  const clean = paths.slice(0, MAX_TABS).map((p) => (p === null ? null : typeof p === 'string' && (p === '/' || rememberablePath(origin + p, origin) === p) ? p : '/'))
  const a = typeof active === 'number' && Number.isInteger(active) ? Math.max(0, Math.min(clean.length - 1, active)) : 0
  return { paths: clean, active: a, ...keptNames(names, clean.length) }
}
