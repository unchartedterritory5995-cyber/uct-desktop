import { app, autoUpdater, BrowserWindow, clipboard, crashReporter, dialog, globalShortcut, ipcMain, Menu, nativeImage, net, Notification, powerMonitor, session, Tray, webContents } from 'electron'
import { randomBytes } from 'node:crypto'
import { release } from 'node:os'
import { join } from 'node:path'
import { installShellProtocol, registerShellScheme } from './app-shell-protocol'
import { registerBridgeHandlers } from './bridge/handlers'
import { APP_USER_MODEL_ID, CRASH_REPORT_DSN, LAKE_MIRROR_ENABLED, ORIGIN, PARTITION, TRAY_RESIDENCY_ENABLED } from './config'
import { crashReporterOptions, createCrashPrefs, mayUpload } from './crash-reports'
import { openShortcutsWindow } from './shortcuts-window'
import { installPopoutKeys } from './windows/popout-keys'
import { buildDiagnostics } from './diagnostics'
import { createEventLog } from './event-log'
import { applyEngineFlags, ENGINE_FLAGS_ENV, KEEP_RENDERER_ENV, resolveEngineFlags } from './engine-flags'
import { createDeskVisibilityReporter } from './desk-visibility'
import { buildMenuTemplate, crashReportsItem, globalHotkeyItem, performReset, resetStorages } from './menu'
import { installPolicy } from './policy/install'
import { createQuitController, focusExistingWindow } from './quit'
import { createRecovery, type RecoverableWindow } from './recovery'
import { createResidency, HIDDEN_FLAG, launchedHidden } from './residency'
import { CHANNELS } from '../shared/contract'
import { createConsentStore, createMicrophoneGate } from './policy/microphone'
import { nodeLogFs, nodeStoreFs } from './store-fs'
import { createElectronPlacement } from './windows/placement-electron'
import { createMainWindow, MAIN_WINDOW_NAME, type MainWindow } from './windows/main-window'
import { parseSavedTabs } from './windows/tabs'
import { followSiteTheme, installThemedTitleBars } from './windows/titlebar'
import { createTelemetry, netCode, reasonCode } from './telemetry'
import { autoUpdater as appUpdater } from 'electron-updater'
import { createAppUpdateHub } from './app-update'
import { checkMinShell, classifyUpdateError, createUpdateController, type UpdaterLike } from './updates'
import { DEEP_LINK_SCHEME, launchTarget } from '../shared/deep-links'
import { createGlobalHotkey, createHotkeyPrefs, GLOBAL_HOTKEY_LABEL, GLOBAL_HOTKEY_MENU_LABEL, searchPathHere } from './global-hotkey'
import { createAlertNotifier, runToast } from './alert-notifier'
import {
  ACTIVATION_WAIT_MS, createToastBook, createToastRouter, HANDOFF_WAIT_MS, launchedByToast, leaveHandoff, newToastTag,
  parseActivation, takeHandoff, toastXml, type ToastEvent, type ToastTarget,
} from './toast-activation'
import { createAlertActionRunner } from './alert-actions'
import { badgeBitmap, badgeDescription } from './badge'
import { createRecentStore, jumpList } from './jump-list'
import { leaveHiddenMarker, takeHiddenMarker } from './hidden-relaunch'
import { withAppMarker } from './user-agent'
import { rmSync } from 'node:fs'
import { createLaunchTiming } from './launch-timing'
import { createLastPage } from './last-page'
import { createDiskSpace } from './disk-space'
import { clearLakeDir, startLakeMirror } from './lake-mirror-node'
import type { FetchLike } from './lake-mirror'
import { parseBounds } from './windows/main-window'
import { performance } from 'node:perf_hooks'
import { loadRegisterRestart, registerOsRestart, restartedByWindows } from './os-restart'

app.setAppUserModelId(APP_USER_MODEL_ID)
registerShellScheme() // must run before the app is ready

// Toast clicks after a restart (toast-activation.ts): where a second process leaves the click it was started for.
const TOAST_HANDOFF_FILE = 'toast-handoff.json'
const markerFsOf = () => ({ readFile: nodeStoreFs.readFile, writeFile: (f: string, d: string) => nodeStoreFs.writeFile(f, d), rm: (f: string) => rmSync(f, { force: true }) })

