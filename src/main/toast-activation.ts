// Toasts that still work after the app quits (0.1.24). Windows keeps our toasts in Action Center after the member quits
// UCT, and before this a click there (the body or a button) did nothing; while the app ran, only the last 20 toasts it
// still held in memory answered. Electron 45 has what the fix needs:
//
// * Electron registers a COM "toast activator" for the app: its CLSID sits on the Start Menu shortcut (next to the
//   AppUserModelID `com.uctintelligence.desktop`), and HKCU\Software\Classes\CLSID\{...}\LocalServer32 names our exe.
//   Electron writes both itself when its notification presenter starts (src: windows_toast_activator.cc).
// * A click on a toast whose app is not running makes Windows start that exe with `-Embedding` (a COM server launch)
//   and hand it the toast's activation arguments; `Notification.handleActivation` receives them, also when they came
//   before it was called (Electron keeps the last one and replays it), and also for a toast object that is long gone.
// * The arguments are the only thing that comes back: `type=action&action=<i>&tag=<id>` for a button (Electron's own
//   format), and the toast's `launch` attribute for a body click. Electron's generated toast has NO `launch`, so a body
//   click after a restart could not say which toast it was; our toasts carry their own XML (toastXml below: the same
//   look, plus `launch="type=click&tag=<id>"`).
//
// So every toast the shell shows gets a fresh tag (newToastTag) and its target (the page to open, its alert buttons) is
// written to a small book on disk (createToastBook, capped and aged). An activation, from wherever it comes, is looked
// up there and run by the same rule as a click on a live toast (alert-notifier.ts runToast). createToastRouter takes
// activations from every door and runs each once:
//   'toast'    the live Notification object's own click/action event (the app is running, the toast is in memory)
//   'windows'  Notification.handleActivation (a cold start, a toast from an earlier run, or a dropped toast object)
//   'handoff'  a second process Windows started for a click while this one was running (see takeHandoff)
// The same click can arrive through two doors (Electron calls handleActivation AND the object's 'action' event for a
// button on a live toast), so a repeat of the same tag/kind/index within REPEAT_WINDOW_MS runs nothing.
//
// Free of Electron, so every rule is unit-tested (test/toast-activation.test.ts); index.ts wires it.

import type { AlertActions } from '../shared/contract'
import { toAppPath } from '../shared/app-path'
import { toAlertActions } from '../shared/notify-shape'
import type { MarkerFs } from './hidden-relaunch'
import type { Clock } from './load-guard'

/** How many toasts the book remembers (Action Center shows at most a few dozen per app). */
export const TOAST_BOOK_KEPT = 200
/** How long a toast stays answerable (Windows keeps a toast in Action Center for 3 days by default). */
export const TOAST_BOOK_MAX_AGE_MS = 7 * 24 * 60 * 60_000
/** The same activation arriving through a second door within this window runs nothing. */
export const REPEAT_WINDOW_MS = 10_000
/** A launch (or second launch) by a toast waits this long for the activation before it just opens the desk. */
export const ACTIVATION_WAIT_MS = 8_000
/** A second process started by a toast waits this long for its activation before it quits. */
export const HANDOFF_WAIT_MS = 6_000
export const HANDOFF_POLL_MS = 250
/** A handoff file older than this is stale (left by a process that died): ignored. */
export const HANDOFF_TTL_MS = 30_000

/** What a toast does when it is clicked: the page to open (null: only bring the app forward) and its alert buttons. */
export interface ToastTarget {
  path: string | null
  actions: AlertActions | null
}
export type ToastEvent = { kind: 'click' } | { kind: 'action'; index: number }
export interface Activation {
  /** Our toast's tag, or null when the arguments name none (an older build's toast, a toast that is not ours). */
  tag: string | null
  event: ToastEvent
}
export type ActivationSource = 'toast' | 'windows' | 'handoff'

/** Our tags: 'uct' + 20 hex digits. Windows allows 64 characters; plain letters and digits avoid any escaping. */
const TAG = /^uct[0-9a-f]{20}$/

export function isToastTag(t: unknown): t is string {
  return typeof t === 'string' && TAG.test(t)
}

/** A fresh tag from `randomHex` (at least 20 hex digits, e.g. crypto.randomBytes(10).toString('hex')). */
export function newToastTag(randomHex: () => string): string {
  const tag = `uct${randomHex().toLowerCase().slice(0, 20)}`
  if (!isToastTag(tag)) throw new Error('newToastTag: need 20 hex digits')
  return tag
}

/** True when Windows started this process as the COM server of a toast click (`-Embedding`, COM's own switch). */
export function launchedByToast(argv: readonly string[]): boolean {
  return argv.some((a) => typeof a === 'string' && /^[-/]embedding$/i.test(a))
}

function xmlEscape(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!)
}

/** The arguments a click on the toast's body hands back (Electron's own key names). */
export function clickArguments(tag: string): string {
  return `type=click&tag=${tag}`
}

/** The arguments button `index` hands back: exactly Electron's format, so a live toast's own 'action' event still fires. */
export function actionArguments(tag: string, index: number): string {
  return `type=action&action=${index}&tag=${tag}`
}

