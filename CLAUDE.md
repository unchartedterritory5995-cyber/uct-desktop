# CLAUDE.md (uct-desktop)

The Windows desktop shell (Electron) for UCT Intelligence. It loads the live website
(`https://uctintelligence.com`, repo `northstar-quarry/UCT-Dashboard`), so every website change reaches this app on
deploy with no installer. Read `docs/RESUME-HERE.md` first.

## ⛔⛔ One change, every app (owner rule, 2026-12-20)

"Any and all changes to functionality and everything that I make to the desktop app are also made on the iPhone and
Android app." The full flow is UCT-Dashboard `docs/runbooks/one-change-everywhere.md`. For this repo:

1. **Prefer the website.** A feature built in the site reaches browser, desktop, iPhone, iPad and Android at once.
   Put it in this shell only when the web platform cannot do it (pop-out windows, tray, title-bar tabs, disk).
2. **A new bridge capability is a parity decision, made in the website first.** Add it to `contract/bridge.json`
   (+ `src/shared/contract.ts`, `test/surface.test.ts` keeps them equal), then in UCT-Dashboard:
   `python tools/sync_native_contracts.py --write --ref desktop=<this branch>` and a `docs/native_capabilities.json`
   row placing desktop, ios AND android each in `platforms` / `not_applicable` / `gap` (with a reason). If the phones
   should have it too, open the matching `uct-ios` PR (both `contract/bridge.json` and `bridge.android.json`) or name
   where it is queued in `gap`.
3. **CI enforces it:** `node scripts/check-site-parity.mjs` (in `.github/workflows/ci.yml`) fails while the website's
   master copy of this contract differs, or the ledger leaves any app undecided on one of its capabilities. Merge the
   website PR first, then this one.
4. A shell-only feature with no bridge (tabs, tray, menu) still goes in the PR template's Parity table and, if it
   matters to members, in the runbook's section 8b matrix.
5. Ship: shell changes need an installer (`node scripts/release.mjs`); the site must keep working with older installed
   shells (it asks by capability, never by version).
