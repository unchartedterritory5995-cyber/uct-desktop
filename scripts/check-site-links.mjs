// CI gate (Lane DK): the pages a `uct://` link (and the Jump List) opens are pages the website has, spelled the way the
// website reads them, against its MASTER. The table is src/shared/deep-links.ts (the phone apps' own paths:
// uct-ios UCTAppLinks.swift). This script fails when:
//   1. a path carries a `qa=` instruction the website does not apply (app/src/lib/quickActions.js QUICK_ACTIONS): the
//      link would open the page and silently do nothing;
//   2. the ticker link's chart path is not the website's chart deep link (app/src/lib/chartDeepLink.js CHARTS_PATH and
//      CHART_LINK_PARAMS.sym): the chart would open on the member's last symbol instead;
//   3. a path's page is not a route of the website (app/src/App.jsx `<Route path="...">`): the link would land on 404.
//
// SITE_PARITY_REF=<branch> reads a website branch.
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const SITE = 'https://raw.githubusercontent.com/northstar-quarry/UCT-Dashboard'
export const SITE_FILES = { quickActions: 'app/src/lib/quickActions.js', chartLink: 'app/src/lib/chartDeepLink.js', app: 'app/src/App.jsx' }

/** The pieces of the website's sources this check reads (pure; the tests feed planted sources). */
export function readSite({ quickActions, chartLink, app }) {
  const qa = /QUICK_ACTIONS\s*=\s*Object\.freeze\(\[([^\]]*)\]\)/.exec(quickActions)
  const chartsPath = /CHARTS_PATH\s*=\s*'([^']+)'/.exec(chartLink)
  const sym = /CHART_LINK_PARAMS\s*=\s*\{[^}]*\bsym:\s*'([^']+)'/.exec(chartLink)
  const routes = new Set([...app.matchAll(/<Route\s+path="([^"]+)"/g)].map((m) => m[1]))
  return {
    quickActions: qa ? [...qa[1].matchAll(/'([^']+)'/g)].map((m) => m[1]) : null,
    chartsPath: chartsPath ? chartsPath[1] : null,
    symParam: sym ? sym[1] : null,
    routes,
  }
}

/** Every failure, as a sentence. `paths`: { name: app path }; `tickerSample`: the ticker route's path for NVDA. */
export function linkErrors(paths, tickerSample, site) {
  const errors = []
  if (!site.quickActions) errors.push(`could not read QUICK_ACTIONS from the website's ${SITE_FILES.quickActions} (update this check)`)
  if (!site.chartsPath || !site.symParam) errors.push(`could not read CHARTS_PATH / CHART_LINK_PARAMS.sym from the website's ${SITE_FILES.chartLink} (update this check)`)
  if (site.routes.size === 0) errors.push(`could not read any <Route path> from the website's ${SITE_FILES.app} (update this check)`)
  if (errors.length) return errors
  const all = { ...paths, ticker: tickerSample }
  for (const [name, path] of Object.entries(all)) {
    const u = new URL(path, 'https://site.invalid')
    if (!site.routes.has(u.pathname)) errors.push(`uct://${name} opens ${u.pathname}, which is not a route of the website's App.jsx`)
    const qa = u.searchParams.get('qa')
    if (qa !== null && !site.quickActions.includes(qa)) errors.push(`uct://${name} carries qa=${qa}, which the website does not apply (QUICK_ACTIONS: ${site.quickActions.join(', ')})`)
  }
  const t = new URL(tickerSample, 'https://site.invalid')
  if (t.pathname !== site.chartsPath) errors.push(`uct://ticker opens ${t.pathname}, but the website's chart link is ${site.chartsPath}`)
  if (t.searchParams.get(site.symParam) !== 'NVDA') errors.push(`uct://ticker does not name its symbol with the website's chart param "${site.symParam}"`)
  return errors
}

async function fetchText(path, ref) {
  let last
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const r = await fetch(`${SITE}/${ref}/${path}`, { headers: { 'cache-control': 'no-cache' } })
      if (r.ok) return await r.text()
      last = new Error(`HTTP ${r.status}`)
    } catch (e) {
      last = e
    }
    await new Promise((res) => setTimeout(res, 2000 * attempt))
  }
  throw new Error(`could not read ${path}@${ref} from the website repo: ${last?.message}`)
}

/** src/shared/deep-links.ts, bundled (it imports app-path.ts) and loaded as a module. */
async function loadTable() {
  const { build } = await import('esbuild')
  const root = join(dirname(fileURLToPath(import.meta.url)), '..')
  const out = await build({ entryPoints: [join(root, 'src/shared/deep-links.ts')], bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'silent' })
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`)
}

async function main() {
  const ref = process.env.SITE_PARITY_REF || 'master'
  const [quickActions, chartLink, app] = await Promise.all(Object.values(SITE_FILES).map((f) => fetchText(f, ref)))
  const { DEEP_LINK_ROUTES, tickerPath } = await loadTable()
  const errors = linkErrors(DEEP_LINK_ROUTES, tickerPath('NVDA'), readSite({ quickActions, chartLink, app }))
  if (errors.length) {
    console.error(`site links: ${errors.length} problem(s) against UCT-Dashboard@${ref}`)
    for (const e of errors) console.error(`  - ${e}`)
    process.exit(1)
  }
  console.log(`site links: OK (${Object.keys(DEEP_LINK_ROUTES).length + 1} uct:// routes open website pages and instructions at UCT-Dashboard@${ref})`)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    console.error(`site links: ${e.message}`)
    process.exit(1)
  })
}
