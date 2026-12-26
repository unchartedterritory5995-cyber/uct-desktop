import type { MenuItemConstructorOptions } from 'electron'
import { GLOBAL_HOTKEY_MENU_LABEL } from './global-hotkey'

export interface MenuActions {
  onAbout(): void
  onCopyDiagnostics(): void
  onResetAppData(): void
  onQuit(): void
  /** Help > Keyboard shortcuts (Lane D3). Ctrl+/ is answered in keys.ts, so the menu only shows the key. */
  onShortcuts(): void
  /** Help > Send crash reports (Lane D3): the member's choice, on by default (crash-reports.ts). */
  crashReports: { checked: boolean; set(on: boolean): void }
  /** Help > "Ctrl+Alt+U opens UCT search (from any app)" (Lane DK): off by default (global-hotkey.ts). */
  globalHotkey: { checked: boolean; set(on: boolean): void }
}

// Zoom is owned by windows/zoom.ts, so no zoom roles appear here.
export function buildMenuTemplate(a: MenuActions): MenuItemConstructorOptions[] {
  return [
    { label: 'File', submenu: [{ label: 'Quit', click: a.onQuit }] },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'Help',
      submenu: [
        { label: 'Keyboard shortcuts', accelerator: 'Ctrl+/', registerAccelerator: false, click: a.onShortcuts },
        { type: 'separator' },
        { label: 'About UCT Intelligence', click: a.onAbout },
        { label: 'Copy Diagnostics', click: a.onCopyDiagnostics },
        crashReportsItem(a.crashReports),
        globalHotkeyItem(a.globalHotkey),
        { type: 'separator' },
        { label: 'Reset app data...', click: a.onResetAppData },
      ],
    },
  ]
}

/** The "Send crash reports" checkbox, the same in the Help menu and the tray menu. */
export function crashReportsItem(c: MenuActions['crashReports']): MenuItemConstructorOptions {
  return { label: 'Send crash reports', type: 'checkbox', checked: c.checked, click: (item) => c.set(item.checked) }
}

/** The global shortcut's checkbox, the same in the Help menu and the tray menu. The label names the key, so it is not
 *  also an accelerator (that would be a second, window-only, registration). */
export function globalHotkeyItem(c: MenuActions['globalHotkey']): MenuItemConstructorOptions {
  return { label: GLOBAL_HOTKEY_MENU_LABEL, type: 'checkbox', checked: c.checked, click: (item) => c.set(item.checked) }
}

/** Storage cleared by "Reset app data". Cookies (the sign-in) are a separate choice. */
export type StorageName = 'cookies' | 'filesystem' | 'indexdb' | 'localstorage' | 'shadercache' | 'serviceworkers' | 'cachestorage'

export function resetStorages(includeCookies: boolean): StorageName[] {
  const storages: StorageName[] = ['localstorage', 'indexdb', 'cachestorage', 'serviceworkers', 'filesystem', 'shadercache']
  return includeCookies ? [...storages, 'cookies'] : storages
}

export interface ResetSteps {
  destroyChildren(): void
  /** Load the neutral shell page in the main window, so the site's unload handlers run first. */
  showShell(): Promise<void> | void
  clearStorage(includeCookies: boolean): Promise<void>
  loadSite(): void
}

/**
 * Order matters: popups first (a closing board must not rewrite records), the shell page next (the
 * site's beforeunload flush runs now, before the wipe), then the wipe, then the site again.
 */
export async function performReset(steps: ResetSteps, includeCookies: boolean): Promise<void> {
  try {
    steps.destroyChildren()
    await steps.showShell()
    await steps.clearStorage(includeCookies)
  } finally {
    steps.loadSite()
  }
}
