// The app's own offline page. Pure lookups only; the Electron wiring is in app-shell-protocol.ts.
// Files are found by NAME in a static map: no path is ever built from a request.

export const APP_SHELL_SCHEME = 'app-shell'
export const APP_SHELL_ORIGIN = 'app-shell://shell'

export interface ShellFile {
  file: string
  type: string
}

export const SHELL_FILES: Readonly<Record<string, ShellFile>> = Object.freeze(
  Object.assign(Object.create(null) as Record<string, ShellFile>, {
    'error.html': { file: 'error.html', type: 'text/html; charset=utf-8' },
    'error.js': { file: 'error.js', type: 'text/javascript; charset=utf-8' },
    'bar.html': { file: 'bar.html', type: 'text/html; charset=utf-8' },
    'bar.js': { file: 'bar.js', type: 'text/javascript; charset=utf-8' },
    'menu.html': { file: 'menu.html', type: 'text/html; charset=utf-8' },
    'menu.js': { file: 'menu.js', type: 'text/javascript; charset=utf-8' },
    'instrument-sans.woff2': { file: 'instrument-sans.woff2', type: 'font/woff2' }, // the website's typeface
    'newtab.html': { file: 'newtab.html', type: 'text/html; charset=utf-8' },
    'newtab.js': { file: 'newtab.js', type: 'text/javascript; charset=utf-8' },
    // Lane D3: the find bar (Ctrl+F) and the Keyboard shortcuts window (Ctrl+/).
    'find.html': { file: 'find.html', type: 'text/html; charset=utf-8' },
    'find.js': { file: 'find.js', type: 'text/javascript; charset=utf-8' },
    'shortcuts.html': { file: 'shortcuts.html', type: 'text/html; charset=utf-8' },
    'shortcuts.js': { file: 'shortcuts.js', type: 'text/javascript; charset=utf-8' },
  }),
)

function parse(url: string): URL | null {
  try {
    return new URL(url)
  } catch {
    return null
  }
}

export function resolveShellFile(url: string): ShellFile | null {
  const u = parse(url)
  if (!u || u.protocol !== `${APP_SHELL_SCHEME}:` || u.host !== 'shell') return null
  const name = u.pathname.slice(1)
  return Object.hasOwn(SHELL_FILES, name) ? SHELL_FILES[name] : null
}

export interface ShellSenderEvent {
  senderFrame: { url: string; parent: unknown | null } | null | undefined
}

function isPageSender(event: ShellSenderEvent, pathname: string): boolean {
  const frame = event.senderFrame
  if (!frame || frame.parent !== null) return false
  const u = parse(frame.url)
  return !!u && u.protocol === `${APP_SHELL_SCHEME}:` && u.host === 'shell' && u.pathname === pathname
}

/** The separate sender check for `retry`: only the top frame of the error page itself. */
export function isShellSender(event: ShellSenderEvent): boolean {
  return isPageSender(event, '/error.html')
}

/** The sender check for the title bar's actions: only the top frame of bar.html. */
export function isBarSender(event: ShellSenderEvent): boolean {
  return isPageSender(event, '/bar.html')
}

/** The sender check for the tab menu's answer: only the top frame of menu.html. */
export function isMenuSender(event: ShellSenderEvent): boolean {
  return isPageSender(event, '/menu.html')
}

/** The sender check for the find bar's text and Esc: only the top frame of find.html. */
export function isFindSender(event: ShellSenderEvent): boolean {
  return isPageSender(event, '/find.html')
}

/** The sender check for `openPage`: only the top frame of the new-tab page. */
export function isNewTabSender(event: ShellSenderEvent): boolean {
  return isPageSender(event, '/newtab.html')
}
