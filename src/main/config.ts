// Set by scripts/build.mjs. A production build has no way to point at another origin.
declare const __BUILD_KIND__: 'production' | 'dev'

export const BUILD_KIND: 'production' | 'dev' =
  typeof __BUILD_KIND__ === 'undefined' ? 'dev' : __BUILD_KIND__

const PRODUCTION_ORIGIN = 'https://uctintelligence.com'

export function resolveOrigin(kind: 'production' | 'dev', override: string | undefined): string {
  if (kind === 'production' || !override) return PRODUCTION_ORIGIN
  return new URL(override).origin
}

export const ORIGIN = resolveOrigin(BUILD_KIND, process.env.UCT_DESKTOP_ORIGIN)
export const PARTITION = 'persist:uct'
export const APP_USER_MODEL_ID = 'com.uctintelligence.desktop'

/**
 * The history lake mirror (DT1, src/main/lake-mirror.ts): OFF in every production build until it ships (it must not ship
 * before the lake's junk-bar cleanup lands: a mirror would copy what the lake holds). A dev build may turn it on with
 * UCT_DESKTOP_LAKE=1 to prove it on the real app; `UCT_DESKTOP_LAKE_BUDGET_GB` caps its disk (default 12).
 */
export const LAKE_MIRROR_ENABLED = BUILD_KIND === 'dev' && process.env.UCT_DESKTOP_LAKE === '1'

/**
 * Tray residency is ON from 0.1.22 (phone parity: alerts reach a member whose window is closed, like push on the phones).
 * The two preconditions set when it was decided (2026-11-10) exist now: the website's idle mode (desk-visibility) and the updater, and residency.ts installs
 * a waiting update while the desk is hidden outside the extended session. `UCT_DESKTOP_TRAY=0` turns it off (close = quit,
 * as before). Proof and debug runs keep close = quit unless they ask with UCT_DESKTOP_TRAY=1 (index.ts).
 */
export function trayResidencyEnabled(env: Record<string, string | undefined>): boolean {
  return env.UCT_DESKTOP_TRAY !== '0'
}
export const TRAY_RESIDENCY_ENABLED = trayResidencyEnabled(process.env)

/**
 * Where native crash reports go (Lane D3, crash-reports.ts): the Sentry project the website's JavaScript errors already
 * go to (Railway `SENTRY_DSN_WEB`, api/services/sentry_forward.py), so a desktop crash and the page errors around it
 * are in one place. A DSN only lets a client SEND events (Sentry ships them inside every browser and phone app); to
 * move it, mint a new client key for the project in Sentry and replace this line. '' = no uploads.
 */
export const CRASH_REPORT_DSN = 'https://1eb77f27f5476c5c18a22346b0747ac4@o4512630612230144.ingest.us.sentry.io/4512630614523904'
