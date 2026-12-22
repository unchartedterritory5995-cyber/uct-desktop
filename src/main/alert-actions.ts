// The buttons on an alert notification (capability `notification-actions`; phone parity: uct-ios lane N, roadmap X10).
// The phone apps draw View chart / Snooze 1 hour / Dismiss on an alert push; the desktop app draws the same buttons on
// its own Windows toast, with the same words, in the same order, for the same alerts, and runs them the same way.
//
// WHICH alerts get buttons is the website server's decision (uct-dashboard api/services/app_alert_actions.py
// `describe`): it rides on each bell row as `actions`, and the page hands it to showNotification. This file only draws
// and runs it. Free of Electron, so every rule is unit-tested (test/alert-actions.test.ts); index.ts wires it.
//
//   View chart     opens the chart in the tab on screen (no server call), from the tray too
//   Dismiss        marks the bell row read             POST /api/alerts/action {action: "dismiss", alert_id}
//   Snooze 1 hour  silences the indicator alert 60 min POST /api/alerts/action {action: "snooze", target, minutes, alert_id?}
//
// The phones call POST /api/app/alerts/action with their scoped extension token (no WebView cookie there). The shell
// HAS the member's session (the app's own partition), so it calls the cookie twin of that route, which runs the very
// same server function (`app_alert_actions.perform`) with the same body and the same answers. The shell runs the call
// itself, not the page: like the phones, a button works whatever the page is doing (hidden in the tray, navigating).
// After a success the taskbar badge takes the server's `unread` count at once (the iPhone's icon badge does the same);
// a Snooze that did not go through says so in a notification (the alert can still fire); a failed Dismiss is silent.

import type { AlertActions } from '../shared/contract'

export const VIEW_CHART = 'VIEW_CHART'
export const SNOOZE = 'SNOOZE_1H'
export const DISMISS = 'DISMISS'
export type AlertActionId = typeof VIEW_CHART | typeof SNOOZE | typeof DISMISS

/** The cookie twin of the phones' POST /api/app/alerts/action (same server function, same body, same answers). */
export const ACTION_PATH = '/api/alerts/action'
export const SNOOZE_MINUTES = 60
export const NOTICE_TITLE = "Snooze didn't go through"
export const NOTICE_BODY = 'Open UCT to snooze or change this alert.'

/** The button's words (the same on iPhone and Android). */
export function buttonTitle(action: AlertActionId): string {
  if (action === VIEW_CHART) return 'View chart'
  if (action === SNOOZE) return 'Snooze 1 hour'
  return 'Dismiss'
}

/** The buttons of a category, in order. No actions: none. */
export function buttonsFor(actions: AlertActions | null | undefined): AlertActionId[] {
  if (!actions) return []
  if (actions.category === 'UCT_ALERT_SNOOZE' && actions.snooze) return [VIEW_CHART, SNOOZE, DISMISS]
  if (actions.category === 'UCT_ALERT' || actions.category === 'UCT_ALERT_SNOOZE') return [VIEW_CHART, DISMISS]
  return []
}

/** The JSON body (the phones' body, field for field), or null when the action sends nothing (View chart; a Dismiss
 * with no bell row; a Snooze with no target). */
export function requestBody(action: AlertActionId, a: AlertActions): Record<string, string | number> | null {
  if (action === DISMISS) return a.alert ? { action: 'dismiss', alert_id: a.alert } : null
  if (action === SNOOZE) {
    if (!a.snooze) return null
    return a.alert ? { action: 'snooze', target: a.snooze, minutes: SNOOZE_MINUTES, alert_id: a.alert } : { action: 'snooze', target: a.snooze, minutes: SNOOZE_MINUTES }
  }
  return null
}

export interface AlertActionDeps {
  /** POST `body` as JSON to `path` on the app's origin, as the signed-in member. Resolves the status and the parsed
   * JSON (null when it is not JSON); rejects only when nothing came back. */
  post(path: string, body: Record<string, string | number>): Promise<{ status: number; json: unknown }>
  /** Bring the desk forward and open `path` in the tab on screen. */
  open(path: string): void
  /** Show a plain notification (no buttons); a click opens `path`. */
  notice(n: { title: string; body: string; path: string }): void
  /** The member's unread alert count, from the server's answer (0-9999). */
  setBadge(count: number): void
  /** One line for the event log: which button, and how it went (no ids). */
  record?(action: AlertActionId, outcome: string): void
}

export type AlertActionOutcome = 'opened' | 'done' | 'failed' | 'skipped'

/** Run one button. Never rejects: a button that cannot run reports `failed` (and a Snooze says so). */
export function createAlertActionRunner(deps: AlertActionDeps) {
  return async function run(action: AlertActionId, a: AlertActions): Promise<AlertActionOutcome> {
    const done = (o: AlertActionOutcome, detail: string = o): AlertActionOutcome => {
      try { deps.record?.(action, detail) } catch { /* the log is decoration */ }
      return o
    }
    if (action === VIEW_CHART) {
      deps.open(a.chart)
      return done('opened')
    }
    const body = requestBody(action, a)
    if (!body) return done('skipped')
    let status = 0
    let json: unknown = null
    try {
      ;({ status, json } = await deps.post(ACTION_PATH, body))
    } catch {
      status = 0
    }
    const ok = status >= 200 && status < 300 && !!json && typeof json === 'object' && (json as { ok?: unknown }).ok === true
    if (!ok) {
      // The phones: a Snooze that cannot reach the server posts this (the alert can still fire); a Dismiss is silent.
      if (action === SNOOZE) deps.notice({ title: NOTICE_TITLE, body: NOTICE_BODY, path: a.chart })
      return done('failed', `failed_${status || 'net'}`)
    }
    const unread = (json as { unread?: unknown }).unread
    if (typeof unread === 'number' && Number.isFinite(unread)) deps.setBadge(Math.min(9999, Math.max(0, Math.floor(unread))))
    return done('done')
  }
}
