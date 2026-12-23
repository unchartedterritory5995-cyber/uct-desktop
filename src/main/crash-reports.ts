// Crash reports that leave the PC (Lane D3, 2026-12-22). Until 0.1.23 Electron's crash reporter kept every dump on the
// PC (`uploadToServer: false`); now a native crash (the app, a page's renderer, the GPU process) is sent to Sentry, to
// the SAME project the website's JavaScript errors go to (api/services/sentry_forward.py, SENTRY_DSN_WEB, with
// `client=desktop` on the desktop app's own), through Sentry's minidump endpoint.
//
// What is sent: the minidump Crashpad writes (the crashed process's thread stacks and registers, and the list of
// loaded modules), plus the fields below: release, environment, `client: desktop`, and Electron's own product,
// version and process type. Never a URL, a page's text, a member id or an account: nothing of ours is added to a
// report. Sentry symbolicates the dump and, with the project's "Store Native Crash Reports" left OFF (its default),
// drops the dump file afterwards; its default scrubbers replace the Windows user name in file paths.
//
// Off when any of these hold (each one, in index.ts):
//   - the member turned "Send crash reports" off (Help menu and tray menu; crash-reports.json in userData);
//   - telemetry is off for the run: UCT_DESKTOP_TELEMETRY=0, or any debug / proof run (a remote debugging port);
//   - the website's telemetry kill switch answered `enabled: false` (telemetry.ts): uploads stop for the run;
//   - an unpackaged build (`npm start`): a developer's crashes are not member crash rates.
// When off, dumps still stay on the PC as before (the black box, event-log.ts).
import type { StoreFs } from './windows/layout-store'

const DSN_RE = /^https:\/\/([0-9a-f]{16,64})@([A-Za-z0-9.-]{3,120})\/([0-9]{1,20})$/

/** Sentry's minidump endpoint for a DSN `https://<key>@<host>/<project>`; null when the DSN is malformed. */
export function minidumpUrl(dsn: string): string | null {
  const m = DSN_RE.exec((dsn || '').trim())
  if (!m) return null
  const [, key, host, project] = m
  return `https://${host}/api/${project}/minidump/?sentry_key=${key}`
}

export interface CrashReporterChoice {
  /** The member's own choice (crash-reports.json); true until they turn it off. */
  memberAllows: boolean
  /** Telemetry is on for this run (not UCT_DESKTOP_TELEMETRY=0, not a debug or proof run). */
  telemetryOn: boolean
  /** An installed (packaged) build. */
  packaged: boolean
}

/** True when this run may upload. */
export function mayUpload(c: CrashReporterChoice): boolean {
  return c.memberAllows && c.telemetryOn && c.packaged
}

export interface CrashReporterOptions {
  submitURL: string
  uploadToServer: boolean
  ignoreSystemCrashHandler: boolean
  compress: boolean
  globalExtra: Record<string, string>
}

/**
 * The options for `crashReporter.start`. `globalExtra` is every field of ours a report carries: Sentry reads
 * `sentry[...]` form fields as the event's release, environment and tags. Nothing here may name a member or a page.
 */
export function crashReporterOptions(dsn: string, version: string, upload: boolean): CrashReporterOptions {
  const url = minidumpUrl(dsn)
  return {
    submitURL: url ?? '',
    uploadToServer: upload && url !== null,
    ignoreSystemCrashHandler: true,
    compress: true,
    globalExtra: {
      'sentry[release]': `uct-desktop@${version}`,
      'sentry[environment]': 'production',
      'sentry[tags][client]': 'desktop',
    },
  }
}

/** The member's choice, kept in userData/crash-reports.json as `{ "send": false }` once turned off. */
export function createCrashPrefs(file: string, fs: StoreFs) {
  let send = true
  try {
    const raw = JSON.parse(fs.readFile(file)) as { send?: unknown }
    send = raw?.send !== false
  } catch {
    // no file yet, or unreadable: the default (on)
  }
  return {
    allows: () => send,
    set(on: boolean): void {
      send = on
      try {
        const dir = file.replace(/[\\/][^\\/]*$/, '')
        if (dir && dir !== file) fs.mkdir(dir)
        const tmp = `${file}.tmp`
        fs.writeFile(tmp, JSON.stringify({ send: on }), { flush: true })
        fs.rename(tmp, file)
      } catch {
        // an unsaved choice still holds for this run
      }
    },
  }
}
