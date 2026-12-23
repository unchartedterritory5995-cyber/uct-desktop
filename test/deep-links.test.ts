// `uct://` links (Lane DK): src/shared/deep-links.ts, their registration, their wiring, and the CI check against the
// website (scripts/check-site-links.mjs) on planted sources.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { cleanSymbol, DEEP_LINK_ROUTES, DEEP_LINK_SCHEME, deepLinkFromArgv, launchTarget, pathFromDeepLink, tickerPath } from '../src/shared/deep-links'
import { JUMP_TASKS } from '../src/main/jump-list'
import { toAppPath } from '../src/shared/app-path'
// @ts-expect-error -- plain .mjs CI script, no types
import { linkErrors, readSite } from '../scripts/check-site-links.mjs'

const root = join(__dirname, '..')

describe('uct:// links open one route of the table', () => {
  it('maps every route to the phone apps\' paths', () => {
    // uct-ios native/uct-widget-core/Sources/UCTWidgetCore/UCTAppLinks.swift (today, alerts, morningWire, ticker) and
    // the quick actions' Search / Charts (website lib/quickActions.js). Copied: the phones' repo is private.
    expect(pathFromDeepLink('uct://today')).toBe('/today?qa=today')
    expect(pathFromDeepLink('uct://alerts')).toBe('/today?qa=alerts')
    expect(pathFromDeepLink('uct://search')).toBe('/today?qa=search')
    expect(pathFromDeepLink('uct://charts')).toBe('/charts?qa=charts')
    expect(pathFromDeepLink('uct://morning-wire')).toBe('/morning-wire')
    expect(pathFromDeepLink('uct://ticker/NVDA')).toBe('/charts?sym=NVDA&qa=symbol')
    for (const p of Object.values(DEEP_LINK_ROUTES)) expect(toAppPath(p)).toBe(p)
  })
  it('reads the scheme and route in any case, a lower-case or $ ticker, and one trailing slash', () => {
    expect(pathFromDeepLink('UCT://Ticker/nvda/')).toBe('/charts?sym=NVDA&qa=symbol')
    expect(pathFromDeepLink('uct://ticker/$brk.b')).toBe('/charts?sym=BRK.B&qa=symbol')
    expect(pathFromDeepLink('uct://Morning-Wire/')).toBe('/morning-wire')
  })
  it('refuses everything else whole: never a URL, a script, a query, another page', () => {
    for (const bad of [
      '', 'uct:', 'uct://', 'uct:today', 'uct:/today', 'uct:///today', 'uct://nope', 'uct://api', 'uct://today/x',
      'uct://ticker', 'uct://ticker/', 'uct://ticker/1ABC', 'uct://ticker/TOOLONGSYMBOL', 'uct://ticker/NV DA',
      'uct://ticker/NVDA/x', 'uct://ticker/NV%44A', 'uct://today?x=1', 'uct://today#x', 'uct://evil.example/today',
      'uct://user@today', 'uct://today:80', 'uct://ticker/..', 'uct://..', 'uct://today\\x', 'uct://today\nx',
      'javascript:alert(1)', 'uct://javascript:alert(1)', 'https://uctintelligence.com/today', 'uct://constructor',
      'uct://__proto__', 'uct://hasOwnProperty', 'uct://toString', `uct://ticker/${'A'.repeat(80)}`, null, 7, {},
    ]) expect(pathFromDeepLink(bad as never), String(bad)).toBeNull()
  })
  it('cleans a ticker by the phones\' rule', () => {
    expect(cleanSymbol(' $nvda ')).toBe('NVDA')
    expect(cleanSymbol('BF-B')).toBe('BF-B')
    expect(cleanSymbol('A1234567890')).toBeNull()
    expect(cleanSymbol('9X')).toBeNull()
    expect(tickerPath('x!')).toBeNull()
  })
})

