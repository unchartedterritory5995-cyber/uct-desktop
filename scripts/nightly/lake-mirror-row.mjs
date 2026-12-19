// Step 7 of the nightly speed check (DT1, 2026-12-19): one row a night on the desktop app's history lake mirror
// (src/main/lake-mirror.ts), so a copy that stops following the lake shows in the trend instead of a member's chart.
// Reads the app's own lake folder (userData/lake; UCT_LAKE_DIR overrides) and appends to D:/uct-history/lake-mirror/
// rows.jsonl (UCT_LAKE_ROWS_DIR). Absent folder = the mirror is off on this PC: the row says so ({held: false}).
// Each pack's age is the marker's write time; `stalePacks` counts the CURRENT period of each series whose marker is older
// than STALE_HOURS (the lake rebuilds that one every day). `parts` = downloads left unfinished.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

export const SERIES = ['1', '5', '15', '30', '60', '60e']
export const STALE_HOURS = 36

/** The row for `dir` at `now` (ms). Never throws: an unreadable marker is not counted. */
export function lakeMirrorRow(dir, now = Date.now()) {
  const row = { at: new Date(now).toISOString(), dir, held: false, packs: 0, heldMb: 0, parts: 0, series: {}, stalePacks: 0 }
  if (!existsSync(dir)) return row
  row.held = true
  let bytes = 0
  for (const s of SERIES) {
    let names = []
    try { names = readdirSync(join(dir, s)) } catch { continue }
    const periods = []
    for (const n of names) {
      if (n.endsWith('.part')) { row.parts++; continue }
      if (!n.endsWith('.pack.ok')) continue
      try {
        const m = JSON.parse(readFileSync(join(dir, s, n), 'utf8'))
        if (!m || !Number.isSafeInteger(m.bytes)) continue
        periods.push({ period: n.slice(0, -'.pack.ok'.length), bytes: m.bytes, at: statSync(join(dir, s, n)).mtimeMs })
      } catch { /* not counted */ }
    }
    if (!periods.length) continue
    periods.sort((a, b) => (a.period < b.period ? -1 : 1))
    const newest = periods[periods.length - 1]
    const ageH = Math.round((now - newest.at) / 36e5)
    row.series[s] = { packs: periods.length, oldest: periods[0].period, newest: newest.period, newestAgeH: ageH }
    if (ageH > STALE_HOURS) row.stalePacks++
    row.packs += periods.length
    for (const p of periods) bytes += p.bytes
  }
  row.heldMb = Math.round(bytes / 1048576)
  return row
}

/** Append tonight's row; returns it. */
export function recordLakeMirrorRow({ dir, rowsDir, now = Date.now() }) {
  const row = lakeMirrorRow(dir, now)
  mkdirSync(rowsDir, { recursive: true })
  appendFileSync(join(rowsDir, 'rows.jsonl'), JSON.stringify(row) + '\n')
  return row
}

export function defaultLakeDir(env = process.env) {
  return env.UCT_LAKE_DIR || join(env.APPDATA || '', 'UCT Intelligence', 'lake')
}
