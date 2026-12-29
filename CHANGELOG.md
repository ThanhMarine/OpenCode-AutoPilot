# Changelog

All notable changes to OpenCode AutoPilot are documented here.

## 2026-12-29 - v0.5.0 classification + mid-flight verification

- **Quota/rate-limit classification verified (unit):** `classifyErrorSignals` tested directly with 13 cases covering provider codes (QUOTA/EXHAUSTED/BILLING/CREDIT/RATE/429), HTTP statuses (402/401/403), text signals (quota/insufficient credits/billing/too many requests), retry-after header, and UNKNOWN default. Live quota capture remains accepted UNKNOWN (no paid model used, no deliberate quota exhaustion). (`src/availability/classification.ts`, `tests/availability.test.ts`)
- **Mid-flight provider failure tested:** integration tests for quota exhaustion (402 → FALLBACK), auth error (ProviderAuthError → FALLBACK), and no-replacement → PAUSE with checkpoint preserved. Provider failure during a running tool call remains PARTIAL. (`tests/plugin.test.ts`)
- **Tests:** 643/643 across 35 suites (+19 tests vs v0.4.0); `npm run verify` clean.

## 2026-12-29 - v0.4.0 proactive rotation + honest limitations

- **Rotation-aware fallback:** `FallbackPolicy.decide` accepts `rotationPending`; when it matches the failed model, skips RETRY and switches immediately to the verified free replacement (`toModel`). If no replacement exists, pauses instead of selecting paid. `FallbackEngine.handleFailure` forwards rotation intent; orchestrator passes it from `RuntimeStateStore.getRotationPending()`. (`src/fallback/policy.ts`, `src/fallback/engine.ts`, `src/plugin/orchestrator.ts`, `tests/fallback.test.ts`)
- **Headless `opencode run` limitation documented:** exits before async recovery completes; all live fallback evidence captured in `opencode serve` mode. Not an AutoPilot behavior gap. (`docs/FALLBACK_POLICY.md`, `docs/RELEASE.md`)
- **Quota UNKNOWN retry conditions documented:** newer OpenCode version, different provider, or authorized live probe. (`docs/RELEASE.md`)
- **Tests:** 643/643 tests across 35 suites (+4 rotation-aware fallback tests); `npm run verify` clean.

## 2026-12-29 - v0.3.1 rotation hardening

- **Durable rotation intent:** `RuntimeStateStore` persists `rotationPending` (`fromModel`, `toModel`, `reason`, `detectedAt`) when the active free model lease expires or the model becomes paid/unverifiable/removed; orchestrator clears it when the model is eligible again or after a successful fallback. Survives restart so the operator can rotate before the next failure. (`src/state/types.ts`, `src/state/runtime-state.ts`, `src/plugin/orchestrator.ts`, `tests/state.test.ts`)
- **`list-free --expiring [H]`:** Lists verified free models whose verification expires within H hours (default 6h) to help operators rotate proactively. (`scripts/list-free-models.mjs`)
- **Docs:** `docs/FALLBACK_POLICY.md` §4.2 proactive free-model rotation + verification-status row; honest gaps kept (quota UNKNOWN, mid-flight PARTIAL).
- **Tests:** 643/643 across 35 suites; `npm run verify` clean.

## 2026-12-29 - v0.3.0 free-model lifecycle

