// Each button asks for a page by its key; the app maps the key to a path (tabs.ts NEW_TAB_PAGES).
for (const b of document.querySelectorAll('button[data-page]')) {
  b.addEventListener('click', () => {
    if (window.uctShell && window.uctShell.openPage) window.uctShell.openPage(b.dataset.page)
  })
}
const first = document.querySelector('button[data-page]')
if (first) first.focus()
