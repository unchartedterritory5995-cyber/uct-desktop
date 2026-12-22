// 0.1.24: a click on one of our toasts in Windows' Action Center works after the app was quit, and on any toast still
// there (not only the last 20 the app holds). src/main/toast-activation.ts; the rule a click runs is alert-notifier.ts
// runToast. What Electron 45.2.3 does with the toast (checked in its source, shell/browser/notifications/win/): a
// button's arguments are `type=action&action=<i>&tag=<id>`; its generated toast has no `launch`, so a body click after
// a restart says nothing unless the toast carries ours; handleActivation hands back the raw `arguments`.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createAlertNotifier, runToast } from '../src/main/alert-notifier'
import {
  ACTIVATION_WAIT_MS, actionArguments, clickArguments, createToastBook, createToastRouter, HANDOFF_TTL_MS, launchedByToast,
  leaveHandoff, newToastTag, parseActivation, REPEAT_WINDOW_MS, takeHandoff, TOAST_BOOK_KEPT, TOAST_BOOK_MAX_AGE_MS,
  toastXml, type ToastTarget,
} from '../src/main/toast-activation'
import type { AlertActions } from '../src/shared/contract'

const SNOOZABLE: AlertActions = { category: 'UCT_ALERT_SNOOZE', chart: '/charts?sym=NVDA&tf=D', alert: 'a-17', snooze: 'indicator:42' }
const PRICE: AlertActions = { category: 'UCT_ALERT', chart: '/charts?sym=NVDA&alert=9', alert: 'a-18', snooze: null }
const TAG = 'uct0123456789abcdef0123'
const TAG2 = 'uctfedcba9876543210fedc'

function memFs() {
  const files = new Map<string, string>()
  return {
    files,
    readFile: (p: string) => {
      const d = files.get(p)
      if (d === undefined) throw new Error('ENOENT')
      return d
    },
    writeFile: (p: string, d: string) => void files.set(p, d),
    rename: (a: string, b: string) => {
      files.set(b, files.get(a)!)
      files.delete(a)
    },
    rm: (p: string) => void files.delete(p),
  }
}

function fakeClock() {
  let t = 1_000_000
  let timers: { at: number; fn: () => void; id: number }[] = []
  let next = 1
  return {
    now: () => t,
    clock: {
      setTimeout: (fn: () => void, ms: number) => {
        const id = next++
        timers.push({ at: t + ms, fn, id })
        return id
      },
      clearTimeout: (h: unknown) => void (timers = timers.filter((x) => x.id !== h)),
    },
    advance(ms: number) {
      const end = t + ms
      for (;;) {
        const due = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0]
        if (!due) break
        timers = timers.filter((x) => x !== due)
        t = due.at
        due.fn()
      }
      t = end
    },
  }
}

describe('the toast names itself, for a click after a restart', () => {
  it('a fresh tag is uct + 20 hex digits; anything else is refused', () => {
    expect(newToastTag(() => '0123456789ABCDEF0123FFFF')).toBe(TAG)
    expect(() => newToastTag(() => 'zz')).toThrow()
  })
  it('the body click carries launch arguments that name the toast; each button Electron\'s own arguments', () => {
    const xml = toastXml({ tag: TAG, title: 'NVDA RSI crossed 70', body: 'Daily', buttons: ['View chart', 'Snooze 1 hour', 'Dismiss'] })
    expect(xml).toContain(`<toast launch="type=click&amp;tag=${TAG}" activationType="foreground">`)
    expect(xml).toContain(`<action activationType="foreground" arguments="type=action&amp;action=0&amp;tag=${TAG}" content="View chart"/>`)
    expect(xml).toContain(`arguments="type=action&amp;action=1&amp;tag=${TAG}" content="Snooze 1 hour"`)
    expect(xml).toContain(`arguments="type=action&amp;action=2&amp;tag=${TAG}" content="Dismiss"`)
    expect(xml).toContain('<binding template="ToastGeneric"><text>NVDA RSI crossed 70</text><text>Daily</text></binding>')
    expect(xml).toContain('<audio silent="true"/>') // the page plays the member's own alert sound
    expect(clickArguments(TAG)).toBe(`type=click&tag=${TAG}`)
    expect(actionArguments(TAG, 2)).toBe(`type=action&action=2&tag=${TAG}`)
  })
  it('no buttons: no <actions>; one line when the body is empty; text is escaped', () => {
    const xml = toastXml({ tag: TAG, title: 'A & B <x> "q"', body: '', buttons: [] })
    expect(xml).not.toContain('<actions>')
    expect(xml).toContain('<text>A &amp; B &lt;x&gt; &quot;q&quot;</text></binding>')
    expect(() => toastXml({ tag: 'bad"tag', title: 't', body: '', buttons: [] })).toThrow()
  })
})

