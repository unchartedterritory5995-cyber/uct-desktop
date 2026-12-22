// 0.1.23 (phone parity, uct-ios lane N / roadmap X10): View chart / Snooze 1 hour / Dismiss on an alert notification.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  ACTION_PATH, buttonsFor, buttonTitle, createAlertActionRunner, DISMISS, NOTICE_BODY, NOTICE_TITLE, requestBody, SNOOZE,
  SNOOZE_MINUTES, VIEW_CHART, type AlertActionDeps,
} from '../src/main/alert-actions'
import { createAlertNotifier } from '../src/main/alert-notifier'
import { registerBridgeHandlers } from '../src/main/bridge/handlers'
import { buildBridge, type IpcRendererLike } from '../src/preload/bridge'
import { CAPABILITIES, CHANNELS, hasDesktopFeature, type AlertActions } from '../src/shared/contract'
import { toAlertActions, toAlertNotification } from '../src/shared/notify-shape'

const O = 'https://uctintelligence.com'
const SNOOZABLE: AlertActions = { category: 'UCT_ALERT_SNOOZE', chart: '/charts?sym=NVDA&tf=D', alert: 'a-17', snooze: 'indicator:42' }
const PRICE: AlertActions = { category: 'UCT_ALERT', chart: '/charts?sym=NVDA&alert=9', alert: 'a-18', snooze: null }

// What uct-dashboard api/services/app_alert_actions.py sends and uct-ios (UCTAlertActions.swift / .java) draws.
// Change all of them together.
const PHONE = {
  words: { VIEW_CHART: 'View chart', SNOOZE_1H: 'Snooze 1 hour', DISMISS: 'Dismiss' },
  categories: { UCT_ALERT: ['VIEW_CHART', 'DISMISS'], UCT_ALERT_SNOOZE: ['VIEW_CHART', 'SNOOZE_1H', 'DISMISS'] },
  snoozeMinutes: 60,
  notice: { title: "Snooze didn't go through", body: 'Open UCT to snooze or change this alert.' },
}

describe('one spelling with the phone apps', () => {
  it('the same action ids, button words, categories and order', () => {
    for (const [id, words] of Object.entries(PHONE.words)) expect(buttonTitle(id as never)).toBe(words)
    expect([VIEW_CHART, SNOOZE, DISMISS]).toEqual(['VIEW_CHART', 'SNOOZE_1H', 'DISMISS'])
    expect(buttonsFor(PRICE)).toEqual(PHONE.categories.UCT_ALERT)
    expect(buttonsFor(SNOOZABLE)).toEqual(PHONE.categories.UCT_ALERT_SNOOZE)
  })
  it('the same snooze length and failure words; the cookie twin of the phones\' route', () => {
    expect(SNOOZE_MINUTES).toBe(PHONE.snoozeMinutes)
    expect({ title: NOTICE_TITLE, body: NOTICE_BODY }).toEqual(PHONE.notice)
    expect(ACTION_PATH).toBe('/api/alerts/action')
  })
  it('no actions, no buttons; a snooze category without a target has no Snooze', () => {
    expect(buttonsFor(null)).toEqual([])
    expect(buttonsFor(undefined)).toEqual([])
    expect(buttonsFor({ ...SNOOZABLE, snooze: null })).toEqual(['VIEW_CHART', 'DISMISS'])
  })
})

describe('the request (the phones\' body, field for field)', () => {
  it('Dismiss names the bell row; Snooze the target, 60 minutes and the bell row', () => {
    expect(requestBody(DISMISS, SNOOZABLE)).toEqual({ action: 'dismiss', alert_id: 'a-17' })
    expect(requestBody(SNOOZE, SNOOZABLE)).toEqual({ action: 'snooze', target: 'indicator:42', minutes: 60, alert_id: 'a-17' })
    expect(requestBody(SNOOZE, { ...SNOOZABLE, alert: null })).toEqual({ action: 'snooze', target: 'indicator:42', minutes: 60 })
  })
  it('sends nothing for View chart, a Dismiss with no bell row, a Snooze with no target', () => {
    expect(requestBody(VIEW_CHART, SNOOZABLE)).toBeNull()
    expect(requestBody(DISMISS, { ...PRICE, alert: null })).toBeNull()
    expect(requestBody(SNOOZE, PRICE)).toBeNull()
  })
})

