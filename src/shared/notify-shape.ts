// What may cross for the badge and alert notifications (0.1.22; their buttons since 0.1.23). The preload and the main process both apply these.
import type { AlertActions, AlertNotification } from './contract'
import { toAppPath } from './app-path'

/** A count for the taskbar badge (0-9999), or null when the input is not a number. */
export function toBadgeCount(n: unknown): number | null {
  if (typeof n !== 'number' || !Number.isFinite(n)) return null
  return Math.min(9999, Math.max(0, Math.floor(n)))
}

// The same checks as the server's last door before Apple and Google (uct-dashboard api/services/app_alert_actions.py
// `clean`, and uct-ios UCTAlertActions): only the Charts page, an opaque bell row id, a `<kind>:<id>` snooze target.
const ALERT_ID = /^[A-Za-z0-9_:.-]{1,128}$/
const SNOOZE_TARGET = /^[a-z_]{1,24}:[A-Za-z0-9_-]{1,64}$/
const CHART_PATH = /^\/charts(\?[\x21-\x7e]{0,280})?$/

/** An alert's buttons: `{ category, chart, alert, snooze }` with every value re-checked, or null (no buttons). A bad
 * `alert` or `snooze` is dropped (null); UCT_ALERT_SNOOZE without a snooze target becomes UCT_ALERT (no Snooze). */
export function toAlertActions(a: unknown): AlertActions | null {
  if (!a || typeof a !== 'object') return null
  const { category, chart, alert, snooze } = a as Record<string, unknown>
  if (category !== 'UCT_ALERT' && category !== 'UCT_ALERT_SNOOZE') return null
  if (typeof chart !== 'string' || !CHART_PATH.test(chart) || toAppPath(chart) !== chart) return null
  const target = typeof snooze === 'string' && SNOOZE_TARGET.test(snooze) ? snooze : null
  return {
    category: target ? category : 'UCT_ALERT',
    chart,
    alert: typeof alert === 'string' && ALERT_ID.test(alert) ? alert : null,
    snooze: target,
  }
}

/** Only `{ title, body, path, tag }` of plain bounded strings (path: an app path, else null) crosses, plus `actions`
 * when they pass toAlertActions, or null. */
export function toAlertNotification(n: unknown): AlertNotification | null {
  if (!n || typeof n !== 'object') return null
  const { title, body, path, tag, actions } = n as Record<string, unknown>
  if (typeof title !== 'string' || !title.trim()) return null
  const buttons = toAlertActions(actions)
  return {
    title: title.slice(0, 200),
    body: typeof body === 'string' ? body.slice(0, 500) : '',
    path: toAppPath(path),
    tag: typeof tag === 'string' && /^[\w.:-]{1,80}$/.test(tag) ? tag : null,
    ...(buttons ? { actions: buttons } : {}),
  }
}
