// Alert notifications shown by the shell (0.1.22; phone parity: push, owner decision D4). The website's alert bell
// asks for each new alert (capability `alert-notify`); with tray residency the app keeps running when its window is
// closed, and one of its tabs keeps reading the bell while the desk is hidden (the site's hooks/useAlertVoice.js), so
// alerts reach the member with no window open. Free of Electron, so each rule is unit-tested; index.ts wires it.
//
// Rules:
// * One notification per tag, whichever tab asks first: every open tab runs its own bell, and none may ring twice.
//   The tags remembered are capped (SHOWN_TAGS_KEPT, oldest forgotten first), so a resident app never grows.
// * A click brings the app forward (from the tray, or minimized) and opens the alert's path in the tab on screen,
//   in the page's own router (no reload: pop-outs stay). No path: only forward.
// * The notification is silent: the page plays the member's chosen alert sound, as it always has.

export const SHOWN_TAGS_KEPT = 500

export interface AlertNotifierDeps {
  /** Show one OS notification; call `onClick` when the member clicks it. */
  show(n: { title: string; body: string }, onClick: () => void): void
  /** Bring the desk forward and open `path` (null: only forward). */
  open(path: string | null): void
}

export function createAlertNotifier(deps: AlertNotifierDeps) {
  const shown = new Set<string>()
  return {
    /** True when shown now; false when this tag was shown already. */
    notify(n: { title: string; body: string; path: string | null; tag: string | null }): boolean {
      if (n.tag) {
        if (shown.has(n.tag)) return false
        shown.add(n.tag)
        if (shown.size > SHOWN_TAGS_KEPT) shown.delete(shown.values().next().value as string)
      }
      const path = n.path
      deps.show({ title: n.title, body: n.body }, () => deps.open(path))
      return true
    },
    /** How many tags are remembered now (tests). */
    remembered: () => shown.size,
  }
}
