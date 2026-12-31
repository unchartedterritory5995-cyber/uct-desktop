import { describe, expect, it } from 'vitest'
import {
  BAR_HEIGHT,
  barScript,
  barState,
  createFullScreenController,
  createSiteCloser,
  forceTitle,
  layoutRects,
  makeBackHandler,
  makeBarHandler, makeMenuPickHandler, makeRenameHandler, makeTabMenuHandler,
  barColor,
  WINDOW_TITLE,
  under,
} from '../src/main/windows/chrome'
import { APP_SHELL_ORIGIN, isBarSender, isNewTabSender, resolveShellFile, SHELL_FILES } from '../src/main/app-shell'
import { MAX_TABS } from '../src/main/windows/tabs'
import { colorrefToCss, captionColors } from '../src/main/windows/titlebar-color'
import type { Clock } from '../src/main/load-guard'

describe('layoutRects', () => {
  it('puts a 36 px bar (room for tabs) over the site, which fills the rest', () => {
    expect(BAR_HEIGHT).toBe(36)
    expect(layoutRects({ width: 1500, height: 950 }, false)).toEqual({
      bar: { x: 0, y: 0, width: 1500, height: 36 },
      site: { x: 0, y: 36, width: 1500, height: 914 },
    })
  })
  it('HTML full screen hides the bar: the site fills the window from y=0', () => {
    expect(layoutRects({ width: 1920, height: 1080 }, true).site).toEqual({ x: 0, y: 0, width: 1920, height: 1080 })
  })
  it('never produces a negative size, even for a tiny or odd window', () => {
    const r = layoutRects({ width: -5, height: 10 }, false)
    expect(r.site.height).toBe(0)
    expect(r.site.width).toBe(0)
    expect(r.bar.height).toBeLessThanOrEqual(10)
    expect(layoutRects({ width: NaN, height: 100 }, false).site.width).toBe(0)
  })
})

