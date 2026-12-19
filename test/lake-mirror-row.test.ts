// DT1 step 7 of the nightly check: the lake mirror row (scripts/nightly/lake-mirror-row.mjs).
import { describe, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, utimesSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// @ts-expect-error plain .mjs script
import { lakeMirrorRow, recordLakeMirrorRow, STALE_HOURS } from '../scripts/nightly/lake-mirror-row.mjs'

const H = 3600_000
function lake(now: number) {
  const dir = mkdtempSync(join(tmpdir(), 'lake-row-'))
  const put = (s: string, period: string, bytes: number, ageH: number) => {
    mkdirSync(join(dir, s), { recursive: true })
    const f = join(dir, s, `${period}.pack.ok`)
    writeFileSync(f, JSON.stringify({ etag: 'e', bytes }))
    const t = (now - ageH * H) / 1000
    utimesSync(f, t, t)
  }
  put('60', '2003', 1048576, 500)
  put('60', '2026', 2 * 1048576, 5)
  put('60e', '2026', 1048576, STALE_HOURS + 10)
  writeFileSync(join(dir, '60e', '2025.pack.part'), 'x')
  writeFileSync(join(dir, '60', 'junk.pack.ok'), 'not json')
  return dir
}

describe('lakeMirrorRow', () => {
  const now = Date.parse('2026-12-20T05:00:00Z')
  it('counts packs, MB, unfinished downloads, each series newest period and a stale current period', () => {
    const dir = lake(now)
    try {
      const r = lakeMirrorRow(dir, now)
      expect(r).toMatchObject({ held: true, packs: 3, heldMb: 4, parts: 1, stalePacks: 1 })
      expect(r.series['60']).toEqual({ packs: 2, oldest: '2003', newest: '2026', newestAgeH: 5 })
      expect(r.series['60e'].newestAgeH).toBe(STALE_HOURS + 10)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
  it('no folder: the mirror is off on this PC, said plainly', () => {
    expect(lakeMirrorRow(join(tmpdir(), 'no-such-lake-xyz'), now)).toMatchObject({ held: false, packs: 0 })
  })
  it('appends one JSON line a night', () => {
    const dir = lake(now)
    const rows = mkdtempSync(join(tmpdir(), 'lake-rows-'))
    try {
      recordLakeMirrorRow({ dir, rowsDir: rows, now })
      recordLakeMirrorRow({ dir, rowsDir: rows, now: now + 24 * H })
      const lines = readFileSync(join(rows, 'rows.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
      expect(lines).toHaveLength(2)
      expect(lines[1].series['60'].newestAgeH).toBe(29)
    } finally { rmSync(dir, { recursive: true, force: true }); rmSync(rows, { recursive: true, force: true }) }
  })
})
