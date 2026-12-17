// What a tab's right-click menu offers. Pure. The page draws an icon for each action by its name.
export const TAB_MENU_ACTIONS = ['rename', 'original', 'duplicate', 'reload', 'close', 'closeOthers', 'closeRight', 'reopen'] as const
export type TabMenuAction = (typeof TAB_MENU_ACTIONS)[number]

export interface TabMenuState {
  /** The member gave this tab a name of their own. */
  renamed: boolean
  count: number
  /** 0-based place in the strip. */
  index: number
  canAdd: boolean
  canReload: boolean
  /** A closed tab is waiting to come back, and there is room for it. */
  canReopen: boolean
}

export interface TabMenuItem {
  action: TabMenuAction
  label: string
  enabled: boolean
  /** The same action's keys, shown on the right. */
  key?: string
}

/** The rows, top to bottom; null is a hairline. */
export function tabMenuItems(s: TabMenuState): (TabMenuItem | null)[] {
  return [
    { action: 'rename', label: 'Rename tab', enabled: true },
    ...(s.renamed ? [{ action: 'original' as const, label: 'Use original name', enabled: true }] : []),
    { action: 'duplicate', label: 'Duplicate tab', enabled: s.canAdd },
    { action: 'reload', label: 'Reload tab', enabled: s.canReload },
    null,
    { action: 'close', label: 'Close tab', enabled: s.count > 1, key: 'Ctrl+W' },
    { action: 'closeOthers', label: 'Close other tabs', enabled: s.count > 1 },
    { action: 'closeRight', label: 'Close tabs to the right', enabled: s.index < s.count - 1 },
    null,
    { action: 'reopen', label: 'Reopen closed tab', enabled: s.canReopen, key: 'Ctrl+Shift+T' },
  ]
}
