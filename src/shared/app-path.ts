// A same-origin app path the shell may ask a page to open: an alert notification's target, or a Jump List task. Never
// a URL: no scheme, no host ('//x'), no backslash (Chromium reads '\' as '/'), no control character, no server path
// (/api/...), at most MAX_PATH characters. The preload and the main process both check it (the preload is not the only
// thing that can send on a channel); the website checks it again (lib/desktopBridge.js).

export const MAX_PATH = 512

export function toAppPath(p: unknown): string | null {
  if (typeof p !== 'string' || p.length === 0 || p.length > MAX_PATH) return null
  if (p[0] !== '/' || p[1] === '/' || p[1] === '\\') return null
  // eslint-disable-next-line no-control-regex
  if (/[\\\u0000-\u001f\u007f]/.test(p)) return null
  if (/^\/api(\/|$|\?|#)/i.test(p)) return null
  return p
}

/** The Jump List's switch (`--uct-open=/today?qa=search`): the path it carries, or null. */
export const OPEN_SWITCH = '--uct-open='

export function openPathFromArgv(argv: readonly string[]): string | null {
  for (const a of argv) if (typeof a === 'string' && a.startsWith(OPEN_SWITCH)) return toAppPath(a.slice(OPEN_SWITCH.length))
  return null
}