describe('a launch with a link', () => {
  it('finds the link in argv and says whether it was taken', () => {
    expect(deepLinkFromArgv(['C:\\UCT.exe', 'uct://alerts'])).toBe('uct://alerts')
    expect(launchTarget(['C:\\UCT.exe', 'uct://ticker/AMD'])).toEqual({ path: '/charts?sym=AMD&qa=symbol', link: 'ok' })
    expect(launchTarget(['C:\\UCT.exe', 'uct://evil'])).toEqual({ path: null, link: 'refused' })
    expect(launchTarget(['C:\\UCT.exe', '--hidden'])).toEqual({ path: null, link: 'none' })
  })
  it('keeps the Jump List switch first', () => {
    expect(launchTarget(['C:\\UCT.exe', '--uct-open=/today?qa=alerts', 'uct://charts'])).toEqual({ path: '/today?qa=alerts', link: 'none' })
  })
  it('the Jump List takes its paths from the same table', () => {
    const paths = Object.values(DEEP_LINK_ROUTES)
    for (const t of JUMP_TASKS) expect(paths).toContain(t.path)
  })
})

describe('registration and wiring', () => {
  it('the installer registers the scheme (and its uninstaller removes it)', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
    expect(pkg.build.protocols).toEqual([{ name: expect.any(String), schemes: [DEEP_LINK_SCHEME] }])
  })
  it('an installed app registers it at launch, never a dev or proof run, and both launch doors read the link', () => {
    const src = readFileSync(join(root, 'src/main/index.ts'), 'utf8')
    expect(src).toMatch(/app\.isPackaged && !debugRun\) \{\s*try \{\s*if \(!app\.isDefaultProtocolClient\(DEEP_LINK_SCHEME\)\) app\.setAsDefaultProtocolClient\(DEEP_LINK_SCHEME\)/)
    expect(src).toMatch(/const target = launchTarget\(argv\)/) // second-instance: the running app
    expect(src).toMatch(/const coldTarget = launchTarget\(process\.argv\)/) // the cold start
    expect(src).not.toMatch(/openPathFromArgv\(/) // no door reads the Jump List switch alone any more
  })
})

describe('the CI check against the website (planted sources)', () => {
  const quickActions = "export const QUICK_ACTIONS = Object.freeze(['search', 'alerts', 'today', 'charts', 'symbol'])"
  const chartLink = "export const CHARTS_PATH = '/charts'\nexport const CHART_LINK_PARAMS = { sym: 'sym', tf: 'tf' }"
  const app = '<Route path="/today" element={<T />} />\n<Route path="/charts" element={<C />} />\n<Route path="/morning-wire" element={<M />} />'
  const site = () => readSite({ quickActions, chartLink, app })
  it('passes the real table against a site that has its pages', () => {
    expect(linkErrors(DEEP_LINK_ROUTES, tickerPath('NVDA'), site())).toEqual([])
  })
  it('fails a qa the site dropped, a page the site lost, a moved chart param, an unreadable source', () => {
    const noSearch = readSite({ quickActions: quickActions.replace("'search', ", ''), chartLink, app })
    expect(linkErrors(DEEP_LINK_ROUTES, tickerPath('NVDA'), noSearch).join('\n')).toMatch(/uct:\/\/search carries qa=search/)
    const noWire = readSite({ quickActions, chartLink, app: app.replace('/morning-wire', '/wire') })
    expect(linkErrors(DEEP_LINK_ROUTES, tickerPath('NVDA'), noWire).join('\n')).toMatch(/uct:\/\/morning-wire opens \/morning-wire/)
    const moved = readSite({ quickActions, chartLink: chartLink.replace("sym: 'sym'", "sym: 'symbol'"), app })
    expect(linkErrors(DEEP_LINK_ROUTES, tickerPath('NVDA'), moved).join('\n')).toMatch(/chart param "symbol"/)
    expect(linkErrors(DEEP_LINK_ROUTES, tickerPath('NVDA'), readSite({ quickActions: '', chartLink, app })).join('\n')).toMatch(/could not read QUICK_ACTIONS/)
  })
})
