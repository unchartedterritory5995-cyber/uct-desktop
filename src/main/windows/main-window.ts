import { BrowserWindow, dialog, ipcMain, WebContentsView, type WebContents } from 'electron'
import { join } from 'node:path'
import { ORIGIN, PARTITION } from '../config'
import { APP_SHELL_ORIGIN, isNewTabSender, isShellSender } from '../app-shell'
import { createLoadGuard, type LoadGuard } from '../load-guard'
import type { Placement } from './placement'
export { parseBounds } from './display'
import { CHANNELS, type DeskVisibility, type WindowState } from '../../shared/contract'
import {
  BAR_HEIGHT,
  barColor,
  barScript,
  barState,
  under,
  createFullScreenController,
  createSiteCloser,
  forceTitle,
  layoutRects,
  makeBackHandler,
  makeBarHandler,
  makeMenuPickHandler,
  makeRenameHandler,
  makeTabMenuHandler,
  WINDOW_TITLE,
} from './chrome'
import { colorrefToCss, parseCssColor } from './titlebar-color'
import { currentCaptionColors, onThemeChange } from './titlebar'
import { headerValue, makeRetryHandler, wireLoadEvents } from './wiring'
import { zoomAction } from './zoom'
import { createTabMenuView } from './tab-menu'
import { tabMenuItems } from './tab-menu-items'
import { createFindBar } from './find-bar'
import { shellKeyAction } from './keys'
import { reloadPlan } from '../../shared/page-keys'
import { cleanTabName, createClosedTabs, createTabModel, iconFor, NEW_TAB_PAGES, pagePath, savedTabs, tabLabel, type SavedTabs } from './tabs'

export type ErrorKind = 'origin-error' | 'network-error' | 'crash' | 'reset'

function windowState(win: BrowserWindow): WindowState {
  if (!win.isVisible()) return 'hidden' // in the tray: the website goes idle
  if (win.isFullScreen()) return 'fullscreen'
  if (win.isMinimized()) return 'minimized'
  if (win.isMaximized()) return 'maximized'
  return 'normal'
}

/** What the rest of the app may do with one tab's contents (index.ts: logs, recovery, the quit prompt). */
export interface TabHandle {
  site: WebContents
  showError(kind: ErrorKind): Promise<void>
}

export interface MainWindow {
  win: BrowserWindow
  /** The ACTIVE tab's website contents (a child view). It changes when the member switches tabs. */
  readonly site: WebContents
  /** Every tab's website contents that exists now (tabs restored but never opened have none yet). */
  sites(): WebContents[]
  /** True for any tab's website contents: permissions and the bridge treat every tab as the main window. */
  isTab(contents: { id: number }): boolean
  /** True for a tab's contents that is not on screen: it hears desk visibility 'hidden' and goes idle. */
  isBackground(contents: { id: number }): boolean
  /** True while `contents` is being closed by its tab's X (not by a quit): its own Leave/Stay question applies. */
  isClosingTab(contents: { id: number }): boolean
  /** Called now for every existing tab, and later for each new one, before its first load. */
  onTab(cb: (tab: TabHandle) => void): void
  /** The window's own contents: the title bar page. */
  bar: WebContents
  /** The active tab's load guard. */
  readonly guard: LoadGuard
  /** Close every tab first so their beforeunload and pagehide run, then the window. */
  closer: ReturnType<typeof createSiteCloser>
  /** The error page in the active tab. */
  showError(kind: ErrorKind): Promise<void>
  /** A link in one of our tabs that asks for a new tab. False when it cannot be one: the caller opens a window. */
  openLink(opener: { id: number }, url: string, front: boolean): boolean
  /** Reset app data: every tab but the active one closes. */
  closeOtherTabs(): void
}

export interface MainWindowOptions {
  /** True while the app should stay in the tray (started with Windows, or closed to the tray). */
  stayHidden?: () => boolean
  /** Where the main window sat last time (its own store, name MAIN_WINDOW_NAME): reopen there. */
  placement?: Placement
  /** Show the window as soon as it exists (default). false = wait for the title bar page (the old way;
   * only the launch proof's A/B switch asks for it). */
  showEarly?: boolean
  /** Exact bounds for this launch (proofs only), ahead of the saved placement. */
  bounds?: { x: number; y: number; width: number; height: number }
  /** Launch timing (launch-timing.ts): called at each phase, from listeners attached before anything can
   * fire (the window shows and the first load starts inside this function). Only the first tab reports. */
  onPhase?: (phase: 'window' | 'shown' | 'loading' | 'domReady' | 'loaded') => void
  /** The page this launch opens (last-page.ts); "/" when absent. Used when no tabs were remembered. */
  startPath?: string
  /** The tabs remembered from last time (tabs.ts). Only the active one loads at launch; the others load
   * when first opened, so a launch with six remembered tabs costs no more than one. */
  restoreTabs?: SavedTabs | null
  /** Writes the tabs to remember (called after every change; the caller writes the file). */
  saveTabs?: (tabs: SavedTabs) => void
  /** The whole desk's visibility now (desk-visibility.ts), sent to the tab that comes on screen. */
  deskState?: () => DeskVisibility | null | undefined
  /** Ctrl+/ (Lane D3): open the Keyboard shortcuts window. */
  onShortcutsList?: () => void
}

/** The main window's name in its placement store. */
export const MAIN_WINDOW_NAME = 'main'
export const DEFAULT_SIZE = { width: 1500, height: 950 }

interface Tab {
  id: number
  /** The path to load when this tab is first opened (a remembered tab), or null for the new-tab page. */
  path: string | null
  /** The member's own name for this tab; it stays while the tab moves between pages. */
  name?: string | null
  /** Its page when its X was pressed: what "Reopen closed tab" brings back. */
  closingPath?: string | null
  view?: WebContentsView
  site?: WebContents
  guard?: LoadGuard
  dispose?: () => void
}

const TOP_Y = 1

