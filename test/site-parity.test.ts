// scripts/check-site-parity.mjs: each rule against a planted contract / site copy / ledger (no network).
import { describe, expect, it } from 'vitest'
// @ts-expect-error -- plain .mjs CI script, no types
import { parityErrors } from '../scripts/check-site-parity.mjs'

const mine = { capabilities: ['tray'], methods: ['onTray'] }
const decided = { tray: { platforms: ['desktop'], not_applicable: { ios: 'no tray on a phone', android: 'no tray on a phone' } } }

describe('site parity', () => {
  it('passes a contract the site vendored and decided for every app', () => {
    expect(parityErrors('desktop', mine, mine, decided)).toEqual([])
  })
  it('fails a capability or method the site has not vendored, and one it still lists', () => {
    const errs = parityErrors('desktop', mine, { capabilities: ['old'], methods: [] }, decided)
    expect(errs).toContain(`desktop: capability "tray" is not in the website's tests/fixtures/desktop_bridge.json (vendor it there first)`)
    expect(errs).toContain(`desktop: method "onTray" is not in the website's tests/fixtures/desktop_bridge.json (vendor it there first)`)
    expect(errs.some((e: string) => e.includes('still lists capability "old"'))).toBe(true)
  })
  it('fails a capability with no ledger row, or a row without this app', () => {
    expect(parityErrors('desktop', mine, mine, {})).toEqual([`desktop: capability "tray" has no row in the website's docs/native_capabilities.json`])
    const row = { tray: { platforms: [], not_applicable: { ios: 'x', android: 'y', desktop: 'z' } } }
    expect(parityErrors('desktop', mine, mine, row)).toContain('desktop: the ledger row for "tray" does not list desktop in platforms')
  })
  it('fails when the other apps are left undecided (the reverse parity rule)', () => {
    const half = { tray: { platforms: ['desktop'], gap: { ios: 'queued' } } }
    expect(parityErrors('desktop', mine, mine, half)).toEqual([
      'desktop: the ledger leaves android undecided on "tray" (found none; want exactly one of platforms / not_applicable / gap)',
    ])
  })
  it('fails a ledger that claims a capability this contract says it lacks', () => {
    const phone = { capabilities: [], methods: [], unsupported: { badge: 'no badge API on Android' } }
    const row = { badge: { platforms: ['ios', 'android'], gap: { desktop: 'taskbar badge not built' } } }
    expect(parityErrors('android', phone, phone, row)).toEqual(['android: this contract says it lacks "badge" but the ledger lists android in platforms'])
  })

  it('accepts a CONDITIONAL capability listed in platforms (some builds report it)', () => {
    const phone = { capabilities: [], methods: [], conditional: { 'native-push': 'only with google-services.json' } }
    const row = { 'native-push': { platforms: ['ios', 'android'], gap: { desktop: 'no desktop push yet' } } }
    expect(parityErrors('android', phone, phone, row)).toEqual([])
  })
})
