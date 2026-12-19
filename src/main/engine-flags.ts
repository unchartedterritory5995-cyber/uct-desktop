// Engine flags for the website's renderer (DT2, desktop GC). OFF unless UCT_DESKTOP_JSFLAGS is set.
//
// Why: a chart switch that lands on a V8 full GC waits for it (forced full GC measured 225-390 ms at a 206-245 MB
// heap in the web app, 2026-12-08). The cheapest Electron-side lever is the young generation's size: a bigger
// semi-space lets the per-switch garbage (bar objects, React fibers, chart frames) die in a scavenge instead of
// being promoted into old space, where it grows the heap toward the next full GC. Chrome cannot do this for the
// web app; the desktop shell can, because it owns the renderer's command line.
//
// The setting (read once, before the app is ready; switches cannot change after that):
//   unset, '' or '0'  nothing (the default: members' launches are unchanged)
//   '1'               the preset: --max-semi-space-size=64 (MB; V8's own default on 64-bit is 16-32)
//   otherwise         space-separated tokens, each either an allowed V8 flag `--name=N` (N inside the bounds below)
//                     or `keep-renderer-priority` (Chromium's disable-renderer-backgrounding: a hidden or occluded
//                     window's renderer keeps its process priority). Any token outside the list refuses the WHOLE
//                     value (nothing is applied), so a typo never half-applies an A/B arm.
// The applied value is written to the event log (`engine-flags`), so an A/B run can prove which arm it ran.

export const ENGINE_FLAGS_ENV = 'UCT_DESKTOP_JSFLAGS'

/** V8 flags this setting may pass, with the numeric bounds a value must sit in (MB, or a factor). */
export const ALLOWED_JS_FLAGS: Readonly<Record<string, readonly [number, number]>> = {
  'max-semi-space-size': [1, 512],
  'min-semi-space-size': [1, 512],
  'semi-space-growth-factor': [2, 8],
  'max-old-space-size': [512, 16384],
}

export const PRESET_JS_FLAGS: readonly string[] = ['--max-semi-space-size=64']

/** Chromium switches a token may add (token -> switch name). */
export const ALLOWED_SWITCHES: Readonly<Record<string, string>> = {
  'keep-renderer-priority': 'disable-renderer-backgrounding',
}

export interface EngineFlags {
  /** V8 flags for --js-flags, in the order given. */
  jsFlags: string[]
  /** Chromium switches to append (no value). */
  switches: string[]
  /** Set when the value was refused: the token that refused it. Nothing is applied then. */
  refused?: string
}

const NONE: EngineFlags = { jsFlags: [], switches: [] }

/** The flags a value of UCT_DESKTOP_JSFLAGS asks for. Pure. */
export function resolveEngineFlags(raw: string | undefined): EngineFlags {
  const v = (raw ?? '').trim()
  if (v === '' || v === '0') return NONE
  if (v === '1') return { jsFlags: [...PRESET_JS_FLAGS], switches: [] }
  const jsFlags: string[] = []
  const switches: string[] = []
  const seen = new Set<string>()
  for (const tok of v.split(/\s+/)) {
    const sw = Object.hasOwn(ALLOWED_SWITCHES, tok) ? ALLOWED_SWITCHES[tok] : undefined
    if (sw) {
      if (!switches.includes(sw)) switches.push(sw)
      continue
    }
    const m = /^--([a-z-]+)=(\d+)$/.exec(tok)
    const bounds = m && Object.hasOwn(ALLOWED_JS_FLAGS, m[1]) ? ALLOWED_JS_FLAGS[m[1]] : undefined
    if (!m || !bounds) return { ...NONE, refused: tok }
    const n = Number(m[2])
    if (n < bounds[0] || n > bounds[1] || seen.has(m[1])) return { ...NONE, refused: tok }
    seen.add(m[1])
    jsFlags.push(`--${m[1]}=${n}`)
  }
  return { jsFlags, switches }
}

/** The part of Electron's app.commandLine this needs. */
export interface CommandLineLike {
  hasSwitch(name: string): boolean
  getSwitchValue(name: string): string
  appendSwitch(name: string, value?: string): void
}

/**
 * Appends the flags. A --js-flags already on the command line (a proof's own) is kept and ours follow it in the
 * same value: Chromium keeps one value per switch, so a second --js-flags would replace the first.
 * Returns the --js-flags value now in force ('' when none was added).
 */
export function applyEngineFlags(cmd: CommandLineLike, f: EngineFlags): string {
  for (const s of f.switches) if (!cmd.hasSwitch(s)) cmd.appendSwitch(s)
  if (!f.jsFlags.length) return ''
  const before = cmd.hasSwitch('js-flags') ? cmd.getSwitchValue('js-flags').trim() : ''
  const value = [before, ...f.jsFlags].filter(Boolean).join(' ')
  cmd.appendSwitch('js-flags', value)
  return value
}
