// Pure logic for the main window's custom title bar: the window's own contents are the bar and the
// site lives in a child view below it. Everything here is Electron-free so it is unit-tested.
import type { Clock } from '../load-guard'
import { TAB_MENU_ACTIONS } from './tab-menu-items'
import { isBarSender, isMenuSender, type ShellSenderEvent } from '../app-shell'
import type { Rect } from './display'
import { MAX_TABS, TAB_ICONS, type BarTab } from './tabs'

// 30 px with the tabs (owner 2026-12-13: thinner twice, 38 then 34): still room for a tab's label and X.
export const BAR_HEIGHT = 36
/** The website's side rail at 100% zoom (NavBar.module.css). */
export const RAIL_WIDTH = 60
export const WINDOW_TITLE = 'UCT Intelligence'
const DEFAULT_BG = '#101012'
const DEFAULT_FG = '#ffffff'
const HEX = /^#[0-9a-f]{6}$/i
const SITE_CLOSE_TIMEOUT_MS = 4000

const size = (n: number): number => (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0)

/** Bar over site. In HTML full screen the site covers the whole window from y=0. */
export function layoutRects(content: { width: number; height: number }, htmlFullScreen: boolean): { bar: Rect; site: Rect } {
  const width = size(content.width)
  const height = size(content.height)
  if (htmlFullScreen) {
    return { bar: { x: 0, y: 0, width, height: 0 }, site: { x: 0, y: 0, width, height } }
  }
  const barHeight = Math.min(BAR_HEIGHT, height)
  return {
    bar: { x: 0, y: 0, width, height: barHeight },
    site: { x: 0, y: barHeight, width, height: height - barHeight },
  }
}

export interface BarState {
  canGoBack: boolean
  canGoForward: boolean
  bg: string
  /** The bar itself: the site's background a step toward the text color. The native buttons wear it too. */
  /** A window open over the page dims it: the same sheet goes over the bar. */
  dim: string | null
  bar: string
  fg: string
  /** The site's side rail and its edge line, drawn over the back/forward corner; null: the bar's own color, no line. */
  rail: string | null
  /** The rail's width in the bar's px (its CSS width times the page zoom), so the corner ends where the rail does. */
  railWidth: number
  line: string | null
  /** The edge line's thickness in the bar's px; null: one screen pixel. */
  lineWidth: number | null
  tabs: BarTab[]
  canAdd: boolean
}

const LABEL_MAX = 40
const BAR_MIX = 0.05

/** `bg` moved BAR_MIX of the way to `fg`: on the dark theme a step lighter, on a light one a step darker. */
export function barColor(bg: string, fg: string): string {
  const a = HEX.test(bg) ? bg : DEFAULT_BG
  const b = HEX.test(fg) ? fg : DEFAULT_FG
  const ch = (h: string, i: number): number => parseInt(h.slice(1 + i * 2, 3 + i * 2), 16)
  const out = [0, 1, 2].map((i) => Math.round(ch(a, i) + (ch(b, i) - ch(a, i)) * BAR_MIX))
  return `#${out.map((v) => v.toString(16).padStart(2, '0')).join('')}`
}

/** One tab as the bar may see it: an integer id, a plain short label, a known icon name, a boolean. */
function barTab(t: unknown): BarTab | null {
  if (!t || typeof t !== 'object') return null
  const { id, label, icon, active } = t as Record<string, unknown>
  if (typeof id !== 'number' || !Number.isInteger(id) || id < 1) return null
  const text = typeof label === 'string' ? label.slice(0, LABEL_MAX) : ''
  return {
    id,
    label: text || WINDOW_TITLE,
    icon: (TAB_ICONS as readonly string[]).includes(icon as string) ? (icon as BarTab['icon']) : 'page',
    active: active === true,
  }
}

/** The sheet a window lays over the page, as the page reports it ('r,g,b,a'): a plain rgba() or null. Never a solid one. */
export function dimColor(value: unknown): string | null {
  const m = typeof value === 'string' ? /^(\d{1,3}),(\d{1,3}),(\d{1,3}),(0\.\d{1,3})$/.exec(value) : null
  if (!m || [m[1], m[2], m[3]].some((v) => Number(v) > 255) || Number(m[4]) <= 0) return null
  return `rgba(${m[1]}, ${m[2]}, ${m[3]}, ${m[4]})`
}

