// (Window occlusion is off: a test window behind others is not painted, and unpainted views take no clicks.)
// The tab's right-click menu in the built app: the real menu opens, a tab is renamed by typing, Escape cancels, the
// name survives a restart, and duplicate / close others / use original name do what they say.
//   npm run build && node scripts/proofs/tab-menu-proof.mjs [picture-path-prefix]
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { connect, sleep } from './launch.mjs'

const PORT = 9475
const shot = process.argv[2] || ''
const profile = mkdtempSync(join(tmpdir(), 'uct-menu-'))
let bad = 0, child, bar, menu
const say = (ok, m) => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'MISS'} ${m}`) }
const ev = async (expression) => (await bar.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value
const labels = () => ev('[...document.querySelectorAll("#tabs .label")].map((x) => x.value ?? x.textContent).join(", ")')
const stop = async () => { try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }) } catch { /* gone */ } await sleep(3000) }
async function start() {
  child = spawn(resolve('node_modules/electron/dist/electron.exe'), ['.', '--disable-features=CalculateNativeWinOcclusion', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`], { stdio: 'ignore' })
  bar = null
  for (let i = 0; i < 80 && !bar; i++) {
    const hit = (await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json(), () => [])).find((t) => t.url.includes('/bar.html'))
    if (hit) bar = await connect(hit.webSocketDebuggerUrl)
    else await sleep(250)
  }
  await sleep(7000)
  menu = await connect((await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json())).find((t) => t.url.includes('/menu.html')).webSocketDebuggerUrl)
}
const onMenu = async (expression) => (await menu.send('Runtime.evaluate', { expression, returnByValue: true })).result.value
const click = (x, y, ...more) => execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'scripts/proofs/post-click.ps1', '-AppPid', String(child.pid), '-X', String(x), '-Y', String(y), ...more], { encoding: 'utf8' })
const isOpen = () => onMenu('!document.getElementById("menu").hidden')
async function openOn(i) {
  const [x, y] = await ev(`(() => { const r = document.querySelectorAll('#tabs .tab')[${i}].getBoundingClientRect(); return [Math.round((r.left + 24) * devicePixelRatio), Math.round((r.top + r.height / 2) * devicePixelRatio)] })()`)
  click(x, y, '-Right')
  return onMenu('[...document.querySelectorAll("#menu > *")].map((r) => r.tagName === "HR" ? "-" : r.textContent + (r.ariaDisabled ? " (off)" : "")).join(" | ") + (document.getElementById("menu").hidden ? " HIDDEN" : "")')
}
/** Right-click tab i, then a real click on the row. */
async function menuOn(i, pick, picture) {
  const items = await openOn(i)
  const at = await onMenu(`(() => { const r = [...document.querySelectorAll('.row')].find((r) => r.querySelector('span').textContent === ${JSON.stringify(pick)}).getBoundingClientRect(); return [Math.round((r.left + 60) * devicePixelRatio), Math.round((r.top + 36 + r.height / 2) * devicePixelRatio)] })()`)
  if (picture) click(...at, '-Move', '-Shot', picture)
  click(...at)
  await sleep(400)
  return items
}
// No key-up: DevTools would give the bar the keyboard back for it, while a real one goes to the page by then.
const key = async (k, code, text) => { for (const type of ['keyDown']) await bar.send('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: code, ...(type === 'keyDown' && text ? { text } : {}) }) }
const typing = () => ev('JSON.stringify({ field: document.activeElement.tagName, focused: document.hasFocus(), selected: getSelection().toString() || (document.activeElement.value ?? "").slice(document.activeElement.selectionStart, document.activeElement.selectionEnd) })')
try {
  await start()
  await ev('window.uctBar.newTab()')
  await sleep(1200)
  console.log('     ' + (await menuOn(1, 'Rename tab', shot && `${shot}-menu.png`)))
  const t = await typing()
  say(/"field":"INPUT","focused":true,"selected":"New tab"/.test(t), `Rename opens a field with the name selected: ${t}`)
  if (shot) { const { writeFileSync } = await import('node:fs'); writeFileSync(`${shot}-field.png`, Buffer.from((await bar.send('Page.captureScreenshot', { format: 'png' })).data, 'base64')) }
  await bar.send('Input.insertText', { text: 'My watchlist' })
  await key('Enter', 13, '\r')
  await sleep(500)
  say((await labels()).endsWith(', My watchlist'), `typed and Enter: [${await labels()}]`)
  say((await ev('document.hasFocus()')) === false, 'the keyboard is back on the page')
  await menuOn(1, 'Rename tab')
  await bar.send('Input.insertText', { text: 'oops' })
  await key('Escape', 27)
  await sleep(500)
  say((await labels()).endsWith(', My watchlist'), `Escape keeps the old name: [${await labels()}]`)
  await openOn(0)
  const press = async (k, code) => { for (const type of ['keyDown', 'keyUp']) await menu.send('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: code }) }
  await press('ArrowDown', 40); await press('ArrowDown', 40)
  say((await onMenu('document.activeElement.dataset.action')) === 'duplicate', 'the arrow keys walk the rows')
  await press('Escape', 27)
  await sleep(200)
  say(!(await isOpen()), 'Escape closes the menu')
  await openOn(0)
  const was = await isOpen()
  click(900, 500)
  say(was && !(await isOpen()), 'a click on the page closes it')
  await openOn(0)
  const dpr = await ev('devicePixelRatio')
  click(...(await ev("(() => { const r = document.querySelectorAll('#tabs .tab')[1].getBoundingClientRect(); return [r.left + 30, r.top + 15] })()")).map((v) => Math.round(v * dpr)))
  say(!(await isOpen()) && (await ev("document.querySelectorAll('#tabs .tab')[1].classList.contains('on')")), 'a click on another tab closes it and goes to that tab')
  await openOn(0)
  await openOn(1)
  say(await isOpen(), 'a right-click on another tab moves it there')
  await press('Escape', 27)
  await ev('window.uctBar.newTab()')
  await sleep(1200)
  say((await labels()).endsWith('My watchlist, New tab'), `the name stays as other tabs open: [${await labels()}]`)
  console.log('     ' + readFileSync(join(profile, 'tabs.json'), 'utf8'))
  await stop()
  await start()
  say((await labels()).includes('My watchlist'), `after a restart: [${await labels()}]`)
  await menuOn(0, 'Close tabs to the right')
  await sleep(1500)
  say((await labels()).split(', ').length === 1, `Close tabs to the right: [${await labels()}]`)
  await ev('window.uctBar.newTab()')
  await sleep(1200)
  await menuOn(1, 'Rename tab')
  await bar.send('Input.insertText', { text: 'My watchlist' })
  await key('Enter', 13, '\r')
  await ev('window.uctBar.newTab()')
  await sleep(1200)
  await menuOn(1, 'Duplicate tab')
  const four = (await labels()).split(', ')
  say(four.length === 4 && four[1] === 'My watchlist', `Duplicate tab opens beside it: [${four}]`)
  await menuOn(1, 'Close other tabs')
  await sleep(1500)
  say((await labels()) === 'My watchlist', `Close other tabs: [${await labels()}]`)
  const m = await menuOn(0, 'Use original name')
  say(!(await labels()).includes('My watchlist') && /Close tabCtrl\+W \(off\)/.test(m), `Use original name: [${await labels()}]  ${m}`)
} finally { await stop() }
console.log(bad ? `FAIL: ${bad}` : 'PASS')
process.exit(bad ? 1 : 0)
