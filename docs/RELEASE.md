# Release Checklist - OpenCode AutoPilot

> **Status:** Working baseline (Phases 0-3 core complete; Phase 1 hardening completed 2026-12-28).
> **Rule:** Do not mark an item complete without a reproducible check or evidence reference.

## 1. Pre-release gate (must all pass)

- [x] `npm run verify` exits 0 (typecheck, lint, build, docs:check, test) - verified 2026-12-28.
- [x] Test count recorded: **547/547 across 31 suites** (update if changed; `npm run docs:check` enforces agreement across status docs and the test tree).
- [x] No paid-model selection paths; FREE-only invariant holds (`tests/eligibility.test.ts`, `tests/provider-adapters.test.ts`).
- [x] Metadata failures fail closed to `INELIGIBLE_UNKNOWN`; suffix alone is not trusted (`tests/provider-adapters.test.ts`, `tests/plugin-state.test.ts`).
- [x] No credentials printed in logs/reports (`src/observability/logger.ts` redaction, `tests/plugin-security.test.ts`).
- [x] User config is never overwritten without backup (checkpoint-store pattern).
- [x] Plugin shim smoke test passes and built entry imports cleanly (`tests/plugin-shim.test.ts`).

## 2. Packaging

- [x] `npm run build` produces `dist/` with no errors.
- [x] Plugin entry `dist/plugin/index.js` loads in a real host session (verified 2026-11-06).
- [x] `.opencode/plugin/autopilot.mjs` shim imports `../../dist/plugin/index.js` (fixed and tested 2026-12-28).
- [x] No secrets in `dist/` or committed artifacts (validator: repository scan; no secrets observed).

### Optional / evidence-gated

- [ ] Live v2 `session.switchModel` probe (`AUTHORIZED_TEST=true npm run probe:switch-model` after build): runtime exposure/behavior **UNKNOWN**. Default fallback remains `session.fork`; adapter is verified-gated.
- [ ] Real quota-exhaustion / mid-flight interruption capture: **UNKNOWN** (not authorized/exhausted).

## 3. Documentation

- [ ] `README.md` status line current.
- [ ] `Build_checklist.md` gate evidence current.
- [ ] `docs/SKILL_MANAGER.md` status current.
- [ ] `CHANGELOG.md` entry for this release.
- [ ] Audit docs under `docs/audits/` referenced.

## 4. Live verification (authorized only)

- [ ] `AUTHORIZED_TEST=true` explicitly set by the operator.
- [ ] Live turn tracking probe exits 0.
- [ ] Assistant evidence probe exits 0.
- [ ] v2 `switchModel` probe recorded in `docs/audits/` before enabling the switch adapter.
- [ ] Session and workspace cleaned up after probes.

## 5. Release steps

1. Run `npm run verify`.
2. Update version in `package.json` if shipping a tagged release.
3. Tag: `git tag -a vX.Y.Z -m "..."`.
4. Push tag and release notes.

## 6. Rollback

- Revert to previous tag; restore user config from backup created by checkpoint-store.
- No database migrations in this project (file-based state only).
EOF