/** The toast's XML: what Electron 45 generates for a silent toast with these button words (two lines of text, the
 * buttons as foreground actions), plus the `launch` arguments a body click needs to name its toast after a restart. */
export function toastXml(t: { tag: string; title: string; body: string; buttons: readonly string[] }): string {
  if (!isToastTag(t.tag)) throw new Error('toastXml: not a toast tag')
  const lines = t.title && t.body ? [t.title, t.body] : [t.title || t.body || '[no message]']
  const text = lines.map((l) => `<text>${xmlEscape(l)}</text>`).join('')
  const actions = t.buttons.length
    ? `<actions>${t.buttons
      .map((words, i) => `<action activationType="foreground" arguments="${xmlEscape(actionArguments(t.tag, i))}" content="${xmlEscape(words)}"/>`)
      .join('')}</actions>`
    : ''
  return (
    `<toast launch="${xmlEscape(clickArguments(t.tag))}" activationType="foreground">` +
    `<visual><binding template="ToastGeneric">${text}</binding></visual>` +
    `${actions}<audio silent="true"/></toast>`
  )
}

/** What an activation says (Electron's ActivationArguments, or the fields of a handoff). Never throws: arguments that
 * say nothing usable read as a click on an unknown toast. */
export function parseActivation(d: { type?: unknown; arguments?: unknown; actionIndex?: unknown } | null | undefined): Activation {
  const raw = d && typeof d.arguments === 'string' ? d.arguments.slice(0, 512) : ''
  const fields = new Map<string, string>()
  for (const part of raw.split('&')) {
    const i = part.indexOf('=')
    if (i > 0 && !fields.has(part.slice(0, i))) fields.set(part.slice(0, i), part.slice(i + 1))
  }
  const tagValue = fields.get('tag')
  const tag = isToastTag(tagValue) ? tagValue : null
  const type = fields.get('type') ?? (d && typeof d.type === 'string' ? d.type : '')
  if (type === 'action') {
    const fromArgs = fields.has('action') && /^\d{1,2}$/.test(fields.get('action')!) ? Number(fields.get('action')) : NaN
    const index = d && typeof d.actionIndex === 'number' && d.actionIndex >= 0 ? d.actionIndex : fromArgs
    if (Number.isInteger(index) && index >= 0 && index < 16) return { tag, event: { kind: 'action', index } }
  }
  return { tag, event: { kind: 'click' } }
}

// ---- the book: tag -> target, on disk ----

export interface BookFs {
  readFile(path: string): string
  writeFile(path: string, data: string): void
  rename(from: string, to: string): void
}

export interface ToastBook {
  add(tag: string, target: ToastTarget): void
  get(tag: string): ToastTarget | null
  size(): number
}

type Entry = ToastTarget & { at: number }

/** The toasts shown, newest last, in `file` (JSON). A file that is missing, unreadable or hand-edited loses only what
 * is wrong in it: every entry is re-checked like bridge input (an app path, alert actions that pass toAlertActions). */
export function createToastBook(deps: { file: string; fs: BookFs; now(): number }): ToastBook {
  let entries: Map<string, Entry> | null = null
  const fresh = (e: Entry) => {
    const age = deps.now() - e.at
    return age >= 0 && age < TOAST_BOOK_MAX_AGE_MS
  }
  const load = (): Map<string, Entry> => {
    if (entries) return entries
    entries = new Map()
    let items: unknown = null
    try {
      items = (JSON.parse(deps.fs.readFile(deps.file)) as { toasts?: unknown }).toasts
    } catch {
      /* none yet, or unreadable: start empty */
    }
    if (Array.isArray(items)) {
      for (const it of items.slice(-TOAST_BOOK_KEPT)) {
        if (!it || typeof it !== 'object') continue
        const { tag, at, path, actions } = it as Record<string, unknown>
        if (!isToastTag(tag) || typeof at !== 'number' || !Number.isFinite(at)) continue
        const e: Entry = { path: toAppPath(path), actions: toAlertActions(actions), at }
        if (fresh(e)) entries.set(tag, e)
      }
    }
    return entries
  }
  const save = (m: Map<string, Entry>) => {
    const toasts = [...m].map(([tag, e]) => ({ tag, at: e.at, path: e.path, actions: e.actions }))
    try {
      deps.fs.writeFile(`${deps.file}.tmp`, JSON.stringify({ v: 1, toasts }))
      deps.fs.rename(`${deps.file}.tmp`, deps.file)
    } catch {
      /* a toast the book could not keep still works while the app runs; never an error in the main process */
    }
  }
  return {
    add(tag, target) {
      if (!isToastTag(tag)) return
      const m = load()
      m.delete(tag)
      m.set(tag, { path: toAppPath(target.path), actions: toAlertActions(target.actions), at: deps.now() })
      for (const [t, e] of m) if (!fresh(e)) m.delete(t)
      while (m.size > TOAST_BOOK_KEPT) m.delete(m.keys().next().value as string)
      save(m)
    },
    get(tag) {
      if (!isToastTag(tag)) return null
      const e = load().get(tag)
      return e && fresh(e) ? { path: e.path, actions: e.actions } : null
    },
    size: () => load().size,
  }
}

