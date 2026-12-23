import { contextBridge, ipcRenderer } from 'electron'
import { buildFindBridge } from './bridge'

// Only the find bar's page (app-shell://shell/find.html) gets this: its text, and Esc.
const find = buildFindBridge(ipcRenderer, location.origin)
if (find) contextBridge.exposeInMainWorld('uctFind', find)