/** A plain hex color with that sheet over it (the native window buttons, which the bar page cannot draw over). */
export function under(hex: string, dim: string | null): string {
  const m = dim ? /^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/.exec(dim) : null
  if (!m || !HEX.test(hex)) return hex
  const a = Number(m[4])
  return `#${[1, 2, 3].map((i) => Math.round(parseInt(hex.slice(i * 2 - 1, i * 2 + 1), 16) * (1 - a) + Number(m[i]) * a).toString(16).padStart(2, '0')).join('')}`
}

/** The only data the bar page ever receives: booleans, two plain hex colors and up to MAX_TABS plain tabs. */
export function barState(input: { canGoBack: boolean; canGoForward?: boolean; bg: string; fg: string; tabs?: unknown[]; canAdd?: boolean; dim?: string | null; tabBg?: string | null; railBg?: string | null; railLine?: string | null; railWidth?: number | null; lineWidth?: number | null }): BarState {
  const tabs = (Array.isArray(input.tabs) ? input.tabs : []).map(barTab).filter((t): t is BarTab => t !== null).slice(0, MAX_TABS)
  const bar = barColor(input.bg, input.fg)
  return {
    canGoBack: input.canGoBack === true,
    canGoForward: input.canGoForward === true,
    // The active tab wears the color at the top of its page when the app could read it (a plain hex only).
    bg: typeof input.tabBg === 'string' && HEX.test(input.tabBg) ? input.tabBg : HEX.test(input.bg) ? input.bg : DEFAULT_BG,
    bar,
    dim: dimColor(input.dim),
    fg: HEX.test(input.fg) ? input.fg : DEFAULT_FG,
    rail: typeof input.railBg === 'string' && HEX.test(input.railBg) ? input.railBg : null,
    railWidth: typeof input.railWidth === 'number' && Number.isFinite(input.railWidth) && input.railWidth >= 24 && input.railWidth <= 160 ? input.railWidth : RAIL_WIDTH,
    line: typeof input.railLine === 'string' && HEX.test(input.railLine) ? input.railLine : null,
    lineWidth: typeof input.lineWidth === 'number' && input.lineWidth > 0 && input.lineWidth <= 8 ? input.lineWidth : null,
    tabs,
    canAdd: input.canAdd === true && tabs.length < MAX_TABS,
  }
}

export function barScript(state: BarState): string {
  return `window.__uctBar && window.__uctBar(${JSON.stringify(state)})`
}

/** page-title-updated on a popped window: the title stays plain, and so does the taskbar. */
export function forceTitle(event: { preventDefault(): void }, win: { setTitle(title: string): void }): void {
  event.preventDefault()
  win.setTitle(WINDOW_TITLE)
}

export interface BackDeps {
  barId(): number
  canGoBack(): boolean
  goBack(): void
}

/** `back` is honoured only from the bar's own contents, top frame, on bar.html. It takes no argument. */
export function makeBackHandler(deps: BackDeps): (event: { sender: { id: number } } & ShellSenderEvent) => void {
  return (event) => {
    if (event.sender.id !== deps.barId() || !isBarSender(event)) return
    if (deps.canGoBack()) deps.goBack()
  }
}

/**
 * Any other bar action (forward, new tab, select tab, close tab): honoured only from the bar's own
 * contents, top frame, on bar.html. A tab id must be a positive integer; `act` decides whether it exists.
 */
export function makeBarHandler(
  barId: () => number,
  act: (tabId: number | undefined, index?: number) => void,
  needsTab = false,
  needsIndex = false,
): (event: { sender: { id: number } } & ShellSenderEvent, tabId?: unknown, index?: unknown) => void {
  return (event, tabId, index) => {
    if (event.sender.id !== barId() || !isBarSender(event)) return
    if (!needsTab) return act(undefined)
    if (typeof tabId !== 'number' || !Number.isInteger(tabId) || tabId < 1) return
    if (!needsIndex) return act(tabId)
    // A strip position: a small non-negative integer (the model clamps it to the strip).
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= 64) return
    act(tabId, index)
  }
}

