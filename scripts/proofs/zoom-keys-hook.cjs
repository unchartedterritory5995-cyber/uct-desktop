// Loaded with `electron -r` by rail-line-proof.mjs. DevTools key events never reach 'before-input-event', so a page
// message "uct-proof-key:<key>" is handed to the app's own listeners as Ctrl+<key>
// (a capital letter: Ctrl+Shift+<key>).
const { app } = require('electron')
app.on('web-contents-created', (_e, contents) => {
  contents.on('console-message', (e) => {
    const m = /^uct-proof-key:(.)$/.exec(e.message || '')
    if (m) contents.emit('before-input-event', { preventDefault() {} }, { type: 'keyDown', key: m[1], control: true, alt: false, meta: false, shift: /[A-Z]/.test(m[1]) })
  })
})
