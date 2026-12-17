// Links as tabs, reopening closed tabs and double-click rename, in the built app with real window clicks.
// (Window occlusion is off: a test window behind others is not painted, and unpainted views take no clicks.)
//   npm run build && node scripts/proofs/tab-links-proof.mjs [picture]
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { connect, sleep } from './launch.mjs'

const PORT = 9478
const child = spawn(resolve('node_modules/electron/dist/electron.exe'), ['-r', resolve('scripts/proofs/tab-links-hook.cjs'), '.', '--disable-features=CalculateNativeWinOcclusion', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'uct-links-'))}`, `--remote-debugging-port=${PORT}`], { stdio: 'ignore' })
let bad = 0
const say = (ok, m) => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'MISS'} ${m}`) }
const list = () => fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json())
const page = async (part) => connect((await list()).find((t) => t.url.includes(part)).webSocketDebuggerUrl)
const ev = async (c, expression) => (await c.send('Runtime.evaluate', { expression, returnByValue: true })).result.value
const post = (x, y, ...more) => execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'scripts/proofs/post-click.ps1', '-AppPid', String(child.pid), '-X', String(x), '-Y', String(y), ...more])
const windows = async () => (await list()).filter((t) => t.type === 'page').length
try {
  // Until the first page is really up (a busy computer takes longer), then the menu's page.
  for (let i = 0; i < 80; i++) {
    const l = await list().catch(() => [])
    const up = l.find((t) => t.url.startsWith('https://uctintelligence.com'))
    if (up && l.some((t) => t.url.includes('/menu.html')) && (await ev(await connect(up.webSocketDebuggerUrl), 'document.readyState === "complete" && document.body.innerText.length > 200'))) break
    await sleep(500)
  }
  await sleep(2000)
  const bar = await page('/bar.html'), menu = await page('/menu.html'), site = await page('https://uctintelligence.com')
  const strip = async () => JSON.parse(await ev(bar, 'JSON.stringify([...document.querySelectorAll("#tabs .tab")].map((t) => (t.classList.contains("on") ? "*" : "") + (t.querySelector(".label").value ?? t.querySelector(".label").textContent)))'))
  await ev(site, `window.__put = (href, target) => { document.getElementById('proof')?.remove(); const a = document.createElement('a'); a.id = 'proof'; a.href = href; if (target) a.target = target; a.rel = 'noopener'; a.textContent = 'x'; a.style.cssText = 'position:fixed;left:300px;top:300px;width:60px;height:40px;z-index:2147483647;background:red'; document.body.append(a) }`)
  const link = async (modifiers, button) => { for (const type of ['mousePressed', 'mouseReleased']) await site.send('Input.dispatchMouseEvent', { type, x: 320, y: 320, button, buttons: button === 'middle' ? 4 : 1, clickCount: 1, modifiers }); await sleep(2500) }

  await ev(site, "__put('/terms')")
  await link(2, 'left')
  let s = await strip()
  say(s.length === 2 && s[0].startsWith('*'), `Ctrl+click opens a tab behind: [${s}]`)
  const behind = await page('/terms')
  say((await ev(behind, 'document.visibilityState')) === 'hidden', `it loaded off screen and knows it is hidden (${await ev(behind, 'document.visibilityState + " " + document.readyState')})`)
  await ev(site, "__put('/privacy')")
  await link(0, 'middle')
  s = await strip()
  say(s.length === 3 && s[0].startsWith('*'), `middle-click too: [${s}]`)
  const before = (await list()).length
  await ev(site, "__put('/api/health', '_blank')")
  await link(0, 'left')
  say((await strip()).length === 3, `a server file is not a tab (${(await list()).length - before} window)`)
  await ev(site, "__put('/terms?x=1')")
  await link(8, 'left')
  say((await strip()).length === 3, 'Shift+click is still a window')
  await ev(site, "__put('/terms?front=1', '_blank')")
  await link(0, 'left')
  s = await strip()
  say(s.length === 4 && s[3].startsWith('*'), `a new-tab link comes to the front: [${s}]`)

  // Double-click: the second press within Windows' double-click time, on the last tab.
  const at = JSON.parse(await ev(bar, `(() => { const r = [...document.querySelectorAll('#tabs .tab')][1].getBoundingClientRect(); return JSON.stringify([Math.round((r.left + 40) * devicePixelRatio), Math.round((r.top + 15) * devicePixelRatio)]) })()`))
  post(...at, '-Double')
  say((await ev(bar, 'document.activeElement.tagName + " " + document.hasFocus()')) === 'INPUT true', `double-click starts a rename with the keyboard in it: ${await ev(bar, 'document.activeElement.tagName + " " + document.hasFocus()')}`)
  await bar.send('Input.insertText', { text: 'Rules' })
  await bar.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await sleep(500)
  s = await strip()
  say(s[1] === '*Rules', `typed and Enter: [${s}]`)

  await ev(bar, 'uctBar.closeTab(2)')
  await sleep(1500)
  say((await strip()).length === 3, `closed: [${await strip()}]`)
  post(...at, '-Right', ...(process.argv[2] ? ['-Shot', process.argv[2]] : []))
  const row = JSON.parse(await ev(menu, `(() => { const r = document.querySelector('[data-action=reopen]').getBoundingClientRect(); const p = document.getElementById('menu'); return JSON.stringify([Math.round((r.left + 60) * devicePixelRatio), Math.round((r.top + 52) * devicePixelRatio), p.scrollWidth <= p.clientWidth]) })()`))
  say(row.pop(), 'the menu row fits')
  post(...row)
  await sleep(2500)
  s = await strip()
  say(s.length === 4 && s[1] === '*Rules' && (await list()).some((t) => t.url.endsWith('/terms')), `Reopen brings it back, same name and place: [${s}]`)
  // Two closed, then Ctrl+Shift+T twice, from the page.
  for (const id of JSON.parse(await ev(bar, 'JSON.stringify([...document.querySelectorAll("#tabs .tab")].slice(2).map((t) => Number(t.dataset.id)))'))) { await ev(bar, `uctBar.closeTab(${id})`); await sleep(800) }
  const two = await strip()
  for (let i = 0; i < 2; i++) {
    await ev(bar, "console.log('uct-proof-key:T')")
    await sleep(1800)
  }
  s = await strip()
  say(two.length === 2 && s.length === 4, `Ctrl+Shift+T twice: [${two}] -> [${s}]`)
  // The menu's Reload and Close, and the question about unsaved text.
  const pick = async (i, action) => {
    const tab = JSON.parse(await ev(bar, `(() => { const r = [...document.querySelectorAll('#tabs .tab')][${i}].getBoundingClientRect(); return JSON.stringify([Math.round((r.left + 40) * devicePixelRatio), Math.round((r.top + 15) * devicePixelRatio)]) })()`))
    post(...tab, '-Right')
    const to = JSON.parse(await ev(menu, `(() => { const r = document.querySelector('[data-action=${action}]').getBoundingClientRect(); return JSON.stringify([Math.round((r.left + 60) * devicePixelRatio), Math.round((r.top + 52) * devicePixelRatio)]) })()`))
    post(...to)
    await sleep(2500)
  }
  await ev(site, 'window.__same = 1')
  await pick(0, 'reload')
  const fresh = await page('https://uctintelligence.com')
  say((await ev(site, 'window.__same').catch(() => undefined)) !== 1, 'Reload tab reloads the page')
  void fresh
  await pick(3, 'close')
  say((await strip()).length === 3, `Close tab: [${await strip()}]`)
  await ev(bar, `uctBar.selectTab(${await ev(bar, "Number(document.querySelector('#tabs .tab').dataset.id)")})`)
  await sleep(800)
  await ev(site, "addEventListener('beforeunload', (e) => e.preventDefault())")
  await ev(site, "__typed = document.createElement('i'); 1")
  for (const type of ['mousePressed', 'mouseReleased']) await site.send('Input.dispatchMouseEvent', { type, x: 900, y: 700, button: 'left', clickCount: 1 }) // the page must have been used
  await pick(0, 'close')
  say((await strip()).length === 3 && (await ev(bar, '(window.__asked || []).length')) === 1, `unsaved text: it asks "${await ev(bar, '(window.__asked || [])[0]')}", and Keep it keeps the tab`)
  await pick(0, 'close')
  say((await strip()).length === 2, `asked again, Close tab closes it: [${await strip()}]`)
} finally {
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }) } catch { /* gone */ }
}
console.log(bad ? `FAIL: ${bad}` : 'PASS')
process.exit(bad ? 1 : 0)
