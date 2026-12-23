// Lane D3: native crash reports leave the PC (Sentry's minidump endpoint, the website's Sentry project), carry nothing
// of the member's, and stop for the member's opt-out, a debug / proof run, the server's kill switch and a dev build.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { crashReporterOptions, createCrashPrefs, mayUpload, minidumpUrl } from '../src/main/crash-reports'
import { CRASH_REPORT_DSN } from '../src/main/config'
import { createTelemetry } from '../src/main/telemetry'
import type { StoreFs } from '../src/main/windows/layout-store'

const DSN = 'https://0123456789abcdef0123456789abcdef@o1.ingest.us.sentry.io/42'
const root = join(__dirname, '..')

function memFs(files: Record<string, string> = {}): StoreFs & { files: Record<string, string> } {
  return {
    files,
    readFile: (p) => {
      if (!(p in files)) throw new Error('ENOENT')
      return files[p]
    },
    writeFile: (p, d) => void (files[p] = d),
    rename: (a, b) => {
      files[b] = files[a]
      delete files[a]
    },
    mkdir: () => undefined,
  }
}

describe('crash reports', () => {
  it('the minidump URL comes from the DSN; a malformed DSN uploads nothing', () => {
    expect(minidumpUrl(DSN)).toBe('https://o1.ingest.us.sentry.io/api/42/minidump/?sentry_key=0123456789abcdef0123456789abcdef')
    expect(minidumpUrl('')).toBeNull()
    expect(minidumpUrl('http://0123456789abcdef0123456789abcdef@o1.ingest.us.sentry.io/42')).toBeNull()
    expect(crashReporterOptions('nope', '0.1.24', true).uploadToServer).toBe(false)
  })
  it('the shipped DSN is a well-formed Sentry DSN (a release build really uploads)', () => {
    expect(minidumpUrl(CRASH_REPORT_DSN)).toMatch(/^https:\/\/o\d+\.ingest\.(us\.)?sentry\.io\/api\/\d+\/minidump\/\?sentry_key=[0-9a-f]+$/)
  })
  it('uploads in an installed member build, and never with any one of the four offs', () => {
    expect(mayUpload({ memberAllows: true, telemetryOn: true, packaged: true })).toBe(true)
    expect(mayUpload({ memberAllows: false, telemetryOn: true, packaged: true })).toBe(false)
    expect(mayUpload({ memberAllows: true, telemetryOn: false, packaged: true })).toBe(false)
    expect(mayUpload({ memberAllows: true, telemetryOn: true, packaged: false })).toBe(false)
  })
  it('a report carries only the release, environment and client: never a URL, path, page or member', () => {
    const o = crashReporterOptions(DSN, '0.1.24', true)
    expect(o).toMatchObject({ uploadToServer: true, ignoreSystemCrashHandler: true, compress: true })
    expect(o.globalExtra).toEqual({ 'sentry[release]': 'uct-desktop@0.1.24', 'sentry[environment]': 'production', 'sentry[tags][client]': 'desktop' })
    expect(o).not.toHaveProperty('extra')
  })
  it('the member\'s choice is on by default, kept when turned off, and survives a restart', () => {
    const fs = memFs()
    const p = createCrashPrefs('C:/u/crash-reports.json', fs)
    expect(p.allows()).toBe(true)
    p.set(false)
    expect(p.allows()).toBe(false)
    expect(JSON.parse(fs.files['C:/u/crash-reports.json'])).toEqual({ send: false })
    expect(createCrashPrefs('C:/u/crash-reports.json', fs).allows()).toBe(false)
    expect(createCrashPrefs('C:/u/x.json', memFs({ 'C:/u/x.json': '{oops' })).allows()).toBe(true)
  })
  it('the telemetry kill switch tells index.ts once, so uploads stop for the run', async () => {
    let off = 0
    const t = createTelemetry({
      file: 'C:/u/telemetry.json',
      fs: memFs(),
      send: async () => ({ enabled: false }),
      version: '0.1.24',
      os: 'win32-10',
      now: () => 0,
      randomHex32: () => 'a'.repeat(32),
      clock: { setTimeout: () => 0, clearTimeout: () => undefined },
      onDisabled: () => void off++,
    })
    t.report('launch_ok')
    await t.flush()
    expect(off).toBe(1)
    expect(t.isStopped()).toBe(true)
  })
  it('index.ts starts the reporter with these options and wires every off', () => {
    const src = readFileSync(join(root, 'src/main/index.ts'), 'utf8')
    expect(src).not.toMatch(/crashReporter\.start\(\{ uploadToServer: false \}\)/)
    expect(src).toMatch(/crashReporter\.start\(crashReporterOptions\(CRASH_REPORT_DSN, app\.getVersion\(\), crashUploads\(\)\)\)/)
    expect(src).toMatch(/mayUpload\(\{ memberAllows: crashPrefs\.allows\(\), telemetryOn, packaged: app\.isPackaged \}\)/)
    expect(src).toMatch(/onDisabled: \(\) => \{\s*\n\s*crashKilled = true\s*\n\s*crashReporter\.setUploadToServer\(false\)/)
    expect(src).toMatch(/crashReporter\.setUploadToServer\(crashUploads\(\)\)/)
    expect(src).toMatch(/crashReportsItem\(\{ checked: crashPrefs\.allows\(\)/) // the tray's checkbox
    // the reporter starts before anything else can crash: ahead of the black box and the window
    expect(src.indexOf('crashReporter.start(')).toBeLessThan(src.indexOf('createEventLog({'))
  })
})