function runner(answer: { status: number; json: unknown } | Error) {
  const deps = {
    post: vi.fn(async () => {
      if (answer instanceof Error) throw answer
      return answer
    }),
    open: vi.fn(),
    notice: vi.fn(),
    setBadge: vi.fn(),
    record: vi.fn(),
  } satisfies AlertActionDeps
  return { deps, run: createAlertActionRunner(deps) }
}

describe('running a button', () => {
  it('View chart opens the chart and calls no server', async () => {
    const { deps, run } = runner({ status: 200, json: { ok: true } })
    expect(await run(VIEW_CHART, SNOOZABLE)).toBe('opened')
    expect(deps.open).toHaveBeenCalledWith('/charts?sym=NVDA&tf=D')
    expect(deps.post).not.toHaveBeenCalled()
  })
  it('Dismiss posts to the route and the badge takes the server\'s unread count', async () => {
    const { deps, run } = runner({ status: 200, json: { ok: true, read: true, unread: 3 } })
    expect(await run(DISMISS, PRICE)).toBe('done')
    expect(deps.post).toHaveBeenCalledWith('/api/alerts/action', { action: 'dismiss', alert_id: 'a-18' })
    expect(deps.setBadge).toHaveBeenCalledWith(3)
    expect(deps.open).not.toHaveBeenCalled() // a background button: the desk stays where it is
    expect(deps.notice).not.toHaveBeenCalled()
    expect(deps.record).toHaveBeenCalledWith('DISMISS', 'done')
  })
  it('Snooze posts the snooze and leaves the badge alone when the server sends no count', async () => {
    const { deps, run } = runner({ status: 200, json: { ok: true, read: true, snooze_until: 1, unread: null } })
    expect(await run(SNOOZE, SNOOZABLE)).toBe('done')
    expect(deps.post).toHaveBeenCalledWith('/api/alerts/action', { action: 'snooze', target: 'indicator:42', minutes: 60, alert_id: 'a-17' })
    expect(deps.setBadge).not.toHaveBeenCalled()
    expect(deps.notice).not.toHaveBeenCalled()
  })
  it('a Snooze that did not go through says so (the alert can still fire), and a click opens the chart', async () => {
    for (const answer of [{ status: 404, json: { detail: 'Alert not found' } }, { status: 401, json: null }, { status: 200, json: 'nope' }, new Error('offline')]) {
      const { deps, run } = runner(answer)
      expect(await run(SNOOZE, SNOOZABLE)).toBe('failed')
      expect(deps.notice).toHaveBeenCalledWith({ title: NOTICE_TITLE, body: NOTICE_BODY, path: '/charts?sym=NVDA&tf=D' })
      expect(deps.setBadge).not.toHaveBeenCalled()
    }
  })
  it('a failed Dismiss is silent', async () => {
    for (const answer of [{ status: 500, json: null }, new Error('offline')]) {
      const { deps, run } = runner(answer)
      expect(await run(DISMISS, PRICE)).toBe('failed')
      expect(deps.notice).not.toHaveBeenCalled()
    }
  })
  it('a button with nothing to send calls no server', async () => {
    const { deps, run } = runner({ status: 200, json: { ok: true } })
    expect(await run(DISMISS, { ...PRICE, alert: null })).toBe('skipped')
    expect(deps.post).not.toHaveBeenCalled()
  })
})

