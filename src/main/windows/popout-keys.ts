// The page keys in a popped-out window (Lane D3): F5 / Ctrl+R reload a website page, Ctrl+F finds in it (the site
// preload asks, as in a tab), F3 steps through matches, Ctrl+/ opens the Keyboard shortcuts. A board or widget popped
// out as a portal (about:blank, drawn by the main window's page) is never reloaded: that would empty the board.
// The main window's tabs answer these in main-window.ts; this covers every other app window.
import { BrowserWindow, ipcMain, type WebContents } from 'electron'
import { APP_SHELL_ORIGIN } from '../app-shell'
import { CHANNELS } from '../../shared/contract'
import { pageKeyAction, reloadPlan } from '../../shared/page-keys'
import { createFindBar, type FindBar } from './find-bar'

export interface PopoutKeysDeps {
  origin: string
  /** The main window (its tabs are main-window.ts's), or null before it exists. */
  mainWindow(): BrowserWindow | null
  openShortcuts(parent: BrowserWindow): void
}

export function installPopoutKeys(deps: PopoutKeysDeps): { onContents(wc: WebContents): void } {
  const finds = new Map<number, FindBar>()

  /** The pop-out whose own page `wc` is, or null (a tab, the title bar, a shell page, the main window). */
  function popoutOf(wc: WebContents): BrowserWindow | null {
    if (wc.isDestroyed()) return null
    const w = BrowserWindow.fromWebContents(wc)
    if (!w || w.isDestroyed() || w === deps.mainWindow() || w.webContents !== wc) return null
    if (wc.getURL().startsWith(`${APP_SHELL_ORIGIN}/`)) return null // the Keyboard shortcuts window has its own keys
    return w
  }

  function findFor(w: BrowserWindow): FindBar {
    let f = finds.get(w.id)
    if (f) return f
    const page = w.webContents
    f = createFindBar({ win: w, top: () => 0, target: () => (page.isDestroyed() ? null : page) }, (barContents) =>
      barContents.on('before-input-event', (event, input) => {
        if (input.type === 'keyDown' && act(w, page, input)) event.preventDefault()
      }),
    )
    finds.set(w.id, f)
    const id = w.id
    w.on('resize', () => finds.get(id)?.relayout())
    w.once('closed', () => {
      finds.get(id)?.dispose()
      finds.delete(id)
    })
    return f
  }

  /** One key in the pop-out (its page or its find box). True: ours, the page does not get it. */
  function act(w: BrowserWindow, page: WebContents, input: Electron.Input): boolean {
    const k = pageKeyAction(input)
    if (!k || k === 'find') return false // Ctrl+F is the page's first; the preload asks for the bar
    if (k === 'reload' || k === 'reload-hard') {
      if (page.isDestroyed() || reloadPlan(page.getURL(), deps.origin, APP_SHELL_ORIGIN) !== 'reload') return false
      if (k === 'reload-hard') page.reloadIgnoringCache()
      else page.reload()
      return true
    }
    if (k === 'shortcuts') {
      deps.openShortcuts(w)
      return true
    }
    const f = finds.get(w.id)
    if (!f) return false // F3 with no find yet: the page's key
    f.step(k === 'find-next')
    return true
  }

  ipcMain.on(CHANNELS.findOpen, (event) => {
    const w = popoutOf(event.sender)
    if (!w || event.senderFrame?.parent !== null || !event.sender.getURL().startsWith(deps.origin)) return
    findFor(w).open()
  })

  return {
    onContents(wc) {
      wc.on('before-input-event', (event, input) => {
        if (input.type !== 'keyDown') return
        const w = popoutOf(wc)
        if (w && act(w, wc, input)) event.preventDefault()
      })
    },
  }
}
