// The Keyboard shortcuts list (Lane D3): Help > Keyboard shortcuts, the tray menu, or Ctrl+/. Drawn by
// pages/shortcuts.html from this data, so it is tested here:
//   - every app row names a shell action and a sample press; test/shortcut-list.test.ts presses it through
//     keys.ts and gets that action back (a key removed from keys.ts, or a row that lies, goes red), and every action
//     keys.ts answers has a row;
//   - every website row names its declaration in the website's keyboard registry
//     (UCT-Dashboard app/src/pages/command/shortcutRegistry.js); scripts/check-site-shortcuts.mjs reads the website's
//     MASTER in CI and fails when that declaration is gone or no longer answers the sample press, and when one of the
//     app's own keys starts colliding with a website declaration.
import type { ShellKey } from './windows/keys'

export interface SamplePress {
  key: string
  code?: string
  control?: boolean
  shift?: boolean
  alt?: boolean
}

export interface ShortcutRow {
  keys: string
  label: string
  /** App rows: what keys.ts must answer for `press` ('zoom': what zoom.ts answers). */
  action?: ShellKey['action'] | 'zoom' | 'global-search'
  /** Website rows: the registry declaration id that must answer `press`. */
  site?: string
  press: SamplePress
  /** The row's other keys ("or"), held to the same check. */
  also?: SamplePress[]
}

export interface ShortcutSection {
  title: string
  note?: string
  rows: ShortcutRow[]
}

const ctrl = (key: string, more: Partial<SamplePress> = {}): SamplePress => ({ key, control: true, ...more })

export const SHORTCUT_SECTIONS: readonly ShortcutSection[] = Object.freeze([
  {
    title: 'Tabs',
    rows: [
      { keys: 'Ctrl+T', label: 'New tab', action: 'new-tab', press: ctrl('t') },
      { keys: 'Ctrl+Shift+T', label: 'Reopen closed tab', action: 'reopen-tab', press: ctrl('T', { shift: true }) },
      { keys: 'Ctrl+W  or  Ctrl+F4', label: 'Close tab', action: 'close-tab', press: ctrl('w'), also: [ctrl('F4')] },
      { keys: 'Ctrl+Tab  or  Ctrl+PgDn', label: 'Next tab', action: 'next-tab', press: ctrl('Tab'), also: [ctrl('PageDown')] },
      { keys: 'Ctrl+Shift+Tab  or  Ctrl+PgUp', label: 'Previous tab', action: 'prev-tab', press: ctrl('Tab', { shift: true }), also: [ctrl('PageUp')] },
      { keys: 'Ctrl+1 to Ctrl+9', label: 'Go to tab 1 to 9', action: 'go-to-tab', press: ctrl('3'), also: [ctrl('1'), ctrl('9')] },
    ],
  },
  {
    title: 'Page',
    rows: [
      { keys: 'Alt+Left', label: 'Back', action: 'back', press: { key: 'ArrowLeft', alt: true } },
      { keys: 'Alt+Right', label: 'Forward', action: 'forward', press: { key: 'ArrowRight', alt: true } },
      { keys: 'F5  or  Ctrl+R', label: 'Reload the page (your desk and settings stay)', action: 'reload', press: { key: 'F5' }, also: [ctrl('r')] },
      { keys: 'Ctrl+F5  or  Ctrl+Shift+R', label: 'Reload, skipping the saved copy', action: 'reload-hard', press: ctrl('F5'), also: [ctrl('R', { shift: true }), { key: 'F5', shift: true }] },
      { keys: 'Ctrl+F', label: 'Find in page (a page with its own Find, like a note, keeps it)', action: 'find', press: ctrl('f') },
      { keys: 'Enter  or  F3', label: 'Next match', action: 'find-next', press: { key: 'F3' } },
      { keys: 'Shift+Enter  or  Shift+F3', label: 'Previous match', action: 'find-prev', press: { key: 'F3', shift: true } },
      { keys: 'Ctrl+=  /  Ctrl+-  /  Ctrl+0', label: 'Zoom in, out, back to 100%', action: 'zoom', press: ctrl('='), also: [ctrl('-'), ctrl('0')] },
      { keys: 'Ctrl+/', label: 'This list', action: 'shortcuts', press: ctrl('/') },
    ],
  },
  {
    title: 'From any app',
    note: 'Off until you turn it on in the Help menu or the tray menu.',
    rows: [
      { keys: 'Ctrl+Alt+U', label: 'Bring UCT forward and open search', action: 'global-search', press: ctrl('u', { alt: true }) },
    ],
  },
  {
    title: 'UCT Intelligence',
    note: 'The website\u2019s own keys, the same in a browser. A page with more keys lists them under Help (?) > Keyboard shortcuts.',
    rows: [
      { keys: 'Ctrl+K', label: 'Command palette: go anywhere, find a ticker', site: 'palette.toggle', press: ctrl('k', { code: 'KeyK' }) },
      { keys: '/', label: 'Search (when the page does not use / itself)', site: 'app.search', press: { key: '/', code: 'Slash' } },
      { keys: '`', label: 'UCT Terminal', site: 'terminal.focus', press: { key: '`', code: 'Backquote' } },
      { keys: 'Ctrl+Shift+V', label: 'Talk to UCT (voice)', site: 'voice.talk', press: ctrl('V', { shift: true, code: 'KeyV' }) },
      { keys: 'Ctrl+Shift+X', label: 'Train Me: teach UCT a preference or correction (voice)', site: 'voice.trainMe', press: ctrl('X', { shift: true, code: 'KeyX' }) },
      { keys: 'Esc', label: 'Close the palette', site: 'palette.close', press: { key: 'Escape', code: 'Escape' } },
    ],
  },
])
