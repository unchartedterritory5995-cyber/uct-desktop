import { describe, expect, it } from 'vitest'
import { tabMenuItems } from '../src/main/windows/tab-menu-items'
import { cleanTabName, createClosedTabs, createTabModel, MAX_CLOSED, pagePath, iconFor, MAX_TABS, NEW_TAB_PAGES, parseSavedTabs, savedTabs, tabLabel, TAB_ICONS } from '../src/main/windows/tabs'

const O = 'https://uctintelligence.com'

describe('tab model', () => {
  it('starts with one tab, active', () => {
    const m = createTabModel()
    expect(m.ids()).toEqual([1])
    expect(m.active()).toBe(1)
  })
  it('a new tab opens at the far right, whichever tab is active, and becomes active', () => {
    const m = createTabModel(3, 0)
    expect(m.add()).toBe(4)
    expect(m.ids()).toEqual([1, 2, 3, 4])
    expect(m.active()).toBe(4)
    m.select(2)
    expect(m.add()).toBe(5)
    expect(m.ids()).toEqual([1, 2, 3, 4, 5])
  })
  it('a dragged tab lands at its new place; the active tab stays active', () => {
    const m = createTabModel(4, 1) // 1 [2] 3 4
    expect(m.move(1, 3)).toBe(true)
    expect(m.ids()).toEqual([2, 3, 4, 1])
    expect(m.move(4, 0)).toBe(true)
    expect(m.ids()).toEqual([4, 2, 3, 1])
    expect(m.move(3, 99)).toBe(true) // clamped to the end
    expect(m.ids()).toEqual([4, 2, 1, 3])
    expect(m.move(2, -5)).toBe(true) // clamped to the start
    expect(m.ids()).toEqual([2, 4, 1, 3])
    expect(m.active()).toBe(2)
    expect(m.move(42, 0)).toBe(false)
    expect(m.move(2, 1.5)).toBe(false)
    expect(m.ids()).toEqual([2, 4, 1, 3])
  })
  it(`holds at most ${MAX_TABS} tabs`, () => {
    const m = createTabModel()
    for (let i = 1; i < MAX_TABS; i++) expect(m.add()).not.toBeNull()
    expect(m.canAdd()).toBe(false)
    expect(m.add()).toBeNull()
    expect(m.count()).toBe(MAX_TABS)
    expect(createTabModel(99).count()).toBe(MAX_TABS)
  })
  it('the last tab cannot close; closing the active tab activates its left neighbor', () => {
    const m = createTabModel(3, 1) // 1 [2] 3
    expect(m.close(2)).toBe(true)
    expect(m.active()).toBe(1)
    expect(m.close(1)).toBe(true)
    expect(m.active()).toBe(3)
    expect(m.close(3)).toBe(false)
    expect(m.close(42)).toBe(false)
  })
  it('closing a background tab keeps the active one', () => {
    const m = createTabModel(3, 2)
    m.close(1)
    expect(m.active()).toBe(3)
  })
  it('Ctrl+Tab wraps both ways; Ctrl+1..8 pick a tab, Ctrl+9 the last', () => {
    const m = createTabModel(3, 0)
    expect(m.cycle(-1)).toBe(3)
    expect(m.cycle(1)).toBe(1)
    expect(m.selectIndex(2)).toBe(2)
    expect(m.selectIndex(9)).toBe(3)
    expect(m.selectIndex(5)).toBeNull()
    expect(m.selectIndex(0)).toBeNull()
    expect(m.active()).toBe(3)
  })
  it('select refuses an unknown id', () => {
    const m = createTabModel(2, 0)
    expect(m.select(9)).toBe(false)
    expect(m.active()).toBe(1)
  })
})

describe('what a tab shows', () => {
  it('the label is the page title without the app name, else the page name', () => {
    expect(tabLabel('Charts — UCT Intelligence', `${O}/charts`, O)).toBe('Charts')
    expect(tabLabel('Breadth | UCT Intelligence', `${O}/breadth`, O)).toBe('Breadth')
    expect(tabLabel('UCT Intelligence', `${O}/model-book`, O)).toBe('Model Book')
    expect(tabLabel('', `${O}/unknown`, O)).toBe('UCT Intelligence')
    expect(tabLabel('a‮b\u0007c', `${O}/unknown`, O)).toBe('abc')
    expect(tabLabel('y'.repeat(80), `${O}/unknown`, O)).toHaveLength(40)
    // a known page keeps its own name unless the title says more about it
    expect(tabLabel('Charts · NVDA — UCT Intelligence', `${O}/charts`, O)).toBe('Charts · NVDA')
    expect(tabLabel('UCT Intelligence — 10 subscriptions in 1', `${O}/charts`, O)).toBe('Charts')
    expect(tabLabel('UCT Intelligence — 10 subscriptions in 1', `${O}/login`, O)).toBe('Sign in')
    expect(tabLabel('UCT Intelligence — 10 subscriptions in 1', `${O}/`, O)).toBe('UCT Intelligence')
  })
  it('the icon follows the page; anything off the app is a plain page', () => {
    expect(iconFor(`${O}/charts/abc`, O)).toBe('charts')
    expect(iconFor(`${O}/breadth`, O)).toBe('breadth')
    expect(iconFor(`${O}/whatever`, O)).toBe('page')
    expect(iconFor('https://evil.example/charts', O)).toBe('page')
    expect(iconFor('app-shell://shell/error.html', O)).toBe('page')
  })
  it('every new-tab choice is a plain app path with a known icon', () => {
    for (const p of NEW_TAB_PAGES) {
      expect(p.path).toMatch(/^\/[a-z-]+$/)
      expect(p.key).toMatch(/^[a-z]{1,20}$/)
      expect(TAB_ICONS).toContain(p.icon)
    }
  })
})

