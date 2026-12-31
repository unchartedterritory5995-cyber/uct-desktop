const back = document.getElementById('back')
const forward = document.getElementById('forward')
const strip = document.getElementById('tabs')
const add = document.getElementById('add')
const SVG = 'http://www.w3.org/2000/svg'

// Icon shapes by NAME. The app sends only a name from its fixed list; anything else draws the plain page.
// The website rail's own icons (app/src/components/ui/UIcon.jsx, 24 px grid), drawn the same way, so each tab
// wears its section's rail icon. Each is a list of [tag, attributes]; built with createElementNS, never markup.
const P = (d, extra) => ['path', Object.assign({ d }, extra || {})]
const ICONS = {
  charts: [P('M3.5 20.5h17M5 15l4-4 3.5 2.5L20 6M16 6h4v4')],
  breadth: [P('M5 13.5v5.5M10 9.5v9.5M15 6v13M20 11v8', { 'stroke-width': '2.1' })],
  terminal: [['rect', { x: '3.5', y: '5', width: '17', height: '15.5', rx: '2.2' }], P('M3.5 9.5h17M8 3.5v3M16 3.5v3')],
  wire: [P('M4 5.5h11v13.5H5.2A1.2 1.2 0 0 1 4 17.8z'), P('M15 8.5h3.8a1.2 1.2 0 0 1 1.2 1.2v8.1a1.2 1.2 0 0 1-1.2 1.2'), P('M7 9h5M7 12h5M7 15h3')],
  sparkle: [P('M12 3l1.9 5.6L19 10l-5.1 1.5L12 17l-1.9-5.5L5 10l5.1-1.4z')],
  star: [P('M12 3.6l2.5 5.2 5.7.8-4.1 4 1 5.7-5.1-2.7-5.1 2.7 1-5.7-4.1-4 5.7-.8z')],
  screener: [P('M3.5 5h17l-6.5 7.5V19l-4 2v-8.5z')],
  flow: [P('M12 3.2l8.2 4.6-8.2 4.6-8.2-4.6z'), P('M3.8 12.2l8.2 4.6 8.2-4.6'), P('M3.8 16.6l8.2 4.6 8.2-4.6')],
  flag: [P('M5.5 21V3.8M5.5 3.8h10.5l-2 4 2 4H5.5')],
  bolt: [P('M13 2.5L5 13h5.2l-1.2 8.5L19 10.5h-5.3z')],
  clock: [['circle', { cx: '12', cy: '12', r: '8.5' }], P('M12 7.2V12l3.2 2')],
  book: [P('M12 6.6C10.4 5 7 4.6 4 5.1v13.2c3-.5 6.4-.1 8 1.5 1.6-1.6 5-2 8-1.5V5.1c-3-.5-6.4-.1-8 1.5z'), P('M12 6.6v13.7')],
  formulas: [['rect', { x: '4.5', y: '8', width: '5', height: '8', rx: '1' }], P('M7 4.5V8M7 16v3.5'), ['rect', { x: '14.5', y: '9.5', width: '5', height: '5.5', rx: '1' }], P('M17 6v3.5M17 15v3')],
  desk: [['rect', { x: '3', y: '4', width: '18', height: '12', rx: '1.8' }], P('M7 9.5h6M7 12h4'), P('M8 20h8M12 16v4')],
  journal: [['rect', { x: '5', y: '3.5', width: '14', height: '17', rx: '2.2' }], P('M9 3.5v17M12 8.5h4M12 11.5h4')],
  shield: [P('M12 3l7 2.8v5.4c0 4.4-3 7.8-7 9.3-4-1.5-7-4.9-7-9.3V5.8z'), P('M9 11.6l2.1 2.1 3.7-3.9')],
  community: [['circle', { cx: '9', cy: '8.5', r: '3' }], P('M3.5 19c.6-3.2 2.9-5 5.5-5s4.9 1.8 5.5 5'), ['circle', { cx: '16.5', cy: '9.5', r: '2.4' }], P('M15.2 14.3c2.6.2 4.6 1.8 5.2 4.7')],
  chat: [P('M21 11.4a7.6 7.6 0 0 1-11 6.8L4.5 19.8l1.6-4.9A7.6 7.6 0 1 1 21 11.4z')],
  settings: [['circle', { cx: '12', cy: '12', r: '3.1' }], P('M12 2.5v2.6M12 18.9v2.6M21.5 12h-2.6M5.1 12H2.5M18.7 5.3l-1.8 1.8M7.1 16.9l-1.8 1.8M18.7 18.7l-1.8-1.8M7.1 7.1L5.3 5.3')],
  new: [P('M12 5v14M5 12h14')],
  page: [P('M6 3h8l4 4v14H6z'), P('M14 3v4h4')],
}
ICONS.news = ICONS.wire