/** A right-click on a tab: its id, and where in the window (clamped; 0 when it makes no sense). */
export function makeTabMenuHandler(
  barId: () => number,
  act: (tabId: number, x: number) => void,
): (event: { sender: { id: number } } & ShellSenderEvent, tabId?: unknown, x?: unknown) => void {
  return (event, tabId, x) => {
    const at = typeof x === 'number' && Number.isFinite(x) ? Math.max(0, Math.min(20000, Math.round(x))) : 0
    makeBarHandler(barId, (id) => act(id!, at), true)(event, tabId)
  }
}

/** The tab menu's answer, only from its own page: a known action, or '' (anything else counts as dismissed). */
export function makeMenuPickHandler(
  menuId: () => number,
  act: (action: string) => void,
): (event: { sender: { id: number } } & ShellSenderEvent, action?: unknown) => void {
  return (event, action) => {
    if (event.sender.id !== menuId() || !isMenuSender(event)) return
    act((TAB_MENU_ACTIONS as readonly unknown[]).includes(action) ? (action as string) : '')
  }
}

/** A tab's new name: the same sender and id checks; the text is only ever a string (cleanTabName trims it). */
export function makeRenameHandler(
  barId: () => number,
  act: (tabId: number, name: string) => void,
): (event: { sender: { id: number } } & ShellSenderEvent, tabId?: unknown, name?: unknown) => void {
  return (event, tabId, name) => {
    if (typeof name !== 'string') return
    makeBarHandler(barId, (id) => act(id!, name), true)(event, tabId)
  }
}

export interface FullScreenDeps {
  isWindowFullScreen(): boolean
  setWindowFullScreen(flag: boolean): void
  relayout(): void
}

/** HTML full screen from the site: window full screen, bar hidden, then put back as it was. */
export function createFullScreenController(deps: FullScreenDeps): { enter(): void; leave(): void; isHtml(): boolean } {
  let html = false
  let weSetIt = false
  return {
    enter() {
      html = true
      if (!deps.isWindowFullScreen()) {
        deps.setWindowFullScreen(true)
        weSetIt = true
      }
      deps.relayout()
    },
    leave() {
      html = false
      if (weSetIt) {
        weSetIt = false
        deps.setWindowFullScreen(false)
      }
      deps.relayout()
    },
    isHtml: () => html,
  }
}

export interface SiteCloserDeps {
  clock: Clock
  /** Close the site contents; with `true` it fires beforeunload first and the page may object. */
  closeSite(waitForBeforeUnload: boolean): void
  closeWindow(): void
  timeoutMs?: number
}

/**
 * The site is a child view, which window close does not unload. Closing it explicitly first makes
 * its beforeunload and pagehide run, which the website's records depend on.
 */
export function createSiteCloser(deps: SiteCloserDeps): {
  begin(): void
  promptShown(): void
  reset(): void
  onSiteDestroyed(): void
  isDone(): boolean
} {
  let closing = false
  let done = false
  let timer: unknown
  let hasTimer = false
  const clear = (): void => {
    if (hasTimer) deps.clock.clearTimeout(timer)
    hasTimer = false
  }
  return {
    begin() {
      if (done) return deps.closeWindow()
      if (closing) return
      closing = true
      deps.closeSite(true)
      hasTimer = true
      timer = deps.clock.setTimeout(() => {
        hasTimer = false
        done = true
        deps.closeSite(false) // the page never let go: destroy it so it cannot leak
        deps.closeWindow()
      }, deps.timeoutMs ?? SITE_CLOSE_TIMEOUT_MS)
    },
    promptShown: clear, // a Leave or Stay dialog is up: do not force under the member's hands
    reset() {
      clear()
      closing = false
    },
    onSiteDestroyed() {
      clear()
      const wasClosing = closing
      done = true
      if (wasClosing) deps.closeWindow()
    },
    isDone: () => done,
  }
}
