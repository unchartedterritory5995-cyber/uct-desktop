// Loaded with `electron -r` by tab-links-proof.mjs: the keys hook, and the "unsaved text" question answered by the
// proof (globalThis.__leave) instead of by a person. What it asked is kept in a page message, read back by the proof.
require('./zoom-keys-hook.cjs')
const { app, dialog } = require('electron')
const answers = [1, 0] // Keep it, then Close tab
dialog.showMessageBoxSync = (_win, o) => {
  for (const c of require('electron').webContents.getAllWebContents()) if (c.getURL().includes('/bar.html')) void c.executeJavaScript(`(window.__asked ??= []).push(${JSON.stringify(o.message)})`)
  return answers.shift() ?? 1
}
void app