- **Free verification lease/TTL:** `FreePolicy` enforces a 24h verification lease on every `ELIGIBLE` verdict (`verificationTtlMs`, injectable `now`). Expired/invalid `verifiedAt` or pricing mismatch fails closed to `INELIGIBLE_UNKNOWN`; never paid. (`src/eligibility/free-policy.ts`, `tests/free-lifecycle.test.ts`, `tests/eligibility.test.ts`)
- **Free-model watch & rotation:** `FreeModelWatch` reports `newly-free`, `expired`, `became-paid`, `became-unverified`, `removed` transitions across catalog refreshes. `assessFreeModel`/`selectVerifiedReplacement` select the first verified free replacement in ranked order. (`src/eligibility/free-lifecycle.ts`, `tests/free-lifecycle.test.ts`)
- **Async catalog:** `CatalogCache.getLines()` is async with timeout and in-flight dedupe; failures never cached; `execSync` removed from `src/`. (`src/discovery/providers/cli-catalog.ts`, `tests/cli-catalog.test.ts`)
- **`npm run list-free`:** Lists verified-fresh free models with provider, id, evidence, `verifiedAt` (`--json`, `--all`, `--ttl-hours`). (`scripts/list-free-models.mjs`, `tests/free-list.test.ts`)
- **`npm run approvals -- list|approve|reject`:** Human-only local approval decisions via `decideApproval`/goal layer; requires `--by` and `--reason`; not exposed as a plugin tool. (`src/orchestration/approval-cli.ts`, `scripts/approvals.mjs`, `tests/approval-cli.test.ts`)
- **Proactive free watch:** Plugin preflight warns when active free model is no longer eligible, names the ranked replacement, dedupes per session/model/state within 5 min. Config: `freeVerificationTtlMs`, `modelWatchDedupeMs`, `proactiveFreeWatch` (`watchFreeModels` / `AUTOPILOT_FREE_WATCH`). (`src/plugin/orchestrator.ts`, `src/plugin/index.ts`, `tests/plugin.test.ts`)
- **Live evidence:** real provider `APIError` 401 → fork fallback verified in `opencode serve`; opt-in `autoContinue` live-verified (one resume prompt, real `DONE` reply, anti-duplicate marker, cleanup); quota capture accepted UNKNOWN; mid-flight provider failure PARTIAL. (`docs/audits/AUDIT_2026-12-29_*`)
- **Tests:** 643/643 across 35 suites (was 571/32 at v0.2.0). `npm run verify` clean.

## [Unreleased] — 2026-11-01

### Added — Phase 0 (complete)
- Environment and capability audit (`docs/ENVIRONMENT_AUDIT.md`, `docs/audits/AUDIT_2026-11-01.md`).
- Verified OpenCode **1.19.5**, Node v24.15.0, npm 8.19.4, Git 2.51.0, Windows 11 Pro.

### Added — Phase 1 (complete)
- **Discovery** (`src/discovery/`): provider adapters for OpenCode Zen and OpenRouter, model registry with dedupe, freshness-aware catalog.
- **Free eligibility** (`src/eligibility/`): `FreePolicy` — `:free`/`-free`+allowlist detection, unknown-pricing exclusion, 24h recheck.
- **Ranking** (`src/ranking/`): 6 task categories, evidence-based dimensions, deterministic tie-breaking, configurable threshold, `explainRanking`.
- **Availability** (`src/availability/`): 9-state machine, monitor with retry/cooldown, `opencode run`-based verifier gated by `AUTHORIZED_TEST=true`.
- **Fallback** (`src/fallback/`): bounded `RETRY→COOLDOWN→FALLBACK→PAUSE` policy, `FallbackEngine` with free-only candidate selection, `SessionRecovery` checkpoints.
- **State persistence** (`src/state/`): versioned, atomic, secret-scrubbed `CheckpointStore` and `RuntimeStateStore`.
- **Tests:** 160 passing at the time (suite now 177), including all 9 Build_checklist §4.3 fallback integration scenarios.
- **Docs:** `ARCHITECTURE.md`, `MODEL_CATALOG.md`, `FALLBACK_POLICY.md`, `SESSION_RECOVERY.md`.

### Known limitations
- Quota-exhaustion detection — **UNKNOWN** (cannot exhaust an account; not authorized).
- Structured provider error payloads - classifier supports the installed SDK shape (`statusCode`, `responseHeaders`, `isRetryable`), but a **real** `session.error` event has not been captured; live verification used a synthetic 429. **UNKNOWN** end-to-end.
- Mid-flight interrupted request / interrupted tool execution — **PARTIAL** (fork and context transfer verified; kill/interrupt scenarios not tested).
- `HttpSessionForker` — unit-tested only; production uses `SdkSessionForker`.

