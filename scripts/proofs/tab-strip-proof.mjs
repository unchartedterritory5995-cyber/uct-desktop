// The tab strip in the built app: a tab dragged with window mouse messages (so the press selects the tab and moves
// focus to the page, as a member's does), and a new tab that reads "New tab" from its first paint.
//   npm run build && node scripts/proofs/tab-strip-proof.mjs
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { connect, sleep } from './launch.mjs'

const PORT = 9473
let bad = 0
const say = (ok, m) => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'MISS'} ${m}`) }
const child = spawn(resolve('node_modules/electron/dist/electron.exe'), ['.', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'uct-tabs-'))}`, `--remote-debugging-port=${PORT}`], { stdio: 'ignore' })
try {
  let bar
  for (let i = 0; i < 80 && !bar; i++) {
    const hit = (await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json(), () => [])).find((t) => t.url.includes('/bar.html'))
    if (hit) bar = await connect(hit.webSocketDebuggerUrl)
    else await sleep(250)
  }
  const ev = async (expression) => (await bar.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value
  await sleep(6000)
  // Every state the strip was ever drawn with, and every drag step.
  await ev(`(() => { window.__log = []; window.__drag = 0; window.__blur = 0
    addEventListener('blur', () => window.__blur++)
    window.__ptr = {}
    for (const k of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'lostpointercapture']) addEventListener(k, (e) => { window.__ptr[k] = (window.__ptr[k] || 0) + 1; if (k === 'pointerdown') window.__ptr.on = e.target.className + '@' + Math.round(e.clientX) }, true)
    new MutationObserver(() => { const last = document.querySelector('#tabs').lastElementChild
      if (last) window.__log.push(last.querySelector('.label').textContent + '|' + Math.round(last.offsetWidth))
      if (document.querySelector('.lifted')) window.__drag++ }).observe(document.querySelector('#tabs'), { childList: true, subtree: true, attributes: true }) })()`)
  for (let n = 1; n <= 3; n++) {
    await ev('window.__log = []; document.getElementById("add").click()')
    await sleep(1200)
    const seen = await ev('[...new Set(window.__log)].join(" > ")')
    say(/^New tab\|\d+$/.test(seen), `new tab ${n} was drawn as: ${seen}`)
  }
  // Tabs have no id in the page: mark the first by its own label and follow the strip's order by it.
  const order = () => ev('[...document.querySelectorAll("#tabs .label")].map((x) => x.textContent).join(", ")')
  const spot = (i) => ev(`(() => { const r = document.querySelectorAll('#tabs .tab')[${i}].getBoundingClientRect(); const d = devicePixelRatio; return [Math.round((r.left + r.width / 3) * d), Math.round((r.top + r.height / 2) * d), Math.round(r.right * d)] })()`)
  const drag = async (from, to) => {
    const a = await spot(from), b = await spot(to)
    await ev('window.__drag = 0; window.__blur = 0; window.__ptr = {}')
    execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'scripts/proofs/post-drag.ps1', '-AppPid', String(child.pid), '-X0', String(a[0]), '-X1', String(to > from ? b[2] : b[0] - 40), '-Y', String(a[1])])
    await sleep(700)
    return ev('JSON.stringify({ steps: window.__drag, barLostFocus: window.__blur, ...window.__ptr, visible: document.visibilityState })')
  }
  await ev('window.uctBar.selectTab(1)') // the dragged tab starts as the one on screen
  await sleep(800)
  const before = await order()
  const name = before.split(', ')[0]
  const r1 = await drag(0, 3)
  const after = await order()
  say(before !== after && after.split(', ')[3] === name, `first tab dragged to the end: [${before}] -> [${after}] ${r1}`)
  const r2 = await drag(3, 0)
  const back = await order()
  say(back === before, `and back to the front: [${back}] ${r2}`)
  // One place over, and a tab that is not the one on screen.
  await drag(0, 1)
  const one = await order()
  say(one.split(', ')[1] === name || one.split(', ')[2] === name, `a short drag: [${one}]`)
} finally {
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }) } catch { /* gone */ }
}
console.log(bad ? `FAIL: ${bad}` : 'PASS')
process.exit(bad ? 1 : 0)