describe('what Windows hands back', () => {
  it('a button: its index and the toast; a body click: the toast', () => {
    expect(parseActivation({ type: 'action', actionIndex: 1, arguments: actionArguments(TAG, 1) })).toEqual({ tag: TAG, event: { kind: 'action', index: 1 } })
    expect(parseActivation({ type: 'action', arguments: actionArguments(TAG, 2) })).toEqual({ tag: TAG, event: { kind: 'action', index: 2 } })
    expect(parseActivation({ type: 'click', arguments: clickArguments(TAG) })).toEqual({ tag: TAG, event: { kind: 'click' } })
  })
  it('a toast that is not ours (or an older build\'s) is a click on an unknown toast; garbage never throws', () => {
    expect(parseActivation({ type: 'click', arguments: '' })).toEqual({ tag: null, event: { kind: 'click' } })
    expect(parseActivation({ type: 'action', arguments: 'type=action&action=0&tag=3f2a-uuid' })).toEqual({ tag: null, event: { kind: 'action', index: 0 } })
    for (const bad of [null, undefined, {}, { arguments: 7 }, { arguments: 'type=action&action=x&tag=' }, { arguments: '&&==&' }])
      expect(parseActivation(bad as never)).toEqual({ tag: null, event: { kind: 'click' } })
  })
  it('COM starts the app with -Embedding for a click; other launches are not toast launches', () => {
    expect(launchedByToast(['C:\\UCT.exe', '-Embedding'])).toBe(true)
    expect(launchedByToast(['C:\\UCT.exe', '/Embedding'])).toBe(true)
    expect(launchedByToast(['C:\\UCT.exe'])).toBe(false)
    expect(launchedByToast(['C:\\UCT.exe', '--hidden', '--uct-open=/embedding'])).toBe(false)
  })
})

describe('the book keeps each toast\'s target on disk', () => {
  it('a new process (a restart) reads what the last one wrote', () => {
    const fs = memFs()
    const c = fakeClock()
    createToastBook({ file: 'toasts.json', fs, now: c.now }).add(TAG, { path: '/charts?sym=NVDA', actions: SNOOZABLE })
    const after = createToastBook({ file: 'toasts.json', fs, now: c.now })
    expect(after.get(TAG)).toEqual({ path: '/charts?sym=NVDA', actions: SNOOZABLE })
    expect(after.get(TAG2)).toBeNull()
    expect(fs.files.has('toasts.json.tmp')).toBe(false) // written whole, then renamed
  })
  it('keeps the newest TOAST_BOOK_KEPT and forgets toasts older than a week', () => {
    const fs = memFs()
    const c = fakeClock()
    const book = createToastBook({ file: 'toasts.json', fs, now: c.now })
    const tag = (i: number) => `uct${i.toString(16).padStart(20, '0')}`
    for (let i = 0; i < TOAST_BOOK_KEPT + 30; i++) book.add(tag(i), { path: null, actions: null })
    expect(book.size()).toBe(TOAST_BOOK_KEPT)
    expect(book.get(tag(0))).toBeNull()
    expect(book.get(tag(TOAST_BOOK_KEPT + 29))).not.toBeNull()
    c.advance(TOAST_BOOK_MAX_AGE_MS)
    expect(createToastBook({ file: 'toasts.json', fs, now: c.now }).get(tag(TOAST_BOOK_KEPT + 29))).toBeNull()
  })
  it('re-checks what it reads (a file on disk is input): bad paths, actions and tags are dropped', () => {
    const fs = memFs()
    const c = fakeClock()
    fs.writeFile('toasts.json', JSON.stringify({ v: 1, toasts: [
      { tag: TAG, at: c.now(), path: 'https://evil.example/', actions: { ...SNOOZABLE, chart: '/api/x' } },
      { tag: 'not-a-tag', at: c.now(), path: '/x', actions: null },
      { tag: TAG2, at: 'yesterday', path: '/x', actions: null },
    ] }))
    const book = createToastBook({ file: 'toasts.json', fs, now: c.now })
    expect(book.get(TAG)).toEqual({ path: null, actions: null })
    expect(book.size()).toBe(1)
    fs.writeFile('toasts.json', '{not json')
    expect(createToastBook({ file: 'toasts.json', fs, now: c.now }).size()).toBe(0)
  })
})