### Added — Phase 1.2 (complete)
- Read-only Skills inventory audit of OpenCode 1.19.5 global skills directory: **25 skills, metadata-only, zero scripts**.
- `docs/SKILLS_INVENTORY.md`: inventory table, runtime classification, task-category mapping, recommended combinations, gaps.
- `docs/SKILLS_DIRECTORY_MAP.md`: inspected locations, directory structure, discovery implications for the Phase 3 Skill Manager.
- No skill was installed, updated, deleted, renamed or executed; no configuration was changed.

### Changed — Live verification hardening (authorized 2026-11-02)
- **Fix:** discovery re-ran `opencode models` once per model during free-status verification (~200 CLI spawns; >180 s). Added shared TTL-cached CLI catalog (`src/discovery/providers/cli-catalog.ts`); discovery now **2.3 s for 443 models**.
- **Verified live:** 20 free-eligible models (7 Zen + 13 OpenRouter); real rate-limit classification; real session fork preserving context across a model change at cost 0.
- New: `docs/audits/AUDIT_2026-11-02_LIVE_VERIFICATION.md`; `tests/cli-catalog.test.ts` (4 tests) → 164 total.

### Added — Real SDK fork wiring (authorized 2026-11-02)
- `src/fallback/forker.ts`: `SessionForker` interface with `SdkSessionForker` (production, injected SDK client), `HttpSessionForker` (headless `opencode serve`) and `SimulatedSessionForker` (offline default; reports `mode: 'simulated'`).
- `SessionRecovery.forkSession()` is now **async** and returns `ForkResult` (`sessionId`, `mode`); `FallbackEngine` exposes `forkMode` and pauses with `error: 'FORK_FAILED'` if the fork throws, leaving the current session/model unchanged.
- **Verified live:** `opencode serve` + `createOpencodeClient` → real `client.session.fork()` returned a new session id (`forkMode: 'sdk'`), and the fallback model answered `9137` from the source session's context at **cost 0**. Both test sessions deleted.
- `tests/forker.test.ts` (13 tests) → **177 total / 9 suites**. Evidence: `docs/audits/AUDIT_2026-11-02_LIVE_VERIFICATION.md` §7.

### Added - Plugin entry and runtime fallback wiring (authorized 2026-11-02)
- `src/availability/classification.ts`: shared classifier for structured provider errors (`429/402/401/403/404/408/5xx`, `Retry-After`) with text fallback; user aborts and output-length errors are ignored so no fallback is attempted.
- `AvailabilityVerifier` now reuses the shared classifier instead of its own duplicate text matching.
- `src/plugin/types.ts`, `src/plugin/orchestrator.ts`, `src/plugin/index.ts`: plugin entry that reacts to `session.error`, classifies the failure, writes a checkpoint, performs the real SDK session fork onto a discovered free model, persists state, and notifies the user.
- Default behavior does **not** replay the failed request; `AUTOPILOT_AUTO_CONTINUE=true` opts in and is refused when the failed assistant turn already contains tool parts.
- **Policy fix:** transient failures at max retries now choose `FALLBACK` when a free alternative exists instead of unconditional `COOLDOWN`.
- Tests: `tests/classification.test.ts`, `tests/plugin.test.ts`, `tests/plugin-entry.test.ts` → **206 total / 12 suites**.
- **Verified live:** `opencode serve` + synthetic 429 → `FALLBACK` with `forkMode: 'sdk'`, 20 discovered free candidates, checkpoint goal preserved, toast + app log captured, both sessions deleted. The built entry point also loads from `.opencode/plugin/autopilot.js` and logs `AutoPilot plugin loaded`. Evidence: `docs/audits/AUDIT_2026-11-02_LIVE_VERIFICATION.md` §8.

