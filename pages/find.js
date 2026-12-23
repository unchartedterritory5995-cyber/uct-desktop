// The find bar's page (Lane D3). It only sends its text (window.uctFind.query) and Esc (close); the app searches the
// page and sends back the count ("3 of 12" / "No results") with __uctFindLabel. Text is only ever set as text.
const form = document.getElementById('bar')
const input = document.getElementById('text')
const count = document.getElementById('count')
const prev = document.getElementById('prev')
const next = document.getElementById('next')
const find = window.uctFind

const ask = (forward, again) => find && find.query(input.value, forward, again)
const sync = () => {
  prev.disabled = next.disabled = !input.value
}

input.addEventListener('input', () => {
  sync()
  if (!input.value) count.textContent = ''
  ask(true, false)
})
form.addEventListener('submit', (e) => e.preventDefault())
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.preventDefault()
    if (find) find.close()
  } else if (e.key === 'Enter' || e.key === 'F3') {
    e.preventDefault()
    if (input.value) ask(!e.shiftKey, true)
  } else if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'f' || e.key === 'F')) {
    e.preventDefault() // Ctrl+F again: the text, ready to be typed over
    input.focus()
    input.select()
  }
})
prev.addEventListener('click', () => ask(false, true))
next.addEventListener('click', () => ask(true, true))
document.getElementById('close').addEventListener('click', () => find && find.close())

// The app opened the bar (Ctrl+F, F3): the last text comes back selected, and is searched again.
window.__uctFindOpen = () => {
  input.focus()
  input.select()
  sync()
  if (input.value) ask(true, false)
}
window.__uctFindLabel = (label) => {
  count.textContent = typeof label === 'string' ? label : ''
  count.classList.toggle('none', count.textContent === 'No results')
}
sync()
