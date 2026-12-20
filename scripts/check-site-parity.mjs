// CI gate: this shell's bridge contract is known to the website, and decided for EVERY app (owner rule 2026-12-20:
// "any and all changes ... to the desktop app are also made on the iPhone and Android app").
//
// The website (northstar-quarry/UCT-Dashboard, public) keeps a copy of each shell's contract under
// tests/fixtures/<platform>_bridge.json and ONE ledger, docs/native_capabilities.json, where every capability places
// each app (desktop, ios, android) in exactly one of `platforms` / `not_applicable` / `gap`, with a reason. This
// script fails when, against the website's MASTER:
//   1. this repo's contract declares a capability or method the website's copy lacks (the site has not vendored it:
//      run `python tools/sync_native_contracts.py --write --ref <platform>=<this branch>` there first), or the copy
//      carries one this contract dropped;
//   2. a capability this contract declares has no ledger row, or the row does not list this app in `platforms`;
//   3. a ledger row for one of this contract's capabilities leaves any app undecided.
// So a capability added to ONE shell cannot merge until the website PR has decided what the other apps get.
// The order of work: docs/runbooks/one-change-everywhere.md (UCT-Dashboard), section 3.
//
// Same file in uct-desktop and uct-ios; only CONTRACTS differs. SITE_PARITY_REF=<branch> reads a website branch.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const CONTRACTS = { desktop: 'contract/bridge.json' }
const APPS = ['desktop', 'ios', 'android']
const DECISIONS = ['platforms', 'not_applicable', 'gap']
const SITE = 'https://raw.githubusercontent.com/northstar-quarry/UCT-Dashboard'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

async function fetchJson(path, ref) {
  let last
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const r = await fetch(`${SITE}/${ref}/${path}`, { headers: { 'cache-control': 'no-cache' } })
      if (r.ok) return await r.json()
      last = new Error(`HTTP ${r.status}`)
    } catch (e) {
      last = e
    }
    await new Promise((res) => setTimeout(res, 2000 * attempt))
  }
  throw new Error(`could not read ${path}@${ref} from the website repo: ${last?.message}`)
}

/** Every failure, as a sentence. Pure: the tests feed it planted contracts. */
export function parityErrors(platform, mine, siteCopy, ledger) {
  const errors = []
  const where = `${platform}`
  const set = (x) => new Set(x || [])
  for (const key of ['capabilities', 'methods']) {
    const a = set(mine[key])
    const b = set(siteCopy[key])
    for (const n of a) if (!b.has(n)) errors.push(`${where}: ${key === "capabilities" ? "capability" : "method"} "${n}" is not in the website's tests/fixtures/${platform}_bridge.json (vendor it there first)`)
    for (const n of b) if (!a.has(n)) errors.push(`${where}: the website's copy still lists ${key === "capabilities" ? "capability" : "method"} "${n}" that this contract dropped (re-vendor; a released shell may still answer it)`)
  }
  const said = { ...(mine.unsupported || {}), ...(mine.conditional || {}) }
  for (const cap of mine.capabilities || []) {
    const row = ledger[cap]
    if (!row) {
      errors.push(`${where}: capability "${cap}" has no row in the website's docs/native_capabilities.json`)
      continue
    }
    if (!(row.platforms || []).includes(platform)) errors.push(`${where}: the ledger row for "${cap}" does not list ${platform} in platforms`)
  }
  for (const cap of [...(mine.capabilities || []), ...Object.keys(said)]) {
    const row = ledger[cap]
    if (!row) continue
    for (const app of APPS) {
      const homes = DECISIONS.filter((k) => (k === 'platforms' ? (row[k] || []).includes(app) : app in (row[k] || {})))
      if (homes.length !== 1) errors.push(`${where}: the ledger leaves ${app} undecided on "${cap}" (found ${homes.join('+') || 'none'}; want exactly one of platforms / not_applicable / gap)`)
    }
  }
  // Only `unsupported` forbids listing this shell in `platforms`: a `conditional` capability is reported by SOME
  // builds (Android native-push with google-services.json), so the row may list it (the site keeps its fallback)
  // or carry a gap.
  for (const cap of Object.keys(mine.unsupported || {})) {
    const row = ledger[cap]
    if (row && (row.platforms || []).includes(platform)) errors.push(`${where}: this contract says it lacks "${cap}" but the ledger lists ${platform} in platforms`)
  }
  return errors
}

async function main() {
  const ref = process.env.SITE_PARITY_REF || 'master'
  const ledger = (await fetchJson('docs/native_capabilities.json', ref)).capabilities
  const errors = []
  for (const [platform, file] of Object.entries(CONTRACTS)) {
    const mine = JSON.parse(readFileSync(join(root, file), 'utf8'))
    const site = await fetchJson(`tests/fixtures/${platform}_bridge.json`, ref)
    errors.push(...parityErrors(platform, mine, site, ledger))
  }
  if (errors.length) {
    console.error(`site parity: ${errors.length} problem(s) against UCT-Dashboard@${ref}`)
    for (const e of errors) console.error(`  - ${e}`)
    console.error('How: docs/runbooks/one-change-everywhere.md in UCT-Dashboard (section 3).')
    process.exit(1)
  }
  console.log(`site parity: OK (${Object.keys(CONTRACTS).join(', ')} contract(s) vendored and decided for every app at UCT-Dashboard@${ref})`)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    console.error(`site parity: ${e.message}`)
    process.exit(1)
  })
}
