// Loaded with `electron -r` by tab-menu-proof.mjs. The real native menu opens, at a fixed place in the test window
// instead of at the owner's cursor; a page message "uct-proof-pick:<label>" chooses an item and closes it.
const { app, Menu } = require('electron')
let open = null
const popup = Menu.prototype.popup
Menu.prototype.popup = function (o) {
  open = { menu: this, window: o.window }
  return popup.call(this, { ...o, x: 60, y: 34 })
}
app.on('web-contents-created', (_e, contents) => {
  contents.on('console-message', (e) => {
    const m = /^uct-proof-(pick|menu):?(.*)$/.exec(e.message || '')
    if (!m) return
    if (m[1] === 'menu') {
      const text = open ? open.menu.items.map((i) => (i.type === 'separator' ? '-' : i.label + (i.enabled ? '' : ' (off)'))).join(' | ') : 'none'
      void contents.executeJavaScript(`window.__menu = ${JSON.stringify(text)}`)
      return
    }
    const item = open && open.menu.items.find((i) => i.label === m[2])
    if (item && item.enabled) item.click()
    if (open) open.menu.closePopup(open.window)
    open = null
  })
})
