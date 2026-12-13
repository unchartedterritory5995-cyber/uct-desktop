const back = document.getElementById('back')
const forward = document.getElementById('forward')
const strip = document.getElementById('tabs')
const add = document.getElementById('add')
const SVG = 'http://www.w3.org/2000/svg'

// Icon shapes by NAME. The app sends only a name from its fixed list; anything else draws the plain page.
const ICONS = {
  charts: 'M2 13 V3 M2 13 H14 M5 10 V7 M8 11 V5 M11 9 V4',
  breadth: 'M2 12 L6 8 L9 10 L14 4 M10 4 H14 V8',
  terminal: 'M2.5 4 H13.5 V13.5 H2.5 Z M2.5 7 H13.5 M5.5 2 V5 M10.5 2 V5',
  wire: 'M3 3 H11 V13 H3 Z M11 6 H13 V12 A1 1 0 0 1 11 13 M5 6 H9 M5 8.5 H9 M5 11 H8',
  news: 'M3 3 H11 V13 H3 Z M11 6 H13 V12 A1 1 0 0 1 11 13 M5 6 H9 M5 8.5 H9 M5 11 H8',
  screener: 'M7 12 A5 5 0 1 1 7 2 A5 5 0 0 1 7 12 Z M10.5 10.5 L14 14',
  flow: 'M2 5 H11 L9 3 M14 11 H5 L7 13',
  book: 'M2 3 Q5 2 8 4 Q11 2 14 3 V13 Q11 12 8 14 Q5 12 2 13 Z M8 4 V14',
  journal: 'M4 2 H12 V14 H4 Z M6 5 H10 M6 8 H10',
  settings: 'M8 10 A2 2 0 1 1 8 6 A2 2 0 0 1 8 10 Z M8 1.5 V3.5 M8 12.5 V14.5 M1.5 8 H3.5 M12.5 8 H14.5 M3.4 3.4 L4.8 4.8 M11.2 11.2 L12.6 12.6 M3.4 12.6 L4.8 11.2 M11.2 4.8 L12.6 3.4',
  new: 'M8 3 V13 M3 8 H13',
  page: 'M4 2 H10 L12 4 V14 H4 Z',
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
  el.style.setProperty('-webkit-app-region', 'no-drag')
  const ic = svgOf(14, '0 0 16 16', Object.hasOwn(ICONS, t.icon) ? ICONS[t.icon] : ICONS.page, { 'stroke-width': '1.4', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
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
  // Selected on press, as in a browser; the close button is its own control.
  el.addEventListener('mousedown', (e) => {
    if (e.button === 0 && !x.contains(e.target) && window.uctBar) window.uctBar.selectTab(t.id)
  })
  el.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target === el && window.uctBar) window.uctBar.selectTab(t.id)
  })
  // Middle-click closes, as in a browser.
  el.addEventListener('auxclick', (e) => {
    if (e.button === 1 && !only && window.uctBar) window.uctBar.closeTab(t.id)
  })
  return el
}

// Called by the app with a fixed-shape object (chrome.ts barState). Values are set as style properties and
// text, never as markup.
window.__uctBar = (state) => {
  if (!state || typeof state !== 'object') return
  const root = document.documentElement.style
  root.setProperty('--bg', String(state.bg))
  root.setProperty('--bar', String(state.bar))
  root.setProperty('--fg', String(state.fg))
  if (state.rail) root.setProperty('--rail', String(state.rail))
  else root.removeProperty('--rail')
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
