import { app, BrowserWindow, dialog, shell, type DownloadItem, type Session, type WebContents } from 'electron'
import { join } from 'node:path'
import type { Placement } from '../windows/placement'
import { forceTitle, WINDOW_TITLE } from '../windows/chrome'
import { APP_SHELL_ORIGIN } from '../app-shell'
import { installZoomKeys } from '../windows/zoom'
import { classifyNavigation, classifyNewWindow, tabPlace } from './classify'
import { safeDownloadName } from './downloads'
import { classifyExternalFlow, EXTERNAL_FLOW_NOTICE } from './external-flow'
import { MICROPHONE_DIALOG_DETAIL, MICROPHONE_DIALOG_MESSAGE, type MicrophoneGate } from './microphone'
import { isPermissionAllowed, mediaEligible } from './permissions'

function openExternally(url: string): void {
  void shell.openExternal(url).catch(() => undefined)
}

// Billing and connector sign-ins: tell the member, then open the app's own page in the browser.
function openExternalOrFlow(url: string, appOrigin: string): void {
  const flow = classifyExternalFlow(url, appOrigin)
  if (!flow) return openExternally(url)
  void dialog.showMessageBox({ type: 'info', message: EXTERNAL_FLOW_NOTICE })
  openExternally(flow.openUrl)
}

/** Opens a website page as a tab. False (not from a tab, not a page, no room): it gets a window, as before. */
export type OpenTab = (opener: WebContents, url: string, front: boolean) => boolean

function guardContents(contents: WebContents, appOrigin: string, placement?: Placement, openTab?: OpenTab): void {
  const onNavigate = (event: { preventDefault(): void }, url: string): void => {
    const verdict = classifyNavigation(url, appOrigin)
    if (verdict === 'stay') return
    event.preventDefault()
    if (verdict === 'external-flow') openExternalOrFlow(url, appOrigin)
  }
  contents.on('will-navigate', onNavigate)
  // A redirect inside an embedded frame is that frame's business, not the app leaving the site.
  contents.on('will-redirect', (event, url, _isInPlace, isMainFrame) => {
    if (isMainFrame) onNavigate(event, url)
  })
  contents.on('will-attach-webview', (event) => event.preventDefault())
  contents.on('did-create-window', (child, details) => {
    // Popped windows keep the native bar, but its title is plain, left-aligned and the taskbar's too.
    child.setTitle(WINDOW_TITLE)
    child.on('page-title-updated', (event) => forceTitle(event, child))
    placement?.onCreated(child, details.frameName)
  })

  contents.setWindowOpenHandler(({ url, frameName, features, disposition }) => {
    // The origin, not getURL(): a popped-out portal is about:blank but carries the app's origin.
    const opener = contents.mainFrame.origin
    const verdict = classifyNewWindow(url, appOrigin, opener)
    if (verdict === 'blank-child') {
      // Portal windows: nothing here may override sandbox, and no preload is relied on.
      // Only uct-board-<id> / uct-widget-<id> get saved placement; any other name is unchanged.
      const placed = placement?.openOptions(frameName, features)
      return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, title: WINDOW_TITLE, ...placed } }
    }
    if (verdict === 'app-child') {
      const place = tabPlace(disposition)
      if (place && openTab?.(contents, url, place === 'front')) return { action: 'deny' }
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          autoHideMenuBar: true,
          title: WINDOW_TITLE,
          webPreferences: { backgroundThrottling: false },
        },
      }
    }
    if (verdict === 'external') openExternalOrFlow(url, appOrigin)
    return { action: 'deny' }
  })
}

function guardDownload(item: DownloadItem): void {
  const name = safeDownloadName(item.getFilename())
  if (name) {
    // Windows' own save dialog, so the member sees where it goes and decides about overwriting.
    item.setSaveDialogOptions({ defaultPath: join(app.getPath('downloads'), name) })
    return
  }
  item.cancel()
  void dialog.showMessageBox({ type: 'info', message: 'This file type cannot be saved from the desktop app.' })
}

// Whichever window it is: the main window's site view, a popped board, a real-URL popup.
function isFocused(contents: WebContents): boolean {
  return !!BrowserWindow.fromWebContents(contents)?.isFocused() || contents.isFocused()
}

async function askMicrophone(contents: WebContents): Promise<boolean> {
  const options = {
    type: 'question' as const,
    message: MICROPHONE_DIALOG_MESSAGE,
    detail: MICROPHONE_DIALOG_DETAIL,
    buttons: ['Allow', 'Don\u2019t allow'],
    defaultId: 1,
    cancelId: 1,
  }
  const parent = BrowserWindow.fromWebContents(contents) ?? BrowserWindow.getFocusedWindow()
  const { response } = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options)
  return response === 0
}

export function installPolicy(
  session: Session,
  appOrigin: string,
  isMainWindow: (contents: WebContents) => boolean,
  placement?: Placement,
  isTitleBar: (contents: WebContents) => boolean = () => false,
  microphone?: MicrophoneGate,
  openTab?: OpenTab,
): void {
  session.on('will-download', (_event, item) => guardDownload(item))
  session.setPermissionRequestHandler((contents, permission, callback, details) => {
    if (permission === 'media') {
      const media = 'mediaTypes' in details ? details : undefined
      const eligible = mediaEligible(
        {
          requestingUrl: details.requestingUrl,
          securityOrigin: media?.securityOrigin,
          mediaTypes: media?.mediaTypes,
          isMainFrame: details.isMainFrame,
          windowFocused: isFocused(contents),
        },
        appOrigin,
      )
      if (!eligible || !microphone) return callback(false)
      void microphone.request(appOrigin, () => askMicrophone(contents)).then(callback, () => callback(false))
      return
    }
    callback(isPermissionAllowed({ permission, origin: details.requestingUrl, fromMainWindow: isMainWindow(contents) }, appOrigin))
  })
  session.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => {
    if (permission === 'media') {
      // Synchronous, so it cannot ask: it only reports an answer the member already gave.
      const mediaType = 'mediaType' in details ? details.mediaType : undefined
      return (
        !!contents &&
        !!microphone?.isGranted(appOrigin) &&
        mediaEligible(
          {
            requestingUrl: details.requestingUrl ?? requestingOrigin,
            securityOrigin: details.securityOrigin,
            mediaTypes: mediaType === 'audio' ? ['audio'] : undefined,
            isMainFrame: details.isMainFrame,
            windowFocused: isFocused(contents),
          },
          appOrigin,
        )
      )
    }
    return isPermissionAllowed(
      { permission, origin: details.securityOrigin || requestingOrigin, fromMainWindow: contents ? isMainWindow(contents) : false },
      appOrigin,
    )
  })
  app.on('web-contents-created', (_event, contents) => {
    guardContents(contents, appOrigin, placement, openTab)
    // Zoom is kept per origin, and the New tab and error pages share the title bar's: zooming one enlarged the tabs.
    installZoomKeys(contents, () => !isTitleBar(contents) && !contents.getURL().startsWith(`${APP_SHELL_ORIGIN}/`))
  })
}
