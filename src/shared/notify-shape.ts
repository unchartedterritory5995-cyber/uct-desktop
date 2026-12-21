// What may cross for the badge and alert notifications (0.1.22). The preload and the main process both apply these.
import type { AlertNotification } from './contract'
import { toAppPath } from './app-path'

/** A count for the taskbar badge (0-9999), or null when the input is not a number. */
export function toBadgeCount(n: unknown): number | null {
  if (typeof n !== 'number' || !Number.isFinite(n)) return null
  return Math.min(9999, Math.max(0, Math.floor(n)))
}

/** Only `{ title, body, path, tag }` of plain bounded strings (path: an app path, else null) crosses, or null. */
export function toAlertNotification(n: unknown): AlertNotification | null {
  if (!n || typeof n !== 'object') return null
  const { title, body, path, tag } = n as Record<string, unknown>
  if (typeof title !== 'string' || !title.trim()) return null
  return {
    title: title.slice(0, 200),
    body: typeof body === 'string' ? body.slice(0, 500) : '',
    path: toAppPath(path),
    tag: typeof tag === 'string' && /^[\w.:-]{1,80}$/.test(tag) ? tag : null,
  }
}
