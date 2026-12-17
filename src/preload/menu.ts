import { contextBridge, ipcRenderer } from 'electron'
import { buildMenuBridge } from './bridge'

// Only the tab menu's page gets this; it can say one thing: what was picked.
const menu = buildMenuBridge(ipcRenderer, location.origin)
if (menu) contextBridge.exposeInMainWorld('uctMenu', menu)
