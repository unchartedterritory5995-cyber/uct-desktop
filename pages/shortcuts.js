// The Keyboard shortcuts window's page (Lane D3). The app hands it the list (src/main/shortcut-list.ts) with
// __uctShortcuts(sections). Everything is set as text. "Ctrl+Shift+T  or  Ctrl+F4" becomes key caps.
const list = document.getElementById('list')

function caps(keys) {
  const out = document.createElement('dt')
  keys.split(/\s{2,}(or|\/|to)\s{2,}|\s+(to)\s+/).filter(Boolean).forEach((part) => {
    if (part === 'or' || part === '/' || part === 'to') {
      const s = document.createElement('span')
      s.className = 'or'
      s.textContent = part
      out.append(s)
      return
    }
    const k = document.createElement('kbd')
    k.textContent = part
    out.append(k)
  })
  return out
}

window.__uctShortcuts = (sections) => {
  list.replaceChildren()
  for (const sec of Array.isArray(sections) ? sections : []) {
    const h = document.createElement('h2')
    h.textContent = String(sec.title || '')
    list.append(h)
    if (sec.note) {
      const p = document.createElement('p')
      p.className = 'note'
      p.textContent = String(sec.note)
      list.append(p)
    }
    const dl = document.createElement('dl')
    for (const r of sec.rows || []) {
      const row = document.createElement('div')
      row.className = 'row'
      const dd = document.createElement('dd')
      dd.textContent = String(r.label || '')
      row.append(caps(String(r.keys || '')), dd)
      dl.append(row)
    }
    list.append(dl)
  }
}