function setup() {
  const fs = memFs()
  const c = fakeClock()
  const open = vi.fn()
  const act = vi.fn()
  const openDesk = vi.fn()
  const record = vi.fn()
  const makeRouter = () =>
    createToastRouter({
      book: createToastBook({ file: 'toasts.json', fs, now: c.now }),
      run: (t: ToastTarget, ev) => runToast(t, ev, { open, act }),
      openDesk,
      clock: c.clock,
      now: c.now,
      takeHandoff: () => takeHandoff(fs, 'handoff.json', c.now()),
      record,
    })
  return { fs, c, open, act, openDesk, record, makeRouter }
}

describe('a click after the app was quit (Action Center -> a new process)', () => {
  it('each button runs its own alert action; the body opens the alert\'s page', () => {
    const s = setup()
    // The run that showed the toasts (the notifier, as index.ts wires it: every shown toast goes in the book).
    const before = s.makeRouter()
    const tags: string[] = []
    const n = createAlertNotifier({
      show: (x) => {
        const tag = [TAG, TAG2][tags.length]
        tags.push(tag)
        before.shown(tag, x.target)
      },
      open: () => {},
      act: () => {},
    })
    n.notify({ title: 'NVDA RSI crossed 70', body: '', path: '/charts?sym=NVDA', tag: 'uct-alert-1', actions: SNOOZABLE })
    n.notify({ title: 'Morning Wire', body: '', path: '/wire', tag: 'uct-alert-2' })
    // The member quits. Later, a click in Action Center starts a new process.
    const after = s.makeRouter()
    after.activate(parseActivation({ type: 'action', actionIndex: 1, arguments: actionArguments(TAG, 1) }), 'windows')
    expect(s.act).not.toHaveBeenCalled() // held until the desk exists
    after.ready()
    expect(s.act).toHaveBeenLastCalledWith('SNOOZE_1H', SNOOZABLE)
    after.activate(parseActivation({ type: 'action', actionIndex: 2, arguments: actionArguments(TAG, 2) }), 'windows')
    expect(s.act).toHaveBeenLastCalledWith('DISMISS', SNOOZABLE)
    after.activate(parseActivation({ type: 'action', actionIndex: 0, arguments: actionArguments(TAG, 0) }), 'windows')
    expect(s.act).toHaveBeenLastCalledWith('VIEW_CHART', SNOOZABLE)
    after.activate(parseActivation({ type: 'click', arguments: clickArguments(TAG2) }), 'windows')
    expect(s.open).toHaveBeenLastCalledWith('/wire')
    expect(s.openDesk).not.toHaveBeenCalled()
  })
  it('a toast the book does not know (an older build\'s, or forgotten) brings the app forward', () => {
    const s = setup()
    const r = s.makeRouter()
    r.ready()
    r.activate(parseActivation({ type: 'click', arguments: '' }), 'windows')
    expect(s.openDesk).toHaveBeenCalledTimes(1)
    r.activate(parseActivation({ type: 'action', actionIndex: 0, arguments: actionArguments(TAG2, 0) }), 'windows')
    expect(s.openDesk).toHaveBeenCalledTimes(2)
    expect(s.act).not.toHaveBeenCalled()
  })
  it('more than 20 toasts later, the first one still works (the book, not the objects held in memory)', () => {
    const s = setup()
    const r = s.makeRouter()
    r.ready()
    const tag = (i: number) => `uct${i.toString(16).padStart(20, '0')}`
    for (let i = 0; i < 60; i++) r.shown(tag(i), { path: `/charts?sym=T${i}`, actions: null })
    r.activate({ tag: tag(0), event: { kind: 'click' } }, 'windows')
    expect(s.open).toHaveBeenCalledWith('/charts?sym=T0')
  })
  it('started by a click that never arrives: the fallback opens the desk; one that arrives: no fallback', () => {
    const s = setup()
    const r = s.makeRouter()
    const fallback = vi.fn()
    r.expectFirst(ACTIVATION_WAIT_MS, fallback)
    r.ready()
    s.c.advance(ACTIVATION_WAIT_MS)
    expect(fallback).toHaveBeenCalledTimes(1)
    const s2 = setup()
    const r2 = s2.makeRouter()
    r2.activate({ tag: null, event: { kind: 'click' } }, 'windows') // Electron replays it before the desk exists
    r2.ready()
    const fb2 = vi.fn()
    r2.expectFirst(ACTIVATION_WAIT_MS, fb2)
    s2.c.advance(ACTIVATION_WAIT_MS)
    expect(fb2).not.toHaveBeenCalled()
  })
})

