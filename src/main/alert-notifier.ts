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
// * Buttons (0.1.23, capability `notification-actions`; phone parity): when the page passes the alert's `actions`, the
//   toast carries the phone apps' View chart / Snooze 1 hour / Dismiss (alert-actions.ts draws and runs them). An
//   alert without them gets none, exactly as before.
// * After a restart (0.1.24): what a click or a button does is one rule, runToast, for a toast the app holds and for one
//   Windows hands back from Action Center after the app was quit (toast-activation.ts keeps each toast's target).

import type { AlertActions } from '../shared/contract'
import { buttonsFor, buttonTitle, type AlertActionId } from './alert-actions'
import type { ToastEvent, ToastTarget } from './toast-activation'

export const SHOWN_TAGS_KEPT = 500

export interface AlertNotifierDeps {
  /** Show one OS notification with these button words (none: no buttons); call `onClick` when the member clicks it,
   * `onButton(i)` when they press button `i`. `target` is what both do (kept for a click after a restart). */
  show(n: { title: string; body: string; buttons: string[]; target: ToastTarget }, onClick: () => void, onButton: (index: number) => void): void
  /** Bring the desk forward and open `path` (null: only forward). */
  open(path: string | null): void
  /** Run one of the alert's buttons (alert-actions.ts createAlertActionRunner). */
  act?(action: AlertActionId, actions: AlertActions): void
}

/** What a toast's click or button does: a click opens its page; button `i` runs that alert button; an index the toast
 * never had (or a shell that cannot run buttons) reads as a click. */
export function runToast(t: ToastTarget, ev: ToastEvent, deps: Pick<AlertNotifierDeps, 'open' | 'act'>): void {
  if (ev.kind === 'action' && t.actions && deps.act) {
    const id = Number.isInteger(ev.index) ? buttonsFor(t.actions)[ev.index] : undefined
    if (id) {
      deps.act(id, t.actions)
      return
    }
  }
  deps.open(t.path)
}

export function createAlertNotifier(deps: AlertNotifierDeps) {
  const shown = new Set<string>()
  return {
    /** True when shown now; false when this tag was shown already. */
    notify(n: { title: string; body: string; path: string | null; tag: string | null; actions?: AlertActions | null }): boolean {
      if (n.tag) {
        if (shown.has(n.tag)) return false
        shown.add(n.tag)
        if (shown.size > SHOWN_TAGS_KEPT) shown.delete(shown.values().next().value as string)
      }
      const target: ToastTarget = { path: n.path, actions: n.actions && deps.act ? n.actions : null }
      deps.show(
        { title: n.title, body: n.body, buttons: buttonsFor(target.actions).map(buttonTitle), target },
        () => runToast(target, { kind: 'click' }, deps),
        (i) => runToast(target, { kind: 'action', index: i }, deps),
      )
      return true
    },
    /** How many tags are remembered now (tests). */
    remembered: () => shown.size,
  }
}