describe('remembered tabs', () => {
  it('keeps only plain app paths, never a query, a token or a sign-in page', () => {
    const s = savedTabs([`${O}/charts`, `${O}/breadth?t=secret`, `${O}/login`, 'app-shell://shell/newtab.html', `${O}/model-book`], 4, O)
    expect(s).toEqual({ paths: ['/charts', '/', '/', null, '/model-book'], active: 4 })
  })
  it('reads back only what it would write', () => {
    expect(parseSavedTabs(JSON.stringify({ paths: ['/charts', '/login', 7, null, '/', 'https://evil.example/x', '/breadth'], active: 3 }), O)).toEqual({
      paths: ['/charts', '/', '/', null, '/', '/'],
      active: 3,
    })
    expect(parseSavedTabs(JSON.stringify({ paths: ['/charts'], active: 9 }), O)).toEqual({ paths: ['/charts'], active: 0 })
    expect(parseSavedTabs('not json', O)).toBeNull()
    expect(parseSavedTabs(JSON.stringify({ paths: [] }), O)).toBeNull()
    expect(parseSavedTabs(JSON.stringify({ paths: Array(20).fill('/charts'), active: 0 }), O)!.paths).toHaveLength(MAX_TABS)
  })
})

describe('tab names', () => {
  it('are short plain text, or nothing', () => {
    expect(cleanTabName('  My \n watch\u202e list ')).toBe('My watch list')
    expect(cleanTabName('x'.repeat(99))).toHaveLength(40)
    for (const none of ['', '   ', '\u0007', null, 5, { a: 1 }]) expect(cleanTabName(none)).toBeNull()
  })
  it('are remembered beside their tabs, and left out when there are none', () => {
    const s = savedTabs([`${O}/charts`, `${O}/breadth`], 0, O, [null, 'Market'])
    expect(s).toEqual({ paths: ['/charts', '/breadth'], active: 0, names: [null, 'Market'] })
    expect(parseSavedTabs(JSON.stringify(s), O)).toEqual(s)
    expect('names' in savedTabs([`${O}/charts`], 0, O, [null])).toBe(false)
    expect(parseSavedTabs(JSON.stringify({ paths: ['/charts', '/breadth'], active: 0, names: [4, ' A ', 'extra'] }), O)!.names).toEqual([null, 'A'])
    expect('names' in parseSavedTabs(JSON.stringify({ paths: ['/charts'], active: 0, names: 'x' }), O)!).toBe(false)
  })
})

describe('the tab menu', () => {
  const on = (s: Parameters<typeof tabMenuItems>[0]) => tabMenuItems(s).flatMap((i) => (i?.enabled ? [i.label] : []))
  it('offers renaming first, and only what can be done', () => {
    expect(on({ renamed: false, count: 3, index: 1, canAdd: true, canReload: true, canReopen: true })).toEqual(['Rename tab', 'Duplicate tab', 'Reload tab', 'Close tab', 'Close other tabs', 'Close tabs to the right', 'Reopen closed tab'])
    expect(on({ renamed: true, count: 1, index: 0, canAdd: false, canReload: false, canReopen: false })).toEqual(['Rename tab', 'Use original name'])
    expect(on({ renamed: false, count: 3, index: 2, canAdd: true, canReload: true, canReopen: false })).not.toContain('Close tabs to the right')
  })
})

describe('closed tabs and links', () => {
  it('come back last closed first, and only the last few are kept', () => {
    const c = createClosedTabs()
    expect(c.pop()).toBeNull()
    for (let i = 0; i < MAX_CLOSED + 2; i++) c.push({ path: `/p${i}`, name: null, index: i })
    expect(c.count()).toBe(MAX_CLOSED)
    expect(c.pop()!.path).toBe(`/p${MAX_CLOSED + 1}`)
    c.clear()
    expect(c.pop()).toBeNull()
  })
  it('a link opened behind leaves the tab on screen alone', () => {
    const m = createTabModel(2, 0)
    const was = m.active()
    const id = m.addBehind()
    expect(m.active()).toBe(was)
    expect(m.ids().at(-1)).toBe(id)
    while (m.canAdd()) m.add()
    expect(m.addBehind()).toBeNull()
  })
  it('only a website page opens as a tab, never a file or another site', () => {
    expect(pagePath(`${O}/calendar?week=2026-12-14`, O)).toBe('/calendar?week=2026-12-14')
    expect(pagePath(`${O}/`, O)).toBe('/')
    for (const no of [`${O}/api/calendar/x.png?week=1`, `${O}/api`, `${O}/a/report.pdf`, 'https://news.example/a', 'x', `blob:${O}/a`, 'https://u:p@uctintelligence.com/charts']) expect(pagePath(no, O)).toBeNull()
  })
})
