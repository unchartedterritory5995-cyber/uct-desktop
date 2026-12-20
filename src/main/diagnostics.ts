// Text a member can paste into a support message. Everything passes through scrub() first.

const RULES: [RegExp, string][] = [
  [/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer [removed]'],
  // Authorization: <scheme> <credentials> (Basic, Digest, Token...) or a bare value.
  [/\b((?:proxy-)?authorization)(["']?)\s*[:=]\s*["']?(?:(?:Basic|Digest|Bearer|Token|Negotiate)\s+)?[^\s"',;]+/gi, '$1: [removed]'],
  // Cookie headers: name=value pairs separated by semicolons.
  [/\b((?:set-)?cookie)(["']?)\s*[:=]\s*["']?[^\s;="']+=[^\s;"']*(?:;\s*[^\s;="']+=[^\s;"']*)*/gi, '$1: [removed]'],
  // key=value, key: value and JSON "key":"value" for secret-looking keys.
  [/(["']?)\b([A-Za-z_-]*(?:token|secret|password|passwd|pwd|apikey|api_key|key|session|sid|cookie)[A-Za-z_-]*)\1\s*[=:]\s*(?:"[^"]*"|'[^']*'|[^\s&,;"']+)/gi, '$2=[removed]'],
  [/\b(?:sk|pk|rk|whsec)_[A-Za-z0-9_]{8,}/g, '[removed-key]'],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[removed-email]'],
  // Windows profile paths carry the account name (C:\Users\<name>\..., also with forward slashes).
  [/([A-Za-z]:[\\/]+Users[\\/]+)[^\\/\s"']+/gi, '$1[user]'],
  [/(https?:\/\/[^\s?#]+)[?#][^\s]*/g, '$1'],
  [/\b[A-Za-z0-9+/_-]{40,}={0,2}/g, '[removed-long-value]'],
]

export function scrub(text: string): string {
  return RULES.reduce((t, [re, to]) => t.replace(re, to), text)
}

export interface ProcessMetric {
  type: string
  pid: number
  memoryKb: number
  cpuPercent: number
  note?: string
}

export interface DiagnosticsInput {
  appVersion: string
  versions: { electron: string; chrome: string; node: string }
  platform: string
  metrics: ProcessMetric[]
  /** Size of the persist:uct HTTP cache, from session.getCacheSize(). */
  cacheBytes: number
  /** Newest event-log lines (already scrubbed once; scrubbed again here). */
  events?: string[]
  /** The history lake mirror (DT1, lake-mirror.ts): null/absent = off in this build. */
  lake?: LakeDiag | null
}

export interface LakeDiag {
  packs: number
  heldBytes: number
  bySeries: Record<string, number>
  stats: { asked: number; local: number; noPack: number; mismatch: number; errors: number }
  lastPass: { at: number; fetched: number; failed: number; reason?: string } | null
  index?: { last: string | null; etag: string | null; count: number; asOf: string | null; checkedAt: number | null; asked: number; local: number; stale: number; missing: number }
}

/** One line a member can paste: what the lake mirror holds and how its piece reads went. */
export function formatLakeDiag(l: LakeDiag | null | undefined): string {
  if (!l) return 'Lake mirror: off'
  const series = Object.entries(l.bySeries).map(([s, n]) => `${s}:${n}`).join(',') || '-'
  const pass = l.lastPass ? ` lastPass=${new Date(l.lastPass.at).toISOString()} fetched=${l.lastPass.fetched} failed=${l.lastPass.failed}${l.lastPass.reason ? ` reason=${l.lastPass.reason}` : ''}` : ' lastPass=none'
  const s = l.stats
  const ix = l.index ? ` index=${l.index.last ?? 'none'} count=${l.index.count} asOf=${l.index.asOf ?? '-'} checked=${l.index.checkedAt ? new Date(l.index.checkedAt).toISOString() : '-'} idxLocal=${l.index.local}/${l.index.asked} idxStale=${l.index.stale}` : ''
  return `Lake mirror: packs=${l.packs} heldMb=${Math.round(l.heldBytes / 1048576)} series=${series} asked=${s.asked} local=${s.local} noPack=${s.noPack} mismatch=${s.mismatch} errors=${s.errors}${pass}${ix}`
}

export function buildDiagnostics(d: DiagnosticsInput): string {
  const lines = [
    `UCT Intelligence ${d.appVersion}`,
    `Electron ${d.versions.electron}, Chrome ${d.versions.chrome}, Node ${d.versions.node}`,
    `Platform ${d.platform}`,
    `Partition cache bytes: ${d.cacheBytes}`,
    formatLakeDiag(d.lake),
    'Processes:',
    ...d.metrics.map((m) => `  ${m.type} pid=${m.pid} memoryKb=${m.memoryKb} cpu=${m.cpuPercent}${m.note ? ` ${m.note}` : ''}`),
    ...(d.events && d.events.length ? ['Recent events:', ...d.events.map((e) => `  ${e}`)] : []),
  ]
  return scrub(lines.join('\n'))
}