/** One rail icon at `size` px: the rail's 24 px drawing, its stroke a touch heavier at this small size. */
function iconOf(name, size) {
  const svg = document.createElementNS(SVG, 'svg')
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '1.9')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  for (const [tag, attrs] of Object.hasOwn(ICONS, name) ? ICONS[name] : ICONS.page) {
    const el = document.createElementNS(SVG, tag)
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
    svg.appendChild(el)
  }
  return svg
}

function svgOf(width, viewBox, d, extra) {
  const svg = document.createElementNS(SVG, 'svg')
  svg.setAttribute('width', String(width))
  svg.setAttribute('height', String(width))
  svg.setAttribute('viewBox', viewBox)
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS(SVG, 'path')
  path.setAttribute('d', d)
  path.setAttribute('stroke', 'currentColor')
  path.setAttribute('fill', 'none')
  for (const [k, v] of Object.entries(extra)) path.setAttribute(k, v)
  svg.appendChild(path)
  return svg
}

function tabElement(t, only) {
  const el = document.createElement('div')
  el.className = `tab${t.active ? ' on' : ''}${only ? ' only' : ''}`
  el.setAttribute('role', 'tab')
  el.setAttribute('aria-selected', t.active ? 'true' : 'false')
  el.tabIndex = 0
  el.title = t.label
  el.dataset.id = String(t.id)
  el.style.setProperty('-webkit-app-region', 'no-drag')
  const ic = iconOf(t.icon, 15)
  ic.setAttribute('class', 'ic')
  el.appendChild(ic)
  const label = document.createElement('span')
  label.className = 'label'
  label.textContent = t.label
  el.appendChild(label)
  const x = document.createElement('button')
  x.type = 'button'
  x.className = 'x'
  x.setAttribute('aria-label', `Close ${t.label}`)
  x.title = 'Close tab (Ctrl+W)'
  x.appendChild(svgOf(8, '0 0 10 10', 'M1 1 L9 9 M9 1 L1 9', { 'stroke-width': '1.4' }))
  x.addEventListener('click', (e) => {
    e.stopPropagation()
    if (window.uctBar) window.uctBar.closeTab(t.id)
  })
  el.appendChild(x)
  // Selected on press, as in a browser; the close button is its own control. A press that moves sideways drags it.
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || x.contains(e.target) || e.target.tagName === 'INPUT') return
    if (window.uctBar) window.uctBar.selectTab(t.id)
    // Lit at once: the app's own state for this press waits until the press ends (a held tab is never rebuilt).
    for (const other of strip.children) {
      other.classList.toggle('on', other === el)
      other.setAttribute('aria-selected', other === el ? 'true' : 'false')
    }
    startDrag(el, t.id, e)
  })
  el.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target === el && window.uctBar) window.uctBar.selectTab(t.id)
  })
  // Right-click: the app shows the tab's menu (rename, duplicate, close ...). Never over a name being typed.
  el.addEventListener('contextmenu', (e) => {
    e.preventDefault()
    if (e.target.tagName !== 'INPUT' && window.uctBar) window.uctBar.tabMenu(t.id, e.clientX)
  })
  // Middle-click closes, as in a browser.
  el.addEventListener('auxclick', (e) => {
    if (e.button === 1 && !only && window.uctBar) window.uctBar.closeTab(t.id)
  })
  return el
}

// ---- dragging a tab to a new place (owner 12-14), as in Chrome ----
// The tab follows the pointer along the strip (never past its ends); the others slide aside by its width to
// show where it will land. On release the strip is put in its new order at once and the app is told the new
// place (moveTab); the app's next state has the same order, so nothing jumps. A state that arrives while a tab
// is held waits until it is dropped, so the held tab is never rebuilt under the pointer.
const DRAG_SLOP = 5
let drag = null
let heldState = null

