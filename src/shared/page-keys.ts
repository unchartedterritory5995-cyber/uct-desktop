// The keys every desktop app answers in a page (Lane D3, 2026-12-22): F5 / Ctrl+R reload, Ctrl+F find, F3 the next
// match, Ctrl+/ the list of keys. One rule for the main process (Electron's `before-input-event`) and the site preload
// (a DOM keydown), so the two can never disagree about which key is which.
//
// ⛔ Ctrl+F belongs to the PAGE first: the Notebook's note editor has its own Find (NoteEditorPage.jsx), so the main
// process never takes Ctrl+F from a website page. The preload opens the app's find bar only when the page left the key
// alone (`defaultPrevented` false after every page listener ran): see `installFindKey` in src/preload/bridge.ts.
// Reload is the main process's: a page that hangs must still reload on F5.

export type PageKey = 'reload' | 'reload-hard' | 'find' | 'find-next' | 'find-prev' | 'shortcuts'

/** One key press, in either shape: Electron's Input (`control`, `shift`, ...) or a DOM KeyboardEvent (`ctrlKey`, ...). */
export interface KeyPress {
  key: string
  control?: boolean
  shift?: boolean
  alt?: boolean
  meta?: boolean
  ctrlKey?: boolean
  shiftKey?: boolean
  altKey?: boolean
  metaKey?: boolean
  isAutoRepeat?: boolean
  repeat?: boolean
}

/** Which page key this press is, or null. Alt or Win held is never one of ours (AltGr is Ctrl+Alt on Windows). */
export function pageKeyAction(k: KeyPress): PageKey | null {
  const ctrl = !!(k.control ?? k.ctrlKey)
  const shift = !!(k.shift ?? k.shiftKey)
  const alt = !!(k.alt ?? k.altKey)
  const meta = !!(k.meta ?? k.metaKey)
  const repeat = !!(k.isAutoRepeat ?? k.repeat)
  if (alt || meta) return null
  const key = k.key
  // A held F5 reloads once, as in Chrome: a repeat is not a second reload.
  if (key === 'F5') return repeat ? null : ctrl || shift ? 'reload-hard' : 'reload'
  if (ctrl && (key === 'r' || key === 'R')) return repeat ? null : shift ? 'reload-hard' : 'reload'
  if (ctrl && !shift && (key === 'f' || key === 'F')) return 'find'
  if (!ctrl && key === 'F3') return shift ? 'find-prev' : 'find-next'
  if (ctrl && !shift && key === '/') return repeat ? null : 'shortcuts'
  return null
}

/** What F5 does on the page a tab or window is showing now. */
export type ReloadPlan = 'reload' | 'retry' | 'none'

/**
 * A website page reloads. The app's error page (offline, crash) tries the site again, as its own Try again button
 * does. Anything else (the new-tab page, a popped-out board's about:blank portal, a page on another site) is left as it
 * is: reloading a board's portal would empty the board.
 */
export function reloadPlan(url: string, origin: string, shellOrigin: string): ReloadPlan {
  if (url === origin || url.startsWith(`${origin}/`) || url.startsWith(`${origin}?`) || url.startsWith(`${origin}#`)) return 'reload'
  if (url.startsWith(`${shellOrigin}/error.html`)) return 'retry'
  return 'none'
}
