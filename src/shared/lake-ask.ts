// The lake mirror's piece ask (DT1): what the page may ask the shell for, checked the same way in the preload and in the
// main process (anything can send on a channel). No Node import: the preload bundles this file.

export const LAKE_SERIES = ['1', '5', '15', '30', '60', '60e'] as const
export type LakeSeries = (typeof LAKE_SERIES)[number]
/** The largest piece asked (the edge's MAX_PIECE_BYTES). */
export const MAX_PIECE_BYTES = 16 * 1024 * 1024

export interface LakeAsk { series: LakeSeries; enc: string; period: string; c: number; o: number; n: number }
export interface LakePiece { header: string; body: ArrayBuffer }

const SYMBOL_RE = /^s-(?:[A-Z0-9]|_[0-9A-F]{2}){1,64}$/
const PERIOD_RE: Record<string, RegExp> = { '1': /^\d{4}-(0[1-9]|1[0-2])$/, '5': /^\d{4}Q[1-4]$/ }
const YEAR_RE = /^\d{4}$/
export const periodOk = (series: string, period: unknown): period is string =>
  typeof period === 'string' && (PERIOD_RE[series] || YEAR_RE).test(period)
export const uint = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0

/** An index ask (DT1 step 3): one encoded symbol name exactly as the edge spells it (`s-BRK_2EB`), or null. */
export function toLakeEnc(u: unknown): string | null {
  return typeof u === 'string' && SYMBOL_RE.test(u) ? u : null
}

/** The ask, exactly as the edge would accept it, or null. Checked in the preload AND here (anything can send). */
export function toLakeAsk(u: unknown): LakeAsk | null {
  if (!u || typeof u !== 'object') return null
  const { series, enc, period, c, o, n } = u as Record<string, unknown>
  if (typeof series !== 'string' || !(LAKE_SERIES as readonly string[]).includes(series)) return null
  if (typeof enc !== 'string' || !SYMBOL_RE.test(enc) || !periodOk(series, period)) return null
  if (!uint(c) || c > 0xffffffff || !uint(o) || !uint(n) || n < 10 || n > MAX_PIECE_BYTES) return null
  return { series: series as LakeSeries, enc, period, c, o, n }
}