function startDrag(el, id, e) {
  const tabsNow = [...strip.children]
  if (tabsNow.length < 2) return
  drag = { el, id, pointerId: e.pointerId, x0: e.clientX, from: tabsNow.indexOf(el), to: tabsNow.indexOf(el), on: false }
  try {
    el.setPointerCapture(e.pointerId)
  } catch {
    /* the pointer is already gone */
  }
}

function dragTo(clientX) {
  const d = drag
  const tabsNow = [...strip.children]
  // Layout positions (offsetLeft/offsetWidth ignore the transforms a drag sets).
  const lefts = tabsNow.map((x) => x.offsetLeft)
  const me = tabsNow.indexOf(d.el)
  const w = d.el.offsetWidth
  const gap = Math.max(0, lefts[1] - (lefts[0] + tabsNow[0].offsetWidth))
  const minDx = lefts[0] - lefts[me]
  const lastI = tabsNow.length - 1
  const maxDx = lefts[lastI] + tabsNow[lastI].offsetWidth - (lefts[me] + w)
  const dx = Math.max(minDx, Math.min(maxDx, clientX - d.x0))
  d.el.style.transform = `translateX(${dx}px)`
  // Its leading edge decides the place, as in Chrome: past half of a neighbor, that neighbor slides over. (Its own
  // center did: a wide tab could then never pass a narrower one at either end of the strip.)
  const left = lefts[me] + dx
  let to = 0
  tabsNow.forEach((x, i) => {
    if (i === me) return
    if (lefts[i] + x.offsetWidth / 2 < (i < me ? left : left + w)) to++
  })
  d.to = to
  tabsNow.forEach((x, i) => {
    if (i === me) return
    let shift = 0
    if (me < to && i > me && i <= to) shift = -(w + gap)
    else if (me > to && i >= to && i < me) shift = w + gap
    x.style.transform = shift ? `translateX(${shift}px)` : ''
  })
}

function endDrag(commit) {
  const d = drag
  drag = null
  if (!d) return
  strip.classList.remove('dragging')
  d.el.classList.remove('lifted')
  for (const x of strip.children) x.style.transform = ''
  if (commit && d.on && d.to !== d.from) {
    // Put the strip in its new order now; the app confirms with its next state.
    const others = [...strip.children].filter((x) => x !== d.el)
    strip.insertBefore(d.el, others[d.to] ?? null)
    if (window.uctBar) window.uctBar.moveTab(d.id, d.to)
  }
  if (heldState) {
    const s = heldState
    heldState = null
    window.__uctBar(s)
  }
}

// Double-click renames (owner 12-17). The browser's own click count, not 'dblclick': the first press can rebuild the
// strip, and then the two clicks land on different elements. Both presses must be on the same tab's body, so closing
// tabs quickly with the X never starts a rename.
let presses = [null, null]
strip.addEventListener('pointerdown', (e) => {
  const el = e.button === 0 && !e.target.closest('.x, input') ? e.target.closest('.tab') : null
  presses = [presses[1], el && el.dataset.id]
}, true)
strip.addEventListener('mouseup', (e) => {
  if (e.button !== 0 || e.detail !== 2 || !presses[1] || presses[0] !== presses[1]) return
  const id = Number(presses[1]) // the pressed tab: this release may no longer be over an element of the strip
  presses = [null, null]
  if (window.uctBar) window.uctBar.renameStart(id)
})

strip.addEventListener('pointermove', (e) => {
  const d = drag
  if (!d || e.pointerId !== d.pointerId) return
  if (!d.on) {
    if (Math.abs(e.clientX - d.x0) < DRAG_SLOP) return
    d.on = true
    presses = [null, null] // a drag, not a click
    strip.classList.add('dragging')
    d.el.classList.add('lifted')
  }
  dragTo(e.clientX)
})
strip.addEventListener('pointerup', (e) => {
  if (drag && e.pointerId === drag.pointerId) endDrag(true)
})
strip.addEventListener('pointercancel', () => endDrag(false))
strip.addEventListener('lostpointercapture', () => {
  if (drag) endDrag(true)
})
// Escape while dragging puts the tab back where it was.
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && drag) endDrag(false)
})
// ⛔ No 'blur' rule here. Pressing a tab selects it, and the app then moves focus to that tab's page, so this bar
// ALWAYS blurs at the start of a drag: ending the drag on blur meant no tab could ever be dragged (0.1.16, owner
// 12-17). A press that is really taken away ends through pointercancel / lostpointercapture above.

