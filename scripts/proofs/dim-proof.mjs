// When a window opens over the page (the symbol search), do the tabs dim with the page, at once, and does the active tab
// keep the page's own color? Runs the built app (dist/) in a throwaway profile with a stand-in light page.
//   npm run build && node scripts/proofs/dim-proof.mjs
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { connect, sleep } from './launch.mjs'

const PORT = 9473
let bad = 0
async function target(test) {
  for (let i = 0; i < 80; i++) {
    const list = await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json(), () => [])
    const hit = list.find((t) => test(t.url))
    if (hit) return connect(hit.webSocketDebuggerUrl)
    await sleep(500)
  }
  throw new Error('target not found')
}
const say = (ok, words) => {
  if (!ok) bad++
  console.log(`${ok ? 'ok  ' : 'MISS'} ${words}`)
}
const child = spawn(process.env.ELECTRON_EXE || resolve('node_modules/electron/dist/electron.exe'), ['.', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'uct-dim-'))}`, `--remote-debugging-port=${PORT}`, '--disable-features=CalculateNativeWinOcclusion'], { stdio: 'ignore' })
try {
  const bar = await target((u) => u.includes('/bar.html'))
  const site = await target((u) => u.startsWith('https://uctintelligence.com'))
  const ev = async (c, expression) => (await c.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value
  for (let i = 0; i < 60 && (await ev(site, 'document.readyState')) !== 'complete'; i++) await sleep(500)
  await sleep(6000)
  // The bar's colors, and one pixel of the active tab as the member sees it.
  const look = () => ev(bar, `(() => { const s = document.documentElement.style; return { bg: s.getPropertyValue('--bg'), dim: s.getPropertyValue('--dim'), sheet: getComputedStyle(document.body, '::after').backgroundColor } })()`)
  const until = async (test, ms) => {
    const t0 = Date.now()
    while (Date.now() - t0 < ms) {
      if (test(await look())) return Date.now() - t0
      await sleep(10)
    }
    return null
  }
  const picture = async (name) => process.env.PICS && writeFileSync(join(process.env.PICS, `dim-${name}.png`), Buffer.from((await bar.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
  await ev(site, `(() => { const p = document.createElement('div'); p.style.cssText = 'position:fixed;inset:0;z-index:2147483000;background:#faf6f1'; p.append(document.createElement('main')); document.body.append(p) })()`)
  say((await until((l) => l.bg === '#faf6f1', 4000)) !== null, 'the active tab wears the light page')
  const plain = await look()
  say(plain.dim === 'transparent', `no sheet, no dim (${plain.dim})`)
  // (a see-through color read back from a canvas can be 1 off)
  await picture('plain')
  const open = (extra = '') => ev(site, `(() => { const s = document.createElement('div'); s.id = 'proof-sheet'; s.style.cssText = 'position:fixed;inset:0;z-index:2147483600;display:flex;background:rgba(6, 8, 11, 0.5)'; const d = document.createElement('div'); d.style.cssText = 'margin:auto;width:600px;height:98vh;background:#0e0e10;${extra}'; s.append(d); document.body.append(s) })()`)
  for (const [name, extra] of [['a window in the middle', ''], ['a window that reaches the top edge', 'width:100%;height:100%;']]) {
    await open(extra)
    const ms = await until((l) => l.dim !== 'transparent', 3000)
    const l = await look()
    say(ms !== null && ms < 400, `${name}: the bar dims after ${ms} ms`)
    say(l.bg === '#faf6f1' && /^rgba\([567], [789], 1[012], 0\.50?\d*\)$/.test(l.sheet), `${name}: the tab keeps ${l.bg} under ${l.sheet}`)
    await picture(extra ? 'full' : 'open')
    await ev(site, `document.getElementById('proof-sheet').remove()`)
    const back = await until((x) => x.dim === 'transparent', 3000)
    say(back !== null && back < 400, `${name}: clear again ${back} ms after it closes`)
  }
  // Hidden with opacity 0 on a key press, as the symbol search closes on Enter.
  await open()
  await until((l) => l.dim !== 'transparent', 3000)
  await ev(site, `(() => { document.getElementById('proof-sheet').style.opacity = 0; window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })) })()`)
  const gone = await until((x) => x.dim === 'transparent', 3000)
  say(gone !== null && gone < 400, `hidden by a key: clear after ${gone} ms`)
  // Still answers after the page reloads.
  await ev(site, 'location.reload()')
  await sleep(9000)
  const again = await target((u) => u.startsWith('https://uctintelligence.com'))
  await again.send('Runtime.evaluate', { expression: `(() => { const s = document.createElement('div'); s.style.cssText = 'position:fixed;inset:0;z-index:2147483600;background:rgba(6, 8, 11, 0.5)'; document.body.append(s) })()` })
  const ms = await until((l) => l.dim !== 'transparent', 3000)
  say(ms !== null && ms < 400, `after a reload: dims after ${ms} ms`)
} finally {
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }) } catch { /* gone */ }
}
console.log(bad ? `FAIL: ${bad}` : 'PASS')
process.exit(bad ? 1 : 0)