### Added - Phase 2 core: goal and task orchestration (2026-11-02)
- `src/orchestration/`: persistent `GoalRecord` (objective, scope, constraints, acceptance criteria), task records with `pending`/`in_progress`/`blocked`/`failed`/`completed`/`cancelled`, task links (model, Skills, session, Phase 1 checkpoint) and timestamped execution evidence.
- **Completion gate:** `evaluateCompletion()` blocks completion while criteria are not passed, work is unfinished, or an approval is pending; `completeGoal()` refuses and returns the blockers.
- **Approvals:** `requestApproval()` / `decideApproval()` / `applyScopeChange()`; all six high-impact kinds require explicit approval, and scope can only change through an approved `scope-change` request.
- **Progress report:** `buildProgressReport()` returns per-state counts, completed/pending/blocked/failed work, acceptance totals, pending approvals and a deterministic next action.
- **Persistence:** `GoalStore` writes `.opencode-autopilot/goals.json` atomically, rejects corrupt/unknown-version/invalid/duplicate data, scrubs secrets and refuses to exceed capacity.
- `tests/orchestration.test.ts` (40 tests) → **246 total / 13 suites**.
- `docs/ORCHESTRATION.md` documents the model, transitions, gate, approvals, report and store.
- **Remaining:** plugin/agent integration (`Build_checklist.md` §6.2); Phase 3 remains out of scope until then.

### Added - Phase 2 plugin wiring: goal tracking (2026-11-03)
- `GoalTracker` bridge (`src/orchestration/tracker.ts`) records live session turns, fallbacks and failures into a file-backed goal.
- `PluginFallbackOrchestrator` accepts an optional `goalTracker` and records fallback links and blocked/paused outcomes.
- Plugin entry creates the tracker under `<project>/.opencode-autopilot/default/goals.json`; disable with `trackGoals: false` or `AUTOPILOT_TRACK_GOALS=false`.
- `tests/orchestration-tracker.test.ts` (13 tests) and plugin goal-tracking coverage → **264 total / 14 suites**.

### Added - Phase 2 turn tracking (2026-11-03)
- `chat.message` (user role) records an `in_progress` task from the message text, linked by session and message id.
- `session.idle` completes matching in-progress tasks, never blocked ones.
- `GoalTracker.recordRequest()` / `completeTurn()` with dedupe by message id.
- Tests: tracker 17, plugin entry 7 → **270 total / 14 suites**.
- **Verified live:** the built plugin ran inside a real `opencode run` session; `chat.message` created an `in_progress` task titled from the prompt and `session.idle` completed it with real session/message ids linked. Evidence: `docs/audits/AUDIT_2026-11-03_TURN_TRACKING.md`.
- **Defect found and fixed in the dev verifier:** `opencode run` never exits while stdin is a pipe; the script now spawns with `stdio: ['ignore', 'pipe', 'pipe']`.

### Added - Goal progress toast (2026-11-05)
- `GoalTracker.completeTurn()` now reports whether a task was completed, and `progressMessage()` returns a compact completed/total summary with blocked/failed flags and the deterministic next action (null when no work is tracked).
- `PluginFallbackOrchestrator` passes both through; the plugin entry shows a `success` toast titled "AutoPilot progress" only for tracked turn completions. Untracked idle events stay silent.
- Tests: tracker 21 (+4), orchestrator goal tracking (+2), plugin entry 9 (+2) → **278 total / 14 suites**.

### Added - Read-only goal status tool (2026-11-06)
- New plugin tool `autopilot_goal_status` (no arguments): formats the current goal from `buildProgressReport` — task counts per state, task list with reasons/session ids, acceptance totals, pending approvals and next action. Pure read-only; never writes.
- Tool is registered only when goal tracking is enabled (`trackGoals`); no `zod` dependency is required because `tool()` is identity and empty args is a valid shape.
- Tests: plugin entry 13 (+4) → **282 total / 14 suites**.

### Added - Pending approvals TUI toast (2026-11-06)
- `GoalTracker.pendingApprovalsMessage()` returns `N pending approval(s): ...` with up to 3 summaries and a `+N more` overflow (null when none pending or all decided).
- On tracked turn completion the plugin entry shows a second `warning` toast titled "AutoPilot approval" after the success progress toast; silent when no approvals are pending.
- Tests: tracker 25 (+4), orchestrator goal tracking (+2), plugin entry 15 (+2) → **290 total / 14 suites**.

