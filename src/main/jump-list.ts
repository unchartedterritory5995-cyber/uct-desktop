// The Windows Jump List (right-click the taskbar button, or the Start menu entry): the same quick actions as the
// phone apps' home-screen menu (uct-ios UCTQuickActions; owner decision D4): Search, Alerts, Today, Charts. Each runs
// the app with `--uct-open=<path>` (shared/app-path.ts); a running app opens the path in place (second-instance), a
// cold start opens it as the first page. The paths are the phone apps' own, with the site's one-shot `qa=`
// instruction (website lib/quickActions.js), so one site change serves every app. The paths come from the ONE table
// of the app's pages, the `uct://` links' (shared/deep-links.ts).
import { DEEP_LINK_ROUTES } from '../shared/deep-links'

export interface JumpTask {
  title: string
  description: string
  path: string
}

export const JUMP_TASKS: readonly JumpTask[] = Object.freeze([
  { title: 'Search', description: 'Search for a ticker', path: DEEP_LINK_ROUTES.search },
  { title: 'Alerts', description: 'Your alerts', path: DEEP_LINK_ROUTES.alerts },
  { title: 'Today', description: 'Today', path: DEEP_LINK_ROUTES.today },
  { title: 'Charts', description: 'Charts', path: DEEP_LINK_ROUTES.charts },
])

/** Electron's app.setUserTasks entries for `exe` (the installed app's own executable). */
export function userTasks(exe: string) {
  return JUMP_TASKS.map((t) => ({
    program: exe,
    arguments: `--uct-open=${t.path}`,
    iconPath: exe,
    iconIndex: 0,
    title: t.title,
    description: t.description,
  }))
}
