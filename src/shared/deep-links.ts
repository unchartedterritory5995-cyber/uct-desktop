// `uct://` links (Lane DK, 2026-12-23): a link on this PC (an email, a chat message, a Start > Run box, a shortcut)
// such as `uct://ticker/NVDA` opens the app on that page. The installer registers the scheme (package.json
// `build.protocols`) and an installed app re-registers it at launch (index.ts), so it follows the exe after an update.
//
// ⛔ A link NEVER loads a URL. It names one ROUTE of the table below (and, for `ticker`, a symbol under the phones'
// rule); anything else is refused whole. The route's path is a same-origin app path (shared/app-path.ts toAppPath
// again), opened through the same door as a Jump List task: the page on screen routes in place (onOpenPath), a cold
// start opens it as the first page. So no `javascript:`, no other host, no server path, no query or fragment of the
// caller's can get through.
//
// ONE TABLE: the paths are the phone apps' own (uct-ios native/uct-widget-core UCTAppLinks.swift, the App Intents and
// Android launcher shortcuts; the home-screen quick actions' `qa=` paths), so one site change serves every app. The
// Jump List (main/jump-list.ts) takes its paths from here too. `scripts/check-site-links.mjs` (CI) checks each path
// against the website's MASTER: every `qa=` is one the site applies (lib/quickActions.js QUICK_ACTIONS), the chart
// link's param is the site's (lib/chartDeepLink.js), and every page is a route of the site (App.jsx).
import { openPathFromArgv, toAppPath } from './app-path'

export const DEEP_LINK_SCHEME = 'uct'

/** `uct://<route>`: the pages a link may open, by name. */
export const DEEP_LINK_ROUTES: Readonly<Record<string, string>> = Object.freeze({
  today: '/today?qa=today', // UCTAppLinks.today
  alerts: '/today?qa=alerts', // UCTAppLinks.alerts
  search: '/today?qa=search', // the quick action Search
  charts: '/charts?qa=charts', // the quick action Charts
  'morning-wire': '/morning-wire', // UCTAppLinks.morningWire
})

/** `uct://ticker/<SYMBOL>`: that symbol's chart (UCTAppLinks.ticker). */
export const TICKER_ROUTE = 'ticker'

/** A ticker under the phones' rule (UCTAppLinks.cleanSymbol): trimmed, a leading `$` dropped, upper case; one letter
 *  then up to nine letters, digits, `.` or `-`. null for anything else. */
export function cleanSymbol(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  let s = raw.trim().toUpperCase()
  if (s.startsWith('$')) s = s.slice(1)
  return /^[A-Z][A-Z0-9.-]{0,9}$/.test(s) ? s : null
}

/** That ticker's chart path (UCTAppLinks.ticker), or null when `raw` is not a ticker. */
export function tickerPath(raw: unknown): string | null {
  const sym = cleanSymbol(raw)
  return sym ? `/charts?sym=${sym}&qa=symbol` : null
}

/** The longest link we read. The longest valid one is `uct://ticker/` + 10 characters + `/`. */
export const MAX_LINK = 64

/** True when `a` is a `uct:` link at all (valid or not): the launch was a link click. */
export function isDeepLink(a: unknown): a is string {
  return typeof a === 'string' && a.length > 0 && a.slice(0, DEEP_LINK_SCHEME.length + 1).toLowerCase() === `${DEEP_LINK_SCHEME}:`
}

/**
 * The app path a `uct://` link opens, or null when the link is anything but one route of the table. The scheme and the
 * route name are case-insensitive (Windows and browsers may lower-case them); one trailing `/` is allowed. Refused:
 * a query, a fragment, a user or port, percent-escapes, an extra segment, an unknown route, a bad ticker.
 */
export function pathFromDeepLink(raw: unknown): string | null {
  if (!isDeepLink(raw) || raw.length > MAX_LINK) return null
  const prefix = `${DEEP_LINK_SCHEME}://`
  if (raw.slice(0, prefix.length).toLowerCase() !== prefix) return null
  let rest = raw.slice(prefix.length)
  if (rest.endsWith('/')) rest = rest.slice(0, -1)
  // Letters, digits, '.', '-', '$' and the one separator: nothing that could carry a query, a host or an escape.
  if (!/^[A-Za-z0-9.$/-]+$/.test(rest)) return null
  const parts = rest.split('/')
  const route = parts[0].toLowerCase()
  let path: string | null = null
  if (route === TICKER_ROUTE) path = parts.length === 2 ? tickerPath(parts[1]) : null
  else if (parts.length === 1 && Object.hasOwn(DEEP_LINK_ROUTES, route)) path = DEEP_LINK_ROUTES[route]
  return path ? toAppPath(path) : null
}

/** The `uct://` link in a launch's command line (Windows passes it as its own argument), or null. */
export function deepLinkFromArgv(argv: readonly string[]): string | null {
  for (const a of argv) if (isDeepLink(a)) return a
  return null
}

/** What a launch's command line asks the app to open: a Jump List task's `--uct-open=` first, else a `uct://` link.
 *  `link` says whether a link came and was taken (`ok`) or refused (`refused`: the desk still comes forward). */
export function launchTarget(argv: readonly string[]): { path: string | null; link: 'none' | 'ok' | 'refused' } {
  const open = openPathFromArgv(argv)
  if (open) return { path: open, link: 'none' }
  const raw = deepLinkFromArgv(argv)
  if (raw === null) return { path: null, link: 'none' }
  const path = pathFromDeepLink(raw)
  return { path, link: path ? 'ok' : 'refused' }
}

/** The most tickers the Jump List's "Recent tickers" shows. */
export const MAX_RECENT = 6

/** The page's recently viewed tickers (capability `recent-symbols`), newest first: each a ticker under the phones' rule,
 *  no repeats, at most MAX_RECENT (the rest dropped). [] = forget them (sign-out). null for anything but a list. */
export function toRecentSymbols(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length > 50) return null
  const out: string[] = []
  for (const r of raw) {
    const s = cleanSymbol(r)
    if (s && !out.includes(s)) out.push(s)
    if (out.length === MAX_RECENT) break
  }
  return out
}