### Added - Assistant evidence on turn completion (2026-11-06)
- `session.idle` now fetches session messages and attaches the assistant's text from the current turn window (messages after the last user message) as task evidence; multi-step turns keep text even when the last step is tool-only, and `links.toolParts` is set when the turn used tools.
- `GoalTracker.completeTurn()` accepts `toolParts`; `PluginFallbackOrchestrator.completeTurnFromSession()` performs the best-effort fetch (skipped when no task is in progress; a failed fetch still completes the turn).
- Tests: tracker 26 (+1), plugin 23 (+2), plugin entry 17 (+2) → **299 total / 14 suites**. Live-verified with a real `opencode run`: evidence summary was the assistant reply and a tool-using probe linked `toolParts: true` (`docs/audits/AUDIT_2026-11-06_ASSISTANT_EVIDENCE.md`).
- Phase 2 (§6.2) is complete; Phase 3 remains not started.

### Added - Phase 3 skill registry (2026-11-06)
- New `src/skills/` module: `SkillMetadata` types, strict metadata validation, the verified 25-skill inventory from the Phase 1.2 audit, and a deterministic `SkillRegistry`.
- `register()` rejects duplicate ids and malformed records; `replaceAll()` is atomic (a refresh with any invalid or duplicate record keeps the previous snapshot); `list()` filters by category, source and search text.
- Inventory keeps documented dependencies as metadata only (`chrome-devtools` MCP, attribution link); nothing is executed, imported or installed.
- Tests: 33 in `tests/skills-registry.test.ts` → **332 total / 15 suites**. Docs: `docs/SKILL_MANAGER.md`; `Build_checklist.md` §7 item 1 marked verified.

### Added - Phase 3 read-only skill discovery (2026-11-06)
- `discoverSkills()` scans `<root>/<id>/SKILL.md` only, skips symlinks, caps entries at 256 KiB and parses `name`/`description` as data (no YAML eval, no script execution). Invalid entries are reported per path, results are sorted by id.
- `discoverAndRefresh()` combines discovery with the registry's atomic snapshot: valid skills refresh, removed skills disappear, duplicates keep the previous snapshot.
- Discovered records use the real entry path/size, `runtimeState: 'unknown'`, and category hints from the verified inventory by id.
- Description cap raised from 600 to 2000 chars after the real root exposed an 880-char description; the scan then returned **25 skills / 0 errors** (`docs/audits/AUDIT_2026-11-06_SKILL_DISCOVERY.md`).
- Tests: 14 in `tests/skills-discovery.test.ts` → **346 total / 16 suites**.

### Added - Phase 3 intent-to-skill matching (2026-11-06)
- `matchSkills()`/`recommendSkills()` in `src/skills/matcher.ts`: deterministic token scoring with light stemming, stopword removal, id/name/description weights, optional category boost and a capped focus bonus; ties break by skill id.
- Recommendation only: the matcher reads the registry and explains each score, but never activates, installs or mutates anything.
- Tests: 13 in `tests/skills-matcher.test.ts` → **359 total / 17 suites**.

### Added - Phase 3 skill compatibility checks (2026-11-06)
- `checkSkillCompatibility()` evaluates MCP-server and binary dependencies against caller-supplied availability lists and requires model tool calling for MCP-dependent skills; missing information yields `unknown`, never a false positive.
- External references stay metadata-only. `assessMatches()` annotates recommendations in order and `filterCompatibleMatches()` drops only provably incompatible skills.
- Tests: 11 in `tests/skills-compatibility.test.ts` → **370 total / 18 suites**.

### Added - Phase 3 recommendation/activation split with approval gate (2026-11-06)
- `SkillActivationManager` in `src/skills/activation.ts` keeps recommendations and activation as separate states (`recommended -> pending-approval -> approved -> active -> disabled`, with `rejected` as a terminal branch); `recommend()` never activates and `activate()` refuses a raw recommendation.
- `install`, `update`, `permission-expansion` and `external-execution` always require an explicit approval decision; `evaluateSkillActivation()` is the pure fail-closed gate and incompatible/unavailable skills are refused before a record is created.
- Activation is in-memory only and never installs, downloads, executes or modifies a skill; `disable()` handles active records (rollback still pending).
- Tests: 19 in `tests/skills-activation.test.ts` → **389 total / 19 suites**. `Build_checklist.md` §7 items 5 and 6 marked verified; item 9 stays PARTIAL (body scanning).