if (!app.requestSingleInstanceLock()) {
  if (launchedByToast(process.argv)) handOffToastAndQuit()
  else app.quit()
} else {
  // Telemetry (telemetry.ts) and crash uploads are off for any run with a remote debugging port or an inspector (every
  // proof and Playwright launch has one; a member's launch never does) and when UCT_DESKTOP_TELEMETRY=0, so
  // measurement runs never count as member machines.
  const debugRun = app.commandLine.hasSwitch('remote-debugging-port') ||
    process.argv.some((a) => a.startsWith('--remote-debugging-port') || a.startsWith('--inspect'))
  const telemetryOn = process.env.UCT_DESKTOP_TELEMETRY !== '0' && !debugRun
  // Crash reports (crash-reports.ts, Lane D3): a native crash's dump goes to Sentry (the project the website's errors go
  // to) unless the member turned it off, telemetry is off for this run, the server's kill switch said so, or the build is
  // not installed. Dumps always stay on this PC too, and lifecycle events go to a capped, scrubbed log, so an exit or
  // crash leaves something to read (the black box, event-log.ts).
  const crashPrefs = createCrashPrefs(join(app.getPath('userData'), 'crash-reports.json'), nodeStoreFs)
  let crashKilled = false // the telemetry kill switch answered enabled:false this run
  const crashUploads = (): boolean => !crashKilled && mayUpload({ memberAllows: crashPrefs.allows(), telemetryOn, packaged: app.isPackaged })
  crashReporter.start(crashReporterOptions(CRASH_REPORT_DSN, app.getVersion(), crashUploads()))
  const setCrashReports = (on: boolean): void => {
    crashPrefs.set(on)
    crashReporter.setUploadToServer(crashUploads())
    log.record('crash-reports', { on })
  }
  const log = createEventLog({ dir: join(app.getPath('userData'), 'logs'), fs: nodeLogFs, now: () => Date.now() })
  const session0 = log.startSession(app.getVersion())
  // Engine flags for the renderer (engine-flags.ts, DT2): the JS preset is ON (UCT_DESKTOP_JSFLAGS=0 turns it off); the
  // renderer switches stay OFF unless UCT_DESKTOP_KEEP_RENDERER=1. Must run before
  // the app is ready (renderers take their command line from here). The value in force goes to the black box.
  {
    const ef = resolveEngineFlags(process.env[ENGINE_FLAGS_ENV], process.env[KEEP_RENDERER_ENV])
    if (ef.refused || ef.jsFlags.length || ef.switches.length)
      log.record('engine-flags', { jsFlags: applyEngineFlags(app.commandLine, ef), switches: ef.switches.join(' '), refused: ef.refused })
  }
  // Main-process stalls in the first 20 s of a launch (the network stack waits on this thread for the
  // cookie key, so a blocked main thread blocks the first page request). Black box only.
  {
    let last = performance.now()
    const lagTimer = setInterval(() => {
      const now = performance.now()
      if (now - last > 250) log.record('main-stall', { at: Math.round(last), ms: Math.round(now - last) })
      last = now
      if (now > 20_000) clearInterval(lagTimer)
    }, 50)
  }
  // Where this launch's time goes, from process start (launch-timing.ts). Black box only.
  const launchTiming = createLaunchTiming({
    now: () => performance.now(),
    record: (fields) => log.record('launch-timing', fields),
    clock: { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout) },
  })
  // Telemetry (telemetry.ts): enum-only lifecycle events to the website (off as above: debugRun / telemetryOn).
  // Tray residency (config.ts): on for members; a proof or debug run keeps close = quit unless it asks for the tray.
  const trayOn = TRAY_RESIDENCY_ENABLED && (!debugRun || process.env.UCT_DESKTOP_TRAY === '1')
  // A/B switches for the launch proof (launch-cold.mjs), honoured ONLY in a debug run: `late-show` waits for
  // the title bar page before showing the window, `no-preconnect` skips the early connection. Members never
  // have a debug port, so their launch always takes both improvements.
  const proofAb = debugRun ? (process.env.UCT_PROOF_AB ?? '') : ''
  // Proofs open the main window straight onto their measurement display (`x,y,w,h`), never first on the
  // owner's primary monitor. Debug runs only.
  const proofBounds = debugRun ? parseBounds(process.env.UCT_PROOF_WINDOW_BOUNDS) : undefined
  const telemetry = telemetryOn
    ? createTelemetry({
        file: join(app.getPath('userData'), 'telemetry.json'),
        fs: nodeStoreFs,
        send: async (body) => {
          await app.whenReady()
          try {
            const r = await net.fetch(`${ORIGIN}/api/desktop/event`, { method: 'POST', body, headers: { 'content-type': 'application/json' }, credentials: 'omit' })
            if (!r.ok) return null
            const j = (await r.json()) as { enabled?: unknown }
            return { enabled: j?.enabled !== false }
          } catch {
            return null
          }
        },
        version: app.getVersion(),
        os: `${process.platform}-${release()}`,
        now: () => Date.now(),
        randomHex32: () => randomBytes(16).toString('hex'),
        clock: { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout) },
        onDisabled: () => {
          crashKilled = true
          crashReporter.setUploadToServer(false)
          log.record('crash-reports', { on: false, by: 'server' })
        },
      })
    : undefined
  telemetry?.noteLaunch()
  // Updates (plan 7.1, updates.ts + app-update.ts): installed builds only, never a proof or debug run
  // (a proof launches release-share/win-unpacked and must not install itself over the member's app),
  // unless a proof asks for it with UCT_PROOF_UPDATES=1. UCT_DESKTOP_UPDATES=0 turns them off.
  const updatesOn = app.isPackaged && process.env.UCT_DESKTOP_UPDATES !== '0' && (!debugRun || process.env.UCT_PROOF_UPDATES === '1')
  let updates: ReturnType<typeof createUpdateController> | undefined
  const updateHub = createAppUpdateHub({
    broadcast: (u) => {
      for (const wc of webContents.getAllWebContents()) if (!wc.isDestroyed() && wc.getURL().startsWith(ORIGIN)) wc.send(CHANNELS.appUpdate, u)
    },
    report: (event, code) => telemetry?.report(event, code),
  })
  if (session0.previousUnclean) telemetry?.report('unclean_exit')
  // Monitor only: it observes and never changes how an uncaught error behaves.
  process.on('uncaughtExceptionMonitor', (err, origin) =>
    log.record('main-error', { origin, message: err instanceof Error ? err.message : String(err), at: err instanceof Error ? (err.stack ?? '').split('\n')[1]?.trim() : undefined }),
  )
  // The monitor above does not see rejected promises that nothing awaited. Electron's main process
  // only warns on those, so logging them changes nothing about how the app behaves.
  process.on('unhandledRejection', (reason) =>
    log.record('main-unhandled-rejection', { message: reason instanceof Error ? reason.message : String(reason) }),
  )
  app.on('render-process-gone', (_e, wc, d) => {
    log.record('render-process-gone', { reason: d.reason, exitCode: d.exitCode, main: mainWin?.isTab(wc) ?? false })
    if (d.reason !== 'clean-exit') telemetry?.report('renderer_crash', reasonCode(d.reason))
  })
  app.on('child-process-gone', (_e, d) => {
    log.record('child-process-gone', { type: d.type, reason: d.reason, exitCode: d.exitCode, name: d.name ?? d.serviceName })
    if (d.type === 'GPU' && d.reason !== 'clean-exit') telemetry?.report('gpu_crash', reasonCode(d.reason))
  })
  app.on('will-quit', () => log.endSession('quit'))

  let main: BrowserWindow | undefined
  let mainWin: MainWindow | undefined // every tab's website contents count as the main window
  const clock = { setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms), clearTimeout: (h: unknown) => clearTimeout(h as NodeJS.Timeout) }

  // Close means quit. The website hears onBeforeQuit and has 500 ms to ack before we close.
  const quit = createQuitController({
    clock,
    sendBeforeQuit: () => {
      for (const wc of mainWin?.sites() ?? []) wc.send(CHANNELS.beforeQuit)
    },
    finalize: () => app.quit(),
  })

  let residency: ReturnType<typeof createResidency> | undefined
  // An update residency is installing while the desk is hidden: a page's unsaved text cancels it silently (no prompt).
  let autoInstalling = false
  let tray: Tray | undefined // kept referenced, or it is garbage-collected and vanishes
  let openWhenReady = false
  // A path the app was asked to open (a Jump List task's --uct-open, a clicked alert notification) before it was ready.
  let pendingOpenPath: string | null = null
  // Bring the desk forward and open `path` in the tab on screen (the page's router; the preload loads it when nothing
  // listens yet). Set once the main window exists.
  let openInApp: ((path: string | null) => void) | null = null
  // Toasts that work after a restart (toast-activation.ts): a click in Action Center on a toast from an earlier run (or
  // the one that started this process) runs like a click on a live toast. Every door goes through this router, which
  // runs each click once, and holds them until the desk exists (ready()).
  const toastLaunch = launchedByToast(process.argv)
  let runToastTarget: ((t: ToastTarget, ev: ToastEvent) => void) | null = null
  const toasts = createToastRouter({
    book: createToastBook({ file: join(app.getPath('userData'), 'toasts.json'), fs: nodeStoreFs, now: () => Date.now() }),
    run: (t, ev) => runToastTarget?.(t, ev),
    openDesk: () => openInApp?.(null),
    clock,
    now: () => Date.now(),
    takeHandoff: () => takeHandoff(markerFsOf(), join(app.getPath('userData'), TOAST_HANDOFF_FILE), Date.now()),
    record: (f) => log.record('toast-activation', f),
  })
  // A second launch (desktop icon, Start menu) opens the resident desk instantly. A second login-item
  // start (--hidden) must not pop a window, and a click before the app is ready is kept, not lost.
  app.on('second-instance', (_e, argv) => {
    // A process Windows started for a toast click: it hands the click over (handOffToastAndQuit); open nothing here.
    if (launchedByToast(argv)) return toasts.awaitHandoff()
    if (launchedHidden(argv)) return
    // A Jump List task's --uct-open, or a clicked `uct://` link (shared/deep-links.ts: one route of its table, never a URL).
    const target = launchTarget(argv)
    if (target.link !== 'none') log.record('deep-link', { outcome: target.link, start: 'running' })
    const path = target.path
    if (openInApp) openInApp(path)
    else if (residency) residency.open()
    else if (main) focusExistingWindow(main)
    else {
      openWhenReady = true
      pendingOpenPath = path ?? pendingOpenPath
    }
  })
  app.on('window-all-closed', () => app.quit())
  app.on('before-quit', (event) => {
    residency?.quitRequested()
    if (quit.allowClose()) return
    event.preventDefault()
    quit.requestQuit('quit')
  })
  // The updater's quitAndInstall must never wait on, or be blocked by, a close handler.
  autoUpdater.on('before-quit-for-update', () => quit.beforeQuitForUpdate())

  void app.whenReady().then(() => {
    launchTiming.mark('ready')
    // Toast clicks Windows hands back (toast-activation.ts), first: Electron replays one that came before this call.
    // Starting Electron's notification presenter registers the toast activator with Windows, so a click on an older
    // toast reaches this process instead of starting another: at once when a click started us, a few seconds into a
    // normal launch of an installed build. Never in a dev or proof run (Electron would point the Start Menu shortcut
    // and the activator's registry entry at that exe; it still does once such a run shows a notification).
    if (process.platform === 'win32') {
      Notification.handleActivation((details) => void toasts.activate(parseActivation(details), 'windows'))
      if (toastLaunch) Notification.isSupported()
      else if (app.isPackaged && !debugRun) setTimeout(() => Notification.isSupported(), 3000)
    }
    // Open the connection to the website (DNS, TCP, TLS) now, while the window is being built, so the
    // first page request does not pay for it (speed plan 4.2). Two sockets: the page and its first API call.
    if (!proofAb.includes('no-preconnect')) {
      try { session.fromPartition(PARTITION).preconnect({ url: ORIGIN, numSockets: 2 }) } catch { /* best effort */ }
    }
    // The app names itself to the website like the phone apps do (` UCTApp/desktop/<version>`): Settings -> Active
    // sessions says "UCT desktop app 0.1.22", and the server's per-device-class session limit, the "On your ..." chips
    // and the client scorecard read it (website api/services/client_platform.py). Before any page or request.
    try {
      const ses0 = session.fromPartition(PARTITION)
      ses0.setUserAgent(withAppMarker(ses0.getUserAgent(), app.getVersion()))
    } catch { /* best effort: the server still knows Electron's own marker */ }
    // The Jump List: "Recent tickers" (the site's, capability `recent-symbols`; kept in userData so a launch draws them
    // at once) above the phone apps' quick actions (jump-list.ts). Installed builds only (a dev run's exe is electron.exe).
    const recentStore = createRecentStore(join(app.getPath('userData'), 'recent-symbols.json'), nodeStoreFs)
    const drawJumpList = (): void => {
      if (process.platform !== 'win32' || !app.isPackaged) return
      try {
        const removed = app.getJumpListSettings().removedItems.map((i) => i.args ?? '')
        const result = app.setJumpList(jumpList(process.execPath, recentStore.get(), removed))
        if (result !== 'ok') {
          log.record('jump-list', { result })
          app.setJumpList(jumpList(process.execPath, [], removed)) // the tasks alone, whatever Windows refused
        }
      } catch { /* decoration */ }
    }
    drawJumpList()
    // One redraw per burst of symbol switches; [] (sign-out) at once.
    let jumpTimer: NodeJS.Timeout | undefined
    const setRecentSymbols = (list: string[]): void => {
      if (!recentStore.set(list)) return
      clearTimeout(jumpTimer)
      jumpTimer = setTimeout(drawJumpList, list.length ? 1000 : 0)
    }
    // `uct://` links (shared/deep-links.ts): the installer registers the scheme (package.json build.protocols, removed by
    // the uninstaller); the installed app registers it again at launch, so it points at this exe after an update or a
    // move. Never a dev or proof run: it would point every uct:// link on the PC at that build (the Start Menu lesson).
    if (process.platform === 'win32' && app.isPackaged && !debugRun) {
      try {
        if (!app.isDefaultProtocolClient(DEEP_LINK_SCHEME)) app.setAsDefaultProtocolClient(DEEP_LINK_SCHEME)
      } catch { /* the installer's registration still stands */ }
    }
    // Windows Update restarts: reopen UCT after the reboot, like a browser (never after a crash or hang).
    if (restartedByWindows(process.argv)) log.record('launch-after-windows-restart')
    registerOsRestart({ register: loadRegisterRestart(), enabled: app.isPackaged && !debugRun, record: (e, f) => log.record(e, f) })
    for (const ev of ['suspend', 'resume', 'lock-screen', 'unlock-screen', 'shutdown'] as const) powerMonitor.on(ev as 'suspend', () => log.record(`power-${ev}`))
    installThemedTitleBars()
    const consent = createConsentStore({ file: join(app.getPath('userData'), 'microphone-consent.json'), fs: nodeStoreFs })
    const microphoneGate = createMicrophoneGate({ store: consent })
    let barContentsId = -1 // the SITE contents (every tab): notifications and the bridge belong to them
    installPolicy(
      session.fromPartition(PARTITION),
      ORIGIN,
      (c) => mainWin?.isTab(c) ?? false,
      createElectronPlacement(),
      (c) => c.id === barContentsId,
      microphoneGate,
      (opener, url, front) => mainWin?.openLink(opener, url, front) ?? false,
    )
    const diskSpace = createDiskSpace({ path: app.getPath('userData') })
    // DT1: the app's own copy of the history lake (src/main/lake-mirror.ts). OFF in every production build.
    const lakeMirror = LAKE_MIRROR_ENABLED
      ? startLakeMirror({
        dir: join(app.getPath('userData'), 'lake'),
        origin: ORIGIN,
        // the partition's session: the member's own cookies (the edge checks the entitlement)
        fetch: ((url, init) => session.fromPartition(PARTITION).fetch(url, init)) as FetchLike,
        diskFree: async () => (await diskSpace())?.free ?? null,
        // the device store's own floor (website deviceStore/engine.js M5b: min(2 GiB, 10% of the disk)) PLUS 2 GiB: the lake
        // never takes the room the device store's next generation (~0.9 GB of packs) needs
        floor: async () => { const d = await diskSpace(); return (d ? Math.min(2 * 1024 ** 3, d.total * 0.1) : 2 * 1024 ** 3) + 2 * 1024 ** 3 },
        budgetGb: Number(process.env.UCT_DESKTOP_LAKE_BUDGET_GB) || undefined,
        record: (e, f) => log.record(e, f as Record<string, string | number | boolean>),
      })
      : null
    if (lakeMirror) app.once('will-quit', () => lakeMirror.stop())
    // The unread alert badge (badge.ts) on the taskbar button and the tray tooltip; the website's bell sets the count.
    let badgeCount = 0
    let badgeTarget: BrowserWindow | undefined
    const drawBadge = () => {
      const w = badgeTarget
      const words = badgeDescription(badgeCount)
      tray?.setToolTip(words ? `UCT Intelligence: ${words}` : 'UCT Intelligence')
      if (!w || w.isDestroyed()) return
      if (process.platform !== 'win32') {
        app.setBadgeCount(badgeCount)
        return
      }
      const bmp = badgeBitmap(badgeCount)
      try {
        w.setOverlayIcon(bmp ? nativeImage.createFromBitmap(Buffer.from(bmp.data), { width: bmp.width, height: bmp.height, scaleFactor: 2 }) : null, words)
      } catch { /* decoration */ }
    }
    // Alert notifications (alert-notifier.ts). Electron drops a click on a notification it has garbage-collected, so
    // each one is held until it is clicked or closed (at most the last 20).
    const liveNotes = new Set<Notification>()
    const holdNote = (note: Notification) => {
      liveNotes.add(note)
      if (liveNotes.size > 20) liveNotes.delete(liveNotes.values().next().value as Notification)
    }
    // Every toast the shell shows (toast-activation.ts): a fresh tag, its target kept on disk, our own toast XML (so a
    // body click names its toast after a restart too), and the live object's click and buttons through the router,
    // which drops the copy Electron also hands to handleActivation.
    const showToast = (
      n: { title: string; body: string; buttons: string[]; target: ToastTarget },
      onClick: () => void,
      onButton?: (index: number) => void,
    ) => {
      if (!Notification.isSupported()) return
      const tag = newToastTag(() => randomBytes(10).toString('hex'))
      toasts.shown(tag, n.target)
      const note = new Notification({
        id: tag,
        title: n.title,
        body: n.body,
        silent: true,
        ...(process.platform === 'win32'
          ? { toastXml: toastXml({ tag, title: n.title, body: n.body, buttons: n.buttons }) }
          : n.buttons.length ? { actions: n.buttons.map((text) => ({ type: 'button' as const, text })) } : {}),
      })
      const done = () => liveNotes.delete(note)
      note.on('click', () => {
        done()
        toasts.activate({ tag, event: { kind: 'click' } }, 'toast', onClick)
      })
      // A toast button, by its index (our XML's arguments are Electron's own, so this event still fires).
      note.on('action', (details, legacyIndex) => {
        done()
        const raw = typeof details?.actionIndex === 'number' ? details.actionIndex : legacyIndex
        const i = Number.isInteger(raw) ? raw : -1
        toasts.activate({ tag, event: { kind: 'action', index: i } }, 'toast', () => (onButton ? onButton(i) : onClick()))
      })
      note.on('close', done)
      holdNote(note)
      note.show()
    }
    // An alert's buttons (alert-actions.ts, phone parity): Dismiss and Snooze 1 hour are POSTed by the shell itself, on
    // the app's own session (the member's cookie and the app's user agent), so they work with every window in the tray.
    const runAlertAction = createAlertActionRunner({
      post: async (path, body) => {
        const r = await session.fromPartition(PARTITION).fetch(`${ORIGIN}${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
          credentials: 'include',
        })
        let json: unknown = null
        try { json = await r.json() } catch { /* not JSON: a failure */ }
        return { status: r.status, json }
      },
      open: (path) => openInApp?.(path),
      notice: (n) => showToast({ title: n.title, body: n.body, buttons: [], target: { path: n.path, actions: null } }, () => openInApp?.(n.path)),
      setBadge: (n) => {
        if (n === badgeCount) return
        badgeCount = n
        drawBadge()
      },
      record: (action, outcome) => log.record('alert-action', { action, outcome }),
    })
    // What a toast's click and buttons do (alert-notifier.ts runToast): the same for a live toast and for one Windows
    // hands back after a restart.
    const toastRun = {
      open: (path: string | null) => openInApp?.(path),
      act: (action: Parameters<typeof runAlertAction>[0], actions: Parameters<typeof runAlertAction>[1]) => void runAlertAction(action, actions),
    }
    runToastTarget = (t, ev) => runToast(t, ev, toastRun)
    const notifier = createAlertNotifier({ show: (n, onClick, onButton) => showToast(n, onClick, onButton), ...toastRun })
    registerBridgeHandlers(ipcMain, {
      origin: ORIGIN,
      getInfo: () => ({ appVersion: app.getVersion(), platform: process.platform }),
      onAckBeforeQuit: () => quit.ack(),
      onSiteEvent: (name) => {
        if (name === 'signed_in') telemetry?.noteSignedIn()
        else if (name === 'desk_restored') telemetry?.noteDeskRestored()
      },
      getAppUpdate: () => updateHub.get(),
      setBadge: (n) => {
        if (n === badgeCount) return
        badgeCount = n
        drawBadge()
      },
      showNotification: (n) => notifier.notify(n),
      setRecentSymbols,
      // the website's device store keeps a floor of this volume free (its own storage lives in userData)
      getDiskSpace: diskSpace,
      ...(lakeMirror ? { getLakePiece: (ask) => lakeMirror.readPiece(ask), getLakeIndex: (enc) => lakeMirror.readIndex(enc) } : {}),
      // The normal quit first (onBeforeQuit, unsaved-text prompt, Stay cancels); will-quit installs.
      onRestartToUpdate: () => {
        if (!updateHub.requestRestart()) return
        log.record('update-restart-requested')
        residency?.quitRequested()
        quit.requestQuit('quit')
      },
    })
    if (updatesOn) {
      appUpdater.logger = null
      appUpdater.on('error', (err: unknown) =>
        log.record(`update-error-${classifyUpdateError(err)}`, { code: String((err as { code?: unknown })?.code ?? '').slice(0, 60) }),
      )
      appUpdater.on('update-not-available', () => log.record('update-none'))
      appUpdater.on('update-available', () => log.record('update-available'))
      appUpdater.on('update-downloaded', () => log.record('update-downloaded'))
      updates = createUpdateController({ updater: appUpdater as unknown as UpdaterLike, onState: (st) => updateHub.onState(st) })
      // The website's floor for this app (GET /api/app/config min_version.desktop, APP_MIN_VERSION_DESKTOP): below it,
      // fetch the update NOW instead of in a minute, so the site's "Update UCT Intelligence" screen can offer
      // "Restart to update" as soon as possible. The screen itself is the website's (PhoneAppUpdate.jsx); fails open.
      void checkMinShell({
        fetchControl: async () => {
          const r = await net.fetch(`${ORIGIN}/api/app/config`, { credentials: 'omit' })
          if (!r.ok) return null
          const j = (await r.json()) as { min_version?: { desktop?: unknown } }
          return { min_shell_version: j?.min_version?.desktop }
        },
        shellVersion: app.getVersion(),
      }).then((verdict) => {
        if (verdict !== 'update-required') return
        log.record('min-shell-below-floor')
        void updates?.check()
      })
      const first = setTimeout(() => void updates?.check(), 60_000)
      const every = setInterval(() => void updates?.check(), 4 * 60 * 60_000)
      app.once('will-quit', () => {
        clearTimeout(first)
        clearInterval(every)
        // Every window is closed and the member answered any unsaved-text prompt: install, then reopen.
        if (updateHub.restartRequested()) {
          log.record('update-install-and-restart')
          appUpdater.quitAndInstall(true, true)
        }
      })
    }
    installShellProtocol(session.fromPartition(PARTITION))
    // The tray is OFF until the website's idle mode (Task 22) and a working updater exist: a resident
    // app that cannot go idle would poll the server all night, and one that cannot update never would.
    // Desk visibility for the website's idle mode: 'hidden' only when every app window is hidden or
    // minimized (a minimized main window with boards up on other monitors is still a visible desk).
    // Sent to every page on the site's origin: the main site and any stand-alone Terminal pop-out.
    const sitePages = () => webContents.getAllWebContents().filter((wc) => !wc.isDestroyed() && wc.getURL().startsWith(ORIGIN))
    const desk = createDeskVisibilityReporter({
      windows: () => BrowserWindow.getAllWindows(),
      send: (state) => {
        log.record('desk-visibility', { state })
        // A background tab stays 'hidden' whatever the desk does (main-window.ts tells it when it comes back).
        for (const wc of sitePages()) wc.send(CHANNELS.deskVisibility, mainWin?.isBackground(wc) ? 'hidden' : state)
      },
    })
    const deskUpdate = () => setImmediate(() => desk.update())
    app.on('browser-window-created', (_e, w) => {
      for (const ev of ['show', 'hide', 'minimize', 'restore', 'closed'] as const) w.on(ev as 'show', deskUpdate)
      deskUpdate()
    })
    // F5, Ctrl+F, F3 and Ctrl+/ in popped-out windows (Lane D3; the main window's tabs answer them in main-window.ts).
    const popoutKeys = installPopoutKeys({ origin: ORIGIN, mainWindow: () => mainWin?.win ?? null, openShortcuts: (w) => openShortcutsWindow(w) })
    app.on('web-contents-created', (_e, wc) => {
      popoutKeys.onContents(wc)
      wc.on('did-finish-load', () => {
        const state = desk.current()
        if (state && !wc.isDestroyed() && wc.getURL().startsWith(ORIGIN)) wc.send(CHANNELS.deskVisibility, mainWin?.isBackground(wc) ? 'hidden' : state)
      })
    })

    // A cold start from a Jump List task opens that path as the first page (the remembered tabs still come back).
    // A `uct://` link that started the app opens its page the same way (shared/deep-links.ts).
    const coldTarget = launchTarget(process.argv)
    if (coldTarget.link !== 'none') log.record('deep-link', { outcome: coldTarget.link, start: 'cold' })
    const coldOpenPath = coldTarget.path ?? pendingOpenPath
    pendingOpenPath = null
    // After an update residency installed while the desk was hidden, come back hidden too (hidden-relaunch.ts).
    const hiddenMarker = join(app.getPath('userData'), 'relaunch-hidden.json')
    const markerFs = { readFile: nodeStoreFs.readFile, writeFile: (f: string, d: string) => nodeStoreFs.writeFile(f, d), rm: (f: string) => rmSync(f, { force: true }) }
    const relaunchHidden = takeHiddenMarker(markerFs, hiddenMarker, Date.now())
    // A launch by a toast click starts in the tray: its click (or View chart) opens the desk, a Dismiss or Snooze does not.
    const startHidden = trayOn && (launchedHidden(process.argv) || relaunchHidden || toastLaunch) && !openWhenReady && !coldOpenPath
    // Reopen on the member's last page (last-page.ts): what they expect, and on "/" the site waits for
    // the sign-in check before it starts fetching the page's code.
    const lastPage = createLastPage({ file: join(app.getPath('userData'), 'last-page.json'), fs: nodeStoreFs, origin: ORIGIN })
    // The tabs reopen too (tabs.ts): only plain app paths are kept, the same rule as last-page.json.
    const tabsFile = join(app.getPath('userData'), 'tabs.json')
    let restoreTabs = null
    try {
      restoreTabs = parseSavedTabs(nodeStoreFs.readFile(tabsFile), ORIGIN)
    } catch {
      /* none yet: one tab on the last page */
    }
    if (coldOpenPath && restoreTabs) restoreTabs = { ...restoreTabs, paths: restoreTabs.paths.map((p, i) => (i === restoreTabs!.active ? coldOpenPath : p)) }
    let lastTabsJson = ''
    const created = createMainWindow({
      startPath: coldOpenPath ?? lastPage.startPath(),
      restoreTabs,
      deskState: () => desk.current(),
      saveTabs: (t) => {
        const json = JSON.stringify(t)
        if (json === lastTabsJson) return
        lastTabsJson = json
        try {
          nodeStoreFs.writeFile(`${tabsFile}.tmp`, json)
          nodeStoreFs.rename(`${tabsFile}.tmp`, tabsFile)
        } catch {
          /* a failed write keeps the old tabs; never an error in the main process */
        }
      },
      stayHidden: () => (residency ? residency.isHidden() : startHidden),
      onShortcutsList: () => openShortcutsWindow(mainWin?.win),
      // The main window reopens where the member left it (its own store; pop-outs keep desk-layout.json).
      placement: createElectronPlacement({ file: 'main-window.json', isName: (n) => n === MAIN_WINDOW_NAME }),
      showEarly: !proofAb.includes('late-show'),
      bounds: proofBounds,
      onPhase: (p) => launchTiming.mark(p),
    })
    // Every full page load of the website in a launch's first minute, with its path and status: a launch
    // that loads the site twice (a reload, a redirect) shows up here, in ms from process start.
    mainWin = created
    let launchNavs = 0
    created.onTab(({ site }) => {
      // The last page is the page of the tab on screen.
      for (const ev of ['did-navigate', 'did-navigate-in-page'] as const) {
        site.on(ev as 'did-navigate', (_e: unknown, url: string) => {
          if (created.site === site) lastPage.note(url)
        })
      }
      site.on('did-navigate', (_e, url, code) => {
        if (launchNavs >= 5 || performance.now() > 60_000 || !url.startsWith(ORIGIN)) return
        launchNavs++
        log.record('launch-navigation', { n: launchNavs, path: new URL(url).pathname, code, ms: Math.round(performance.now()) })
      })
    })
    const win = created.win
    barContentsId = created.bar.id
    badgeTarget = win
    drawBadge()
    // Bring the desk forward (from the tray, or minimized) and open `path` in the tab on screen.
    openInApp = (path) => {
      if (residency) residency.open()
      else focusExistingWindow(win)
      if (!path) return
      const site = created.site
      if (site && !site.isDestroyed()) site.send(CHANNELS.openPath, path)
    }
    // The global shortcut (global-hotkey.ts): off unless the member turned it on; Ctrl+Alt+U from any app brings the
    // desk forward and opens search over the page on screen. Given back to Windows at quit.
    const hotkey = createGlobalHotkey({
      shortcuts: globalShortcut,
      prefs: createHotkeyPrefs(join(app.getPath('userData'), 'global-hotkey.json'), nodeStoreFs),
      onPress: () => openInApp?.(searchPathHere(created.site?.getURL(), ORIGIN)),
      onTaken: () => void dialog.showMessageBox({ type: 'info', message: `${GLOBAL_HOTKEY_LABEL} is already used by another app`, detail: 'UCT left it alone. Close the other app (or change its shortcut), then turn this on again.' }),
      record: (e, f) => log.record(e, f),
    })
    hotkey.start()
    app.once('will-quit', () => hotkey.release())
    const setHotkey = (on: boolean): void => {
      hotkey.set(on)
      setAppMenu()
    }
    let resetting = false
    main = win
    const quitApp = () => {
      residency?.quitRequested()
      quit.requestQuit('quit')
    }
    if (trayOn) {
    // Only the windows this hide made invisible come back, in the state they had: a board the member
    // had minimized stays minimized.
    let hiddenByUs: { w: BrowserWindow; minimized: boolean }[] = []
    residency = createResidency({
      clock,
      now: () => Date.now(),
      hideAll: () => {
        hiddenByUs = BrowserWindow.getAllWindows()
          .filter((w) => !w.isDestroyed() && w.isVisible())
          .map((w) => ({ w, minimized: w.isMinimized() }))
        hiddenByUs.forEach(({ w }) => w.hide())
      },
      showAll: () => {
        for (const { w, minimized } of hiddenByUs) {
          if (w.isDestroyed() || w === win) continue
          if (minimized) w.minimize()
          else w.showInactive()
        }
        hiddenByUs = []
        focusExistingWindow(win)
      },
      // A downloaded update the feed still offers (app-update.ts), on an installed build with updates on.
      hasPendingUpdate: () => updatesOn && updateHub.get() !== null,
      // The site's own stakes surface during the quit itself: the quit handshake docks the desk (onBeforeQuit), and a
      // page with unsaved text refuses to unload, which cancels this install (no prompt at night: see autoInstalling).
      // The microphone or a playing alert cannot be live on a desk hidden for 10 minutes outside the extended session.
      isBusy: () => false,
      installUpdate: () => {
        if (!updateHub.requestRestart()) return
        log.record('update-install-while-hidden')
        autoInstalling = true
        leaveHiddenMarker(markerFs, hiddenMarker, Date.now())
        residency?.quitRequested()
        quit.requestQuit('quit')
      },
    })
    const openDesk = () => residency?.open()
    tray = new Tray(nativeImage.createFromPath(join(__dirname, '..', 'icon.png')).resize({ width: 16, height: 16 }))
    tray.setToolTip(badgeDescription(badgeCount) ? `UCT Intelligence: ${badgeDescription(badgeCount)}` : 'UCT Intelligence')
    const buildTrayMenu = () =>
      Menu.buildFromTemplate([
        { label: 'Open UCT Intelligence', click: openDesk },
        { type: 'separator' },
        {
          label: 'Start with Windows',
          type: 'checkbox',
          checked: app.getLoginItemSettings({ args: [HIDDEN_FLAG] }).openAtLogin,
          click: (item) => {
            app.setLoginItemSettings({ openAtLogin: item.checked, args: [HIDDEN_FLAG] })
            log.record('login-item', { on: item.checked })
          },
        },
        crashReportsItem({ checked: crashPrefs.allows(), set: (on) => (setCrashReports(on), setAppMenu()) }),
        globalHotkeyItem({ checked: hotkey.active(), set: setHotkey }),
        { label: 'Keyboard shortcuts', click: () => openShortcutsWindow(win) },
        { type: 'separator' },
        { label: 'Quit', click: quitApp },
      ])
    tray.setContextMenu(buildTrayMenu())
    tray.on('click', openDesk)
    tray.on('right-click', () => tray?.setContextMenu(buildTrayMenu()))
    if (startHidden) {
      residency.startHidden()
      log.record('started-in-tray')
    }
    } // trayOn
    if (openWhenReady) focusExistingWindow(win)
    // The desk exists: run the toast clicks that came first (the one that started this process, usually). Started by a
    // click that never arrives: the member still clicked something of ours, so a hidden desk opens.
    toasts.ready()
    if (toastLaunch) {
      log.record('launch-by-toast')
      toasts.expectFirst(ACTIVATION_WAIT_MS, () => {
        if (!residency || residency.isHidden()) openInApp?.(null)
      })
    }
    // The first time the window closes to the tray, say so once: the app is still running and alerts still come.
    function trayHintOnce(): void {
      const file = join(app.getPath('userData'), 'tray-hint.json')
      try {
        nodeStoreFs.readFile(file)
        return
      } catch { /* not shown yet */ }
      try { nodeStoreFs.writeFile(file, JSON.stringify({ at: Date.now() })) } catch { /* shown again next time: harmless */ }
      showToast({
        title: 'UCT Intelligence is still running',
        body: 'Your alerts keep coming while the window is closed. To quit, right-click the UCT icon in the taskbar tray.',
        buttons: [],
        target: { path: null, actions: null },
      }, () => residency?.open())
    }

    win.on('close', (event) => {
      if (!quit.allowClose() && residency?.onClose() === 'hide') {
        event.preventDefault()
        log.record('hidden-to-tray')
        trayHintOnce()
        return
      }
      if (!quit.allowClose()) {
        event.preventDefault()
        quit.requestQuit('quit')
        return
      }
      // The site is a child view that closing the window does not unload: close it first.
      if (!created.closer.isDone()) {
        event.preventDefault()
        created.closer.begin()
      }
    })
    // A page-level beforeunload guard (unsaved text) can cancel a quit and would repeat on every X.
    created.onTab(({ site }) => site.on('will-prevent-unload', (event) => {
      if (created.isClosingTab(site)) return // a tab's own X: main-window.ts asks about that tab alone
      created.closer.promptShown()
      const leave = quit.handleUnloadPrevented(() => {
        // an install residency started at night never asks: unsaved text means not now (handled below)
        if (autoInstalling) return false
        // A modal parented to a hidden window may never surface, and this one blocks the main
        // process: bring the desk back first so the member can see the question.
        if (!win.isDestroyed() && !win.isVisible()) {
          if (residency) residency.open()
          else win.show()
        }
        return (
          dialog.showMessageBoxSync(win, {
            type: 'question',
            message: 'You have unsaved text. Leave anyway?',
            buttons: ['Leave', 'Stay'],
            defaultId: 1,
            cancelId: 1,
          }) === 0
        )
      })
      if (leave || resetting) event.preventDefault() // preventDefault lets the unload go ahead
      else {
        if (autoInstalling) {
          // the install residency started found unsaved text: stay resident, try again on a later run
          autoInstalling = false
          updateHub.cancelRestart()
          try { rmSync(hiddenMarker, { force: true }) } catch { /* it ages out */ }
          log.record('update-install-deferred-unsaved')
        }
        created.closer.reset() // Stay: a later X must work again
        residency?.quitCancelled() // ...and hide to the tray again, not quit
      }
    }))
    win.on('session-end', () => {
      // Never install an update while Windows is shutting down or restarting (os-restart.ts).
      updateHub.sessionEnding()
      updates?.hold()
      residency?.quitRequested()
      log.endSession('session-end')
      quit.requestQuit('session-end')
    })
    let launchReported = false
    created.onTab(({ site }) => {
      site.on('unresponsive', () => {
        log.record('site-unresponsive')
        telemetry?.report('site_unresponsive')
      })
      site.on('responsive', () => log.record('site-responsive'))
      site.on('did-fail-load', (_e, code, description, url, isMainFrame) => {
        if (isMainFrame && code !== -3) {
          log.record('load-failed', { code, description, url }) // -3 is ERR_ABORTED
          telemetry?.report('load_failed', netCode(code))
        }
      })
      // One launch_ok per run, on the first successful main-frame load of any tab: the site's own origin
      // with an HTTP status under 400 (the offline/error page loads into the same view and must not
      // count). A failed send stays queued on disk and is retried every 15 minutes and on the next launch.
      let lastStatus = 0
      site.on('did-navigate', (_e, _url, httpResponseCode) => {
        lastStatus = httpResponseCode
      })
      site.on('did-finish-load', () => {
        if (launchReported || site.isDestroyed()) return
        if (!site.getURL().startsWith(ORIGIN) || lastStatus <= 0 || lastStatus >= 400) return
        launchReported = true
        telemetry?.report('launch_ok')
      })
    })
    if (telemetry) {
      const retry = setInterval(() => void telemetry.flush(), 15 * 60_000)
      app.once('will-quit', () => clearInterval(retry))
    }

    const ses = session.fromPartition(PARTITION)
    // Rebuilt when "Send crash reports" changes in the tray menu, so the two checkboxes agree.
    function setAppMenu(): void {
    Menu.setApplicationMenu(
      Menu.buildFromTemplate(
        buildMenuTemplate({
          onQuit: quitApp,
          onShortcuts: () => openShortcutsWindow(win),
          crashReports: { checked: crashPrefs.allows(), set: setCrashReports },
          globalHotkey: { checked: hotkey.active(), set: setHotkey },
          onAbout: () => void dialog.showMessageBox(win, { type: 'info', message: 'UCT Intelligence', detail: `Version ${app.getVersion()}` }),
          onCopyDiagnostics: () => {
            void Promise.all([ses.getCacheSize(), lakeMirror ? lakeMirror.summary().catch(() => null) : Promise.resolve(null)]).then(([cacheBytes, lake]) => {
              clipboard.writeText(
                buildDiagnostics({
                  appVersion: app.getVersion(),
                  versions: { electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node },
                  platform: `${process.platform} ${process.arch}`,
                  metrics: app.getAppMetrics().map((m) => ({
                    type: m.type,
                    pid: m.pid,
                    memoryKb: m.memory.workingSetSize,
                    cpuPercent: Math.round(m.cpu.percentCPUUsage * 10) / 10,
                  })),
                  cacheBytes,
                  lake,
                  events: log.tail(40),
                }),
              )
            })
          },
          onResetAppData: () => {
            void dialog
              .showMessageBox(win, {
                type: 'warning',
                message: 'Reset app data?',
                detail: 'Clears this app’s saved settings and caches. Your account on the website is not affected.',
                buttons: ['Cancel', 'Reset'],
                defaultId: 0,
                cancelId: 0,
                checkboxLabel: 'Also sign me out (clear cookies)',
              })
              .then(async ({ response, checkboxChecked }) => {
                if (response !== 1) return
                resetting = true
                try {
                  await performReset(
                    {
                      destroyChildren: () => {
                        BrowserWindow.getAllWindows().filter((w) => w !== win).forEach((w) => w.destroy())
                        created.closeOtherTabs()
                      },
                      showShell: () => created.showError('reset'),
                      clearStorage: async (cookies) => {
                        await ses.clearStorageData({ storages: resetStorages(cookies) })
                        await ses.clearCache()
                        // the history lake copy (DT1) is app data too: removed whether or not this build runs the mirror
                        await (lakeMirror ? lakeMirror.reset() : clearLakeDir(join(app.getPath('userData'), 'lake')))
                        consent.clear() // a denied microphone is asked about again
                        if (cookies) setRecentSymbols([]) // signed out: the Jump List forgets the member's tickers
                      },
                      loadSite: () => created.guard.retry(),
                    },
                    checkboxChecked,
                  )
                } finally {
                  resetting = false
                }
              })
          },
        }),
      ),
    )
    }
    setAppMenu()

    // Crash and hang recovery for every tab. Only the first tab's recovery may close the pop-outs (as the
    // single site view always did); a background tab crashing must not take the member's boards down.
    const recoveries: { dispose(): void }[] = []
    let firstRecovery = true
    created.onTab(({ site, showError }) => {
      const mayCloseChildren = firstRecovery
      firstRecovery = false
      const recovery = createRecovery({
        win: { webContents: site, isDestroyed: () => win.isDestroyed() || site.isDestroyed() } as unknown as RecoverableWindow,
        now: () => Date.now(),
        dialog: { showMessageBox: (o) => dialog.showMessageBox(win, o) },
        clock,
        getChildren: () => (mayCloseChildren ? BrowserWindow.getAllWindows().filter((w) => w !== win) : []),
        showError: (k) => void showError(k),
      })
      recoveries.push(recovery)
      site.once('destroyed', () => recovery.dispose())
      followSiteTheme(site)
    })
    win.once('closed', () => {
      for (const r of recoveries) r.dispose()
      residency?.dispose()
    })
  })
}

// Windows started this process for a toast click while UCT was already running (it does when the running app has not
// registered the toast activator yet): take the click, leave it for the running app, quit. Never shows anything.
// Defined down here so nothing above the engine flags (applied before ready) waits for ready.
function handOffToastAndQuit(): void {
  void app.whenReady().then(() => {
    const giveUp = setTimeout(() => app.quit(), HANDOFF_WAIT_MS)
    Notification.handleActivation((details) => {
      clearTimeout(giveUp)
      leaveHandoff(markerFsOf(), join(app.getPath('userData'), TOAST_HANDOFF_FILE), details, Date.now())
      app.quit()
    })
    Notification.isSupported() // starts Electron's notification presenter, which registers the activator Windows waits on
  })
}
