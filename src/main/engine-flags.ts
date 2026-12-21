// Engine flags for the website's renderer (DT2, desktop GC). The JS preset is ON by default; UCT_DESKTOP_JSFLAGS=0 is
// the kill switch.
//
// Why: a chart switch that lands on a V8 full GC waits for it (forced full GC measured 225-390 ms at a 206-245 MB
// heap in the web app, 2026-12-08). The cheapest Electron-side lever is the young generation's size: a bigger
// semi-space lets the per-switch garbage (bar objects, React fibers, chart frames) die in a scavenge instead of
// being promoted into old space, where it grows the heap toward the next full GC. Chrome cannot do this for the
// web app; the desktop shell can, because it owns the renderer's command line.
//
// The setting (read once, before the app is ready; switches cannot change after that):
//   unset, '' or '1'  the preset, --max-semi-space-size=64 (MB; V8's own default on 64-bit is 16-32). DEFAULT since
//                     2026-12-21: on the desktop rig (4 arms, 2 seeds, 654 vs 657 profiled switches) it took switches
//                     with a >= 50 ms GC from 0.9% to 0.2% and the <= 60 ms share from 78.0% to 87.8%.
//   '0'               nothing (the kill switch: the renderer runs on V8's own young-generation sizing)
//   otherwise         space-separated allowed V8 flags `--name=N` (N inside the bounds below). Any token outside
//                     the list refuses the WHOLE value (nothing is applied), so a typo never half-applies an A/B arm.
//
// A second, separate setting, UCT_DESKTOP_KEEP_RENDERER ('1' on; anything else off, the default), appends the two
// Chromium switches the desktop timing rig has always launched the app with, so a member's renderer can match what
// the rig measures:
//   disable-renderer-backgrounding        a renderer whose windows are all hidden/minimized keeps NORMAL process
//                                         priority (Windows otherwise lowers it). Cost: while minimized, the page's
//                                         live work (streams, alerts, ticks; already unthrottled by
//                                         backgroundThrottling:false) competes at normal priority with the member's
//                                         foreground apps. It adds no work of its own.
//   disable-backgrounding-occluded-windows  a window fully COVERED by other windows (not minimized) stays 'visible'
//                                         to its page: frames keep being produced and painted, so uncovering it
//                                         shows a current chart at once. Cost: a covered window keeps drawing (GPU
//                                         and CPU for every live tick), and SWR polls no longer pause while covered.
// Neither changes the website's idle mode for a MINIMIZED desk: that comes from the shell's desk-visibility message
// (desk-visibility.ts), not from Chromium. Live streams and alert delivery never pause either way (not SWR polls).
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

export const KEEP_RENDERER_ENV = 'UCT_DESKTOP_KEEP_RENDERER'
/** The switches UCT_DESKTOP_KEEP_RENDERER=1 appends: the ones the desktop rig passes (rig-coverage sweep.mjs). */
export const KEEP_RENDERER_SWITCHES: readonly string[] = ['disable-renderer-backgrounding', 'disable-backgrounding-occluded-windows']

export interface EngineFlags {
  /** V8 flags for --js-flags, in the order given. */
  jsFlags: string[]
  /** Chromium switches to append (no value). */
  switches: string[]
  /** Set when the JSFLAGS value was refused: the token that refused it. No JS flag is applied then. */
  refused?: string
}

/** The flags UCT_DESKTOP_JSFLAGS and UCT_DESKTOP_KEEP_RENDERER ask for. Pure. A refused JSFLAGS value drops only
 * the JS flags; the renderer switches are their own setting. */
export function resolveEngineFlags(raw: string | undefined, keepRenderer?: string | undefined): EngineFlags {
  const switches = (keepRenderer ?? '').trim() === '1' ? [...KEEP_RENDERER_SWITCHES] : []
  const js = resolveJsFlags(raw)
  return js.refused ? { jsFlags: [], switches, refused: js.refused } : { jsFlags: js.jsFlags, switches }
}

function resolveJsFlags(raw: string | undefined): { jsFlags: string[]; refused?: string } {
  const v = (raw ?? '').trim()
  if (v === '0') return { jsFlags: [] }
  if (v === '' || v === '1') return { jsFlags: [...PRESET_JS_FLAGS] }
  const jsFlags: string[] = []
  const seen = new Set<string>()
  for (const tok of v.split(/\s+/)) {
    const m = /^--([a-z-]+)=(\d+)$/.exec(tok)
    const bounds = m && Object.hasOwn(ALLOWED_JS_FLAGS, m[1]) ? ALLOWED_JS_FLAGS[m[1]] : undefined
    if (!m || !bounds) return { jsFlags: [], refused: tok }
    const n = Number(m[2])
    if (n < bounds[0] || n > bounds[1] || seen.has(m[1])) return { jsFlags: [], refused: tok }
    seen.add(m[1])
    jsFlags.push(`--${m[1]}=${n}`)
  }
  return { jsFlags }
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