### Added - Phase 3 skill usage tracking (2026-11-06)
- `SkillUsageTracker` in `src/skills/usage.ts` records activation, usage (optional duration), outcome (`success`/`partial`/`failure`) and failure (with error code) events linked by skill/activation/task/session ids.
- Per-skill summaries expose outcome counts, success rate (`null` without outcomes), duration totals/average, latest outcome and last error; `rankByReliability()` excludes skills without evidence instead of assuming reliability.
- Free-form notes are capped at 500 chars and credential-shaped fragments are redacted before storage; the tracker is in-memory only and never installs or executes anything.
- Tests: 30 in `tests/skills-usage.test.ts` → **419 total / 20 suites**. `Build_checklist.md` §7 item 7 marked verified.

### Added - Phase 3 disable/rollback controls (2026-11-06)
- `SkillActivationManager.rollback()` restores a `disabled` record to `active`, clears `disabledAt` and records `rolledBackAt`; missing and non-disabled records are refused.
- Rollback is explicitly state-only: AutoPilot never installs skill content, so there is no file/content version to restore.
- Tests: 3 added to `tests/skills-activation.test.ts` (22 there) → **422 total / 20 suites**. `Build_checklist.md` §7 item 9 marked verified.

### Added - Phase 3 untrusted content scanning and secret isolation (2026-11-06)
- `scanSkillContent()`/`scanSkillFile()` in `src/skills/scanner.ts` report instruction overrides, approval bypass, permission escalation, code execution, secret exposure and data exfiltration with 1-based lines and redacted excerpts; files are capped at 256 KiB and never executed.
- Findings inside explicit prohibitions or quoted examples are lowered one severity level (`context: 'prohibited' | 'example'`), reducing noise from security documentation without hiding the pattern.
- Metadata validation now rejects credential-shaped names/descriptions (`secret-detected`); shared `src/skills/redact.ts` handles usage-note and excerpt redaction.
- Real-root scan: 25 skills / 0 errors, 21 clean, 1 low, 3 medium, 0 high; all four flagged matches reviewed as defensive/example context (`docs/audits/AUDIT_2026-11-06_SKILL_CONTENT_SCAN.md`).
- Tests: 20 in `tests/skills-scanner.test.ts`, 2 added to `tests/skills-registry.test.ts` → **444 total / 21 suites**. Phase 3 (§7) core complete; remaining items are enhancement-only (watcher/cache, usage persistence, semantic scanning).


## 2026-11-06 - Skill usage persistence enhancement

- Added src/skills/usage-store.ts with atomic, versioned SkillUsageStore.
- Extended SkillUsageTracker with 
ormalizePersistedSkillUsageEvent, 
estore() and clear().
- Rejected corrupt/oversized/duplicate usage files as a whole; re-redacted notes on load; rejected credential-shaped references.
- Trimmed oldest events over the cap (default 1000) and reported 	rimmed.
- Added 29 tests in 	ests/skills-usage-store.test.ts.
- Full gate: 473/473 tests across 22 suites; typecheck, lint and build clean.

## 2026-12-28 - Phase 1 hardening (approved implementation)