describe('what crosses the bridge for the buttons', () => {
  it('keeps a descriptor the server could have built', () => {
    expect(toAlertActions(SNOOZABLE)).toEqual(SNOOZABLE)
    expect(toAlertActions(PRICE)).toEqual(PRICE)
    expect(toAlertActions({ category: 'UCT_ALERT', chart: '/charts' })).toEqual({ category: 'UCT_ALERT', chart: '/charts', alert: null, snooze: null })
  })
  it('refuses any other page, category or shape', () => {
    for (const bad of [null, 'x', { ...PRICE, category: 'OTHER' }, { ...PRICE, chart: '/today' }, { ...PRICE, chart: '//evil.example/charts' },
      { ...PRICE, chart: 'https://evil.example/charts' }, { ...PRICE, chart: '/charts?x=a b' }, { ...PRICE, chart: '/chartsx' }, { ...PRICE, chart: 7 }])
      expect(toAlertActions(bad)).toBeNull()
  })
  it('drops a bad bell id or snooze target, and a snooze category without a target loses Snooze', () => {
    expect(toAlertActions({ ...SNOOZABLE, alert: 'a b' })!.alert).toBeNull()
    expect(toAlertActions({ ...SNOOZABLE, snooze: 'Indicator:42' })).toEqual({ ...SNOOZABLE, category: 'UCT_ALERT', snooze: null })
    expect(toAlertActions({ ...SNOOZABLE, snooze: 'indicator:4:2' })!.category).toBe('UCT_ALERT')
  })
  it('a notification carries its checked actions, and none when they are bad or absent', () => {
    expect(toAlertNotification({ title: 'T', body: 'B', path: '/x', tag: 't1', actions: SNOOZABLE })).toEqual({ title: 'T', body: 'B', path: '/x', tag: 't1', actions: SNOOZABLE })
    expect(toAlertNotification({ title: 'T', actions: { ...PRICE, chart: '/today' } })).toEqual({ title: 'T', body: '', path: null, tag: null })
    expect(toAlertNotification({ title: 'T' })).not.toHaveProperty('actions')
  })
  it('the capability has no method, like the phones', () => {
    expect(CAPABILITIES).toContain('notification-actions')
    const contract = JSON.parse(readFileSync(join(__dirname, '..', 'contract', 'bridge.json'), 'utf8'))
    expect(contract.capabilities).toContain('notification-actions')
    expect(hasDesktopFeature('notification-actions', { capabilities: ['notification-actions'] })).toBe(true)
    expect(hasDesktopFeature('notification-actions', { capabilities: ['alert-notify'] })).toBe(false)
  })
})

function fakeIpc() {
  const invoked: unknown[][] = []
  const ipc: IpcRendererLike = {
    invoke: async (c, ...a) => {
      invoked.push([c, ...a])
      return true
    },
    send: () => {},
    on: () => {},
    removeListener: () => {},
  }
  return { ipc, invoked }
}

describe('the preload and the main process both check the actions', () => {
  it('the preload sends the checked actions, and drops bad ones', async () => {
    const { ipc, invoked } = fakeIpc()
    const b = buildBridge(ipc, O, O)!
    await b.showNotification({ title: 'T', body: 'B', path: '/x', tag: 't1', actions: SNOOZABLE })
    await b.showNotification({ title: 'T', body: 'B', path: '/x', tag: 't2', actions: { ...PRICE, chart: 'https://evil.example/' } } as never)
    expect(invoked[0]).toEqual([CHANNELS.showNotification, { title: 'T', body: 'B', path: '/x', tag: 't1', actions: SNOOZABLE }])
    expect(invoked[1]).toEqual([CHANNELS.showNotification, { title: 'T', body: 'B', path: '/x', tag: 't2' }])
  })
  it('the main process re-checks what arrives on the channel', () => {
    const handlers = new Map<string, (e: unknown, ...a: unknown[]) => unknown>()
    const got: unknown[] = []
    registerBridgeHandlers({ handle: (c, l) => void handlers.set(c, l as never), on: () => {} }, {
      origin: O,
      getInfo: () => ({ appVersion: '0', platform: 'win32' }),
      onAckBeforeQuit: () => {},
      showNotification: (n) => {
        got.push(n)
        return true
      },
    })
    const ev = { senderFrame: { url: `${O}/charts`, parent: null }, sender: { id: 7 } }
    handlers.get(CHANNELS.showNotification)!(ev, { title: 'T', actions: { ...SNOOZABLE, snooze: 'indicator:42; drop' } })
    expect(got[0]).toEqual({ title: 'T', body: '', path: null, tag: null, actions: { ...SNOOZABLE, category: 'UCT_ALERT', snooze: null } })
  })
})

