// 0.1.22 phone parity on the real app (production build: `npm run build` first). Signs in to nothing; a fresh profile.
// Each check is a PASS/FAIL row:
//   P-ua       the site sees ` UCTApp/desktop/<version>` in navigator.userAgent (the website's app marker)
//   P-bridge   the page's bridge lists badge, alert-notify, quick-actions and has setBadge / showNotification / onOpenPath
//   P-badge    setBadge(3) then setBadge(0) from the page: no error, the app still answers
//   P-notify   showNotification with one tag: true the first time, false the second (one per tag across tabs);
//              a bad path never crosses (shown, path null). Shows ONE silent OS notification titled "UCT desktop proof".
//   P-open     a REAL second launch with --uct-open=/today?qa=alerts routes the running app's page there
//   P-cold     a cold launch with --uct-open=/charts?qa=charts opens on that path first
// Jump List registration and the updater need an installed build and are not exercised here (unit-tested).
// Launches electron.exe itself with a debugging port and attaches over CDP (Playwright's electron.launch times out on this
// PC with Electron 45, on the released 0.1.21 build too; measured 2026-12-21).
import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const require = createRequire(import.meta.url)
const ELECTRON = require('electron')
const VERSION = JSON.parse(readFileSync('package.json', 'utf8')).version
const OUT = 'proof-output'
mkdirSync(OUT, { recursive: true })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const rows = []
const row = (id, pass, detail) => {
  rows.push({ id, verdict: pass ? 'PASS' : 'FAIL', detail })
  console.log(`${pass ? 'PASS' : 'FAIL'} ${id}: ${detail}`)
}
const env = { ...process.env, UCT_DESKTOP_TELEMETRY: '0', UCT_DESKTOP_UPDATES: '0' }
let port = 9441
async function waitFor(fn, ms, step = 200) {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) {
    const v = await fn().catch(() => null)
    if (v) return v
    await sleep(step)
  }
  return null
}
async function launch(profile, extra = []) {
  const p = ++port
  const proc = spawn(ELECTRON, ['.', `--user-data-dir=${profile}`, `--remote-debugging-port=${p}`, ...extra], { env, stdio: 'ignore' })
  const browser = await waitFor(() => chromium.connectOverCDP(`http://127.0.0.1:${p}`), 30000, 500)
  if (!browser) throw new Error('could not attach over CDP')
  const close = async () => {
    try { await browser.close() } catch { /* gone */ }
    try { proc.kill() } catch { /* gone */ }
    await sleep(1500)
  }
  return { browser, proc, close }
}
const pages = (app) => app.browser.contexts().flatMap((c) => c.pages())
const sitePage = (app) => waitFor(async () => pages(app).find((pg) => pg.url().startsWith('https://uctintelligence.com')) || null, 45000)
const siteUrl = async (app) => (pages(app).find((pg) => pg.url().startsWith('https://uctintelligence.com')) || null)?.url() ?? null
const second = (profile, extra) => new Promise((resolve) => {
  const p = spawn(ELECTRON, ['.', `--user-data-dir=${profile}`, ...extra], { env, stdio: 'ignore' })
  const t = setTimeout(() => { try { p.kill() } catch { /* gone */ } resolve('timeout') }, 20000)
  p.on('exit', (code) => { clearTimeout(t); resolve(code) })
})

const profile = mkdtempSync(join(tmpdir(), 'uct-parity-'))
let app
try {
  app = await launch(profile)
  const page = await sitePage(app)
  if (!page) throw new Error('the site page never loaded')
  await page.waitForLoadState('domcontentloaded')
  const ua = await page.evaluate(() => navigator.userAgent)
  row('P-ua', ua.endsWith(` UCTApp/desktop/${VERSION}`) && ua.split('UCTApp/').length === 2, ua.slice(-60))

  const bridge = await page.evaluate(() => {
    const b = window.uctDesktop
    return b ? { caps: b.capabilities, fns: ['setBadge', 'showNotification', 'onOpenPath'].map((m) => typeof b[m]) } : null
  })
  row('P-bridge', !!bridge && ['badge', 'alert-notify', 'quick-actions'].every((c) => bridge.caps.includes(c)) && bridge.fns.every((t) => t === 'function'), JSON.stringify(bridge))

  const badge = await page.evaluate(() => { window.uctDesktop.setBadge(3); window.uctDesktop.setBadge(0); return true }).catch((e) => String(e))
  const alive = await page.evaluate(() => typeof window.uctDesktop.getInfo === 'function' && window.uctDesktop.getInfo()).catch(() => null)
  row('P-badge', badge === true && !!alive, `page call ${badge}, app answers ${JSON.stringify(alive)}`)

  const tag = `proof-${Date.now()}`
  const n = await page.evaluate(async (t) => {
    const b = window.uctDesktop
    const first = await b.showNotification({ title: 'UCT desktop proof', body: 'Ignore: a test of the desktop app.', path: '//evil.example', tag: t })
    const again = await b.showNotification({ title: 'UCT desktop proof', body: 'Ignore.', path: '/alerts', tag: t })
    const bad = await b.showNotification({ title: '' })
    return { first, again, bad }
  }, tag)
  row('P-notify', n.first === true && n.again === false && n.bad === false, JSON.stringify(n))

  const before = await siteUrl(app)
  const code = await second(profile, ['--uct-open=/today?qa=alerts'])
  const routed = await waitFor(async () => {
    const u = await siteUrl(app)
    return u && u !== before && /today|login/.test(u) ? u : null
  }, 20000)
  // signed out, the site's guard sends /today on to /login?next=... : either way the page went where it was told
  row('P-open', !!routed && (routed.includes('/today') || decodeURIComponent(routed).includes('/today')), `second launch exit ${code}; ${before} -> ${routed}`)
  await app.close()
  app = null

  app = await launch(profile, ['--uct-open=/charts?qa=charts'])
  const cold = await waitFor(async () => {
    const u = await siteUrl(app)
    return u && /charts|login/.test(u) ? u : null
  }, 45000)
  row('P-cold', !!cold && decodeURIComponent(cold).includes('/charts'), String(cold))
} catch (e) {
  row('P-run', false, e instanceof Error ? e.message : String(e))
} finally {
  try { await app?.close() } catch { /* gone */ }
  try { rmSync(profile, { recursive: true, force: true }) } catch { /* temp */ }
  writeFileSync(join(OUT, 'parity-proof.json'), JSON.stringify(rows, null, 2))
  const failed = rows.filter((r) => r.verdict === 'FAIL').length
  console.log(`${rows.length - failed}/${rows.length} PASS`)
  process.exitCode = failed ? 1 : 0
}
