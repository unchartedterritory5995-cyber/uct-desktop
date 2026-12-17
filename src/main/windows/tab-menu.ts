// A tab's right-click menu (owner 12-17). Pure: main-window.ts pops it up natively, because the title bar page is
// only as tall as the bar and could not draw a menu below itself.
import type { MenuItemConstructorOptions } from 'electron'

export interface TabMenuState {
  /** The member gave this tab a name of their own. */
  renamed: boolean
  count: number
  /** 0-based place in the strip. */
  index: number
  canAdd: boolean
  canReload: boolean
}

export interface TabMenuActions {
  rename(): void
  clearName(): void
  duplicate(): void
  reload(): void
  close(): void
  closeOthers(): void
  closeRight(): void
}

export function tabMenuTemplate(s: TabMenuState, a: TabMenuActions): MenuItemConstructorOptions[] {
  return [
    { label: 'Rename tab', click: a.rename },
    ...(s.renamed ? [{ label: 'Use original name', click: a.clearName }] : []),
    { type: 'separator' },
    { label: 'Duplicate tab', enabled: s.canAdd, click: a.duplicate },
    { label: 'Reload tab', enabled: s.canReload, click: a.reload },
    { type: 'separator' },
    // Shown, not registered: main-window.ts already answers Ctrl+W.
    { label: 'Close tab', enabled: s.count > 1, accelerator: 'Ctrl+W', registerAccelerator: false, click: a.close },
    { label: 'Close other tabs', enabled: s.count > 1, click: a.closeOthers },
    { label: 'Close tabs to the right', enabled: s.index < s.count - 1, click: a.closeRight },
  ]
}
