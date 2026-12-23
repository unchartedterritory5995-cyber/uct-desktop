// scripts/check-site-shortcuts.mjs against a planted website registry (no network): the list's website rows must still
// be the website's keys, and an app key must not quietly take a website chord.
import { describe, expect, it } from 'vitest'
// @ts-expect-error -- plain .mjs CI script, no types
import { shortcutErrors, toEvent } from '../scripts/check-site-shortcuts.mjs'
import { SHORTCUT_SECTIONS } from '../src/main/shortcut-list'

// The website's matcher, reduced to what the planted chords use (keys / code, fold, mod 'either', exact modifiers).
function chordMatches(chord: Record<string, unknown>, e: Record<string, unknown>): boolean {
  if (chord.code != null && e.code !== chord.code) return false
  if (chord.keys) {
    const keys = chord.keys as string[]
    const k = String(e.key)
    if (chord.fold ? !keys.some((c) => c.toLowerCase() === k.toLowerCase()) : !keys.includes(k)) return false
  }
  for (const [m, ev] of [['ctrl', 'ctrlKey'], ['shift', 'shiftKey'], ['alt', 'altKey'], ['meta', 'metaKey']])
    if (typeof chord[m] === 'boolean' && chord[m] !== e[ev]) return false
  if (chord.mod === 'either' && !(e.ctrlKey || e.metaKey)) return false
  if (chord.mod === 'platform' && !e.ctrlKey) return false
  return true
}
const site = SHORTCUT_SECTIONS.flatMap((s) => s.rows).filter((r) => r.site)
const declsFor = () =>
  site.map((r) => ({ id: r.site!, chord: { keys: [r.press.key], code: toEvent(r.press).code, ctrl: !!r.press.control, shift: !!r.press.shift, alt: false } }))

describe('site shortcuts check', () => {
  it('passes when every website row is answered and nothing overlaps', () => {
    expect(shortcutErrors({ SHORTCUTS: declsFor(), chordMatches }, SHORTCUT_SECTIONS, {})).toEqual([])
  })
  it('fails a website row whose declaration is gone, or moved to another key', () => {
    const decls = declsFor()
    const gone = decls.filter((d) => d.id !== 'palette.toggle')
    expect(shortcutErrors({ SHORTCUTS: gone, chordMatches }, SHORTCUT_SECTIONS, {})).toEqual([
      expect.stringContaining('has no declaration "palette.toggle"'),
    ])
    const moved = decls.map((d) => (d.id === 'app.search' ? { ...d, chord: { keys: ['s'], ctrl: true } } : d))
    expect(shortcutErrors({ SHORTCUTS: moved, chordMatches }, SHORTCUT_SECTIONS, {})).toEqual([
      expect.stringContaining('"app.search" no longer answers that key'),
    ])
  })
  it('fails when the website declares one of the app\'s keys (F5, Ctrl+R, Ctrl+F, Ctrl+/), unless acknowledged', () => {
    for (const [key, extra] of [['F5', {}], ['r', { mod: 'either' }], ['f', { mod: 'either' }], ['/', { ctrl: true }]] as const) {
      const decls = [...declsFor(), { id: 'x.new', chord: { keys: [key], fold: true, ...extra } }]
      const errs = shortcutErrors({ SHORTCUTS: decls, chordMatches }, SHORTCUT_SECTIONS, {})
      expect(errs.length, key).toBeGreaterThan(0)
      expect(errs.every((e: string) => e.includes('"x.new"')), key).toBe(true)
      const action = errs[0].match(/\(([a-z-]+), /)![1]
      expect(shortcutErrors({ SHORTCUTS: decls, chordMatches }, SHORTCUT_SECTIONS, { [`${action} x.new`]: 'why' }).filter((e: string) => e.includes(`(${action}, `))).toEqual([])
    }
  })
  it('a chord that never names Ctrl is no claim on a Ctrl key (a bare Tab trap)', () => {
    const decls = [...declsFor(), { id: 'palette.trapTab', chord: { keys: ['Tab'] } }]
    expect(shortcutErrors({ SHORTCUTS: decls, chordMatches }, SHORTCUT_SECTIONS, {})).toEqual([])
  })
})
