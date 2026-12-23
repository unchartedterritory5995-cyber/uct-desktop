// Lane D3: F5 / Ctrl+R reload, Ctrl+F find in page, F3, the Keyboard shortcuts list (Ctrl+/). Each rail goes red when
// its key or its row is taken away.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { pageKeyAction, reloadPlan } from '../src/shared/page-keys'
import { shellKeyAction, type ShellInput } from '../src/main/windows/keys'
import { zoomAction } from '../src/main/windows/zoom'
import { SHORTCUT_SECTIONS } from '../src/main/shortcut-list'
import { createFindSession, findBarRect, FIND_BAR, resultLabel } from '../src/main/windows/find-logic'
import { buildFindBridge, installFindKey, type KeyboardEventLike } from '../src/preload/bridge'
import { APP_SHELL_ORIGIN, isFindSender, resolveShellFile } from '../src/main/app-shell'
import { CHANNELS } from '../src/shared/contract'

const O = 'https://uctintelligence.com'
const down = (key: string, m: Partial<ShellInput> = {}): ShellInput => ({ type: 'keyDown', key, ...m })
const root = join(__dirname, '..')

describe('page keys (shared by the main process and the site preload)', () => {
  it('F5 and Ctrl+R reload; Ctrl+F5, Shift+F5 and Ctrl+Shift+R reload skipping the cache', () => {
    expect(pageKeyAction({ key: 'F5' })).toBe('reload')
    expect(pageKeyAction({ key: 'r', control: true })).toBe('reload')
    expect(pageKeyAction({ key: 'R', ctrlKey: true })).toBe('reload') // the DOM shape, Caps Lock
    expect(pageKeyAction({ key: 'F5', control: true })).toBe('reload-hard')
    expect(pageKeyAction({ key: 'F5', shift: true })).toBe('reload-hard')
    expect(pageKeyAction({ key: 'R', control: true, shift: true })).toBe('reload-hard')
  })
  it('a held F5 reloads once', () => {
    expect(pageKeyAction({ key: 'F5', isAutoRepeat: true })).toBeNull()
    expect(pageKeyAction({ key: 'r', ctrlKey: true, repeat: true })).toBeNull()
  })
  it('Ctrl+F finds, F3 / Shift+F3 step, Ctrl+/ lists the keys', () => {
    expect(pageKeyAction({ key: 'f', control: true })).toBe('find')
    expect(pageKeyAction({ key: 'F', ctrlKey: true })).toBe('find')
    expect(pageKeyAction({ key: 'F3' })).toBe('find-next')
    expect(pageKeyAction({ key: 'F3', shift: true })).toBe('find-prev')
    expect(pageKeyAction({ key: '/', control: true })).toBe('shortcuts')
  })
  it('leaves every other key to the page: bare letters, Alt / AltGr / Win, Ctrl+Shift+F', () => {
    for (const k of [
      { key: 'r' }, { key: 'f' }, { key: '/' }, { key: 'f', control: true, shift: true }, { key: 'f', control: true, alt: true },
      { key: 'r', control: true, alt: true }, { key: 'F5', alt: true }, { key: 'f', meta: true }, { key: 'F3', control: true },
    ]) expect(pageKeyAction(k)).toBeNull()
  })
})

describe('reload plan', () => {
  it('reloads a website page, retries the error page, leaves the rest alone', () => {
    expect(reloadPlan(`${O}/charts?sym=NVDA`, O, APP_SHELL_ORIGIN)).toBe('reload')
    expect(reloadPlan(O, O, APP_SHELL_ORIGIN)).toBe('reload')
    expect(reloadPlan(`${APP_SHELL_ORIGIN}/error.html?k=network-error`, O, APP_SHELL_ORIGIN)).toBe('retry')
    expect(reloadPlan(`${APP_SHELL_ORIGIN}/newtab.html`, O, APP_SHELL_ORIGIN)).toBe('none')
    expect(reloadPlan('about:blank', O, APP_SHELL_ORIGIN)).toBe('none') // a popped board's portal: reloading empties it
    expect(reloadPlan(`${O}.evil.example/`, O, APP_SHELL_ORIGIN)).toBe('none')
  })
})