// ---- the handoff: a second process Windows started for a click while the app was running ----
//
// Windows starts a new process for a click when no running process has registered the activator yet (a click in the
// first second of a launch, or while the app is quitting). That process loses the single-instance lock, so it waits for
// its activation, leaves it here for the running app (whose 'second-instance' handler looks for it), and quits.

export function leaveHandoff(fs: MarkerFs, file: string, d: { type?: unknown; arguments?: unknown; actionIndex?: unknown }, now: number): void {
  try {
    fs.writeFile(file, JSON.stringify({ at: now, type: d.type, arguments: d.arguments, actionIndex: d.actionIndex }))
  } catch {
    /* the running app then just comes forward (ACTIVATION_WAIT_MS) */
  }
}

/** The activation a second process left, once; the file is removed whenever it was read. Stale or broken: null. */
export function takeHandoff(fs: MarkerFs, file: string, now: number): Activation | null {
  let h: Record<string, unknown>
  try {
    h = JSON.parse(fs.readFile(file)) as Record<string, unknown>
  } catch {
    return null
  }
  try {
    fs.rm(file)
  } catch {
    /* a file that cannot be removed goes stale */
  }
  if (!h || typeof h !== 'object' || typeof h.at !== 'number' || now - h.at < 0 || now - h.at >= HANDOFF_TTL_MS) return null
  return parseActivation(h)
}

// ---- the router: every door, each activation once ----

export interface ToastRouterDeps {
  book: ToastBook
  /** Run a toast's click or button (alert-notifier.ts runToast). */
  run(target: ToastTarget, event: ToastEvent): void
  /** A toast we cannot name (no tag, or one the book no longer has) was clicked: bring the app forward. */
  openDesk(): void
  clock: Clock
  now(): number
  /** The activation a second process left (takeHandoff), if any. */
  takeHandoff?(): Activation | null
  /** One line for the event log (no tags, no paths). */
  record?(fields: { source: ActivationSource; kind: ToastEvent['kind']; known: boolean; repeat: boolean }): void
}

export function createToastRouter(deps: ToastRouterDeps) {
  let isReady = false
  const later: (() => void)[] = []
  const recent = new Map<string, number>()
  let activations = 0
  let handoffTimer: unknown = null

  const whenReady = (fn: () => void) => {
    if (isReady) fn()
    else if (later.length < 20) later.push(fn)
  }
  const keyOf = (a: Activation) => `${a.tag ?? '-'}|${a.event.kind}|${a.event.kind === 'action' ? a.event.index : ''}`

  /** Run one activation, once. `live`: the live toast's own handler (runs the same rule with the target it holds). */
  function activate(a: Activation, source: ActivationSource, live?: () => void): 'ran' | 'repeat' {
    const now = deps.now()
    for (const [k, at] of recent) if (now - at >= REPEAT_WINDOW_MS || now < at) recent.delete(k)
    const key = keyOf(a)
    const target = a.tag ? deps.book.get(a.tag) : null
    const known = !!target || !!live
    if (recent.has(key)) {
      deps.record?.({ source, kind: a.event.kind, known, repeat: true })
      return 'repeat'
    }
    recent.set(key, now)
    activations++
    deps.record?.({ source, kind: a.event.kind, known, repeat: false })
    whenReady(() => {
      if (live) live()
      else if (target) deps.run(target, a.event)
      else deps.openDesk()
    })
    return 'ran'
  }

  return {
    /** A toast was shown: remember what it does, for a click that comes after a restart. */
    shown(tag: string, target: ToastTarget): void {
      deps.book.add(tag, target)
    },
    activate,
    /** The app can open pages and run buttons now: run what came before. */
    ready(): void {
      if (isReady) return
      isReady = true
      for (const fn of later.splice(0)) fn()
    },
    /** This process was started by a toast: if no activation has arrived (through any door, since this router was
     * made) within `ms`, run `fallback` (the member clicked something of ours; at least the app comes forward). */
    expectFirst(ms: number, fallback: () => void): void {
      deps.clock.setTimeout(() => {
        if (activations === 0) whenReady(fallback)
      }, ms)
    },
    /** A second process was started by a toast (second-instance with -Embedding): take its handoff when it comes;
     * nothing within ACTIVATION_WAIT_MS (and nothing through another door): bring the app forward. */
    awaitHandoff(): void {
      if (handoffTimer !== null) deps.clock.clearTimeout(handoffTimer)
      const before = activations
      const deadline = deps.now() + ACTIVATION_WAIT_MS
      const poll = () => {
        handoffTimer = null
        const h = deps.takeHandoff?.()
        if (h) {
          activate(h, 'handoff')
          return
        }
        if (deps.now() >= deadline) {
          if (activations === before) whenReady(() => deps.openDesk())
          return
        }
        handoffTimer = deps.clock.setTimeout(poll, HANDOFF_POLL_MS)
      }
      handoffTimer = deps.clock.setTimeout(poll, HANDOFF_POLL_MS)
    },
  }
}
