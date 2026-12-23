// Find in page (Lane D3, 2026-12-22): Ctrl+F opens a small bar at the top right of the page, as in Chrome (pages/find.html,
// our own house-style panel). It is a view of its own laid over the page, so the text typed into it is never one of
// the matches. Enter / F3 next, Shift+Enter / Shift+F3 previous, Esc closes. The decisions are in find-logic.ts.
import { ipcMain, WebContentsView, type BrowserWindow, type WebContents } from 'electron'
import { join } from 'node:path'
import { PARTITION } from '../config'
import { APP_SHELL_ORIGIN, isFindSender } from '../app-shell'
import { CHANNELS } from '../../shared/contract'
import { createFindSession, findBarRect, type FindResult } from './find-logic'

export interface FindHost {
  win: BrowserWindow
  /** Where the page starts (under the title bar in the main window, 0 in a pop-out). */
  top(): number
  /** The page to search now (the active tab), or null. */
  target(): WebContents | null
}

export interface FindBar {
  open(): void
  close(): void
  /** F3 / Shift+F3: the next or previous match (opens the bar when it is closed). */
  step(forward: boolean): void
  isOpen(): boolean
  relayout(): void
  contentsId(): number
  dispose(): void
}

const MAX_TEXT = 500

export function createFindBar(host: FindHost, onCreated: (contents: WebContents) => void): FindBar {
  const { win } = host
  let view: WebContentsView | null = null
  let ready: Promise<void> = Promise.resolve()
  let open = false
  let bound: WebContents | null = null // the page being searched while the bar is up
  const session = createFindSession()

  const call = (js: string): void => {
    if (view && !view.webContents.isDestroyed()) void view.webContents.executeJavaScript(js).catch(() => undefined)
  }
  const pushLabel = (): void => call(`window.__uctFindLabel && window.__uctFindLabel(${JSON.stringify(session.label())})`)

  const onFound = (_e: unknown, r: FindResult): void => {
    if (session.result(r)) pushLabel()
  }
  const onNavigate = (d: { isMainFrame: boolean; isSameDocument: boolean }): void => {
    if (d.isMainFrame && !d.isSameDocument) close()
  }
  function bind(t: WebContents | null): void {
    if (bound === t) return
    if (bound && !bound.isDestroyed()) {
      bound.removeListener('found-in-page', onFound as never)
      bound.removeListener('did-start-navigation', onNavigate as never)
    }
    bound = t
    if (t) {
      t.on('found-in-page', onFound as never)
      t.on('did-start-navigation', onNavigate as never)
      t.once('destroyed', () => {
        if (bound === t) {
          bound = null
          close()
        }
      })
    }
  }

  function search(text: string, forward: boolean, next: boolean): void {
    const t = bound
    if (!t || t.isDestroyed()) return
    const req = session.request(text.slice(0, MAX_TEXT), forward, next)
    if (req.kind === 'stop') {
      t.stopFindInPage('clearSelection')
      pushLabel()
      return
    }
    session.sent(t.findInPage(req.text, req.options))
  }

  const onQuery = (event: Electron.IpcMainEvent, text: unknown, forward: unknown, next: unknown): void => {
    if (!view || event.sender !== view.webContents || !isFindSender(event) || typeof text !== 'string') return
    search(text, forward !== false, next === true)
  }
  const onClose = (event: Electron.IpcMainEvent): void => {
    if (!view || event.sender !== view.webContents || !isFindSender(event)) return
    close()
  }
  ipcMain.on(CHANNELS.findQuery, onQuery)
  ipcMain.on(CHANNELS.findClose, onClose)

  function ensure(): WebContentsView {
    if (view && !view.webContents.isDestroyed()) return view
    const v = new WebContentsView({
      webPreferences: {
        partition: PARTITION,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        preload: join(__dirname, '../preload/find.js'),
      },
    })
    view = v
    v.setBackgroundColor('#00000000')
    const wc = v.webContents
    ready = wc.loadURL(`${APP_SHELL_ORIGIN}/find.html`).catch(() => undefined)
    wc.on('render-process-gone', () => {
      if (view === v) view = null
      open = false
      bind(null)
      if (!wc.isDestroyed()) wc.close()
    })
    onCreated(wc)
    return v
  }

  function relayout(): void {
    if (!open || !view || win.isDestroyed()) return
    const [width] = win.getContentSize()
    view.setBounds(findBarRect(width, host.top()))
  }

  function show(): void {
    const t = host.target()
    if (!t || t.isDestroyed() || win.isDestroyed()) return
    if (bound !== t) {
      session.reset()
      bind(t)
    }
    const v = ensure()
    open = true
    void ready.then(() => {
      if (!open || win.isDestroyed() || v.webContents.isDestroyed()) return
      relayout()
      win.contentView.addChildView(v) // (re-)adding puts it on top of the page
      v.webContents.focus()
      call('window.__uctFindOpen && window.__uctFindOpen()') // selects the text; the page asks again if it has one
    })
  }

  function close(): void {
    if (!open) return
    open = false
    const t = bound
    bind(null)
    session.reset()
    if (t && !t.isDestroyed()) t.stopFindInPage('keepSelection') // the match you were on stays selected, as in Chrome
    if (view && !win.isDestroyed() && win.contentView.children.includes(view)) win.contentView.removeChildView(view)
    if (t && !t.isDestroyed() && !win.isDestroyed() && win.isFocused()) t.focus()
  }

  return {
    open: show,
    close,
    step(forward) {
      if (!open) return show()
      if (session.text()) search(session.text(), forward, true)
    },
    isOpen: () => open,
    relayout,
    contentsId: () => (view && !view.webContents.isDestroyed() ? view.webContents.id : -1),
    dispose() {
      close()
      ipcMain.removeListener(CHANNELS.findQuery, onQuery)
      ipcMain.removeListener(CHANNELS.findClose, onClose)
      if (view && !view.webContents.isDestroyed()) view.webContents.close()
      view = null
    },
  }
}
