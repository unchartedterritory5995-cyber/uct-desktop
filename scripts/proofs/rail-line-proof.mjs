// Does the title bar corner's edge line sit on the site rail's line, pixel for pixel, at every zoom level?
// Runs the built app (dist/) in a throwaway profile, puts a stand-in rail with the site rail's geometry (60 px,
// 1 px right border) on the page, presses Ctrl+minus / Ctrl+plus, and compares both lines in screenshots.
//   npm run build && node scripts/proofs/rail-line-proof.mjs [scale ...]      (default 1 1.25 1.5 1.75)
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { connect, sleep } from './launch.mjs'

const scales = process.argv.slice(2).map(Number).filter(Boolean)
const PORT = 9471
let bad = 0

// Columns of the line color (pure red) on one row of a screenshot, decoded in the page itself.
const columns = (b64, y) => `(async () => {
  const i = new Image(); i.src = 'data:image/png;base64,${b64}'; await i.decode()
  const c = document.createElement('canvas'); c.width = 400; c.height = i.height
  const g = c.getContext('2d'); g.drawImage(i, 0, 0)
  const d = g.getImageData(0, ${y}, 400, 1).data, out = []
  for (let x = 0; x < 400; x++) if (d[x*4] > 60 && d[x*4+1] < 40) out.push(x + (d[x*4] > 240 ? '' : '~' + d[x*4]))
  return out.join(',')
})()`

async function target(test) {
  for (let i = 0; i < 80; i++) {
    const list = await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json(), () => [])
    const hit = list.find((t) => test(t.url))
    if (hit) return connect(hit.webSocketDebuggerUrl)
    await sleep(500)
  }
  throw new Error('target not found')
}

for (const scale of scales.length ? scales : [1, 1.25, 1.5, 1.75]) {
  const profile = mkdtempSync(join(tmpdir(), 'uct-rail-'))
  const child = spawn(resolve('node_modules/electron/dist/electron.exe'), ['-r', resolve('scripts/proofs/zoom-keys-hook.cjs'), '.', `--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, `--force-device-scale-factor=${scale}`], { stdio: 'ignore' })
  try {
    const bar = await target((u) => u.includes('/bar.html'))
    const site = await target((u) => u.startsWith('https://uctintelligence.com'))
    const ev = async (c, expression) => (await c.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value
    // The app reads the page's colors only once it has finished loading.
    for (let i = 0; i < 60 && (await ev(site, 'document.readyState')) !== 'complete'; i++) await sleep(500)
    await sleep(6000)
    const shot = async (c) => (await c.send('Page.captureScreenshot', { format: 'png' })).data
    const key = (k) => ev(site, `console.log('uct-proof-key:${k}')`)
    await ev(site, `(() => { const r = document.createElement('div'); r.style.cssText = 'position:sticky;box-sizing:border-box;width:60px;height:100vh;background:#000;border-right:1px solid #f00'
      const h = document.createElement('div'); h.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#000'; h.append(r); document.documentElement.append(h) })()`)
    const check = async (name, wait) => {
      await sleep(wait)
      // The bar page's CSP forbids data: images, so both pictures are decoded in the site page's world.
      const [bs, ss] = [await shot(bar), await shot(site)]
      const at = [null, await ev(site, columns(bs, 8)), await ev(site, columns(ss, 20))]
      const dpr = await ev(site, 'devicePixelRatio')
      const ok = at[1] !== '' && at[1] === at[2]
      if (!ok) bad++
      console.log(`${ok ? 'ok  ' : 'MISS'} scale ${scale} ${name} (page dpr ${Number(dpr).toFixed(4)}, ${wait} ms after): bar [${at[1]}] rail [${at[2]}]`)
    }
    await check('reset', 2500)
    for (const [label, k] of [['out', '-'], ['in', '=']]) {
      await key('0')
      for (let n = 1; n <= 6; n++) {
        await key(k)
        await check(`${label}${n}`, 350)
        if (process.env.SETTLE) await check(`${label}${n}`, 1800)
      }
    }
    // Zooming on the New tab page must not zoom the tab bar (both are app-shell pages).
    const before = await ev(bar, 'devicePixelRatio')
    await ev(bar, 'window.uctBar.newTab()')
    const fresh = await target((u) => u.includes('/newtab.html'))
    await sleep(800)
    await ev(fresh, "console.log('uct-proof-key:=')")
    await sleep(800)
    const after = await ev(bar, 'devicePixelRatio')
    if (after !== before) bad++
    console.log(`${after === before ? 'ok  ' : 'MISS'} scale ${scale} zoom on New tab: bar scale ${before} -> ${after}`)
  } finally {
    try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }) } catch { /* gone */ }
    await sleep(1500)
  }
}
console.log(bad ? `FAIL: ${bad} misaligned` : 'PASS')
process.exit(bad ? 1 : 0)
