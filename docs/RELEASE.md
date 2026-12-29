# Release Checklist - OpenCode AutoPilot

> **Status:** Working baseline (Phases 0-3 core complete; Phase 1 hardening completed 2026-12-28; v0.3.0 free-model lifecycle completed 2026-12-29).
> **Rule:** Do not mark an item complete without a reproducible check or evidence reference.

## 1. Pre-release gate (must all pass)

- [x] `npm run verify` exits 0 (typecheck, lint, build, docs:check, test) - verified 2026-12-29.
- [x] Test count recorded: **642/642 across 35 suites** (update if changed; `npm run docs:check` enforces agreement across status docs and the test tree).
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

- [x] Live v2 `session.switchModel` probe (`AUTHORIZED_TEST=true npm run probe:switch-model` after build) ran 2026-12-28; 2026-12-29 server-log diagnosis showed the v2 API is broken server-side on OpenCode 1.19.5 (`switchModel` SQLite `FOREIGN KEY constraint failed` on `session_message`; v2 `prompt` `no such table: session_input`; v2 `wait` 503). Adapter stays disabled; verified `session.fork` remains default fallback. Evidence: `docs/audits/AUDIT_2026-12-28_SWITCH_MODEL_LIVE.md`.
- [x] Real provider `session.error` capture and live plugin fallback verified 2026-12-29: OpenRouter free model returned real `APIError` 401; in `opencode serve` mode plugin classified `AUTH_ERROR`, persisted checkpoint/runtime state, forked via SDK to metadata-verified free model `openrouter/z-ai/glm-5.3:free`, cleaned up (`docs/audits/AUDIT_2026-12-29_REAL_PROVIDER_FALLBACK.md`).
- [x] Opt-in `autoContinue` live-verified 2026-12-29: real `APIError` 401 → classify → checkpoint → SDK fork to metadata-verified free model → exactly one resume prompt → real `DONE` reply → persisted anti-duplicate marker → cleanup (`docs/audits/AUDIT_2026-12-29_AUTOCONTINUE_LIVE.md`).
- [x] Quota-exhaustion capture: accepted **UNKNOWN** limitation — 2026-12-29 attempts returned normal `DONE`, no quota-exhaustion payload captured; no paid model used, no deliberate quota exhaustion (`docs/audits/AUDIT_2026-12-29_QUOTA_CAPTURE.md`). Mid-flight provider failure during a running tool call remains **PARTIAL** (`docs/audits/AUDIT_2026-12-29_MIDFLIGHT_TOOL_LIVE.md`). Retry conditions: newer OpenCode version with fixed v2 API, different provider, or authorized live probe.
- [x] Proactive free-model rotation (v0.3.1): `FallbackPolicy.decide` skips RETRY and switches immediately to the verified free replacement when `rotationPending` matches the failed model; no paid/unknown model selected automatically (`tests/fallback.test.ts`).
- [x] Headless `opencode run` limitation: exits before async recovery (checkpoint → fork → resume) completes; all live fallback evidence captured in `opencode serve` mode. Not an AutoPilot behavior gap; environment limitation of OpenCode 1.19.5 (`docs/FALLBACK_POLICY.md`).

## 3. Documentation

- [x] `README.md` status line current (updated 2026-12-29; includes v0.3.0 free-model lifecycle).
- [x] `Build_checklist.md` gate evidence current (updated 2026-12-29).
- [x] `docs/SKILL_MANAGER.md` status current (core complete 2026-11-06; enhancements complete).
- [x] `CHANGELOG.md` entry for v0.3.0 (2026-12-29: free-model TTL/watch, async catalog, list-free, approvals CLI).
- [x] Release notes: `docs/RELEASE_NOTES_v0.3.0.md` (v0.3.0), `docs/RELEASE_NOTES_v0.2.0.md` (v0.2.0), `docs/RELEASE_NOTES_v0.1.0.md` (historical v0.1.0 snapshot).
- [x] Audit docs under `docs/audits/` referenced (including 2026-12-28/29 live probes and `AUDIT_2026-12-29_AUTOCONTINUE_LIVE.md`).

## 4. Live verification (authorized only)

- [x] `AUTHORIZED_TEST=true` explicitly set by the operator (standing authorization; used for 2026-12-28/29 probes).
- [x] Live turn tracking probe exits 0 (verified 2026-11-03; `AUDIT_2026-11-03_TURN_TRACKING.md`).
- [x] Assistant evidence probe exits 0 (verified 2026-11-06; `AUDIT_2026-11-06_ASSISTANT_EVIDENCE.md`).
- [x] v2 `switchModel` probe recorded in `docs/audits/` before enabling the switch adapter (probe ran 2026-12-28 and diagnosed broken on OpenCode 1.19.5; adapter remains disabled).
- [x] Session and workspace cleaned up after probes (all 2026-12-28/29 audit entries record cleanup).

## 5. Release steps

1. Run `npm run verify`.
2. Update version in `package.json` if shipping a tagged release.
3. Tag: `git tag -a vX.Y.Z -m "..."`.
4. Push tag and release notes.

## 6. Rollback

- Revert to previous tag; restore user config from backup created by checkpoint-store.
- No database migrations in this project (file-based state only).
EOF