// Read from the page, as plain rgb() strings the app validates: the color at the top edge under the tabs (the
// active tab wears it), the side rail's color at its top, and the rail's right edge line laid over that color
// (the bar draws both over the back/forward corner, so the rail runs to the top of the window).
// A window that opens over the page (the symbol search, a settings window) lays a see-through sheet over all of it.
// That sheet is not the page's color: the colors are read UNDER it, and the sheet itself goes to the bar, which lays the
// same one over the tabs (owner 12-30: the tab went black and the strip stayed bright over a dimmed light page).
const DIM_LIB = `
  const covers = (el) => {
    if (getComputedStyle(el).position !== 'fixed') return false
    const r = el.getBoundingClientRect()
    return r.left <= 1 && r.top <= 1 && r.right >= innerWidth - 1 && r.bottom >= innerHeight - 1
  }
  const cv = document.createElement('canvas')
  cv.width = cv.height = 1
  const g = cv.getContext('2d', { willReadFrequently: true })
  const pixel = (c) => {
    g.clearRect(0, 0, 1, 1)
    g.fillStyle = 'rgba(0, 0, 0, 0)'
    g.fillStyle = c
    g.fillRect(0, 0, 1, 1)
    return g.getImageData(0, 0, 1, 1).data
  }
  const seen = (el) => {
    let o = 1
    for (; el; el = el.parentElement) o *= parseFloat(getComputedStyle(el).opacity)
    return o
  }
  /** The sheets over the page at a point (top one first), and what stands under them. */
  const under = (x, y) => {
    const sheets = []
    let rest = document.elementsFromPoint(x, y)
    for (let i = 0; i < rest.length; i++) {
      let sheet = rest[i]
      while (sheet && !covers(sheet)) sheet = sheet.parentElement
      if (!sheet) continue
      const d = pixel(getComputedStyle(sheet).backgroundColor)
      if (d[3] >= 250) break // a full page of its own, not a sheet over one
      const a = (d[3] / 255) * seen(sheet)
      if (a > 0.01) sheets.push([d[0], d[1], d[2], a])
      rest = rest.filter((el) => !sheet.contains(el))
      i = -1
    }
    return { sheets, el: rest[0] || null }
  }
  /** Several sheets as one: 'r,g,b,a', or '' with none. */
  const dimOf = (sheets) => {
    let c = [0, 0, 0], a = 0
    for (const [r, gr, b, sa] of [...sheets].reverse()) {
      const na = sa + a * (1 - sa)
      c = [r, gr, b].map((v, i) => (v * sa + c[i] * a * (1 - sa)) / na)
      a = na
    }
    return a ? c.map(Math.round).join(',') + ',' + a.toFixed(3) : ''
  }`

// Answers when a sheet over the page comes or goes, so the bar follows at once and not at the next poll. It looks only
// after something that can open or close one (a key, a press, focus, a new child of <body>), once the page has drawn.
const WATCH_DIM = (last: string): string => `(() => {
  if (!window.__uctDim) {
    ${DIM_LIB}
    const w = { done: null, last: '' }
    const look = () => {
      if (!w.done) return
      if (dimOf(under(Math.min(240, innerWidth - 1), ${TOP_Y}).sheets) === w.last) return
      const done = w.done
      w.done = null
      done(true)
    }
    let queued = false
    const soon = () => {
      if (queued) return
      queued = true
      requestAnimationFrame(() => setTimeout(() => { queued = false; look() }, 0))
      setTimeout(look, 260) // a sheet that fades in or out
    }
    for (const t of ['keydown', 'pointerup', 'focusin']) addEventListener(t, soon, { capture: true, passive: true })
    if (document.body) new MutationObserver(soon).observe(document.body, { childList: true })
    w.wait = (last) => new Promise((done) => { if (w.done) w.done(false); w.last = last; w.done = done; soon() })
    window.__uctDim = w
  }
  return window.__uctDim.wait(${JSON.stringify(last)})
})()`

const READ_TOP = `(() => {
  ${DIM_LIB}
  // Any CSS color (rgb(), color(srgb ...), oklab(), with alpha) to the opaque rgb() it paints over black, read
  // back from a 1 px canvas: the app parses only rgb().
  const alpha = (c) => {
    g.clearRect(0, 0, 1, 1)
    g.fillStyle = '#000'
    g.fillStyle = c
    g.fillRect(0, 0, 1, 1)
    return g.getImageData(0, 0, 1, 1).data[3]
  }
  const opaque = (c) => {
    g.fillStyle = '#000'
    g.fillRect(0, 0, 1, 1)
    g.fillStyle = c
    g.fillRect(0, 0, 1, 1)
    const d = g.getImageData(0, 0, 1, 1).data
    return 'rgb(' + d[0] + ', ' + d[1] + ', ' + d[2] + ')'
  }
  const paint = (el) => {
    for (; el; el = el.parentElement) {
      const c = getComputedStyle(el).backgroundColor
      if (c && c !== 'transparent' && alpha(c) > 0) return opaque(c)
    }
    return document.body ? opaque(getComputedStyle(document.body).backgroundColor) : ''
  }
  const at = under(Math.min(240, innerWidth - 1), ${TOP_Y})
  const top = paint(at.el)
  const dim = dimOf(at.sheets)
  // Sizes go out in whole SCREEN pixels, as this page draws them at its own zoom.
  const dpr = devicePixelRatio
  let rail = null, line = null, w = null, lw = null, open = false
  for (let el = under(30, 1).el; el; el = el.parentElement) {
    const r = el.getBoundingClientRect()
    if (r.left > 1 || r.right > 260) break
    // The rail pops open over the page on hover (a fixed panel, 60 -> 200px): the corner keeps what it read at rest.
    if (r.right > 62 && getComputedStyle(el).position === 'fixed') { open = true; break }
    if (Math.abs(r.right - 60) <= 2) {
      rail = paint(el)
      w = Math.round(r.right * dpr)
      const cs = getComputedStyle(el)
      if (parseFloat(cs.borderRightWidth) > 0) {
        lw = Math.max(1, Math.round(parseFloat(cs.borderRightWidth) * dpr))
        // Paint the line over the rail on a 1 px canvas and read the pixel back: exact for every color syntax
        // the site's themes use (color-mix() computes to color(srgb ...), which reading digits got wrong).
        try {
          g.fillStyle = rail
          g.fillRect(0, 0, 1, 1)
          g.fillStyle = cs.borderRightColor
          g.fillRect(0, 0, 1, 1)
          const d = g.getImageData(0, 0, 1, 1).data
          line = 'rgb(' + d[0] + ', ' + d[1] + ', ' + d[2] + ')'
        } catch (e) {
          line = null
        }
      }
      break
    }
  }
  return JSON.stringify({ top, dim, rail, line, w, lw, dpr, open })
})()`
const TOP_POLL_MS = 1500
/** After a zoom key the page re-lays out within a frame or two: read it then, not at the next poll. */
/** The tab menu's page is made this long after launch, out of the first page's way. */
const MENU_WARM_MS = 4000
const ZOOM_READS_MS = [0, 30, 90, 250]

