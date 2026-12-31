// CI gate (Lane D3): the Keyboard shortcuts list (src/main/shortcut-list.ts) matches the website, against its MASTER.
//
// The website (northstar-quarry/UCT-Dashboard, public) declares its keys in ONE registry,
// app/src/pages/command/shortcutRegistry.js (`SHORTCUTS`, `chordMatches`). This script fails when:
//   1. a website row of the list names a declaration the registry no longer has, or whose chord no longer answers the
//      row's key (the site moved a key: the list would lie);
//   2. one of the app's OWN keys (every app row and its "or" keys) is also a website declaration's chord, other than the
//      overlaps listed in ACKNOWLEDGED below with their reason (the shell would silently take the website's key). A
//      Ctrl key only collides with a chord that names Ctrl (`mod`, or `ctrl: true`).
//
// The registry is a self-contained module (no imports); it is read from raw.githubusercontent.com and imported as a
// data: URL. SITE_PARITY_REF=<branch> reads a website branch. Node 24 runs shortcut-list.ts directly (type stripping).
import { fileURLToPath } from 'node:url'

const SITE = 'https://raw.githubusercontent.com/northstar-quarry/UCT-Dashboard'
const REGISTRY = 'app/src/pages/command/shortcutRegistry.js'

/** An app key that is also a website chord, on purpose. Each needs its reason. */
export const ACKNOWLEDGED = Object.freeze({
  // app.tab is the TOUCH tier's (iPad / phone hardware keyboard): it never acts at desktop width, where Ctrl+1-9 are tabs.
  'go-to-tab app.tab': 'touch tier only on the website',
  // (2026-12-30) `chart.hiddenFind` / `chart.hiddenTab` only HEAR the find keys and never prevent them: a chart kept hidden
  // is left out of the find that follows. Ctrl+F still reaches the page first (installFindKey). F3 does not: after Ctrl+F
  // the hidden charts are out already; a find opened with F3 alone can match a hidden chart's text.
  'find chart.hiddenFind': 'the website only listens; the page hears Ctrl+F before the app opens its bar',
  'find-next chart.hiddenTab': 'the website only listens; Ctrl+F already left the hidden charts out',
  'find-prev chart.hiddenTab': 'the website only listens; Ctrl+F already left the hidden charts out',
  // (2026-12-22) 'reopen-tab voice.trainMe' is gone: the website moved Train Me from Ctrl+Shift+T to Ctrl+Shift+X
  // (UCT-Dashboard #6080), so Reopen closed tab no longer takes a website key.
})

const CODES = { '/': 'Slash', '`': 'Backquote', '=': 'Equal', '-': 'Minus', Tab: 'Tab', F3: 'F3', F4: 'F4', F5: 'F5', ArrowLeft: 'ArrowLeft', ArrowRight: 'ArrowRight', PageUp: 'PageUp', PageDown: 'PageDown', Escape: 'Escape' }

/** A row's sample press as the KeyboardEvent the page would see. */
export function toEvent(p) {
  const k = p.key
  const code = p.code ?? (/^[a-z]$/i.test(k) ? `Key${k.toUpperCase()}` : /^[0-9]$/.test(k) ? `Digit${k}` : CODES[k])
  return { type: 'keydown', key: k, code, ctrlKey: !!p.control, shiftKey: !!p.shift, altKey: !!p.alt, metaKey: false, repeat: false }
}

/** Every failure, as a sentence. Pure: the tests feed it a planted registry. */
export function shortcutErrors(registry, sections, acknowledged = ACKNOWLEDGED) {
  const errors = []
  const decls = registry.SHORTCUTS || []
  const matches = (d, ev) => !d.observe && registry.chordMatches(d.chord, ev, { isMac: false })
  for (const sec of sections) {
    for (const row of sec.rows) {
      if (row.site) {
        const d = decls.find((x) => x.id === row.site)
        if (!d) errors.push(`"${row.keys}" (${row.label}): the website registry has no declaration "${row.site}"`)
        else if (!matches(d, toEvent(row.press))) errors.push(`"${row.keys}" (${row.label}): "${row.site}" no longer answers that key on the website`)
        continue
      }
      for (const p of [row.press, ...(row.also || [])]) {
        const ev = toEvent(p)
        for (const d of decls) {
          if (!matches(d, ev)) continue
          // A chord that never names Ctrl (a palette's bare Tab trap, the screener's PageDown) is not a claim on a
          // Ctrl key: Ctrl+Tab / Ctrl+PgDn were the browser's before they were ours.
          if (ev.ctrlKey && !d.chord.mod && d.chord.ctrl !== true) continue
          if (acknowledged[`${row.action} ${d.id}`]) continue
          errors.push(`the app's "${row.keys}" (${row.action}, ${p.key}) is also the website's "${d.id}": the desktop app takes it before the page`)
        }
      }
    }
  }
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

async function main() {
  const ref = process.env.SITE_PARITY_REF || 'master'
  const src = await fetchText(REGISTRY, ref)
  if (/^\s*import\s/m.test(src)) throw new Error(`${REGISTRY} now imports other modules: this check reads it alone (update it)`)
  const registry = await import(`data:text/javascript;base64,${Buffer.from(src).toString('base64')}`)
  const { SHORTCUT_SECTIONS } = await import('../src/main/shortcut-list.ts')
  const errors = shortcutErrors(registry, SHORTCUT_SECTIONS)
  if (errors.length) {
    console.error(`site shortcuts: ${errors.length} problem(s) against UCT-Dashboard@${ref}`)
    for (const e of errors) console.error(`  - ${e}`)
    process.exit(1)
  }
  const n = SHORTCUT_SECTIONS.flatMap((s) => s.rows).length
  console.log(`site shortcuts: OK (${n} rows; website keys match ${REGISTRY}@${ref}, no new overlap with the app's keys)`)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    console.error(`site shortcuts: ${e.message}`)
    process.exit(1)
  })
}