describe('the notifier draws the buttons and runs them', () => {
  function setup(withAct = true) {
    const shown: { words: string[]; click: () => void; button: (i: number) => void }[] = []
    const open = vi.fn()
    const act = vi.fn()
    const n = createAlertNotifier({ show: (x, click, button) => void shown.push({ words: x.buttons, click, button }), open, ...(withAct ? { act } : {}) })
    return { n, shown, open, act }
  }
  it('an indicator alert gets View chart / Snooze 1 hour / Dismiss, each running its own action', () => {
    const { n, shown, open, act } = setup()
    n.notify({ title: 'NVDA RSI crossed 70', body: '', path: '/charts?sym=NVDA', tag: 'uct-alert-1', actions: SNOOZABLE })
    expect(shown[0].words).toEqual(['View chart', 'Snooze 1 hour', 'Dismiss'])
    shown[0].button(1)
    expect(act).toHaveBeenLastCalledWith('SNOOZE_1H', SNOOZABLE)
    shown[0].button(2)
    expect(act).toHaveBeenLastCalledWith('DISMISS', SNOOZABLE)
    shown[0].button(0)
    expect(act).toHaveBeenLastCalledWith('VIEW_CHART', SNOOZABLE)
    shown[0].click()
    expect(open).toHaveBeenCalledWith('/charts?sym=NVDA') // the body still opens the alert's own page
  })
  it('a price alert gets View chart / Dismiss; an alert without actions gets none', () => {
    const { n, shown } = setup()
    n.notify({ title: 'NVDA 140', body: '', path: null, tag: 'uct-alert-2', actions: PRICE })
    n.notify({ title: 'Morning Wire', body: '', path: '/wire', tag: 'uct-alert-3' })
    expect(shown.map((s) => s.words)).toEqual([['View chart', 'Dismiss'], []])
  })
  it('an index the toast never had reads as a click', () => {
    const { n, shown, open, act } = setup()
    n.notify({ title: 't', body: '', path: '/x', tag: null, actions: PRICE })
    shown[0].button(5)
    expect(act).not.toHaveBeenCalled()
    expect(open).toHaveBeenCalledWith('/x')
  })
  it('a notifier with nothing to run the buttons draws none', () => {
    const { n, shown } = setup(false)
    n.notify({ title: 't', body: '', path: null, tag: null, actions: SNOOZABLE })
    expect(shown[0].words).toEqual([])
  })
})

describe('the wiring (index.ts)', () => {
  const src = readFileSync(join(__dirname, '..', 'src', 'main', 'index.ts'), 'utf8')
  it('the toast gets Electron button actions and listens for them', () => {
    expect(src).toMatch(/actions: n\.buttons\.map\(\(text\) => \(\{ type: 'button' as const, text \}\)\)/)
    expect(src).toMatch(/note\.on\('action', \(details, legacyIndex\) => \{[\s\S]{0,200}onButton\(i\)/)
    expect(src).toMatch(/act: \(action, actions\) => void runAlertAction\(action, actions\)/)
  })
  it('the shell posts on the app\'s own session with the member\'s cookie', () => {
    expect(src).toMatch(/session\.fromPartition\(PARTITION\)\.fetch\(`\$\{ORIGIN\}\$\{path\}`, \{[\s\S]{0,200}credentials: 'include'/)
  })
})