const toHex = (n: number): string => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')

const clock = { setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms), clearTimeout: (h: unknown) => clearTimeout(h as NodeJS.Timeout) }

export function createMainWindow(options: MainWindowOptions = {}): MainWindow {
  const stayHidden = options.stayHidden ?? (() => false)
  const start = currentCaptionColors()
  const startBar = barColor(colorrefToCss(start.caption), colorrefToCss(start.text))
  let overlayColor = startBar // what the native window buttons are painted
  // Last launch's bounds, carried onto the right monitor (or the nearest one if it is gone).
  const saved = options.bounds ?? options.placement?.openOptions(MAIN_WINDOW_NAME, '')
  const win = new BrowserWindow({
    ...DEFAULT_SIZE,
    ...(saved ?? {}),
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#0a0a0c',
    title: WINDOW_TITLE,
    titleBarStyle: 'hidden',
    titleBarOverlay: { height: BAR_HEIGHT, color: startBar, symbolColor: colorrefToCss(start.text) },
    // The window's own contents stay empty: the title bar and the tabs are views laid on it.
    webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
  // The title bar page is a view of its own, always the top one, laid over the top of the window.
  const barView = new WebContentsView({
    webPreferences: {
      partition: PARTITION,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      preload: join(__dirname, '../preload/bar.js'),
    },
  })
  barView.setBackgroundColor(startBar)
  win.contentView.addChildView(barView)
  {
    const [w0, h0] = win.getContentSize()
    barView.setBounds(layoutRects({ width: w0, height: h0 }, false).bar)
  }
  const bar = barView.webContents
  const phase = options.onPhase ?? (() => undefined)
  win.once('show', () => phase('shown'))

  // ---- the tabs ----
  const restore = options.restoreTabs && options.restoreTabs.paths.length ? options.restoreTabs : null
  const model = createTabModel(restore ? restore.paths.length : 1, restore ? restore.active : 0)
  const tabs = new Map<number, Tab>()
  model.ids().forEach((id, i) => tabs.set(id, { id, path: restore ? restore.paths[i] : (options.startPath ?? '/'), name: restore?.names?.[i] ?? null }))
  const tabListeners: ((tab: TabHandle) => void)[] = []
  const closedTabs = createClosedTabs()
  const closingTabs = new Set<number>() // contents ids being closed by their tab's X
  let firstTab = true
  let quitting = false // the window is closing: tab views going away are not tabs being closed

  const fullScreen = createFullScreenController({
    isWindowFullScreen: () => win.isFullScreen(),
    setWindowFullScreen: (flag) => win.setFullScreen(flag),
    relayout: () => relayout(),
  })
  function relayout(): void {
    if (win.isDestroyed()) return
    const [width, height] = win.getContentSize()
    const rects = layoutRects({ width, height }, fullScreen.isHtml())
    tabMenu.close()
    for (const t of tabs.values()) t.view?.setBounds(rects.site)
    barView.setBounds(rects.bar)
    findBar.relayout()
  }
  for (const e of ['resize', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen', 'restore'] as const) {
    win.on(e as 'resize', relayout)
  }

  // ---- a tab's right-click menu ----
  const tabMenu = createTabMenuView(win, BAR_HEIGHT, (contents) =>
    contents.on('before-input-event', (event, input) => {
      if (onShortcut(input, 'shell')) event.preventDefault() // the tab keys work with the menu up, and take it away
    }),
  )

  // ---- find in page (Lane D3): Ctrl+F's bar, over the active tab, under the title bar ----
  const findBar = createFindBar(
    {
      win,
      top: () => {
        const [width, height] = win.getContentSize()
        return layoutRects({ width, height }, fullScreen.isHtml()).site.y
      },
      target: () => {
        const s = activeTab().site
        return s && !s.isDestroyed() ? s : null
      },
    },
    (contents) =>
      contents.on('before-input-event', (event, input) => {
        if (onShortcut(input, 'shell')) event.preventDefault() // every app key works from the find box too
      }),
  )
  // A website page saw a Ctrl+F it left alone (the site preload): only the tab on screen opens the bar.
  const onFindOpen = (event: Electron.IpcMainEvent): void => {
    const s = activeTab().site
    if (!s || event.sender !== s || event.senderFrame?.parent !== null || !s.getURL().startsWith(ORIGIN)) return
    findBar.open()
  }
  ipcMain.on(CHANNELS.findOpen, onFindOpen)
  setTimeout(() => {
    if (!win.isDestroyed() && !quitting) tabMenu.warm()
  }, MENU_WARM_MS)
  // The empty bar is dragged by Windows itself, so a press there reaches no page.
  for (const press of [0x00a1, 0x00a4]) win.hookWindowMessage(press, () => tabMenu.close())

  const activeTab = (): Tab => tabs.get(model.active())!

  /** The error page in one tab. */
  const showErrorIn = (t: Tab, kind: ErrorKind): Promise<void> => {
    if (win.isDestroyed() || !t.site || t.site.isDestroyed()) return Promise.resolve()
    // Show the window first: an offline start must not be an invisible process holding the lock.
    // In the tray, the error page waits behind the hidden window instead (a login start before the
    // network is up must not pop a window); the tray icon still offers Open.
    if (!win.isVisible() && !stayHidden()) win.show()
    return t.site.loadURL(`${APP_SHELL_ORIGIN}/error.html?k=${kind}`).catch(() => undefined)
  }

  /** The load guard for a tab, started on `path`: retries, the error page, and Cloudflare challenges. */
  const startSite = (t: Tab, path: string): void => {
    const site = t.site!
    t.guard?.dispose()
    const guard = createLoadGuard({
      appOrigin: ORIGIN,
      startPath: path,
      clock,
      load: (url) => {
        if (!site.isDestroyed()) void site.loadURL(url).catch(() => undefined)
      },
      showError: (kind) => void showErrorIn(t, kind),
      showApp: () => undefined, // the next successful navigation has already replaced the error page
    })
    t.guard = guard
    guard.start()
  }

  // Cloudflare marks an interactive challenge with `cf-mitigated: challenge`; remember it per URL.
  const challenges = new Map<string, string>()

  /** Creates the view for a tab: the same security posture and bridge preload the main window always had. */
  function realize(t: Tab): void {
    if (t.view) return
    const view = new WebContentsView({
      webPreferences: {
        partition: PARTITION,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        preload: join(__dirname, '../preload/index.js'),
        additionalArguments: [`--uct-origin=${ORIGIN}`],
      },
    })
    view.setBackgroundColor('#0a0a0c')
    // Not attached yet: show() attaches only the active tab. A detached view is hidden to its page
    // (document.visibilityState), so the website's own idle rules quiet a background tab.
    const site = view.webContents
    t.view = view
    t.site = site
    const [width, height] = win.getContentSize()
    view.setBounds(layoutRects({ width, height }, fullScreen.isHtml()).site)

    if (firstTab) {
      firstTab = false
      phase('window')
      const onOrigin = (): boolean => !site.isDestroyed() && site.getURL().startsWith(ORIGIN)
      site.on('did-start-navigation', (d) => {
        if (d.isMainFrame && d.url.startsWith(ORIGIN)) phase('loading')
      })
      site.on('dom-ready', () => {
        if (onOrigin()) phase('domReady')
      })
      site.on('did-finish-load', () => {
        if (onOrigin()) phase('loaded')
      })
    }
    // Main-frame loads reach this tab's CURRENT guard (a new-tab page has none until a page is picked).
    wireLoadEvents(
      site,
      {
        onFailLoad: (url: string, code: number) => t.guard?.onFailLoad(url, code),
        onNavigated: (...a: Parameters<LoadGuard['onNavigated']>) => t.guard?.onNavigated(...a),
      } as LoadGuard,
      (url) => challenges.get(url),
    )
    site.on('enter-html-full-screen', () => fullScreen.enter())
    site.on('leave-html-full-screen', () => fullScreen.leave())
    for (const ev of ['did-navigate', 'did-navigate-in-page', 'did-finish-load', 'page-title-updated'] as const) {
      site.on(ev as 'did-navigate', () => {
        pushBar()
        remember()
      })
    }
    site.on('did-finish-load', sendState) // a start in the tray never fires 'hide'
    for (const ev of ['did-finish-load', 'did-navigate-in-page'] as const) {
      site.on(ev as 'did-finish-load', () => {
        if (t.id === model.active()) void readTop()
      })
    }
    site.on('did-finish-load', () => {
      if (t.id === model.active() && !site.isDestroyed()) site.focus()
    })
    site.on('before-input-event', (event, input) => {
      if (onShortcut(input, 'site')) event.preventDefault()
      else if (zoomAction(input)) for (const ms of ZOOM_READS_MS) setTimeout(() => void readTop(), ms)
    })
    // A crashed or closed tab view must never linger in the list.
    site.once('destroyed', () => {
      closingTabs.delete(site.id)
      if (quitting) {
        if ([...tabs.values()].every((x) => !x.site || x.site.isDestroyed())) closer.onSiteDestroyed()
        return
      }
      if (tabs.get(t.id) === t) dropTab(t.id)
    })
    for (const l of tabListeners) l({ site, showError: (k) => showErrorIn(t, k) })
    if (t.path == null) void site.loadURL(`${APP_SHELL_ORIGIN}/newtab.html`).catch(() => undefined)
    else startSite(t, t.path)
  }

  /** Puts the active tab on screen; the others are hidden and throttled (the site goes quiet in them). */
  let shownTab = -1
  function show(): void {
    tabMenu.close() // the tabs are changing under it
    const t = activeTab()
    if (t.id !== shownTab) findBar.close() // find belongs to the page it was opened on
    shownTab = t.id
    realize(t)
    // A background tab is told the desk is hidden: the website's idle mode (quotes, polling) pauses in it,
    // and it catches up the moment it comes back on screen.
    const desk = options.deskState?.()
    for (const x of tabs.values()) {
      if (!x.view || !x.site || x.site.isDestroyed()) continue
      const on = x === t
      x.site.setBackgroundThrottling(!on)
      if (!on && win.contentView.children.includes(x.view)) win.contentView.removeChildView(x.view)
      if (!on) x.site.send(CHANNELS.deskVisibility, 'hidden')
      else if (desk) x.site.send(CHANNELS.deskVisibility, desk)
    }
    if (t.view && !win.contentView.children.includes(t.view)) win.contentView.addChildView(t.view)
    win.contentView.addChildView(barView) // re-adding moves it to the top, over the site
    if (t.site && !t.site.isDestroyed() && win.isFocused()) t.site.focus()
    void readTop()
    pushBar()
    remember()
    sendState()
  }

  function newTab(): void {
    const id = model.add()
    if (id == null) return
    tabs.set(id, { id, path: null })
    show()
  }

  /** Removes a tab whose contents are gone (closed by its X, or destroyed). */
  function dropTab(id: number): void {
    const t = tabs.get(id)
    if (!t) return
    const index = model.ids().indexOf(id)
    if (t.closingPath && model.count() > 1) closedTabs.push({ path: t.closingPath, name: t.name ?? null, index })
    if (!model.close(id)) {
      // It was the last tab (its renderer died and took the view): start a fresh one in its place.
      tabs.delete(id)
      const fresh = model.add()
      if (fresh == null) return
      model.close(id)
      tabs.set(fresh, { id: fresh, path: options.startPath ?? '/' })
    } else {
      tabs.delete(id)
    }
    t.guard?.dispose()
    if (t.view && !win.isDestroyed() && win.contentView.children.includes(t.view)) win.contentView.removeChildView(t.view)
    show()
  }

  /** Ctrl+Shift+T: the last closed tab, its name and its place. */
  function reopenTab(): void {
    if (!model.canAdd()) return
    const was = closedTabs.pop()
    const id = was && model.add()
    if (!was || id == null) return
    tabs.set(id, { id, path: was.path, name: was.name })
    model.move(id, was.index)
    show()
  }

  function openLink(opener: { id: number }, url: string, front: boolean): boolean {
    const path = pagePath(url, ORIGIN)
    if (path == null || win.isDestroyed() || quitting || ![...tabs.values()].some((t) => t.site?.id === opener.id)) return false
    const id = front ? model.add() : model.addBehind()
    if (id == null) return false
    const t: Tab = { id, path }
    tabs.set(id, t)
    if (front) show()
    else {
      realize(t) // it loads now, off screen, so it is ready when the member gets to it
      t.site?.setBackgroundThrottling(true)
      pushBar()
      remember()
    }
    return true
  }

  /** The same page in a new tab, right after this one. */
  function duplicateTab(id: number): void {
    const t = tabs.get(id)
    if (!t) return
    const url = t.site && !t.site.isDestroyed() ? t.site.getURL() : ''
    const at = model.ids().indexOf(id) + 1
    const copy = model.add()
    if (copy == null) return
    tabs.set(copy, { id: copy, path: url.startsWith(`${ORIGIN}/`) ? url.slice(ORIGIN.length) : t.path })
    model.move(copy, at)
    show()
  }

  /** "Close other tabs" / "Close tabs to the right": the tab that was right-clicked stays, and is on screen if the
   * one that was is closing. Each page may ask about its own unsaved text. */
  function closeTabs(keep: number, ids: number[]): void {
    if (ids.includes(model.active())) select(keep)
    for (const id of ids) closeTab(id)
  }

  function rename(id: number, name: string | null): void {
    const t = tabs.get(id)
    if (t) t.name = name
    pushBar() // always: the bar waits for this after a rename
    remember()
  }

  /** The name is typed in the tab itself. */
  function startRename(id: number): void {
    if (!tabs.has(id) || bar.isDestroyed()) return
    bar.focus()
    void bar.executeJavaScript(`window.__uctBarRename && window.__uctBarRename(${id})`).catch(() => undefined)
  }

  function openTabMenu(id: number, x: number): void {
    const t = tabs.get(id)
    const ids = model.ids()
    const index = ids.indexOf(id)
    if (!t || index < 0 || win.isDestroyed()) return
    const site = t.site && !t.site.isDestroyed() ? t.site : null
    const items = tabMenuItems({ renamed: !!t.name, count: ids.length, index, canAdd: model.canAdd(), canReopen: model.canAdd() && closedTabs.count() > 0, canReload: !!site && site.getURL().startsWith(`${ORIGIN}/`) })
    tabMenu.open(x, items, (action) => {
      if (win.isDestroyed()) return
      if (action === 'rename') return startRename(id)
      focusSite()
      if (action === 'reopen') return reopenTab()
      if (!tabs.has(id)) return
      if (action === 'original') rename(id, null)
      else if (action === 'duplicate') duplicateTab(id)
      else if (action === 'reload' && site && !site.isDestroyed()) reloadTab(t, false)
      else if (action === 'close') closeTab(id)
      else if (action === 'closeOthers') closeTabs(id, model.ids().filter((other) => other !== id))
      else if (action === 'closeRight') closeTabs(id, model.ids().slice(model.ids().indexOf(id) + 1))
    })
  }

  /** The tab's X: the page may ask (unsaved text); Leave closes it, Stay keeps it. */
  function closeTab(id: number): void {
    if (model.count() <= 1) return
    const t = tabs.get(id)
    if (!t) return
    // A page we can load again; on the error page, the page it was trying for; an empty New tab is not worth keeping.
    t.closingPath = (t.site && !t.site.isDestroyed() && pagePath(t.site.getURL(), ORIGIN)) || t.path
    if (!t.site || t.site.isDestroyed()) return dropTab(id)
    closingTabs.add(t.site.id)
    t.site.close({ waitForBeforeUnload: true })
  }

  const select = (id: number): void => {
    if (model.select(id)) show()
  }

  // ---- keyboard: the usual tab keys, from whichever tab has focus (keys.ts is the table) ----
  // `from`: 'site' is a tab's own contents. Ctrl+F there is the page's first (its own Find wins; the site preload opens
  // ours when the page leaves the key alone), so it is only taken here from the app's own views ('shell').
  function onShortcut(input: Electron.Input, from: 'site' | 'shell'): boolean {
    const k = shellKeyAction(input)
    if (!k) return false
    switch (k.action) {
      case 'new-tab':
        return newTab(), true
      case 'reopen-tab':
        return reopenTab(), true
      case 'close-tab':
        return closeTab(model.active()), true
      case 'next-tab':
        return model.cycle(1), show(), true
      case 'prev-tab':
        return model.cycle(-1), show(), true
      case 'go-to-tab':
        if (model.selectIndex(k.n!) != null) show()
        return true
      case 'back':
      case 'forward': {
        const h = activeTab().site?.navigationHistory
        if (h && k.action === 'back' && h.canGoBack()) h.goBack()
        if (h && k.action === 'forward' && h.canGoForward()) h.goForward()
        return true
      }
      case 'reload':
      case 'reload-hard':
        reloadTab(activeTab(), k.action === 'reload-hard')
        return true
      case 'find':
        if (from === 'site') return false
        findBar.open()
        return true
      case 'find-next':
      case 'find-prev':
        findBar.step(k.action === 'find-next')
        return true
      case 'shortcuts':
        options.onShortcutsList?.()
        return true
    }
    return false
  }

  // F5 / Ctrl+R (Lane D3). A website page reloads in place: the site brings back the member's desk, tabs, chart and
  // settings itself, as after any reload. The app's error page tries again (its own Try again). Unsaved text in the
  // page asks first (askLeave), as closing its tab does.
  const reloadingTabs = new Set<number>()
  function reloadTab(t: Tab, hard: boolean): void {
    const site = t.site
    if (!site || site.isDestroyed()) return
    const plan = reloadPlan(site.getURL(), ORIGIN, APP_SHELL_ORIGIN)
    if (plan === 'retry') return t.guard?.retry()
    if (plan !== 'reload') return
    reloadingTabs.add(site.id)
    if (hard) site.reloadIgnoringCache()
    else site.reload()
  }
  bar.on('before-input-event', (event, input) => {
    if (onShortcut(input, 'shell')) event.preventDefault()
  })

  // ---- the active tab's top color: the tab and the page under it are one surface ----
  let tabBg: string | null = null
  let dim = '' // the sheet over the page, 'r,g,b,a' ('' with none)
  let railBg: string | null = null
  let railLine: string | null = null
  let railWidth: number | null = null
  let lineWidth: number | null = null
  const asHex = (value: unknown): string | null => {
    const rgb = parseCssColor(value)
    return rgb ? `#${toHex(rgb.r)}${toHex(rgb.g)}${toHex(rgb.b)}` : null
  }
  async function readTop(): Promise<void> {
    const site = activeTab().site
    if (!site || site.isDestroyed() || site.isLoading()) return
    const value: unknown = await site.executeJavaScript(READ_TOP).catch(() => null)
    let read: { top?: unknown; dim?: unknown; rail?: unknown; line?: unknown; w?: unknown; lw?: unknown; dpr?: unknown; open?: unknown } = {}
    try {
      const parsed: unknown = typeof value === 'string' ? JSON.parse(value) : null
      if (parsed && typeof parsed === 'object') read = parsed as typeof read
    } catch {
      /* nothing usable: the defaults */
    }
    // The rail's width and line as the bar sees them: the page reports whole screen pixels at its own zoom, and one
    // bar px is (page dpr / page zoom * bar zoom) of those. Never rounded here: 0.05 px off is a screen pixel off.
    if (site.isDestroyed()) return
    const perPx = typeof read.dpr === 'number' && read.dpr > 0 ? (read.dpr / site.getZoomFactor()) * (bar.isDestroyed() ? 1 : bar.getZoomFactor() || 1) : 1
    const w = typeof read.w === 'number' ? read.w / perPx : null
    const lw = typeof read.lw === 'number' ? read.lw / perPx : null
    // While the rail is popped open its edge is not under the corner: keep the corner as it was at rest (its color,
    // line and width), so hovering the rail changes nothing up here.
    const open = read.open === true
    const next = [asHex(read.top), open ? railBg : asHex(read.rail), open ? railLine : asHex(read.line), open ? railWidth : w, open ? lineWidth : lw] as const
    const nextDim = typeof read.dim === 'string' ? read.dim : ''
    if (nextDim !== dim) {
      dim = nextDim
      pushBar()
    }
    watchDim(site)
    if (next[0] === tabBg && next[1] === railBg && next[2] === railLine && next[3] === railWidth && next[4] === lineWidth) return
    ;[tabBg, railBg, railLine, railWidth, lineWidth] = next
    pushBar()
  }
  // One question at a time waits in the page for the sheet to change; asking again (every read does) answers the last
  // one "no". So a page that reloads or goes away is simply asked again.
  function watchDim(site: WebContents): void {
    site
      .executeJavaScript(WATCH_DIM(dim))
      .catch(() => null)
      .then((changed: unknown) => {
        if (changed === true && !site.isDestroyed() && activeTab().site === site) void readTop()
      })
  }
  const topTimer = setInterval(() => void readTop(), TOP_POLL_MS)

  // ---- title bar page ----
  void bar.loadURL(`${APP_SHELL_ORIGIN}/bar.html`).catch(() => undefined)
  function pushBar(): void {
    if (bar.isDestroyed() || bar.isLoading()) return
    const colors = currentCaptionColors()
    const site = activeTab().site
    const live = site && !site.isDestroyed() ? site : undefined
    const state = barState({
      canGoBack: live?.navigationHistory.canGoBack() ?? false,
      canGoForward: live?.navigationHistory.canGoForward() ?? false,
      bg: colorrefToCss(colors.caption),
      fg: colorrefToCss(colors.text),
      canAdd: model.canAdd(),
      dim,
      tabBg,
      railBg,
      railLine,
      railWidth,
      lineWidth,
      tabs: model.ids().map((id) => {
        const t = tabs.get(id)!
        const s = t.site && !t.site.isDestroyed() ? t.site : undefined
        // A view that has not loaded yet has no URL: name the tab by what it is opening, or it is first drawn as
        // "UCT Intelligence" and changes name and width a moment later (owner 12-17).
        const url = (s && s.getURL()) || (t.path != null ? ORIGIN + t.path : '')
        const isNew = url ? url.startsWith(`${APP_SHELL_ORIGIN}/newtab.html`) : t.path == null
        return {
          id,
          label: t.name ? t.name : isNew ? 'New tab' : tabLabel(s ? s.getTitle() : '', url, ORIGIN),
          icon: isNew ? 'new' : iconFor(url, ORIGIN),
          active: id === model.active(),
        }
      }),
    })
    void bar.executeJavaScript(barScript(state)).catch(() => undefined)
    // The native window buttons wear the bar's color.
    const buttons = under(state.bar, state.dim)
    if (buttons !== overlayColor && !win.isDestroyed()) {
      overlayColor = buttons
      win.setTitleBarOverlay({ height: BAR_HEIGHT, color: buttons, symbolColor: under(state.fg, state.dim) })
    }
  }
  // 'did-finish-load' can still report isLoading(), which pushBar skips: push again once loading has stopped,
  // or a reloaded bar page stays empty until some later change.
  bar.on('did-finish-load', () => {
    if (bar.getZoomLevel() !== 0) bar.setZoomLevel(0) // a zoom saved by an older version
    pushBar()
  })
  bar.on('did-stop-loading', pushBar)
  bar.on('page-title-updated', (event) => forceTitle(event, win))
  const offTheme = onThemeChange((colors) => {
    if (!win.isDestroyed()) {
      const bg = colorrefToCss(colors.caption)
      const fg = colorrefToCss(colors.text)
      overlayColor = barColor(bg, fg)
      win.setTitleBarOverlay({ height: BAR_HEIGHT, color: overlayColor, symbolColor: fg })
    }
    pushBar()
  })

  /** What to remember for next launch: each opened tab's current page, an unopened one's saved path. */
  function remember(): void {
    if (!options.saveTabs || quitting) return
    const urls = model.ids().map((id) => {
      const t = tabs.get(id)!
      if (t.site && !t.site.isDestroyed()) return t.site.getURL()
      return t.path != null ? ORIGIN + t.path : ''
    })
    options.saveTabs(savedTabs(urls, model.ids().indexOf(model.active()), ORIGIN, model.ids().map((id) => tabs.get(id)!.name ?? null)))
  }

  // ---- bar actions: only from bar.html's own top frame ----
  const barId = (): number => bar.id
  const onBack = makeBackHandler({
    barId,
    canGoBack: () => activeTab().site?.navigationHistory.canGoBack() ?? false,
    goBack: () => activeTab().site?.navigationHistory.goBack(),
  })
  const onForward = makeBarHandler(barId, () => {
    const h = activeTab().site?.navigationHistory
    if (h?.canGoForward()) h.goForward()
  })
  const onNewTab = makeBarHandler(barId, () => newTab())
  const onSelect = makeBarHandler(barId, (id) => select(id!), true)
  const onClose = makeBarHandler(barId, (id) => closeTab(id!), true)
  // A tab dragged to a new place: only the order changes (no view moves), then the bar and tabs.json follow.
  const onMove = makeBarHandler(
    barId,
    (id, index) => {
      if (!model.move(id!, index!)) return
      pushBar()
      remember()
    },
    true,
    true,
  )
  ipcMain.on(CHANNELS.barBack, onBack)
  ipcMain.on(CHANNELS.barForward, onForward)
  ipcMain.on(CHANNELS.barNewTab, onNewTab)
  ipcMain.on(CHANNELS.barSelectTab, onSelect)
  ipcMain.on(CHANNELS.barCloseTab, onClose)
  ipcMain.on(CHANNELS.barMoveTab, onMove)
  const onTabMenu = makeTabMenuHandler(barId, openTabMenu)
  const onMenuPick = makeMenuPickHandler(() => tabMenu.contentsId(), (action) => tabMenu.answer(action))
  ipcMain.on(CHANNELS.menuPick, onMenuPick)
  const onRename = makeRenameHandler(barId, (id, name) => rename(id, cleanTabName(name)))
  ipcMain.on(CHANNELS.barTabMenu, onTabMenu)
  ipcMain.on(CHANNELS.barRenameTab, onRename)
  const onRenameStart = makeBarHandler(barId, (id) => startRename(id!), true)
  ipcMain.on(CHANNELS.barRenameStart, onRenameStart)

  // The new-tab page picks a page by key; only from newtab.html's top frame, inside one of our tabs.
  const onNewTabOpen = (event: Electron.IpcMainEvent, key: unknown): void => {
    if (!isNewTabSender(event)) return
    const t = [...tabs.values()].find((x) => x.site === event.sender)
    const page = NEW_TAB_PAGES.find((p) => p.key === key)
    if (!t || !page || !t.site || t.site.isDestroyed()) return
    t.path = page.path
    startSite(t, page.path)
  }
  ipcMain.on(CHANNELS.newTabOpen, onNewTabOpen)

  // `retry` is callable only from an error page shown in one of the tab views, through its own sender check.
  const onRetry = (event: Electron.IpcMainEvent): void => {
    const t = [...tabs.values()].find((x) => x.site === event.sender)
    if (t?.guard) makeRetryHandler(t.site, t.guard, isShellSender)(event)
  }
  ipcMain.on(CHANNELS.retry, onRetry)

  // ---- a tab's X while its page asks to stay (unsaved text) ----
  // Registered here, ahead of index.ts's quit listener: a tab closed by its X is never a quit.
  const askLeave = (site: WebContents, event: Electron.Event): void => {
    if (reloadingTabs.has(site.id)) {
      reloadingTabs.delete(site.id)
      const reload =
        dialog.showMessageBoxSync(win, {
          type: 'question',
          message: 'This page has unsaved text. Reload anyway?',
          buttons: ['Reload', 'Keep it'],
          defaultId: 1,
          cancelId: 1,
        }) === 0
      if (reload) event.preventDefault() // preventDefault lets the unload go ahead
      return
    }
    if (!closingTabs.has(site.id)) return
    const leave =
      dialog.showMessageBoxSync(win, {
        type: 'question',
        message: 'This tab has unsaved text. Close it anyway?',
        buttons: ['Close tab', 'Keep it'],
        defaultId: 1,
        cancelId: 1,
      }) === 0
    if (leave) event.preventDefault() // preventDefault lets the unload go ahead
    else {
      closingTabs.delete(site.id)
      for (const t of tabs.values()) if (t.site === site) t.closingPath = null
    }
  }
  tabListeners.push(({ site }) => site.on('will-prevent-unload', (e) => askLeave(site, e)))
  // A reload that started (no unsaved text asked) is over: a later leave is not this reload's question.
  tabListeners.push(({ site }) =>
    site.on('did-start-navigation', (d) => {
      if (d.isMainFrame && !d.isSameDocument) reloadingTabs.delete(site.id)
    }),
  )

  const sendState = (): void => {
    if (win.isDestroyed()) return
    const state = windowState(win)
    for (const t of tabs.values()) if (t.site && !t.site.isDestroyed()) t.site.send(CHANNELS.windowState, state)
  }
  for (const e of ['maximize', 'unmaximize', 'minimize', 'restore', 'enter-full-screen', 'leave-full-screen', 'hide', 'show'] as const) {
    win.on(e as 'maximize', sendState)
  }

  // ---- focus: typing goes to the active tab ----
  const focusSite = (): void => {
    const s = activeTab().site
    if (s && !s.isDestroyed()) s.focus()
  }
  win.on('focus', focusSite)

  // The session-wide header hook, once: challenge headers for any tab's main frame.
  const session = bar.session
  session.webRequest.onHeadersReceived((details, callback) => {
    if (details.resourceType === 'mainFrame' && [...tabs.values()].some((t) => t.site && details.webContentsId === t.site.id)) {
      const v = headerValue(details.responseHeaders, 'cf-mitigated')
      if (v) challenges.set(details.url, v)
      else challenges.delete(details.url)
    }
    callback({})
  })

  // ---- closing: tab views are not unloaded by closing the window, so do it explicitly ----
  const closer = createSiteCloser({
    clock,
    closeSite: (waitForBeforeUnload) => {
      quitting = true
      const live = [...tabs.values()].filter((t) => t.site && !t.site.isDestroyed())
      if (!live.length) return closer.onSiteDestroyed()
      for (const t of live) t.site!.close({ waitForBeforeUnload })
    },
    closeWindow: () => {
      if (!win.isDestroyed()) win.close()
    },
  })

  // The active tab first, so the window has its page as soon as it shows.
  show()

  // Show at once (speed plan 4.4): the window paints its own dark background, so there is no white
  // flash, and the member sees the app the moment it starts instead of after the title bar page loads.
  // Placement first: a window that was maximized comes back maximized (maximize() also shows it).
  // Started in the tray: nothing shows now; placement and the window wait for the first open.
  const place = (): void => {
    if (!options.bounds) options.placement?.onCreated(win, MAIN_WINDOW_NAME)
  }
  if (stayHidden()) {
    win.once('show', place)
  } else if (options.showEarly === false) {
    win.once('ready-to-show', () => {
      if (stayHidden()) return
      place()
      if (!win.isVisible()) win.show()
      focusSite()
    })
  } else {
    place()
    if (!win.isVisible()) win.show()
    focusSite()
  }

  win.on('closed', () => {
    quitting = true
    clearInterval(topTimer)
    if (!bar.isDestroyed()) bar.close()
    for (const t of tabs.values()) t.guard?.dispose()
    offTheme()
    ipcMain.removeListener(CHANNELS.retry, onRetry)
    ipcMain.removeListener(CHANNELS.findOpen, onFindOpen)
    findBar.dispose()
    ipcMain.removeListener(CHANNELS.barBack, onBack)
    ipcMain.removeListener(CHANNELS.barForward, onForward)
    ipcMain.removeListener(CHANNELS.barNewTab, onNewTab)
    ipcMain.removeListener(CHANNELS.barSelectTab, onSelect)
    ipcMain.removeListener(CHANNELS.barCloseTab, onClose)
    ipcMain.removeListener(CHANNELS.barMoveTab, onMove)
    ipcMain.removeListener(CHANNELS.barTabMenu, onTabMenu)
    ipcMain.removeListener(CHANNELS.menuPick, onMenuPick)
    tabMenu.dispose()
    ipcMain.removeListener(CHANNELS.barRenameTab, onRename)
    ipcMain.removeListener(CHANNELS.barRenameStart, onRenameStart)
    ipcMain.removeListener(CHANNELS.newTabOpen, onNewTabOpen)
    for (const t of tabs.values()) if (t.site && !t.site.isDestroyed()) t.site.close() // never leak a view past its window
  })

  return {
    win,
    get site() {
      return activeTab().site!
    },
    sites: () => [...tabs.values()].flatMap((t) => (t.site && !t.site.isDestroyed() ? [t.site] : [])),
    isTab: (c) => [...tabs.values()].some((t) => t.site?.id === c.id),
    isClosingTab: (c) => closingTabs.has(c.id),
    isBackground: (c) => [...tabs.values()].some((t) => t.site?.id === c.id && t.id !== model.active()),
    onTab(cb) {
      tabListeners.push(cb)
      for (const t of tabs.values()) if (t.site && !t.site.isDestroyed()) cb({ site: t.site, showError: (k) => showErrorIn(t, k) })
    },
    bar,
    get guard() {
      const t = activeTab()
      if (!t.guard && t.site) startSite(t, t.path ?? options.startPath ?? '/')
      return t.guard!
    },
    closer,
    showError: (kind) => showErrorIn(activeTab(), kind),
    openLink,
    closeOtherTabs() {
      closedTabs.clear()
      for (const id of model.ids()) {
        if (id === model.active()) continue
        const t = tabs.get(id)!
        model.close(id)
        tabs.delete(id)
        t.guard?.dispose()
        if (t.view && !win.isDestroyed()) win.contentView.removeChildView(t.view)
        if (t.site && !t.site.isDestroyed()) t.site.close()
      }
      show()
    },
  }
}
