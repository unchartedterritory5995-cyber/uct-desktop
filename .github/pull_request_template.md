## What changed

<!-- What a member sees, or what the shell does differently. -->

## Parity: every app (UCT-Dashboard docs/runbooks/one-change-everywhere.md)

The website is shared by every app; THIS repo is the Windows desktop shell only. A shell-only change does not reach
the iPhone, iPad or Android apps by itself, so say what they get.

| Client | Status (works · n/a and why · gap + where queued) | How checked |
|---|---|---|
| Desktop app (this change) | | `npm run check`, the installed app |
| Web (browser) | | |
| iPhone / iPad app (uct-ios) | | |
| Android app (uct-ios) | | |

- [ ] Bridge change? `contract/bridge.json` updated, AND the website PR that vendors it (`python tools/sync_native_contracts.py --write --ref desktop=<this branch>`) and decides it for desktop, iOS AND Android in `docs/native_capabilities.json` is merged first (`node scripts/check-site-parity.mjs` in CI fails until then)
- [ ] A capability the phones should also have: the matching `uct-ios` PR (bridge method in both `contract/bridge.json` and `contract/bridge.android.json`), or a `gap` row naming where it is queued
- [ ] Release: needs an installer (`node scripts/release.mjs`)? Yes / no

## Tests

<!-- What ran, and how a new guard was proven able to fail. -->