- **Shim/SDK:** fixed `.opencode/plugin/autopilot.mjs` import to `../../dist/plugin/index.js`; pinned `@opencode-ai/plugin@1.19.5` as a devDependency; added shim smoke test.
- **Metadata pricing:** Zen and OpenRouter adapters now require finite zero pricing from public provider metadata plus provider identity/chat-type/modality rules; dynamic `openrouter/free` is excluded; metadata failures fail closed to `INELIGIBLE_UNKNOWN`. Added TTL/timeout/failure caching and capability metadata (`maxOutputTokens`, `supportsReasoning`, `inputModalities`) through `NormalizedModel`/`ModelRegistry`.
- **Safety/logging:** added nested-field/sensitive-key redaction; plugin console, app log and toasts sanitize payloads; `session.status` retries preserve the real message without inventing status codes.
- **Verifier:** converted `AvailabilityVerifier` to async `spawn` with injectable probe/sleep; `AUTHORIZED_TEST=true` gate retained.
- **Recovery/state:** `RuntimeStateStore` wired into plugin/orchestrator (active session/model, task goal, attempts, statuses, auto-continued session markers); restart-safe duplicate auto-continue guard; message-derived checkpoint context (assistant text, edit/write paths, explicit test metadata).
- **v2 switchModel:** added capability inspection and `SdkV2SwitchModelAdapter`; refuses to switch without a verification record; `SessionRecovery` falls back to fork. Added the `AUTHORIZED_TEST`-gated live probe harness (`src/fallback/switch-model-probe.ts`, `scripts/probe-switch-model.mjs`, `npm run probe:switch-model`) with fake-client tests for same-session/model/context/cleanup checks and redacted errors. The live probe ran 2026-12-28 and did not verify; 2026-12-29 server logs showed the v2 API is broken server-side on OpenCode 1.19.5 (`switchModel` SQLite `FOREIGN KEY constraint failed` on `session_message`; v2 `prompt` missing `session_input` table), so the adapter remains disabled and fork remains the verified path (`docs/audits/AUDIT_2026-12-28_SWITCH_MODEL_LIVE.md`).
- **Docs:** aligned README, architecture, model catalog, fallback/session recovery, release checklist, release notes and audit follow-up with current evidence.
- **Docs gate:** added `npm run docs:check` (`scripts/check-docs.mjs`) and wired it into `verify`; it checks the shim import target/built entry, agreement of test/suite counts across status docs and the test tree, absence of stale shim/test-count references in active docs, and retention of metadata-source and v2 switchModel UNKNOWN caveats.
- **Verification:** `npm run verify` (typecheck + lint + build + docs:check + tests) passed: **643/643 tests across 35 suites** (548/548 at 2026-12-28; +2 probe error-formatting tests on 2026-12-29).

## 2026-12-28 - Live probe evidence (AUTHORIZED_TEST=true)

- **v2 `session.switchModel` live probe:** ran against `opencode/flint-v1.1-free` → `opencode/mimo-v2.6-flash-free`. First prompt returned `ACK` (session/model A path works), but `switchSucceeded: false` and `observedModel: {providerID: null, modelID: null}` — the adapter remains **disabled** and the verified fork path stays the fallback. Evidence: `docs/audits/AUDIT_2026-12-28_SWITCH_MODEL_LIVE.md`.
- **Mid-flight interruption capture:** real streamed turn from `opencode/deepseek-v4.1-flash-free` was killed at 8 s; session/stream/partial content captured. Status **PARTIAL** (interruption proven; checkpoint/fork recovery end-to-end not yet demonstrated). Evidence: `docs/audits/AUDIT_2026-12-28_MIDFLIGHT_LIVE.md`.

## 2026-12-29 - Real provider error fallback verified; v2 API root cause; quota still UNKNOWN