describe('a click while the app runs reaches it once', () => {
  it('Electron hands a live toast\'s button to handleActivation AND the object: it runs once', () => {
    const s = setup()
    const r = s.makeRouter()
    r.ready()
    r.shown(TAG, { path: '/charts?sym=NVDA', actions: PRICE })
    const live = vi.fn(() => runToast({ path: '/charts?sym=NVDA', actions: PRICE }, { kind: 'action', index: 1 }, { open: s.open, act: s.act }))
    expect(r.activate(parseActivation({ type: 'action', actionIndex: 1, arguments: actionArguments(TAG, 1) }), 'windows')).toBe('ran')
    expect(r.activate({ tag: TAG, event: { kind: 'action', index: 1 } }, 'toast', live)).toBe('repeat')
    expect(s.act).toHaveBeenCalledTimes(1)
    expect(s.act).toHaveBeenCalledWith('DISMISS', PRICE)
    expect(live).not.toHaveBeenCalled()
    expect(s.record).toHaveBeenLastCalledWith({ source: 'toast', kind: 'action', known: true, repeat: true })
  })
  it('a live toast\'s click runs its own handler; another button of the same toast is not a repeat', () => {
    const s = setup()
    const r = s.makeRouter()
    r.ready()
    const live = vi.fn()
    expect(r.activate({ tag: TAG, event: { kind: 'click' } }, 'toast', live)).toBe('ran')
    expect(live).toHaveBeenCalledTimes(1)
    expect(r.activate({ tag: TAG, event: { kind: 'action', index: 0 } }, 'toast', live)).toBe('ran')
    s.c.advance(REPEAT_WINDOW_MS)
    expect(r.activate({ tag: TAG, event: { kind: 'click' } }, 'toast', live)).toBe('ran') // the window has passed
    expect(live).toHaveBeenCalledTimes(3)
  })
})

describe('a second process Windows started for a click hands it to the running app', () => {
  it('the running app takes the handoff and runs it; the file is gone after', () => {
    const s = setup()
    const r = s.makeRouter()
    r.ready()
    r.shown(TAG, { path: '/charts?sym=NVDA', actions: SNOOZABLE })
    r.awaitHandoff() // second-instance with -Embedding
    s.c.advance(1000)
    leaveHandoff(s.fs, 'handoff.json', { type: 'action', actionIndex: 2, arguments: actionArguments(TAG, 2) }, s.c.now())
    s.c.advance(1000)
    expect(s.act).toHaveBeenCalledWith('DISMISS', SNOOZABLE)
    expect(s.fs.files.has('handoff.json')).toBe(false)
    s.c.advance(ACTIVATION_WAIT_MS)
    expect(s.openDesk).not.toHaveBeenCalled()
  })
  it('nothing handed over: the app comes forward; a click that came straight in: it does not', () => {
    const s = setup()
    const r = s.makeRouter()
    r.ready()
    r.awaitHandoff()
    s.c.advance(ACTIVATION_WAIT_MS + 500)
    expect(s.openDesk).toHaveBeenCalledTimes(1)
    const s2 = setup()
    const r2 = s2.makeRouter()
    r2.ready()
    r2.shown(TAG, { path: '/x', actions: null })
    r2.awaitHandoff()
    r2.activate({ tag: TAG, event: { kind: 'click' } }, 'windows')
    s2.c.advance(ACTIVATION_WAIT_MS + 500)
    expect(s2.openDesk).not.toHaveBeenCalled()
    expect(s2.open).toHaveBeenCalledWith('/x')
  })
  it('a stale or broken handoff is ignored and removed', () => {
    const fs = memFs()
    leaveHandoff(fs, 'h.json', { type: 'click', arguments: clickArguments(TAG) }, 1000)
    expect(takeHandoff(fs, 'h.json', 1000 + HANDOFF_TTL_MS)).toBeNull()
    expect(fs.files.has('h.json')).toBe(false)
    fs.writeFile('h.json', 'garbage')
    expect(takeHandoff(fs, 'h.json', 0)).toBeNull()
    leaveHandoff(fs, 'h.json', { type: 'click', arguments: clickArguments(TAG) }, 1000)
    expect(takeHandoff(fs, 'h.json', 1500)).toEqual({ tag: TAG, event: { kind: 'click' } })
  })
})

