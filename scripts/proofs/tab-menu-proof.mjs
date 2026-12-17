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
let bad = 0, child, bar
const say = (ok, m) => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'MISS'} ${m}`) }
const ev = async (expression) => (await bar.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value
const labels = () => ev('[...document.querySelectorAll("#tabs .label")].map((x) => x.value ?? x.textContent).join(", ")')
const stop = async () => { try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }) } catch { /* gone */ } await sleep(3000) }
async function start() {
  child = spawn(resolve('node_modules/electron/dist/electron.exe'), ['-r', resolve('scripts/proofs/tab-menu-hook.cjs'), '.', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`], { stdio: 'ignore' })
  bar = null
  for (let i = 0; i < 80 && !bar; i++) {
    const hit = (await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json(), () => [])).find((t) => t.url.includes('/bar.html'))
    if (hit) bar = await connect(hit.webSocketDebuggerUrl)
    else await sleep(250)
  }
  await sleep(6000)
}
async function menuOn(i, pick, picture) {
  const [x, y] = await ev(`(() => { const r = document.querySelectorAll('#tabs .tab')[${i}].getBoundingClientRect(); return [Math.round((r.left + 24) * devicePixelRatio), Math.round((r.top + r.height / 2) * devicePixelRatio)] })()`)
  const out = execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'scripts/proofs/post-right-click.ps1', '-AppPid', String(child.pid), '-X', String(x), '-Y', String(y), ...(picture ? ['-Shot', picture] : [])], { encoding: 'utf8' }).trim()
  await ev("window.__menu = ''; console.log('uct-proof-menu')")
  await sleep(200)
  const items = await ev('window.__menu')
  await ev(`console.log('uct-proof-pick:${pick}')`)
  await sleep(600)
  return `${out}; ${items}`
}
const key = async (k, code, text) => { for (const type of ['keyDown', 'keyUp']) await bar.send('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: code, ...(type === 'keyDown' && text ? { text } : {}) }) }
const typing = () => ev('JSON.stringify({ field: document.activeElement.tagName, focused: document.hasFocus(), selected: getSelection().toString() || (document.activeElement.value ?? "").slice(document.activeElement.selectionStart, document.activeElement.selectionEnd) })')
try {
  await start()
  await ev('window.uctBar.newTab()')
  await sleep(1200)
  console.log('     ' + (await menuOn(1, 'Rename tab', shot && `${shot}-menu`)))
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
  await ev('window.uctBar.newTab()')
  await sleep(1200)
  say((await labels()).endsWith('My watchlist, New tab'), `the name stays as other tabs open: [${await labels()}]`)
  console.log('     ' + readFileSync(join(profile, 'tabs.json'), 'utf8'))
  await stop()
  await start()
  say((await labels()).includes('My watchlist'), `after a restart: [${await labels()}]`)
  await menuOn(1, 'Duplicate tab')
  const four = (await labels()).split(', ')
  say(four.length === 4 && four[1] === 'My watchlist', `Duplicate tab opens beside it: [${four}]`)
  await menuOn(1, 'Close other tabs')
  await sleep(1500)
  say((await labels()) === 'My watchlist', `Close other tabs: [${await labels()}]`)
  const m = await menuOn(0, 'Use original name')
  say(!(await labels()).includes('My watchlist') && /Close tab \(off\)/.test(m), `Use original name: [${await labels()}]  ${m}`)
} finally { await stop() }
console.log(bad ? `FAIL: ${bad}` : 'PASS')
process.exit(bad ? 1 : 0)