describe('keys.ts: the main window keys', () => {
  it('keeps every tab key it had', () => {
    expect(shellKeyAction(down('t', { control: true }))).toEqual({ action: 'new-tab' })
    expect(shellKeyAction(down('T', { control: true, shift: true }))).toEqual({ action: 'reopen-tab' })
    expect(shellKeyAction(down('F4', { control: true }))).toEqual({ action: 'close-tab' })
    expect(shellKeyAction(down('Tab', { control: true, shift: true }))).toEqual({ action: 'prev-tab' })
    expect(shellKeyAction(down('PageDown', { control: true }))).toEqual({ action: 'next-tab' })
    expect(shellKeyAction(down('7', { control: true }))).toEqual({ action: 'go-to-tab', n: 7 })
    expect(shellKeyAction(down('ArrowLeft', { alt: true }))).toEqual({ action: 'back' })
    expect(shellKeyAction(down('ArrowLeft', { alt: true, control: true }))).toBeNull()
  })
  it('adds the page keys, on keyDown only', () => {
    expect(shellKeyAction(down('F5'))).toEqual({ action: 'reload' })
    expect(shellKeyAction(down('f', { control: true }))).toEqual({ action: 'find' })
    expect(shellKeyAction({ type: 'keyUp', key: 'F5' })).toBeNull()
  })
  it('main-window.ts acts on keys.ts and never takes Ctrl+F from a website page', () => {
    const src = readFileSync(join(root, 'src/main/windows/main-window.ts'), 'utf8')
    expect(src).toMatch(/const k = shellKeyAction\(input\)/)
    expect(src).toMatch(/case 'find':\s*\n\s*if \(from === 'site'\) return false/)
    expect(src).toMatch(/site\.on\('before-input-event', \(event, input\) => \{\s*\n\s*if \(onShortcut\(input, 'site'\)\)/)
    expect(src).toMatch(/case 'reload':\s*\n\s*case 'reload-hard':\s*\n\s*reloadTab\(activeTab\(\), k\.action === 'reload-hard'\)/)
    expect(src).toMatch(/ipcMain\.on\(CHANNELS\.findOpen, onFindOpen\)/)
  })
})

describe('the Keyboard shortcuts list', () => {
  const rows = SHORTCUT_SECTIONS.flatMap((s) => s.rows)
  it('every app row is a key keys.ts (or zoom.ts) really answers', () => {
    for (const r of rows.filter((x) => x.action)) {
      for (const p of [r.press, ...(r.also ?? [])]) {
        const press = down(p.key, p)
        if (r.action === 'global-search') expect(shellKeyAction(press), r.keys).toBeNull() // Windows' key, not a page key (global-hotkey.test.ts)
        else if (r.action === 'zoom') expect(zoomAction({ type: 'keyDown', key: press.key, control: !!press.control, alt: !!press.alt, meta: false }), r.keys).not.toBeNull()
        else expect(shellKeyAction(press)?.action, `${r.keys}: ${p.key}`).toBe(r.action)
      }
    }
  })
  it('every key keys.ts answers has a row', () => {
    const listed = new Set(rows.map((r) => r.action))
    for (const a of ['new-tab', 'reopen-tab', 'close-tab', 'next-tab', 'prev-tab', 'go-to-tab', 'back', 'forward', 'reload', 'reload-hard', 'find', 'find-next', 'find-prev', 'shortcuts'])
      expect(listed.has(a as never), a).toBe(true)
  })
  it('every website row names a registry declaration (checked against the website in CI)', () => {
    const site = rows.filter((r) => !r.action)
    expect(site.length).toBeGreaterThan(0)
    for (const r of site) expect(r.site, r.keys).toMatch(/^[a-zA-Z]+\.[a-zA-Z0-9]+$/)
  })
  it('opens from Ctrl+/, the Help menu and the tray, and is a shell page the app serves', () => {
    const index = readFileSync(join(root, 'src/main/index.ts'), 'utf8')
    expect(index).toMatch(/onShortcutsList: \(\) => openShortcutsWindow\(/)
    expect(index).toMatch(/onShortcuts: \(\) => openShortcutsWindow\(win\)/)
    expect(index).toMatch(/\{ label: 'Keyboard shortcuts', click: \(\) => openShortcutsWindow\(win\) \}/)
    for (const f of ['shortcuts.html', 'shortcuts.js', 'find.html', 'find.js']) {
      expect(resolveShellFile(`${APP_SHELL_ORIGIN}/${f}`)?.file, f).toBe(f)
      expect(existsSync(join(root, 'pages', f)), f).toBe(true)
    }
  })
})

describe('find in page', () => {
  it('a new text starts a session (findNext true); Enter on the same text steps (findNext false)', () => {
    const s = createFindSession()
    expect(s.request('nv', true, false)).toEqual({ kind: 'find', text: 'nv', options: { forward: true, findNext: true, matchCase: false } })
    expect(s.request('nvda', true, false)).toMatchObject({ options: { findNext: true } })
    expect(s.request('nvda', false, true)).toEqual({ kind: 'find', text: 'nvda', options: { forward: false, findNext: false, matchCase: false } })
    expect(s.request('', true, false)).toEqual({ kind: 'stop' })
  })
  it('shows only the newest request\'s result', () => {
    const s = createFindSession()
    s.request('a', true, false)
    s.sent(1)
    s.request('ab', true, false)
    s.sent(2)
    expect(s.result({ requestId: 1, activeMatchOrdinal: 1, matches: 40, finalUpdate: true })).toBe(false)
    expect(s.result({ requestId: 2, activeMatchOrdinal: 3, matches: 12, finalUpdate: true })).toBe(true)
    expect(s.label()).toBe('3 of 12')
    s.request('abq', true, false)
    s.sent(3)
    s.result({ requestId: 3, activeMatchOrdinal: 0, matches: 0, finalUpdate: true })
    expect(s.label()).toBe('No results')
    s.reset()
    expect(s.label()).toBe('')
  })
  it('labels', () => {
    expect(resultLabel('', { active: 1, matches: 2 })).toBe('')
    expect(resultLabel('x', null)).toBe('')
    expect(resultLabel('x', { active: 0, matches: 5 })).toBe('1 of 5')
  })
  it('sits top right under the title bar, inside a narrow window', () => {
    expect(findBarRect(1500, 36)).toEqual({ x: 1500 - FIND_BAR.width - FIND_BAR.margin, y: 36, width: FIND_BAR.width, height: FIND_BAR.height })
    const narrow = findBarRect(300, 0)
    expect(narrow.x).toBeGreaterThanOrEqual(0)
    expect(narrow.x + narrow.width).toBeLessThanOrEqual(300)
  })

  function keyTarget() {
    let listener: ((e: KeyboardEventLike) => void) | null = null
    const later: (() => void)[] = []
    const sent: number[] = []
    installFindKey({ addEventListener: (_t, l) => void (listener = l) }, () => void sent.push(1), (fn) => void later.push(fn))
    return {
      sent,
      press(e: Partial<KeyboardEventLike> & { key: string }, pagePrevents = false) {
        const ev = { defaultPrevented: false, ...e }
        listener!(ev as KeyboardEventLike)
        if (pagePrevents) ev.defaultPrevented = true // a page listener after ours, in the same dispatch
        for (const fn of later.splice(0)) fn()
      },
    }
  }
  it('the preload opens the bar for a Ctrl+F the page left alone', () => {
    const t = keyTarget()
    t.press({ key: 'f', ctrlKey: true })
    expect(t.sent).toEqual([1])
  })
  it('a page with its own Find keeps Ctrl+F (the Notebook note editor calls preventDefault)', () => {
    const t = keyTarget()
    t.press({ key: 'f', ctrlKey: true }, true)
    t.press({ key: 'f', ctrlKey: true, defaultPrevented: true })
    t.press({ key: 'g', ctrlKey: true })
    expect(t.sent).toEqual([])
  })
  it('the find bar page can send only its text and close, and only from find.html', () => {
    const sent: unknown[][] = []
    const ipc = { send: (...a: unknown[]) => void sent.push(a), invoke: async () => null, on: () => null, removeListener: () => null }
    expect(buildFindBridge(ipc, O)).toBeNull()
    const b = buildFindBridge(ipc, APP_SHELL_ORIGIN)!
    b.query('x'.repeat(900), false, true)
    b.close()
    expect(sent).toEqual([[CHANNELS.findQuery, 'x'.repeat(500), false, true], [CHANNELS.findClose]])
    expect(isFindSender({ senderFrame: { url: `${APP_SHELL_ORIGIN}/find.html`, parent: null } })).toBe(true)
    expect(isFindSender({ senderFrame: { url: `${APP_SHELL_ORIGIN}/menu.html`, parent: null } })).toBe(false)
    expect(isFindSender({ senderFrame: { url: `${O}/find.html`, parent: null } })).toBe(false)
  })
  it('the site preload wires the find key, and pop-out windows get the page keys', () => {
    expect(readFileSync(join(root, 'src/preload/index.ts'), 'utf8')).toMatch(/if \(bridge\) installFindKey\(window, \(\) => ipcRenderer\.send\(CHANNELS\.findOpen\)/)
    expect(readFileSync(join(root, 'src/main/index.ts'), 'utf8')).toMatch(/popoutKeys\.onContents\(wc\)/)
    expect(readFileSync(join(root, 'scripts/build.mjs'), 'utf8')).toMatch(/src\/preload\/find\.ts/)
  })
})
