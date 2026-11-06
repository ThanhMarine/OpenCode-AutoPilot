# Release Checklist - OpenCode AutoPilot

> **Status:** Working baseline (Phases 0-3 core complete; observability added 2026-11-06).
> **Rule:** Do not mark an item complete without a reproducible check or evidence reference.

## 1. Pre-release gate (must all pass)

- [ ] `npm run verify` exits 0 (typecheck, lint, build, test).
- [ ] Test count recorded: **497/497 across 26 suites** (update if changed).
- [ ] No paid-model selection paths; FREE-only invariant holds (`tests/eligibility.test.ts`).
- [ ] No credentials printed in logs/reports (`src/observability/logger.ts` redaction).
- [ ] User config is never overwritten without backup (checkpoint-store pattern).

## 2. Packaging

- [ ] `npm run build` produces `dist/` with no errors.
- [ ] Plugin entry `dist/plugin/index.js` loads in a real host session (verified 2026-11-06).
- [ ] `.opencode/plugin/autopilot.js` shim points at the built entry.
- [ ] No secrets in `dist/` or committed artifacts.

## 3. Documentation

- [ ] `README.md` status line current.
- [ ] `Build_checklist.md` gate evidence current.
- [ ] `docs/SKILL_MANAGER.md` status current.
- [ ] `CHANGELOG.md` entry for this release.
- [ ] Audit docs under `docs/audits/` referenced.

## 4. Live verification (authorized only)

- [ ] `AUTHORIZED_TEST=true` available.
- [ ] Live turn tracking probe exits 0.
- [ ] Assistant evidence probe exits 0.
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