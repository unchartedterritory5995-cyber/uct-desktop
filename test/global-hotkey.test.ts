// The global shortcut (Lane DK): src/main/global-hotkey.ts, its menu items, its wiring, and why this key.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createGlobalHotkey, createHotkeyPrefs, GLOBAL_HOTKEY, searchPathHere } from '../src/main/global-hotkey'
import { shellKeyAction } from '../src/main/windows/keys'
import { SHORTCUT_SECTIONS } from '../src/main/shortcut-list'

const O = 'https://uctintelligence.com'

function rig({ on = false, free = true } = {}) {
  const held = new Map<string, () => void>()
  const events: [string, Record<string, unknown>][] = []
  let saved = on
  let presses = 0
  let taken = 0
  const h = createGlobalHotkey({
    shortcuts: {
      register: (a, cb) => (free ? (held.set(a, cb), true) : false),
      unregister: (a) => void held.delete(a),
    },
    prefs: { on: () => saved, set: (v) => void (saved = v) },
    onPress: () => void presses++,
    onTaken: () => void taken++,
    record: (e, f) => void events.push([e, f]),
  })
  return { h, held, events, saved: () => saved, presses: () => presses, taken: () => taken }
}

describe('the global shortcut', () => {
  it('is off by default: a launch takes no key', () => {
    const r = rig()
    r.h.start()
    expect(r.held.size).toBe(0)
    expect(r.h.active()).toBe(false)
  })
  it('turned on, it takes Ctrl+Alt+U; a press opens search; off and quit give it back', () => {
    const r = rig()
    expect(r.h.set(true)).toBe(true)
    expect([...r.held.keys()]).toEqual([GLOBAL_HOTKEY])
    expect(r.saved()).toBe(true)
    r.held.get(GLOBAL_HOTKEY)!()
    expect(r.presses()).toBe(1)
    r.h.set(false)
    expect(r.held.size).toBe(0)
    expect(r.saved()).toBe(false)
    const r2 = rig({ on: true })
    r2.h.start()
    expect(r2.h.active()).toBe(true)
    r2.h.release()
    expect(r2.held.size).toBe(0)
    expect(r2.h.active()).toBe(false)
  })
  it('never takes the key from another app: turning it on fails, says so, and stays off', () => {
    const r = rig({ free: false })
    expect(r.h.set(true)).toBe(false)
    expect(r.h.active()).toBe(false)
    expect(r.saved()).toBe(false)
    expect(r.taken()).toBe(1)
    const atLaunch = rig({ on: true, free: false })
    atLaunch.h.start()
    expect(atLaunch.h.active()).toBe(false)
    expect(atLaunch.taken()).toBe(0) // no dialog at launch; the checkbox shows it unticked
  })
  it('opens search over the page on screen, never another site', () => {
    expect(searchPathHere(`${O}/charts`, O)).toBe('/charts?qa=search')
    expect(searchPathHere(`${O}/research/NVDA?tab=Flow`, O)).toBe('/research/NVDA?tab=Flow&qa=search')
    expect(searchPathHere(`${O}/today?qa=alerts`, O)).toBe('/today?qa=search')
    for (const u of ['https://evil.example/x', 'app-shell://shell/newtab.html', 'about:blank', '', null, undefined])
      expect(searchPathHere(u as never, O)).toBe('/today?qa=search')
  })
  it('keeps the choice in a file; a broken file is off', () => {
    const files = new Map<string, string>()
    const fs = { readFile: (f: string) => { const v = files.get(f); if (v === undefined) throw new Error('ENOENT'); return v }, writeFile: (f: string, d: string) => void files.set(f, d) }
    const p = createHotkeyPrefs('h.json', fs)
    expect(p.on()).toBe(false)
    p.set(true)
    expect(createHotkeyPrefs('h.json', fs).on()).toBe(true)
    files.set('h.json', '{"on":"yes"}')
    expect(createHotkeyPrefs('h.json', fs).on()).toBe(false)
  })
})

describe('why Ctrl+Alt+U', () => {
  it('is not a key of the app', () => {
    expect(shellKeyAction({ type: 'keyDown', key: 'u', control: true, alt: true })).toBeNull()
  })
  it('is not a Windows or common app-wide key', () => {
    const reserved = ['Control+Alt+Delete', 'Control+Alt+Tab', 'Control+Alt+Up', 'Control+Alt+Down', 'Control+Alt+Left', 'Control+Alt+Right', 'Control+Shift+Escape', 'Control+Alt+T', 'Control+Alt+L', 'Control+Alt+D', 'Control+Alt+M', 'Control+Alt+V']
    expect(reserved).not.toContain(GLOBAL_HOTKEY)
    expect(GLOBAL_HOTKEY).not.toMatch(/Super|Meta|Command/) // Win+ keys are Windows'
  })
  it('is a row of the shortcuts list, so CI checks it against the website\'s keys (check-site-shortcuts.mjs)', () => {
    const row = SHORTCUT_SECTIONS.flatMap((s) => s.rows).find((r) => r.action === 'global-search')!
    expect(row.keys).toBe('Ctrl+Alt+U')
    expect(row.press).toEqual({ key: 'u', control: true, alt: true })
  })
})

describe('wiring', () => {
  const src = readFileSync(join(__dirname, '..', 'src', 'main', 'index.ts'), 'utf8')
  it('starts after the desk exists, gives the key back at quit, and sits in the Help and tray menus', () => {
    expect(src).toMatch(/hotkey\.start\(\)\s*app\.once\('will-quit', \(\) => hotkey\.release\(\)\)/)
    expect(src).toMatch(/onPress: \(\) => openInApp\?\.\(searchPathHere\(created\.site\?\.getURL\(\), ORIGIN\)\)/)
    expect(src).toMatch(/globalHotkeyItem\(\{ checked: hotkey\.active\(\), set: setHotkey \}\)/)
    expect(src).toMatch(/globalHotkey: \{ checked: hotkey\.active\(\), set: setHotkey \}/)
  })
})
