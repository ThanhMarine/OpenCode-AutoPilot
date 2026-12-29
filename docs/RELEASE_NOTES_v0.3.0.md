# Release Notes - OpenCode AutoPilot v0.3.0

> **Date:** 2026-12-29  
> **Tag:** `v0.3.0` (local; no git remote configured)  
> **Tests at v0.3.0:** **642/642 tests across 35 suites**; typecheck, lint, build and docs:check clean.  
> **Previous release:** `docs/RELEASE_NOTES_v0.2.0.md` (v0.2.0, 642/642 tests across 35 suites at this point).

## Summary

v0.3.0 is the free-model lifecycle release. It makes free eligibility a **time-bound lease** rather than a permanent fact, adds change watch/rotation to the next verified free model, async non-blocking catalog discovery, a human-only approvals CLI, and a `list-free` operator command. All changes remain FREE-only: no paid model is ever selected automatically, and unknown pricing is never trusted.

## Highlights

- **Free verification lease / TTL:** `FreePolicy` enforces a 24h verification lease (`verificationTtlMs`, injectable clock) on every `ELIGIBLE` verdict. An expired, missing, or invalid `verifiedAt` — or a pricing mismatch — fails closed to `INELIGIBLE_UNKNOWN`. Never paid, never unknown-by-assumption.
- **Free-model change watch & rotation:** `FreeModelWatch` transitions (`newly-free`, `expired`, `became-paid`, `became-unverified`, `removed`) are detected across catalog refreshes. `assessFreeModel` / `selectVerifiedReplacement` pick the first verified free replacement in ranked order, preserving capability ranking. The plugin preflight warns when the active free model is no longer eligible and names the replacement — it never switches silently.
- **Async non-blocking catalog:** `CatalogCache` / `fetchCatalogLines` run `opencode models` asynchronously with a timeout, share one in-flight fetch across adapters (dedupe), and never cache failures as an empty catalog. `execSync` removed from `src/`.
- **`npm run list-free`:** Lists verified-fresh free models with provider, model id, evidence and `verifiedAt` (`--json`, `--all`, `--ttl-hours N`). Does not select or switch any model.
- **`npm run approvals -- list|approve|reject`:** Human-only local decision surface for pending high-impact approvals. Requires `--by` and `--reason`; decisions go through `decideApproval` in the goal layer. Not exposed as a plugin tool (plugin exposes only read-only `autopilot_goal_status`).
- **Proactive free watch:** New config `freeVerificationTtlMs`, `modelWatchDedupeMs`, `proactiveFreeWatch` (option `watchFreeModels` / env `AUTOPILOT_FREE_WATCH`). Non-blocking; dedupes warnings per session/model/state within 5 minutes.

## Live evidence (2026-12-29, `AUTHORIZED_TEST=true`)

- v2 `session.switchModel` remains **broken server-side on OpenCode 1.19.5** (SQLite `FOREIGN KEY constraint failed` on `session_message`; v2 `prompt` missing `session_input`; v2 `wait` 503). Adapter stays disabled; verified `session.fork` is the fallback.
- Real provider `APIError` 401 → plugin `AUTH_ERROR` → checkpoint → SDK fork to metadata-verified free model → cleanup, verified in `opencode serve` (`docs/audits/AUDIT_2026-12-29_REAL_PROVIDER_FALLBACK.md`).
- Opt-in `autoContinue` live-verified: exactly one resume prompt on the forked free model, real `DONE` reply, persisted anti-duplicate marker, cleanup OK (`docs/audits/AUDIT_2026-12-29_AUTOCONTINUE_LIVE.md`).
- Quota-exhaustion capture: accepted **UNKNOWN** limitation (3 attempts returned normal `DONE`; no quota payload captured; no paid model used) (`docs/audits/AUDIT_2026-12-29_QUOTA_CAPTURE.md`).
- Mid-flight provider failure during a running tool call: **PARTIAL** (running `bash` user-abort captured; provider failure during a tool call unproven).

## Breaking changes / migration

- None at the API level. New config keys are additive with safe defaults (`freeVerificationTtlMs` defaults to 24h; `proactiveFreeWatch` defaults to `true`). No database migrations (file-based state only).

## Verification

`npm run verify` → typecheck + lint + build + docs:check + tests passed: **642/642 tests across 35 suites**.
