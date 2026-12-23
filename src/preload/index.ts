import { contextBridge, ipcRenderer } from 'electron'
import { buildBridge, buildShellBridge, installFindKey } from './bridge'
import { CHANNELS } from '../shared/contract'

// The main process passes the app origin as an argument, so this file is the same in every build.
const arg = process.argv.find((a) => a.startsWith('--uct-origin='))
// A path the shell asks this page to open before the site listens (onOpenPath) loads as a plain same-origin page.
const bridge = buildBridge(ipcRenderer, location.origin, arg ? arg.slice('--uct-origin='.length) : '', (path) => location.assign(path))
if (bridge) contextBridge.exposeInMainWorld('uctDesktop', bridge)

// The offline page gets only `retry`; the website never sees it.
const shell = buildShellBridge(ipcRenderer, location.origin)
if (shell) contextBridge.exposeInMainWorld('uctShell', shell)

// Ctrl+F the page left alone opens the app's find bar (Lane D3). Website pages only: never the shell's own pages.
if (bridge) installFindKey(window, () => ipcRenderer.send(CHANNELS.findOpen), (fn) => void setTimeout(fn, 0))
