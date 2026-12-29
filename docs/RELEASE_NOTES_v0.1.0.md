# Release Notes - OpenCode AutoPilot v0.1.0

> **Date:** 2026-11-06 (historical release snapshot)
> **Tag:** `v0.1.0` (local)
> **Tests at v0.1.0:** 507/507 across 26 suites; typecheck, lint and build clean.
> **Current post-hardening verify (2026-12-29):** 643/643 across 35 suites — see `docs/RELEASE.md` and `docs/ENVIRONMENT_AUDIT.md` §9.

## Summary

OpenCode AutoPilot v0.1.0 delivers a free-only model discovery, ranking and
fallback system for OpenCode, with a live plugin entry point, goal/task
orchestration, and a Skill Manager. All core phases (0-3) are implemented and
verified, plus production hardening (observability and release tooling).

## Highlights

- **Free-only model pipeline:** discovery (OpenCode Zen + OpenRouter), eligibility,
  capability ranking, availability monitoring, fallback policy with real SDK session fork.
- **Plugin:** reacts to `session.error` / `session.idle` / `chat.message`; checkpoint
  persistence; opt-in auto-continue (refused for tool-using turns); goal tracking on by
  default with read-only `autopilot_goal_status` tool.
- **Goal orchestration:** task state machine, acceptance criteria, progress reports,
  checkpoint + fork context retention, assistant evidence on turn completion.
- **Skill Manager (Phase 3):** validated registry, read-only `SKILL.md` discovery with
  atomic refresh, intent matching, compatibility checks, recommendation/activation split
  with approval gate, usage/outcome/failure tracking, disable/rollback, credential
  isolation, advisory pattern + semantic content scanner.
- **Enhancements:** usage history persistence (`SkillUsageStore`), cache/freshness
  (`SkillCatalog`), semantic content analysis (`analyzeSkillSemantics`).
- **Observability:** structured redacting logger (`createLogger`) and metrics collector
  (`MetricsCollector`), wired into the plugin; `npm run verify` gate.
- **Availability/classification hardening:** `classifyErrorSignals` now handles provider error
  codes (`QUOTA_EXHAUSTED`, `RATE_LIMITED`, `AUTH_FAILED`, `MODEL_NOT_FOUND`, etc.),
  `status`/`statusCode` aliases, and `isRetryable` fallback → `PROVIDER_UNAVAILABLE`.
  Quota-exhaustion classification is unit-tested; real payload capture remains UNKNOWN
  (live provider calls hang in this environment — see `docs/audits/AUDIT_2026-11-06_ERROR_VARIANTS.md`).

## Safety

- FREE models only; never auto-selects paid models; unknown pricing is ineligible.
- No credentials printed, copied into reports, or persisted.
- No user config overwritten without backup; no OpenCode source modified.
- No recovery claims beyond what integration tests support.

## Known limitations (honest)

- Mid-flight interruption: **PARTIAL** (unit/integration covered; a real streamed turn killed at 8 s captured 2026-12-28 in `docs/audits/AUDIT_2026-12-28_MIDFLIGHT_LIVE.md`; interrupted tool execution and end-to-end resume still unproven).
- Quota-exhaustion detection logic is unit-tested for quota-exhausted codes and
  `isRetryable` signals; real end-to-end quota-exhausted payload capture is
  **UNKNOWN** (2026-12-29 capture attempt 3 returned a normal `DONE` response; see
  `docs/audits/AUDIT_2026-12-29_QUOTA_CAPTURE.md` and `docs/audits/AUDIT_2026-11-06_ERROR_VARIANTS.md`).
- Real structured `session.error` payload: **VERIFIED for auth/unknown variants** — real `UnknownError` (2026-11-06) and real OpenRouter `APIError` 401 (2026-12-29) captured, with live `opencode serve` plugin fallback verified for the 401 (`docs/audits/AUDIT_2026-12-29_REAL_PROVIDER_FALLBACK.md`); quota/rate-limit live variants remain UNKNOWN.
- v2 `session.switchModel`: **BROKEN server-side on OpenCode 1.19.5** (SQLite `FOREIGN KEY constraint failed` on `session_message`; v2 prompt missing `session_input` table); adapter remains disabled and fork remains the verified path (`docs/audits/AUDIT_2026-12-28_SWITCH_MODEL_LIVE.md`).
- Content scanner is advisory; paraphrased attacks can evade it.

## Verification

```powershell
npm run verify   # typecheck + lint + build + test
```

Result at v0.1.0: **507/507 tests across 26 suites**, all green.
Current post-hardening result (2026-12-29): **643/643 tests across 35 suites**, all green.

## Live evidence

- `docs/audits/AUDIT_2026-11-02_LIVE_VERIFICATION.md`
- `docs/audits/AUDIT_2026-11-03_TURN_TRACKING.md`
- `docs/audits/AUDIT_2026-11-06_ASSISTANT_EVIDENCE.md`
- `docs/audits/AUDIT_2026-11-06_SKILL_DISCOVERY.md`
- `docs/audits/AUDIT_2026-11-06_SKILL_CONTENT_SCAN.md`
- `docs/audits/AUDIT_2026-11-06_ERROR_VARIANTS.md`
- `docs/audits/AUDIT_2026-11-06_SESSION_ERROR.md`
- `docs/audits/AUDIT_2026-11-06_LIVE_INTEGRATION_REVERIFY.md`
- `docs/audits/AUDIT_2026-11-06_QUOTA_CAPTURE.md`
- `docs/audits/AUDIT_2026-11-06_MIDFLIGHT.md`
- `docs/audits/AUDIT_2026-12-28_SWITCH_MODEL_LIVE.md`
- `docs/audits/AUDIT_2026-12-28_MIDFLIGHT_LIVE.md`
- `docs/audits/AUDIT_2026-12-29_QUOTA_CAPTURE.md`
- `docs/audits/AUDIT_2026-12-29_REAL_PROVIDER_FALLBACK.md`

## Upgrade notes

- No database migrations; state is file-based under `.opencode-autopilot/`.
- User config is never overwritten without backup (checkpoint-store pattern).
- Tag is local only; push with `git push origin v0.1.0` once a remote is configured.