describe('bar state', () => {
  it('carries the rail width at the page zoom, and 60 when it is missing or absurd', () => {
    const at = (railWidth: unknown) => barState({ canGoBack: false, bg: '#101012', fg: '#ffffff', railWidth: railWidth as number }).railWidth
    expect(at(54.8)).toBe(54.8)
    expect(at(null)).toBe(60)
    expect(at(Number.NaN)).toBe(60)
    expect(at(5)).toBe(60)
    expect(at(9999)).toBe(60)
  })
  it('carries the edge line thickness, and none when it is missing or absurd', () => {
    const at = (lineWidth: unknown) => barState({ canGoBack: false, bg: '#101012', fg: '#ffffff', lineWidth: lineWidth as number }).lineWidth
    expect(at(1.6)).toBe(1.6)
    for (const bad of [null, undefined, 0, -1, Number.NaN, 500, '2']) expect(at(bad)).toBe(null)
  })
  it('has a fixed shape with strict booleans', () => {
    const s = barState({ canGoBack: true, bg: '#101012', fg: '#ffffff' })
    expect(Object.keys(s).sort()).toEqual(['bar', 'bg', 'canAdd', 'canGoBack', 'canGoForward', 'dim', 'fg', 'line', 'lineWidth', 'rail', 'railWidth', 'tabs'])
    expect(barState({ canGoBack: 'yes' as never, bg: '#101012', fg: '#ffffff' }).canGoBack).toBe(false)
    expect(barState({ canGoBack: false, canGoForward: 1 as never, bg: '#101012', fg: '#ffffff' }).canGoForward).toBe(false)
  })
  it('refuses anything that is not a plain hex color', () => {
    const s = barState({ canGoBack: false, bg: '#fff;}</style><script>x()</script>', fg: 'url(javascript:1)' })
    expect(s.bg).toBe('#101012')
    expect(s.fg).toBe('#ffffff')
    expect(s.bar).toMatch(/^#[0-9a-f]{6}$/)
  })
  it('the rail color and line reach the bar only as plain hex, else null', () => {
    const s = barState({ canGoBack: false, bg: '#101012', fg: '#ffffff', railBg: '#0c0c0f', railLine: '#202024' })
    expect([s.rail, s.line]).toEqual(['#0c0c0f', '#202024'])
    const bad = barState({ canGoBack: false, bg: '#101012', fg: '#ffffff', railBg: 'url(x)', railLine: '1px solid red' })
    expect([bad.rail, bad.line]).toEqual([null, null])
  })
  it('the active tab wears the color read from the top of its page, only as a plain hex', () => {
    expect(barState({ canGoBack: false, bg: '#101012', fg: '#ffffff', tabBg: '#16161a' }).bg).toBe('#16161a')
    expect(barState({ canGoBack: false, bg: '#101012', fg: '#ffffff', tabBg: 'red;}' }).bg).toBe('#101012')
    expect(barState({ canGoBack: false, bg: '#101012', fg: '#ffffff', tabBg: null }).bg).toBe('#101012')
  })
  it('the sheet a window lays over the page reaches the bar only as a plain see-through color', () => {
    const at = (dim: unknown) => barState({ canGoBack: false, bg: '#faf6f1', fg: '#000000', dim: dim as string }).dim
    expect(at('6,8,11,0.500')).toBe('rgba(6, 8, 11, 0.500)')
    for (const bad of ['', null, undefined, '6,8,11,1', '6,8,11,1.000', '6,8,11,0.000', '300,0,0,0.5', 'red', '6,8,11,0.5);}x{']) expect(at(bad)).toBe(null)
  })
  it('the native window buttons wear the bar color under that sheet', () => {
    expect(under('#ffffff', 'rgba(0, 0, 0, 0.500)')).toBe('#808080')
    expect(under('#ffffff', null)).toBe('#ffffff')
  })
  it('the bar is the site color a step toward the text color', () => {
    expect(barColor('#000000', '#ffffff')).toBe('#0d0d0d')
    expect(barColor('#ffffff', '#000000')).toBe('#f2f2f2')
    expect(barColor('nope', 'nope')).toBe(barColor('#101012', '#ffffff'))
  })
  it('each tab reaches the bar as an integer id, a short plain label, a known icon name and a boolean', () => {
    const s = barState({
      canGoBack: false,
      bg: '#101012',
      fg: '#ffffff',
      canAdd: true,
      tabs: [
        { id: 1, label: 'Charts', icon: 'charts', active: true, url: 'https://x' },
        { id: 2, label: 'x'.repeat(500), icon: 'javascript:alert(1)', active: 'yes' },
        { id: 0, label: 'bad id', icon: 'page', active: false },
        { id: 2.5, label: 'bad id', icon: 'page', active: false },
        null,
        { id: 3, label: '', icon: 'news', active: false },
      ],
    })
    expect(s.tabs).toEqual([
      { id: 1, label: 'Charts', icon: 'charts', active: true },
      { id: 2, label: 'x'.repeat(40), icon: 'page', active: false },
      { id: 3, label: 'UCT Intelligence', icon: 'news', active: false },
    ])
    expect(s.canAdd).toBe(true)
  })
  it('never offers + once the bar holds the most tabs', () => {
    const tabs = Array.from({ length: MAX_TABS }, (_, i) => ({ id: i + 1, label: 't', icon: 'page', active: i === 0 }))
    expect(barState({ canGoBack: false, bg: '#101012', fg: '#ffffff', canAdd: true, tabs }).canAdd).toBe(false)
    expect(barState({ canGoBack: false, bg: '#101012', fg: '#ffffff', canAdd: true, tabs: [...tabs, ...tabs] }).tabs).toHaveLength(MAX_TABS)
  })
  it('is pushed as JSON.stringify of that shape, never as markup', () => {
    const script = barScript(barState({ canGoBack: true, bg: '#101012', fg: '#ffffff', tabs: [{ id: 1, label: '</script>', icon: 'charts', active: true }] }))
    expect(script).toBe(
      'window.__uctBar && window.__uctBar({"canGoBack":true,"canGoForward":false,"bg":"#101012","bar":"#1c1c1e","dim":null,"fg":"#ffffff","rail":null,"railWidth":60,"line":null,"lineWidth":null,"tabs":[{"id":1,"label":"</script>","icon":"charts","active":true}],"canAdd":false})',
    )
  })
})

describe('bar actions', () => {
  const f = (url: string, parent: unknown = null) => ({ senderFrame: { url, parent } })
  it('are honoured only from bar.html, top frame, in the bar contents; tab ids must be positive integers', () => {
    const got: (number | undefined)[] = []
    const handle = makeBarHandler(() => 7, (id) => void got.push(id), true)
    handle({ sender: { id: 8 }, ...f(`${APP_SHELL_ORIGIN}/bar.html`) }, 2) // another contents
    handle({ sender: { id: 7 }, ...f(`${APP_SHELL_ORIGIN}/bar.html`, {}) }, 2) // a subframe
    handle({ sender: { id: 7 }, ...f(`${APP_SHELL_ORIGIN}/error.html`) }, 2) // another shell page
    handle({ sender: { id: 7 }, ...f('https://uctintelligence.com/') }, 2) // the website
    for (const bad of ['2', 0, -1, 1.5, NaN, null, undefined, { id: 2 }]) handle({ sender: { id: 7 }, ...f(`${APP_SHELL_ORIGIN}/bar.html`) }, bad)
    expect(got).toEqual([])
    handle({ sender: { id: 7 }, ...f(`${APP_SHELL_ORIGIN}/bar.html`) }, 2)
    expect(got).toEqual([2])
  })
  it('an action without a tab takes no argument', () => {
    let n = 0
    const handle = makeBarHandler(() => 7, (id) => {
      expect(id).toBeUndefined()
      n++
    })
    handle({ sender: { id: 7 }, ...f(`${APP_SHELL_ORIGIN}/bar.html`) }, 'anything')
    expect(n).toBe(1)
  })
  it('a drag carries a tab id and a small whole-number place, or nothing happens', () => {
    const got: [number | undefined, number | undefined][] = []
    const handle = makeBarHandler(() => 7, (id, at) => void got.push([id, at]), true, true)
    const bar = f(`${APP_SHELL_ORIGIN}/bar.html`)
    for (const bad of [-1, 1.5, NaN, '1', null, undefined, 64]) handle({ sender: { id: 7 }, ...bar }, 2, bad)
    handle({ sender: { id: 7 }, ...bar }, 0, 1)
    handle({ sender: { id: 8 }, ...bar }, 2, 1)
    expect(got).toEqual([])
    handle({ sender: { id: 7 }, ...bar }, 2, 0)
    expect(got).toEqual([[2, 0]])
  })
  it('a right-click carries a tab id and a place kept within reason', () => {
    const got: [number, number][] = []
    const handle = makeTabMenuHandler(() => 7, (id, x) => void got.push([id, x]))
    const bar = f(`${APP_SHELL_ORIGIN}/bar.html`)
    handle({ sender: { id: 8 }, ...bar }, 2, 10)
    handle({ sender: { id: 7 }, ...f(`${APP_SHELL_ORIGIN}/menu.html`) }, 2, 10)
    handle({ sender: { id: 7 }, ...bar }, 0, 10)
    expect(got).toEqual([])
    for (const x of [120, -5, 1e9, 'x']) handle({ sender: { id: 7 }, ...bar }, 2, x)
    expect(got).toEqual([[2, 120], [2, 0], [2, 20000], [2, 0]])
  })
  it('the tab menu answers only from its own page, with a known action or a dismissal', () => {
    const got: string[] = []
    const handle = makeMenuPickHandler(() => 9, (action) => void got.push(action))
    const menu = f(`${APP_SHELL_ORIGIN}/menu.html`)
    handle({ sender: { id: 7 }, ...menu }, 'close')
    handle({ sender: { id: 9 }, ...f(`${APP_SHELL_ORIGIN}/bar.html`) }, 'close')
    handle({ sender: { id: 9 }, ...f('https://uctintelligence.com/menu.html') }, 'close')
    handle({ sender: { id: 9 }, ...f(`${APP_SHELL_ORIGIN}/menu.html`, {}) }, 'close')
    expect(got).toEqual([])
    for (const a of ['close', '', 'toString', 5, null]) handle({ sender: { id: 9 }, ...menu }, a)
    expect(got).toEqual(['close', '', '', '', ''])
  })
  it('a rename needs the bar, a tab id and a string', () => {
    const got: [number, string][] = []
    const handle = makeRenameHandler(() => 7, (id, name) => void got.push([id, name]))
    const bar = f(`${APP_SHELL_ORIGIN}/bar.html`)
    handle({ sender: { id: 8 }, ...bar }, 2, 'x')
    handle({ sender: { id: 7 }, ...f('https://uctintelligence.com/') }, 2, 'x')
    handle({ sender: { id: 7 }, ...bar }, 0, 'x')
    for (const bad of [null, undefined, 3, { a: 1 }]) handle({ sender: { id: 7 }, ...bar }, 2, bad)
    expect(got).toEqual([])
    handle({ sender: { id: 7 }, ...bar }, 2, '')
    expect(got).toEqual([[2, '']])
  })
  it('the new-tab page is its own sender: not the bar, not the error page', () => {
    expect(isNewTabSender(f(`${APP_SHELL_ORIGIN}/newtab.html`))).toBe(true)
    expect(isNewTabSender(f(`${APP_SHELL_ORIGIN}/newtab.html`, {}))).toBe(false)
    expect(isNewTabSender(f(`${APP_SHELL_ORIGIN}/bar.html`))).toBe(false)
    expect(isNewTabSender(f('https://uctintelligence.com/newtab.html'))).toBe(false)
  })
})

describe('colors', () => {
  it('turns a COLORREF into a CSS hex color', () => {
    expect(colorrefToCss(0x00ffffff)).toBe('#ffffff')
    expect(colorrefToCss(0x00000000)).toBe('#000000')
    expect(colorrefToCss(captionColors({ r: 16, g: 16, b: 18 }).caption)).toBe('#101012')
    expect(colorrefToCss(captionColors({ r: 255, g: 128, b: 1 }).caption)).toBe('#ff8001')
  })
})

describe('title forcing', () => {
  it('keeps every popped window titled plainly', () => {
    const calls: string[] = []
    let prevented = false
    forceTitle({ preventDefault: () => void (prevented = true) }, { setTitle: (t) => void calls.push(t) })
    expect(prevented).toBe(true)
    expect(calls).toEqual([WINDOW_TITLE])
    expect(WINDOW_TITLE).toBe('UCT Intelligence')
  })
})

describe('the bar page and its back button', () => {
  it('is served by name from the static map', () => {
    expect(resolveShellFile(`${APP_SHELL_ORIGIN}/bar.html`)).toBe(SHELL_FILES['bar.html'])
    expect(resolveShellFile(`${APP_SHELL_ORIGIN}/bar.js`)).toBe(SHELL_FILES['bar.js'])
    expect(resolveShellFile(`${APP_SHELL_ORIGIN}/bar.html/../x`)).toBeNull()
  })
  const f = (url: string, parent: unknown = null) => ({ senderFrame: { url, parent } })
  it('recognises only the top frame of bar.html', () => {
    expect(isBarSender(f(`${APP_SHELL_ORIGIN}/bar.html`))).toBe(true)
    expect(isBarSender(f(`${APP_SHELL_ORIGIN}/bar.html`, {}))).toBe(false)
    expect(isBarSender(f(`${APP_SHELL_ORIGIN}/error.html`))).toBe(false)
    expect(isBarSender(f('https://uctintelligence.com/'))).toBe(false)
    expect(isBarSender({ senderFrame: null })).toBe(false)
  })
  it('goes back only for the bar contents, top frame, bar URL, with history to go back to', () => {
    let backs = 0
    let can = true
    const handle = makeBackHandler({ barId: () => 7, canGoBack: () => can, goBack: () => void backs++ })
    handle({ sender: { id: 8 }, ...f(`${APP_SHELL_ORIGIN}/bar.html`) }) // another contents
    handle({ sender: { id: 7 }, ...f('https://uctintelligence.com/') }) // the site pretending
    handle({ sender: { id: 7 }, ...f(`${APP_SHELL_ORIGIN}/bar.html`, {}) }) // a subframe
    handle({ sender: { id: 7 }, ...f(`${APP_SHELL_ORIGIN}/error.html`) })
    expect(backs).toBe(0)
    can = false
    handle({ sender: { id: 7 }, ...f(`${APP_SHELL_ORIGIN}/bar.html`) })
    expect(backs).toBe(0)
    can = true
    handle({ sender: { id: 7 }, ...f(`${APP_SHELL_ORIGIN}/bar.html`) })
    expect(backs).toBe(1)
  })
})

describe('HTML full screen', () => {
  function make(initialFull = false) {
    const log: string[] = []
    let full = initialFull
    const c = createFullScreenController({
      isWindowFullScreen: () => full,
      setWindowFullScreen: (b) => (full = b, void log.push(`full:${b}`)),
      relayout: () => void log.push('layout'),
    })
    return { c, log }
  }
  it('enters window full screen, hides the bar, and restores afterwards', () => {
    const { c, log } = make()
    c.enter()
    expect(c.isHtml()).toBe(true)
    expect(log).toEqual(['full:true', 'layout'])
    c.leave()
    expect(c.isHtml()).toBe(false)
    expect(log).toEqual(['full:true', 'layout', 'full:false', 'layout'])
  })
  it('leaves a member-initiated full screen alone', () => {
    const { c, log } = make(true)
    c.enter()
    c.leave()
    expect(log).toEqual(['layout', 'layout'])
  })
})

describe('closing the site view so its unload handlers run', () => {
  function make() {
    let t = 0
    let id = 0
    const timers = new Map<number, { at: number; fn: () => void }>()
    const clock: Clock = {
      setTimeout: (fn, ms) => (timers.set(++id, { at: t + ms, fn }), id),
      clearTimeout: (h) => void timers.delete(h as number),
    }
    const advance = (ms: number) => {
      t += ms
      for (const [k, x] of [...timers]) if (x.at <= t) (timers.delete(k), x.fn())
    }
    const log: string[] = []
    const closer = createSiteCloser({
      clock,
      closeSite: (wait) => void log.push(`site:${wait}`),
      closeWindow: () => void log.push('window'),
    })
    return { closer, log, advance }
  }
  it('closes the site first (waiting for beforeunload) and the window only once it is gone', () => {
    const { closer, log } = make()
    closer.begin()
    closer.begin()
    expect(log).toEqual(['site:true'])
    closer.onSiteDestroyed()
    expect(log).toEqual(['site:true', 'window'])
    expect(closer.isDone()).toBe(true)
    closer.begin()
    expect(log).toEqual(['site:true', 'window', 'window'])
  })
  it('forces the close if the page never lets go', () => {
    const { closer, log, advance } = make()
    closer.begin()
    advance(3999)
    expect(log).toEqual(['site:true'])
    advance(1)
    expect(log).toEqual(['site:true', 'site:false', 'window'])
  })
  it('does not force while a Leave or Stay prompt is showing, and Stay allows a later close', () => {
    const { closer, log, advance } = make()
    closer.begin()
    closer.promptShown()
    advance(60_000)
    expect(log).toEqual(['site:true'])
    closer.reset() // the member chose Stay
    closer.begin()
    expect(log).toEqual(['site:true', 'site:true'])
  })
  it('a site that dies on its own marks it done without closing the window', () => {
    const { closer, log } = make()
    closer.onSiteDestroyed()
    expect(closer.isDone()).toBe(true)
    expect(log).toEqual([])
  })
})
