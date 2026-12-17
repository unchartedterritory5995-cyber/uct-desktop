// A tab's right-click menu (owner 12-17), drawn by us in the house style (pages/menu.html). It is a see-through view
// laid over the tab's page, below the bar: the bar page is only as tall as the bar, and a native menu looks like
// Chrome's. Made once, a moment after launch, and kept: it has to open at once.
import { WebContentsView, type BrowserWindow, type WebContents } from 'electron'
import { join } from 'node:path'
import { PARTITION } from '../config'
import { APP_SHELL_ORIGIN } from '../app-shell'
import type { TabMenuItem } from './tab-menu-items'

export interface TabMenuView {
  /** Opens at `x` (window px). `done` hears the action, or '' when dismissed; never after another open or a close. */
  open(x: number, items: (TabMenuItem | null)[], done: (action: string) => void): void
  /** Takes it away without an answer. */
  close(): void
  isOpen(): boolean
  /** Its page answered. */
  answer(action: string): void
  contentsId(): number
  warm(): void
  dispose(): void
}

export function createTabMenuView(win: BrowserWindow, barHeight: number, onCreated: (contents: WebContents) => void): TabMenuView {
  let view: WebContentsView | null = null
  let ready: Promise<void> = Promise.resolve()
  let done: ((action: string) => void) | null = null

  function ensure(): WebContentsView {
    if (view && !view.webContents.isDestroyed()) return view
    const v = new WebContentsView({
      webPreferences: {
        partition: PARTITION,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        preload: join(__dirname, '../preload/menu.js'),
      },
    })
    view = v
    v.setBackgroundColor('#00000000')
    const wc = v.webContents
    ready = wc.loadURL(`${APP_SHELL_ORIGIN}/menu.html`).catch(() => undefined)
    wc.on('blur', close) // a click on the bar, another window, or the desktop
    wc.on('render-process-gone', () => {
      close()
      if (view === v) view = null
      if (!wc.isDestroyed()) wc.close()
    })
    onCreated(wc)
    return v
  }

  function close(): void {
    if (!done) return
    done = null
    if (!view || view.webContents.isDestroyed() || win.isDestroyed()) return
    void view.webContents.executeJavaScript('window.__uctMenuHide && window.__uctMenuHide()').catch(() => undefined)
    if (win.contentView.children.includes(view)) win.contentView.removeChildView(view)
  }

  return {
    open(x, items, onDone) {
      close()
      const v = ensure()
      done = onDone
      void ready.then(() => {
        if (done !== onDone || win.isDestroyed() || v.webContents.isDestroyed()) return
        const [width, height] = win.getContentSize()
        v.setBounds({ x: 0, y: barHeight, width, height: Math.max(0, height - barHeight) })
        win.contentView.addChildView(v)
        v.webContents.focus()
        void v.webContents.executeJavaScript(`window.__uctMenu && window.__uctMenu(${JSON.stringify({ x, items })})`).catch(() => undefined)
      })
    },
    close,
    isOpen: () => done !== null,
    answer(action) {
      const d = done
      close()
      d?.(action)
    },
    contentsId: () => (view && !view.webContents.isDestroyed() ? view.webContents.id : -1),
    warm: () => void ensure(),
    dispose() {
      done = null
      if (view && !view.webContents.isDestroyed()) view.webContents.close()
      view = null
    },
  }
}
