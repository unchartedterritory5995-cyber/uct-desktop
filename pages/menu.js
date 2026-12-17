// The tab menu's page. The app calls __uctMenu({ x, items }) to open it and gets back one answer: the action picked,
// or '' when it was dismissed. Labels arrive as text and are only ever set as text.
const menu = document.getElementById('menu')
const SVG = 'http://www.w3.org/2000/svg'
// The website's own line icons (UIcon.jsx: edit, copy, refresh, x) and three drawn to match them.
const ICONS = {
  rename: ['M14 4.8l5.2 5.2M4 20l1-4.2L16 4.8a2.1 2.1 0 0 1 3 3L8 19z'],
  original: ['M8.5 5L4 9.5 8.5 14', 'M4 9.5h10.5a5 5 0 0 1 0 10H9'],
  duplicate: ['M10 8h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z', 'M5 15.5V5a1 1 0 0 1 1-1h9.5'],
  reload: ['M4 9a8 8 0 0 1 13.4-3.4L20 8M20 3.5V8h-4.5M20 15a8 8 0 0 1-13.4 3.4L4 16M4 20.5V16h4.5'],
  close: ['M6 6l12 12M18 6L6 18'],
  closeOthers: ['M9.5 6.5h5a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z', 'M3.5 8.5v7M20.5 8.5v7'],
  reopen: ['M4.5 12a7.5 7.5 0 1 0 2.4-5.5L4 9', 'M4 4.5V9h4.5', 'M12 8v4.3l2.8 1.7'],
  closeRight: ['M4 5v14', 'M8 12h12M15.5 7.5L20 12l-4.5 4.5'],
}

function icon(name) {
  const svg = document.createElementNS(SVG, 'svg')
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.7', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(k, v)
  for (const d of ICONS[name] || []) {
    const p = document.createElementNS(SVG, 'path')
    p.setAttribute('d', d)
    svg.append(p)
  }
  return svg
}

const answer = (action) => {
  if (menu.hidden) return
  menu.hidden = true // gone at once, and nothing old to flash the next time it opens
  if (window.uctMenu) window.uctMenu.pick(action)
}

window.__uctMenuHide = () => void (menu.hidden = true)

window.__uctMenu = ({ x, items }) => {
  menu.replaceChildren(
    ...items.map((it) => {
      if (!it) return document.createElement('hr')
      const row = document.createElement('div')
      row.className = 'row'
      row.setAttribute('role', 'menuitem')
      row.dataset.action = it.action
      const label = document.createElement('span')
      label.textContent = it.label
      row.append(icon(it.action), label)
      if (it.key) {
        const key = document.createElement('kbd')
        key.textContent = it.key
        row.append(key)
      }
      if (!it.enabled) row.setAttribute('aria-disabled', 'true')
      else {
        row.tabIndex = -1
        // One highlight for mouse and keyboard, so two rows are never lit.
        row.addEventListener('pointermove', () => document.activeElement !== row && row.focus({ preventScroll: true }))
        row.addEventListener('click', () => answer(it.action))
      }
      return row
    }),
  )
  menu.hidden = false
  // At the pointer, and always whole: near the right edge it opens leftward.
  const w = menu.offsetWidth
  menu.style.left = `${Math.max(6, x + w + 6 > innerWidth ? Math.min(x - w, innerWidth - w - 6) : x)}px`
  menu.focus({ preventScroll: true })
}

menu.addEventListener('pointerleave', () => menu.focus({ preventScroll: true }))
addEventListener('pointerdown', (e) => {
  if (!menu.contains(e.target)) answer('')
})
addEventListener('contextmenu', (e) => e.preventDefault())
addEventListener('keydown', (e) => {
  const rows = [...menu.querySelectorAll('.row[tabindex]')]
  const at = rows.indexOf(document.activeElement)
  const to = { ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1, Home: 0, End: -1 }[e.key]
  if (to !== undefined) rows.at(to % rows.length)?.focus()
  else if (e.key === 'Enter' || e.key === ' ') rows[at]?.click()
  else if (e.key === 'Escape' || e.key === 'Tab') answer('')
  else return
  e.preventDefault()
})
