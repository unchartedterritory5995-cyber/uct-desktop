// Pure logic for the main window's custom title bar: the window's own contents are the bar and the
// site lives in a child view below it. Everything here is Electron-free so it is unit-tested.
import type { Clock } from '../load-guard'
import { isBarSender, type ShellSenderEvent } from '../app-shell'
import type { Rect } from './display'
import { MAX_TABS, TAB_ICONS, type BarTab } from './tabs'

// 30 px with the tabs (owner 2026-12-13: thinner twice, 38 then 34): still room for a tab's label and X.
export const BAR_HEIGHT = 30
export const WINDOW_TITLE = 'UCT Intelligence'
const DEFAULT_BG = '#101012'
const DEFAULT_FG = '#ffffff'
const HEX = /^#[0-9a-f]{6}$/i
const SITE_CLOSE_TIMEOUT_MS = 4000

const size = (n: number): number => (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0)

/** Bar over site. In HTML full screen the site covers the whole window from y=0. */
/** The website's side rail (NavBar.module.css): in a frame trial the rail runs to the top and the bar starts after it. */
export const RAIL_WIDTH = 60

/**
 * ⚗️ TRIAL (owner 2026-12-13): three whole-window frames to compare, picked at launch with UCT_DESKTOP_FRAME=1|2|3.
 * 0 = today's bar across the top. 1 = framed card, 2 = full-height rail, 3 = one surface. In 1-3 the site's view
 * fills the window and its rail (with the real compass) reaches the top; the bar is laid over the rest of the top.
 */
export function frameTrial(value: unknown): 0 | 1 | 2 | 3 | 4 {
  const n = Number(value)
  return n === 1 || n === 2 || n === 3 || n === 4 ? n : 0
}

/** 4 = Chrome: the bar across the whole top again, near Chrome's height (owner: 40 then a little smaller), tabs from the left edge. */
export const CHROME_BAR_HEIGHT = 36

/** The bar's height in a frame trial. */
export function barHeightFor(frame: number, override: unknown = process.env.UCT_DESKTOP_BAR_H): number {
  const n = Number(override)
  if (Number.isInteger(n) && n >= 24 && n <= 48) return n // ⚗️ trial: a height to try (UCT_DESKTOP_BAR_H)
  return frame === 4 ? CHROME_BAR_HEIGHT : BAR_HEIGHT
}

export function layoutRects(content: { width: number; height: number }, htmlFullScreen: boolean, frame = 0): { bar: Rect; site: Rect } {
  const width = size(content.width)
  const height = size(content.height)
  if (htmlFullScreen) {
    return { bar: { x: 0, y: 0, width, height: 0 }, site: { x: 0, y: 0, width, height } }
  }
  const barHeight = Math.min(barHeightFor(frame), height)
  if (frame > 0 && frame < 4) {
    const x = Math.min(RAIL_WIDTH, width)
    return { bar: { x, y: 0, width: width - x, height: barHeight }, site: { x: 0, y: 0, width, height } }
  }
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
  bar: string
  fg: string
  /** The site's side rail and its edge line, drawn over the back/forward corner; null: the bar's own color, no line. */
  rail: string | null
  line: string | null
  /** The frame trial (frameTrial): the bar page styles itself by it, and its height in px. */
  frame: number
  barHeight: number
  /** ⚗️ What the corner button does in frame 4 (UCT_DESKTOP_CORNER): open the sidebar, or the site's Search. */
  corner: 'rail' | 'search' | 'arrows'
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

/** The only data the bar page ever receives: booleans, two plain hex colors and up to MAX_TABS plain tabs. */
export function barState(input: { canGoBack: boolean; canGoForward?: boolean; bg: string; fg: string; tabs?: unknown[]; canAdd?: boolean; tabBg?: string | null; railBg?: string | null; railLine?: string | null; frame?: number; corner?: unknown }): BarState {
  const tabs = (Array.isArray(input.tabs) ? input.tabs : []).map(barTab).filter((t): t is BarTab => t !== null).slice(0, MAX_TABS)
  const frame = frameTrial(input.frame)
  const hex = (v: unknown): string | null => (typeof v === 'string' && HEX.test(v) ? v : null)
  const own = barColor(input.bg, input.fg)
  // The bar's color by frame: the rail's (1, one dark frame), its own lighter step (0, 2), the page's (3).
  const bar = frame === 1 ? hex(input.railBg) ?? own : frame === 3 ? hex(input.tabBg) ?? own : own
  return {
    canGoBack: input.canGoBack === true,
    canGoForward: input.canGoForward === true,
    // The active tab wears the color at the top of its page when the app could read it (a plain hex only).
    bg: typeof input.tabBg === 'string' && HEX.test(input.tabBg) ? input.tabBg : HEX.test(input.bg) ? input.bg : DEFAULT_BG,
    bar,
    fg: HEX.test(input.fg) ? input.fg : DEFAULT_FG,
    rail: typeof input.railBg === 'string' && HEX.test(input.railBg) ? input.railBg : null,
    line: typeof input.railLine === 'string' && HEX.test(input.railLine) ? input.railLine : null,
    frame,
    barHeight: barHeightFor(frame),
    corner: input.corner === 'search' || input.corner === 'arrows' ? input.corner : 'rail',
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
  act: (tabId: number | undefined) => void,
  needsTab = false,
): (event: { sender: { id: number } } & ShellSenderEvent, tabId?: unknown) => void {
  return (event, tabId) => {
    if (event.sender.id !== barId() || !isBarSender(event)) return
    if (!needsTab) return act(undefined)
    if (typeof tabId !== 'number' || !Number.isInteger(tabId) || tabId < 1) return
    act(tabId)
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
