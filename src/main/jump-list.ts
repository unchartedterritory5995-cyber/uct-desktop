// The Windows Jump List (right-click the taskbar button, or the Start menu entry): the same quick actions as the
// phone apps' home-screen menu (uct-ios UCTQuickActions; owner decision D4) plus their system shortcuts' Morning Wire
// (UCTAppLinks): Search, Alerts, Today, Morning Wire, Charts. Above them (Lane DK) "Recent tickers": the member's last
// six viewed tickers, fed by the site (capability `recent-symbols`, the phones' quickActions.setRecent), each opening
// its chart; the site sends [] at sign-out and the category goes away. Each entry runs the app with
// `--uct-open=<path>` (shared/app-path.ts); a running app opens the path in place (second-instance), a cold start
// opens it as the first page. The paths come from the ONE table of the app's pages, the `uct://` links'
// (shared/deep-links.ts), so one site change serves every app.
import { DEEP_LINK_ROUTES, MAX_RECENT, tickerPath, toRecentSymbols } from '../shared/deep-links'
import { OPEN_SWITCH } from '../shared/app-path'

export interface JumpTask {
  title: string
  description: string
  path: string
}

export const JUMP_TASKS: readonly JumpTask[] = Object.freeze([
  { title: 'Search', description: 'Search for a ticker', path: DEEP_LINK_ROUTES.search },
  { title: 'Alerts', description: 'Your alerts', path: DEEP_LINK_ROUTES.alerts },
  { title: 'Today', description: 'Today', path: DEEP_LINK_ROUTES.today },
  { title: 'Morning Wire', description: 'The Morning Wire', path: DEEP_LINK_ROUTES['morning-wire'] },
  { title: 'Charts', description: 'Charts', path: DEEP_LINK_ROUTES.charts },
])

export const RECENT_CATEGORY = 'Recent tickers'

/** One Jump List entry (Electron's JumpListItem of type 'task'). */
export interface JumpItem {
  type: 'task'
  program: string
  args: string
  iconPath: string
  iconIndex: number
  title: string
  description: string
}

/** A Jump List category (Electron's JumpListCategory, the two kinds we use). */
export type JumpCategory = { type: 'custom'; name: string; items: JumpItem[] } | { type: 'tasks'; items: JumpItem[] }

const item = (exe: string, path: string, title: string, description: string): JumpItem => ({
  type: 'task', program: exe, args: `${OPEN_SWITCH}${path}`, iconPath: exe, iconIndex: 0, title, description,
})

/** Electron's app.setUserTasks entries for `exe` (the installed app's own executable). */
export function userTasks(exe: string) {
  return JUMP_TASKS.map((t) => ({
    program: exe,
    arguments: `${OPEN_SWITCH}${t.path}`,
    iconPath: exe,
    iconIndex: 0,
    title: t.title,
    description: t.description,
  }))
}

/**
 * The whole Jump List for app.setJumpList: "Recent tickers" (when there are any) above the tasks. `removed`: the
 * `args` of entries the member removed from the list (app.getJumpListSettings().removedItems); Windows refuses a
 * category that puts one back, so they are left out until the list changes.
 */
export function jumpList(exe: string, recent: readonly string[], removed: readonly string[] = []): JumpCategory[] {
  const gone = new Set(removed)
  const items = (toRecentSymbols(recent) ?? [])
    .map((s) => item(exe, tickerPath(s)!, s, `${s} chart`))
    .filter((i) => !gone.has(i.args))
    .slice(0, MAX_RECENT)
  const tasks: JumpCategory = { type: 'tasks', items: JUMP_TASKS.map((t) => item(exe, t.path, t.title, t.description)) }
  return items.length ? [{ type: 'custom', name: RECENT_CATEGORY, items }, tasks] : [tasks]
}

export interface RecentStoreFs {
  readFile(file: string): string
  writeFile(file: string, data: string): void
}

/**
 * The recent tickers kept in userData (so a launch draws the list before the site reports again; Windows keeps the
 * drawn list too). `set` answers true only when the list changed. A read or write failure is never an error.
 */
export function createRecentStore(file: string, fs: RecentStoreFs) {
  let list: string[] = []
  try {
    list = toRecentSymbols(JSON.parse(fs.readFile(file))) ?? []
  } catch {
    /* none yet */
  }
  return {
    get: (): string[] => [...list],
    set(next: readonly string[]): boolean {
      const clean = toRecentSymbols(next) ?? []
      if (clean.join(',') === list.join(',')) return false
      list = clean
      try {
        fs.writeFile(file, JSON.stringify(list))
      } catch {
        /* the Jump List still changes; the next launch starts from the old file */
      }
      return true
    },
  }
}
