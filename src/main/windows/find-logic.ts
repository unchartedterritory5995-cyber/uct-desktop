// Find in page (Lane D3): the pure half. find-bar.ts draws the bar and calls Electron; this decides what each typed
// letter, Enter and F3 asks of `webContents.findInPage`, which result is current, and where the bar sits.

/** The bar's size in window px (pages/find.html draws its panel to fill it). */
export const FIND_BAR = { width: 372, height: 46, margin: 12 } as const

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** Top right of the page, under the title bar (`top`), as Chrome's; never wider than the window. */
export function findBarRect(contentWidth: number, top: number): Rect {
  const width = Math.max(0, Math.min(FIND_BAR.width, contentWidth - 2 * FIND_BAR.margin))
  return { x: Math.max(0, contentWidth - width - FIND_BAR.margin), y: top, width, height: FIND_BAR.height }
}

/** What to ask of the page: Electron's findInPage(text, options), or stop (empty text clears the highlights). */
export type FindRequest = { kind: 'find'; text: string; options: { forward: boolean; findNext: boolean; matchCase: false } } | { kind: 'stop' }

export interface FindResult {
  requestId: number
  activeMatchOrdinal: number
  matches: number
  finalUpdate: boolean
}

/**
 * One find session (one bar on one page). Electron's `findNext` is TRUE for the first request of a new text (a new
 * session) and FALSE for the next/previous match of the same text (its docs: "Whether to begin a new text finding
 * session with this request").
 */
export function createFindSession() {
  let text = ''
  let latest = 0 // the request id of the newest find; older results are stale
  let shown: { active: number; matches: number } | null = null

  return {
    /** The member typed (`next` false) or pressed Enter / F3 / an arrow (`next` true). */
    request(newText: string, forward: boolean, next: boolean): FindRequest {
      const same = newText === text
      text = newText
      if (!newText) {
        latest = 0
        shown = null
        return { kind: 'stop' }
      }
      return { kind: 'find', text: newText, options: { forward, findNext: !(same && next), matchCase: false } }
    },
    /** findInPage's return value: the id its results will carry. */
    sent(requestId: number): void {
      latest = requestId
    },
    /** A 'found-in-page' result: true when it is the newest request's (the bar shows it). */
    result(r: FindResult): boolean {
      if (!text || r.requestId !== latest) return false
      shown = { active: r.activeMatchOrdinal, matches: r.matches }
      return true
    },
    label(): string {
      return resultLabel(text, shown)
    },
    text: () => text,
    reset(): void {
      text = ''
      latest = 0
      shown = null
    },
  }
}

/** "3 of 12", "No results", or nothing while the box is empty or the first answer has not come. */
export function resultLabel(text: string, shown: { active: number; matches: number } | null): string {
  if (!text || !shown) return ''
  if (shown.matches <= 0) return 'No results'
  return `${Math.max(1, shown.active)} of ${shown.matches}`
}
