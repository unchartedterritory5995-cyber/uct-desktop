// The global shortcut (Lane DK, 2026-12-23): Ctrl+Alt+U, from ANY app, brings UCT forward (from the tray too) and opens
// the search palette over the page on screen. OFF by default: a system-wide key is taken from every other app while it
// is on, so the member turns it on (Help menu or tray menu: "Ctrl+Alt+U opens UCT search"). The choice is kept in
// userData/global-hotkey.json. Released at quit (will-quit), and whenever it is turned off.
//
// Why Ctrl+Alt+U: not a key of the app (keys.ts) nor of the website (scripts/check-site-shortcuts.mjs reads the
// website's registry in CI: this key is a row of the shortcuts list, so it is held to that check), not a Windows key
// (those are Win+..., Ctrl+Alt+Del, Ctrl+Alt+Tab; Ctrl+Alt+arrows on some graphics drivers), and AltGr+U types no
// character on the common European layouts (German, French, Spanish, Polish, Nordic, UK, US-International).
// If another app already holds it, turning it on fails and says so; nothing is taken over.
//
// Opening search: the same one-shot `qa=search` instruction as the Jump List's Search (website lib/quickActions.js),
// added to the page on screen, so the palette opens over that page instead of moving the member to Today.
import { toAppPath } from '../shared/app-path'
import { DEEP_LINK_ROUTES } from '../shared/deep-links'

/** Electron accelerator. */
export const GLOBAL_HOTKEY = 'Control+Alt+U'
/** How the menus and the shortcuts list spell it. */
export const GLOBAL_HOTKEY_LABEL = 'Ctrl+Alt+U'
export const GLOBAL_HOTKEY_MENU_LABEL = `${GLOBAL_HOTKEY_LABEL} opens UCT search (from any app)`

/** The page to open for a press: the page on screen (`url`, when it is a page of `origin`) with `qa=search`, else
 *  Today's search. */
export function searchPathHere(url: string | null | undefined, origin: string): string {
  try {
    const u = new URL(String(url))
    if (u.origin !== origin) return DEEP_LINK_ROUTES.search
    u.searchParams.set('qa', 'search')
    return toAppPath(`${u.pathname}${u.search}${u.hash}`) ?? DEEP_LINK_ROUTES.search
  } catch {
    return DEEP_LINK_ROUTES.search
  }
}

export interface HotkeyPrefsFs {
  readFile(file: string): string
  writeFile(file: string, data: string): void
}

/** The member's choice, off unless they turned it on. A broken file is off; a failed write still holds for this run. */
export function createHotkeyPrefs(file: string, fs: HotkeyPrefsFs) {
  let on = false
  try {
    on = (JSON.parse(fs.readFile(file)) as { on?: unknown })?.on === true
  } catch {
    /* none yet: off */
  }
  return {
    on: () => on,
    set(next: boolean): void {
      on = next
      try {
        fs.writeFile(file, JSON.stringify({ on: next }))
      } catch {
        /* this run keeps it */
      }
    },
  }
}

export interface ShortcutApi {
  /** Electron globalShortcut.register: false when another app holds the key. */
  register(accelerator: string, cb: () => void): boolean
  unregister(accelerator: string): void
}

export interface GlobalHotkeyDeps {
  shortcuts: ShortcutApi
  prefs: { on(): boolean; set(on: boolean): void }
  onPress(): void
  /** The key is held by another app: tell the member (only when they just tried to turn it on). */
  onTaken(): void
  record(event: string, fields: Record<string, string | boolean>): void
}

export function createGlobalHotkey(d: GlobalHotkeyDeps) {
  let held = false
  const take = (): boolean => {
    if (held) return true
    try {
      held = d.shortcuts.register(GLOBAL_HOTKEY, () => {
        d.record('global-hotkey-press', {})
        d.onPress()
      })
    } catch {
      held = false
    }
    return held
  }
  const release = (): void => {
    if (!held) return
    held = false
    try {
      d.shortcuts.unregister(GLOBAL_HOTKEY)
    } catch {
      /* quitting anyway */
    }
  }
  return {
    /** At launch: take the key if the member turned it on (silently off for this run if another app holds it). */
    start(): void {
      if (!d.prefs.on()) return
      if (!take()) d.record('global-hotkey', { on: true, taken: true })
    },
    /** The menu's checkbox. Turning it on when another app holds the key leaves it off and says so. */
    set(on: boolean): boolean {
      if (!on) {
        release()
        d.prefs.set(false)
        d.record('global-hotkey', { on: false })
        return false
      }
      if (!take()) {
        d.prefs.set(false)
        d.record('global-hotkey', { on: true, taken: true })
        d.onTaken()
        return false
      }
      d.prefs.set(true)
      d.record('global-hotkey', { on: true })
      return true
    },
    /** What the checkbox shows: the key is held now. */
    active: (): boolean => held,
    /** will-quit: give the key back to Windows. */
    release,
  }
}
