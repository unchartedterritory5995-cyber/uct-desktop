// An update installed by tray residency (the desk hidden, at night or a weekend: residency.ts) relaunches the app,
// and that relaunch must come back the way it left: in the tray, no window popping up on an empty desk at 3 am. The
// installer restarts the app with no arguments, so the shell leaves a one-time marker before it installs and the next
// launch reads (and removes) it. A marker older than MARKER_TTL_MS is ignored: an install that failed and a launch the
// next morning must open normally.

export const MARKER_TTL_MS = 15 * 60_000

export interface MarkerFs {
  readFile(path: string): string
  writeFile(path: string, data: string): void
  rm(path: string): void
}

export function leaveHiddenMarker(fs: MarkerFs, file: string, now: number): void {
  try {
    fs.writeFile(file, JSON.stringify({ at: now }))
  } catch {
    /* worst case the app reopens with its window: never an error */
  }
}

/** True once, when a fresh marker is there; the marker is removed either way. */
export function takeHiddenMarker(fs: MarkerFs, file: string, now: number): boolean {
  let at: unknown
  try {
    at = (JSON.parse(fs.readFile(file)) as { at?: unknown }).at
  } catch {
    return false
  }
  try {
    fs.rm(file)
  } catch {
    /* a marker that cannot be removed is still too old next time */
  }
  return typeof at === 'number' && now - at >= 0 && now - at < MARKER_TTL_MS
}