// ---- renaming a tab in place (owner 12-17) ----
// Called by the app after "Rename tab". Enter, or a click anywhere else, keeps the name; Escape puts it back; an empty
// name gives the page's own name back. The strip is not rebuilt while a name is being typed (as with a drag).
let naming = null

window.__uctBarRename = (id) => {
  const el = [...strip.children].find((x) => x.dataset.id === String(id))
  const label = el && el.querySelector('.label')
  if (!label || naming || drag) return
  const input = document.createElement('input')
  input.className = 'label'
  input.type = 'text'
  input.maxLength = 40
  input.spellcheck = false
  input.setAttribute('aria-label', 'Tab name')
  input.value = label.textContent
  naming = { id, was: label.textContent }
  label.replaceWith(input)
  input.addEventListener('keydown', (e) => {
    e.stopPropagation()
    if (e.key !== 'Enter' && e.key !== 'Escape') return
    endNaming(input, e.key === 'Enter')
    // Typing goes back to the page on screen, as after any press on a tab.
    const on = strip.querySelector('.tab.on')
    if (on && window.uctBar) window.uctBar.selectTab(Number(on.dataset.id))
  })
  input.addEventListener('blur', () => endNaming(input, true))
  input.focus()
  input.select()
}

function endNaming(input, keep) {
  const n = naming
  if (!n) return
  naming = null
  const name = input.value.trim()
  const changed = keep && name !== n.was
  // The new name shows at once; the app always answers a rename with a fresh state.
  const label = document.createElement('span')
  label.className = 'label'
  label.textContent = changed && name ? name : n.was
  input.replaceWith(label)
  const s = heldState
  heldState = null
  if (changed && window.uctBar) window.uctBar.renameTab(n.id, name)
  else if (s) window.__uctBar(s)
}

// The rail's edge on a whole screen pixel, where the page's own layout puts it, and its line as many whole screen
// pixels thick as the page draws it (2 when zoomed far in). Again when the window moves to a display with another scale.
let railNow = {}
function snapRail() {
  const dpr = window.devicePixelRatio || 1
  const root = document.documentElement.style
  const width = Number.isFinite(railNow.width) ? railNow.width : 60
  const line = Number.isFinite(railNow.line) ? railNow.line : 1 / dpr
  root.setProperty('--rail-w', Math.round(width * dpr) / dpr + 'px')
  root.setProperty('--hair', Math.max(1, Math.round(line * dpr)) / dpr + 'px')
}
window.addEventListener('resize', snapRail)

// Called by the app with a fixed-shape object (chrome.ts barState). Values are set as style properties and
// text, never as markup.
window.__uctBar = (state) => {
  if (!state || typeof state !== 'object') return
  if (drag || naming) {
    heldState = state
    return
  }
  const root = document.documentElement.style
  root.setProperty('--bg', String(state.bg))
  root.setProperty('--bar', String(state.bar))
  root.setProperty('--fg', String(state.fg))
  root.setProperty('--dim', state.dim ? String(state.dim) : 'transparent')
  if (state.rail) root.setProperty('--rail', String(state.rail))
  else root.removeProperty('--rail')
  railNow = { width: state.railWidth, line: state.lineWidth }
  snapRail()
  if (state.line) root.setProperty('--line', String(state.line))
  else root.removeProperty('--line')
  back.disabled = state.canGoBack !== true
  forward.disabled = state.canGoForward !== true
  const tabs = Array.isArray(state.tabs) ? state.tabs : []
  strip.replaceChildren(...tabs.map((t) => tabElement(t, tabs.length <= 1)))
  add.hidden = state.canAdd !== true
}
back.addEventListener('click', () => {
  if (!back.disabled && window.uctBar) window.uctBar.back()
})
forward.addEventListener('click', () => {
  if (!forward.disabled && window.uctBar) window.uctBar.forward()
})
add.addEventListener('click', () => {
  if (window.uctBar) window.uctBar.newTab()
})