- **Real provider `session.error` + live fallback (VERIFIED):** OpenRouter free model returned a real `APIError` HTTP 401 (`isRetryable: false`, structured `responseBody`/rate-limit headers). In `opencode serve` mode the built plugin loaded, classified it `AUTH_ERROR`, persisted a checkpoint (`taskGoal: "Reply DONE"`) and runtime state, forked via real SDK to metadata-verified free model `openrouter/z-ai/glm-5.3:free`, and cleaned up both sessions/workspace. Headless `opencode run` exited before async recovery completed (observed limitation). Evidence: `docs/audits/AUDIT_2026-12-29_REAL_PROVIDER_FALLBACK.md`.
- **v2 `session.switchModel` root cause (BROKEN on OpenCode 1.19.5):** server logs show `switchModel` fails with SQLite `FOREIGN KEY constraint failed` on `session_message`, v2 `prompt` fails with `no such table: session_input`, and v2 `wait` returns 503. Probe error formatting hardened (`describeSwitchError` preserves `name`/`message`/`data` instead of `{}`), +2 tests in `tests/model-switch.test.ts`. Adapter stays disabled; fork remains fallback.
- **Quota capture (UNKNOWN):** 2026-12-29 attempts 1–2 were killed at 90 s; attempt 3 completed with a normal `DONE` response (cost 0), then the outer 300 s timeout killed the wrapper. No quota-exhaustion payload was captured; quick checks on `opencode/flint-v1.1-free` and `opencode/deepseek-v4.1-flash-free` also returned `DONE` normally. Evidence: `docs/audits/AUDIT_2026-12-29_QUOTA_CAPTURE.md`.
- **Docs:** aligned README, Build_checklist, RELEASE, ARCHITECTURE, ENVIRONMENT_AUDIT §9, release notes and audits with the 2026-12-28/29 evidence; docs gate enforces **643/643 tests across 35 suites**.

## 2026-12-29 - Replay confirmation gate, release notes v0.2.0, live interrupted tool probe

- **Replay confirmation gate:** added `src/fallback/replay-safety.ts`: classifies replay actions (`read-only`, `reversible`, `destructive`, `external-side-effect`, `unknown`; unrecognized tools fail closed as `unknown`), computes an order-sensitive SHA-256 plan fingerprint from session id and ordered tool/effect pairs only (never tool inputs), and matches an `approved` `destructive-operation` / `external-side-effect` approval by exact `targetFingerprint` (mixed plans require the stricter destructive kind). `PluginFallbackOrchestrator.maybeContinue` now evaluates the failed turn's replay plan, records at most one pending fingerprint-bound approval per plan, logs a sanitized warning and shows a warning toast instead of auto-continuing. Read-only/reversible tool turns stay conservatively blocked without an approval; `trackGoals: false` never resumes blocked plans.
- **Approval model compatibility:** added optional `targetFingerprint` to `ApprovalRequest` / `CreateApprovalInput` and `GoalStore` validation (optional, so existing goal files remain valid); added `requestApproval` / `decideApproval` to `GoalTracker`.
- **Tests:** new `tests/replay-safety.test.ts` (16 tests: classification, fingerprint determinism/order/session sensitivity, safe vs blocked plans, fail-closed unknown tools, approval matching/rejection, fingerprint round-trip through `GoalTracker`); `tests/plugin.test.ts` expanded to 28 tests (destructive/external plans request confirmation, repeated failures dedupe, exact approved fingerprint unblocks, wrong fingerprint does not, read-only tool turns create no approval).
- **Live interrupted tool probe (AUTHORIZED_TEST=true, VERIFIED for user abort):** aborted a running `bash` tool call (`stateStatus: "running"` → `session.abort()`); final tool output records `User aborted the command`, assistant error `MessageAbortedError`, plugin logged `Ignored non-recoverable session error`, wrote no checkpoint and did not fall back; session deleted and workspace removed. Evidence: `docs/audits/AUDIT_2026-12-29_MIDFLIGHT_TOOL_LIVE.md`. Provider failure during a running tool call remains unproven.
- **Release notes:** added `docs/RELEASE_NOTES_v0.2.0.md` (breaking changes: `.mjs` shim path, `@opencode-ai/plugin` 1.19.5 pin, metadata-backed fail-closed free eligibility, disabled v2 `switchModel`, replay confirmation gate; migration: no DB migrations, optional fields/arrays remain compatible).
- **Docs:** checked off remaining `Build_checklist.md` items (190 replay confirmation, 318 release notes, §0.1/§0.2 operating rules), updated SESSION_RECOVERY, ORCHESTRATION, FALLBACK_POLICY, ARCHITECTURE, README, RELEASE and test/suite counts.
- **Verification:** `npm run verify` passed: **643/643 tests across 35 suites** (typecheck, lint, build, docs:check clean).