describe('the wiring (index.ts)', () => {
  const src = readFileSync(join(__dirname, '..', 'src', 'main', 'index.ts'), 'utf8')
  it('handleActivation feeds the router, registered as soon as the app is ready', () => {
    expect(src).toMatch(/void app\.whenReady\(\)\.then\(\(\) => \{\s+launchTiming\.mark\('ready'\)[\s\S]{0,900}Notification\.handleActivation\(\(details\) => void toasts\.activate\(parseActivation\(details\), 'windows'\)\)/)
    expect(src).toMatch(/if \(toastLaunch\) Notification\.isSupported\(\)/)
    expect(src).toMatch(/else if \(app\.isPackaged && !debugRun\) setTimeout\(\(\) => Notification\.isSupported\(\), \d+\)/)
  })
  it('every toast has its tag, our XML, its target in the book, and live events through the router', () => {
    expect(src).toMatch(/toasts\.shown\(tag, n\.target\)/)
    expect(src).toMatch(/new Notification\(\{\s+id: tag,/)
    expect(src).toMatch(/toastXml: toastXml\(\{ tag, title: n\.title, body: n\.body, buttons: n\.buttons \}\)/)
    expect(src).toMatch(/note\.on\('click', \(\) => \{\s+done\(\)\s+toasts\.activate\(\{ tag, event: \{ kind: 'click' \} \}, 'toast', onClick\)/)
    expect(src).toMatch(/toasts\.activate\(\{ tag, event: \{ kind: 'action', index: i \} \}, 'toast'/)
    expect(src).toMatch(/runToastTarget = \(t, ev\) => runToast\(t, ev, toastRun\)/)
    // No other Notification is shown without going through showToast.
    expect(src.match(/new Notification\(/g)).toHaveLength(1)
  })
  it('a second process started by a click hands it over; the running app waits for it', () => {
    expect(src).toMatch(/if \(!app\.requestSingleInstanceLock\(\)\) \{\s+if \(launchedByToast\(process\.argv\)\) handOffToastAndQuit\(\)\s+else app\.quit\(\)/)
    expect(src).toMatch(/app\.on\('second-instance', \(_e, argv\) => \{[\s\S]{0,200}if \(launchedByToast\(argv\)\) return toasts\.awaitHandoff\(\)\s+if \(launchedHidden\(argv\)\) return/)
    expect(src).toMatch(/Notification\.handleActivation\(\(details\) => \{\s+clearTimeout\(giveUp\)\s+leaveHandoff\(/)
  })
  it('a launch by a click starts in the tray, runs the clicks once the desk exists, and falls back to the desk', () => {
    expect(src).toMatch(/const startHidden = trayOn && \(launchedHidden\(process\.argv\) \|\| relaunchHidden \|\| toastLaunch\)/)
    expect(src).toMatch(/toasts\.ready\(\)\s+if \(toastLaunch\) \{[\s\S]{0,120}toasts\.expectFirst\(ACTIVATION_WAIT_MS/)
    expect(src.indexOf('toasts.ready()')).toBeGreaterThan(src.indexOf('openInApp = (path) =>'))
  })
})
