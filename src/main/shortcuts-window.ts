// The Keyboard shortcuts window (Lane D3): one small window over the desk, opened by Ctrl+/, Help > Keyboard
// shortcuts or the tray menu. A second open brings the same window forward. Esc or Ctrl+/ closes it.
import { BrowserWindow } from 'electron'
import { PARTITION } from './config'
import { APP_SHELL_ORIGIN } from './app-shell'
import { SHORTCUT_SECTIONS } from './shortcut-list'
import { pageKeyAction } from '../shared/page-keys'

let current: BrowserWindow | null = null

export function openShortcutsWindow(parent?: BrowserWindow | null): void {
  if (current && !current.isDestroyed()) {
    if (current.isMinimized()) current.restore()
    current.show()
    current.focus()
    return
  }
  const owner = parent && !parent.isDestroyed() && parent.isVisible() ? parent : undefined
  const win = new BrowserWindow({
    width: 600,
    height: 720,
    minWidth: 460,
    minHeight: 360,
    show: false,
    parent: owner,
    autoHideMenuBar: true,
    minimizable: false,
    maximizable: false,
    title: 'Keyboard shortcuts',
    backgroundColor: '#0d0e10',
    webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
  current = win
  win.setMenuBarVisibility(false)
  const wc = win.webContents
  win.on('page-title-updated', (e) => e.preventDefault())
  wc.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return
    if (input.key === 'Escape' || pageKeyAction(input) === 'shortcuts') {
      event.preventDefault()
      win.close()
    }
  })
  wc.once('did-finish-load', () => {
    void wc.executeJavaScript(`window.__uctShortcuts && window.__uctShortcuts(${JSON.stringify(SHORTCUT_SECTIONS)})`).catch(() => undefined)
    if (!win.isDestroyed()) win.show()
  })
  win.on('closed', () => {
    if (current === win) current = null
  })
  void wc.loadURL(`${APP_SHELL_ORIGIN}/shortcuts.html`).catch(() => undefined)
}
