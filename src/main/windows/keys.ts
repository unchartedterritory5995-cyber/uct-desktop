// Every key the main window answers itself, as one pure table (Lane D3): main-window.ts acts on what this returns, and
// the Keyboard shortcuts list (shortcut-list.ts) is checked against it, so a key and its line in the list cannot drift.
import { pageKeyAction, type KeyPress, type PageKey } from '../../shared/page-keys'

export type TabKey = 'new-tab' | 'reopen-tab' | 'close-tab' | 'next-tab' | 'prev-tab' | 'go-to-tab' | 'back' | 'forward'
export type ShellKey = { action: TabKey; n?: number } | { action: PageKey }

export interface ShellInput extends KeyPress {
  type: string
}

/** The tab keys (unchanged from 0.1.15) and the page keys, for a keyDown. Null: the key is the page's. */
export function shellKeyAction(input: ShellInput): ShellKey | null {
  if (input.type !== 'keyDown') return null
  const ctrl = !!input.control && !input.meta
  const alt = !!input.alt
  const shift = !!input.shift
  const key = input.key
  if (ctrl && !alt && !shift && (key === 't' || key === 'T')) return { action: 'new-tab' }
  if (ctrl && !alt && shift && (key === 't' || key === 'T')) return { action: 'reopen-tab' }
  if (ctrl && !alt && !shift && (key === 'w' || key === 'W' || key === 'F4')) return { action: 'close-tab' }
  if (ctrl && !alt && key === 'Tab') return { action: shift ? 'prev-tab' : 'next-tab' }
  if (ctrl && !alt && !shift && key === 'PageDown') return { action: 'next-tab' }
  if (ctrl && !alt && !shift && key === 'PageUp') return { action: 'prev-tab' }
  if (ctrl && !alt && !shift && /^[1-9]$/.test(key)) return { action: 'go-to-tab', n: Number(key) }
  if (alt && !input.control && !shift && key === 'ArrowLeft') return { action: 'back' }
  if (alt && !input.control && !shift && key === 'ArrowRight') return { action: 'forward' }
  const page = pageKeyAction(input)
  return page ? { action: page } : null
}
