// The app's marker in its user agent, like the phone apps' Capacitor `appendUserAgent`: ` UCTApp/desktop/<semver>`.
// The website reads it (api/services/client_platform.py) for the Active sessions label ("UCT desktop app 0.1.22"), the
// per-device-class session limit, the "On your ..." chips and the client scorecard. UX and telemetry only: the server
// never grants anything on a user agent. Idempotent: a marker already there is replaced, never doubled.

const MARKER = /\s*UCTApp\/[a-z]+\/[0-9.]+/g

export function withAppMarker(userAgent: string, version: string): string {
  const base = (userAgent || '').replace(MARKER, '').trim()
  const v = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(version) ? version : '0.0.0'
  return `${base} UCTApp/desktop/${v}`.trim()
}
