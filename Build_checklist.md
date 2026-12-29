# OpenCode AutoPilot — Build Checklist

> **Project root:** `H:\OpenCode-AutoPilot`  
> **Document type:** Implementation, verification and release checklist  
> **Status:** Working baseline - Phases 0-3 core implemented 2026-11-06; Phase 1 hardening completed 2026-12-28; **619/619 tests across 35 suites**, live evidence updated 2026-12-29  
> **Rule:** Do not mark an item complete without a reproducible check or an evidence reference.

---

## 0. Project execution rules

### 0.1 Change control
- [x] Work only inside `H:\OpenCode-AutoPilot`, unless a task explicitly authorizes another path.
- [x] Inspect the current repository before creating, moving, renaming or deleting files.
- [x] Do not replace existing architecture or configuration merely because another approach is more convenient.
- [x] Make small, reviewable changes. Prefer one logical change per step.
- [x] Before editing, list the files that will change and explain why.
- [x] After editing, report every created/modified/deleted file.
- [x] Do not perform broad refactors, mass formatting or dependency upgrades without approval.
- [x] Keep generated reports and test artifacts in documented locations.
- [x] Use Git checkpoints before significant implementation stages.

### 0.2 Security and cost controls
> Applied throughout: no credentials logged, no paid model selected automatically, live provider calls only under `AUTHORIZED_TEST=true`, user configuration never overwritten without backup.
- [x] Never print, copy into reports, commit or log API keys, access tokens, passwords or authorization headers.
- [x] Never commit `.env`, credential stores, local auth files or provider secrets.
- [x] Do not automatically select paid models.
- [x] Treat unknown or unverifiable pricing as **not eligible** for automatic selection.
- [x] Do not enable auto top-up, paid fallback or paid subscriptions.
- [x] Do not make real provider calls unless the task explicitly authorizes them.
- [x] Mask secrets in diagnostic output; record provider name and status only.
- [x] Require explicit approval before changing authentication, provider configuration or account settings.

### 0.3 Evidence labels
Use these labels consistently in reports:
- **VERIFIED** — reproduced by a command, test, source code inspection or official documentation.
- **OBSERVED** — seen in the current environment, but not independently reproduced.
- **INFERRED** — reasoned from available evidence; not directly verified.
- **UNKNOWN** — insufficient evidence.
- **BLOCKED** — cannot proceed until a dependency or permission is resolved.

Do not turn assumptions into facts.

---

## 1. Phase 0 — Environment and capability audit

### 1.1 Establish the actual environment
- [x] Confirm repository root is `H:\OpenCode-AutoPilot`.
- [x] Run `opencode --version` from the project terminal. → **1.19.5** (VERIFIED)
- [x] Run `node --version`, `npm --version` and `git --version`. → **v24.15.0 / 8.19.4 / 2.51.0** (VERIFIED)
- [x] Confirm which OpenCode executable is being invoked (`where.exe opencode`). → **C:\Users\Thanh Marine\AppData\Roaming\npm\opencode** (VERIFIED)
- [x] Record OS version and shell used. → **Windows 11 Pro 10.0.26200** (VERIFIED)
- [x] Compare the live results with `docs/ENVIRONMENT_AUDIT.md` or the current audit report. → **Updated with evidence**
- [x] Resolve version discrepancies before relying on version-specific APIs. → **Resolved: 1.19.5 confirmed**

**Discrepancy resolved:** OpenCode version confirmed as **1.19.5** (not 1.18.25). Evidence recorded in `docs/ENVIRONMENT_AUDIT.md` and `docs/audits/AUDIT_2026-11-01.md`.

### 1.2 Read-only OpenCode capability inspection
- [x] Inspect `/connect` in the OpenCode TUI, read-only. → **`opencode providers list`** (VERIFIED)
- [x] Inspect `/models` in the OpenCode TUI, read-only. → **`opencode models`** (VERIFIED)
- [x] Record provider identifiers/names and connection state without exposing credentials. → **3 providers documented** (VERIFIED)
- [x] Record the models visible to the current OpenCode installation. → **200+ models across 3 namespaces** (VERIFIED)
- [x] Record whether model entries identify provider, model ID and any pricing/free indicator. → **Free variants identified via `:free`/`-free` suffix** (VERIFIED)
- [x] Do not add, remove, reconnect, authenticate or change providers during this audit. → **No changes made** (VERIFIED)
- [x] Do not infer quota or runtime availability from a model appearing in `/models`. → **Explicitly noted in audit** (VERIFIED)
- [x] If the audit prompt blocks these commands, revise the prompt to permit **read-only metadata inspection** while prohibiting credential disclosure and configuration changes. → **N/A — commands succeeded** (VERIFIED)

### 1.3 Plugin and extension capability audit
- [x] Inspect the installed-version documentation/source for the supported plugin API. → **`@opencode-ai/plugin/dist/index.d.ts`** (VERIFIED)
- [x] Verify plugin loading locations and load order against the installed version. → **Global → Project → Global plugins → Project plugins** (VERIFIED)
- [x] Identify supported hooks, events, commands and provider/model interfaces. → **20+ hooks documented** (VERIFIED)
- [x] Identify whether a plugin can inspect or change the active model. → **Via `provider` hook + `chat.params`/`chat.headers`; no direct v1 session swap; v2 `session.switchModel` exists in SDK 1.19.5 types but is broken server-side on OpenCode 1.19.5 (SQLite errors, see §4.2/§4.4 and `docs/audits/AUDIT_2026-12-28_SWITCH_MODEL_LIVE.md`)** (VERIFIED types / BROKEN runtime on 1.19.5)
- [x] Identify whether session messages/context can be read or continued safely. → **`session.messages()`, `session.fork()`, `session.diff()` available** (VERIFIED)
- [x] Identify available error events and whether provider errors are structured. → **`event` hook (SSE); real `UnknownError` (2026-11-06) and `APIError` 401 OpenRouter (2026-12-29) payloads captured; quota/rate-limit variants UNKNOWN** (VERIFIED for captured payloads / UNKNOWN variants)
- [x] Mark unsupported or unverified API methods as `UNKNOWN`. → **quota signals marked UNKNOWN; v2 `session.switchModel` confirmed broken on OpenCode 1.19.5 and adapter kept disabled** (VERIFIED)
- [x] Do not use newer major-version documentation as proof of compatibility with the installed version. → **Used installed v1.19.5 type definitions only** (VERIFIED)

### 1.4 Phase 0 exit criteria
- [x] Actual OpenCode version confirmed. → **1.19.5** (VERIFIED)
- [x] `/connect` and `/models` metadata captured without secrets. → **`opencode providers list`, `opencode models`** (VERIFIED)
- [x] Provider and model inventory recorded, or explicitly marked blocked. → **3 providers, 200+ models in `docs/ENVIRONMENT_AUDIT.md`** (VERIFIED)
- [x] Plugin API compatibility evidence recorded. → **Type definitions from installed SDK** (VERIFIED)
- [x] Session/model switching capabilities classified as verified, inferred or unknown. → **Fork/create verified; v1 has no direct swap; v2 `switchModel` broken server-side on OpenCode 1.19.5** (VERIFIED)
- [x] Phase 0 report updated with commands, dates and evidence. → **`docs/ENVIRONMENT_AUDIT.md`, `docs/audits/AUDIT_2026-11-01.md`** (VERIFIED)
- [x] No project configuration or provider account settings changed. → **Read-only inspection only** (VERIFIED)

**Gate:** ✅ **PASSED** — All criteria met. Phase 1 implementation may proceed.

---

## 2. Phase 1 — Model catalog and eligibility

### 2.1 Provider inventory
- [x] Define provider adapters separately from model ranking/fallback logic. → `src/discovery/providers/*`, no policy imports (VERIFIED)
- [x] Start with OpenCode Zen and OpenRouter. → `opencode-zen.ts`, `openrouter.ts` (VERIFIED)
- [x] Discover provider/model data through supported interfaces for the installed OpenCode version. → adapters shell out to `opencode models` (VERIFIED)
- [x] Record provider ID, model ID, display name, source and discovery timestamp. → `NormalizedModel` fields (VERIFIED)
- [x] Record context window and capabilities only when supported by evidence. → optional fields; absent when unsupported (VERIFIED)
- [x] Record pricing metadata and its source. → `pricing` + `rawEvidence` (VERIFIED)
- [x] Record whether the model is explicitly free, paid, or unknown. → `freeStatus.status` enum (VERIFIED)
- [x] Avoid duplicating models returned by multiple discovery sources. → dedupe by provider+modelId in `ModelRegistry` (VERIFIED)
- [x] Preserve raw, non-secret discovery evidence for troubleshooting. → `rawEvidence` (VERIFIED)

### 2.2 Free-model eligibility policy
- [x] OpenRouter models are eligible only when the exact model ID is an explicitly free `:free` variant, or a separately verified free router entry. → metadata API zero prompt/completion price + `:free` identity + text→text check; dynamic `openrouter/free` excluded (`openrouter.ts`, `tests/provider-adapters.test.ts`) (VERIFIED)
- [x] OpenCode Zen models are eligible only when current free pricing/availability is explicitly verified. → metadata API finite zero input/output price + `type === 'chat'`; failures fail closed to `INELIGIBLE_UNKNOWN` (`opencode-zen.ts`, `tests/provider-adapters.test.ts`) (VERIFIED)
- [x] Do not trust a free-looking suffix without fresh metadata verification. → `normalizeSessionModel` marks session models `INELIGIBLE_UNKNOWN` until matched to discovered metadata candidates (`orchestrator.ts`, `tests/plugin-state.test.ts`) (VERIFIED)
- [x] Import capability metadata from provider metadata when available. → `contextWindow`, `maxOutputTokens`, `supportsTools`, `supportsReasoning`, `inputModalities` flow through `ModelRegistry` to ranking dimensions (VERIFIED)
- [x] Exclude models with unknown pricing from automatic selection. → `INELIGIBLE_UNKNOWN` (VERIFIED)
- [x] Exclude paid models from every automatic fallback path. → `FallbackEngine.getEligibleAlternatives` filters via `FreePolicy`; test §4.3 #5 (VERIFIED)
- [x] Treat catalog presence as discovery, not proof that the model can currently serve a request. → availability is separate module (VERIFIED)
- [x] Store the evidence timestamp and verification method for every free classification. → `verifiedAt`, `method` (VERIFIED)
- [x] Define how stale pricing metadata expires and is rechecked. → `verification.ts recheckIntervalMs`, `catalog.ts ensureFresh` (VERIFIED)

### 2.3 Model capability and ranking
- [x] Define task categories: coding, debugging, reasoning/planning, tool use, long-context analysis and lightweight tasks. → `task-categories.ts` (6 categories) (VERIFIED)
- [x] Define measurable ranking dimensions before implementing scores. → `dimensions.ts` (VERIFIED)
- [x] Keep capability score separate from current availability/health. → ranker takes no availability input (VERIFIED)
- [x] Avoid assigning unsupported benchmark scores. → dimensions derived from metadata evidence only (VERIFIED)
- [x] Provide deterministic tie-breaking. → `compareDimensions` deterministic (VERIFIED)
- [x] Explain why a model was selected, skipped or ranked lower. → `CapabilityRanker.explainRanking` (VERIFIED)
- [x] Allow a user-configurable minimum capability threshold. → `RankingConfig.minimumThreshold` (VERIFIED)
- [x] Do not let a high capability score override free-only eligibility. → ranker never re-admits ineligible models (VERIFIED)

### 2.4 Catalog tests
- [x] Test duplicate model IDs. → `discovery.test.ts` (VERIFIED)
- [x] Test missing/unknown pricing. → `eligibility.test.ts` (VERIFIED)
- [x] Test stale catalog data. → `ensureFresh` tests (VERIFIED)
- [x] Test provider returning an empty or malformed catalog. → `discovery.test.ts` (VERIFIED)
- [x] Test unsupported provider/model metadata. → `discovery.test.ts` (VERIFIED)
- [x] Test that a paid model can never enter the eligible candidate list. → `eligibility.test.ts` + §4.3 #5 (VERIFIED)
- [x] Test that a model is not marked available solely because it exists in the catalog. → `availability.test.ts` (VERIFIED)

**Gate:** A model can be automatically selected only if its provider/model identity and free eligibility are verified.

---

## 3. Phase 1 — Runtime availability and quota signals

### 3.1 Availability states
Define and implement explicit states, for example:
- `AVAILABLE`
- `RATE_LIMITED`
- `QUOTA_EXHAUSTED`
- `PROVIDER_UNAVAILABLE`
- `MODEL_UNAVAILABLE`
- `AUTH_ERROR`
- `REQUEST_REJECTED`
- `UNKNOWN`

- [x] Map real provider/OpenCode errors to these states using verified error responses. → `AvailabilityVerifier` maps `opencode run` exit/stderr; real `UnknownError` (2026-11-06) and `APIError` 401 (2026-12-29) payloads captured and mapped to `UNKNOWN` / `AUTH_ERROR`; live `session.error` → `AUTH_ERROR` → fork fallback verified in `opencode serve` mode (`docs/audits/AUDIT_2026-12-29_REAL_PROVIDER_FALLBACK.md`); quota/rate-limit live mapping remains **UNKNOWN** (VERIFIED captured variants)
- [x] Keep `UNKNOWN` as the safe default for unrecognized errors. → default in verifier (VERIFIED)
- [x] Distinguish temporary rate limiting from exhausted account quota where the provider exposes that distinction. → separate states; provider signal availability **UNKNOWN** until live tests (PARTIAL)
- [x] Do not claim quota detection where the provider does not expose a reliable signal. → documented in `docs/FALLBACK_POLICY.md` (VERIFIED)
- [x] Define retry/backoff behavior for transient failures. → `getDefaultRetryDelay` exponential backoff (VERIFIED)
- [x] Prevent infinite retry/fallback loops. → bounded state machine + `maxFallbackAttempts`; §4.3 #6 tests (VERIFIED)
- [x] Add cooldowns for repeatedly failing candidates. → `AvailabilityMonitor` COOLDOWN state (VERIFIED)
- [x] Record timestamps and sanitized error categories. → `changedAt`, `reason`, `errorDetails` scrubbed (VERIFIED)

### 3.2 Availability verification
- [x] Prefer a low-cost, non-destructive check supported by the provider. → minimal `opencode run` prompt via async non-blocking `spawn` (VERIFIED)
- [x] If a real request is required, require explicit test authorization. → `AUTHORIZED_TEST=true` gate (VERIFIED)
- [x] Use a minimal test prompt that does not contain private project data. → `Say OK if you can respond.` (VERIFIED)
- [x] Do not block the event loop during verification. → injectable async probe runner + timed sleep; no `execSync`/busy-wait (`tests/availability.test.ts`) (VERIFIED)
- [x] Record provider, model, time, result category and latency. → `VerificationResult` (VERIFIED)
- [x] Never store secret headers or full credential-bearing request dumps. → error details sanitized; state store scrubs secrets (VERIFIED)
- [x] Do not treat HTTP success alone as proof that a coding task is suitable for the model. → capability ranking is separate from availability (VERIFIED)

---

## 4. Phase 1 — Fallback and task continuity

### 4.1 Fallback policy
- [x] Build fallback as a bounded state machine, not an unrestricted retry loop. → `RETRY→COOLDOWN→FALLBACK→PAUSE` in `src/fallback/policy.ts` (VERIFIED)
- [x] Select only from the verified free-eligible candidate set. → `FallbackEngine.getEligibleAlternatives` + `FreePolicy` (VERIFIED)
- [x] Exclude failed/cooling-down candidates for the configured period. → monitor state filter + cooldown check (VERIFIED)
- [x] Preserve the original task objective and constraints. → `FallbackContext`/checkpoint (VERIFIED)
- [x] Record the reason for each fallback transition. → `FallbackDecision.reason`, monitor `reason` (VERIFIED)
- [x] Stop and ask for user input when no eligible model remains. → `PAUSE` action + persisted checkpoint (VERIFIED)
- [x] Never silently switch to a paid model. → §4.3 #5 tests (VERIFIED)
- [x] Never silently change task scope or remove acceptance criteria. → checkpoint copies constraints/plan verbatim (VERIFIED)

### 4.2 Session/context recovery
- [x] Inspect the actual session API and supported behavior for the installed OpenCode version. → Phase 0: `session.fork()`, `session.messages()`, `session.diff()` in installed type defs (VERIFIED)
- [x] Determine whether the active session can change model without losing context. → v1 SDK has no direct swap; v2 `session.switchModel` is typed in SDK 1.19.5 but **broken server-side on installed OpenCode 1.19.5**: `switchModel` fails with SQLite `FOREIGN KEY constraint failed` inserting into `session_message`; v2 `prompt` fails with `no such table: session_input`; v2 `wait` returns 503; default remains verified fork (`docs/audits/AUDIT_2026-12-28_SWITCH_MODEL_LIVE.md`) (VERIFIED broken runtime)
- [x] Determine whether a new session is required for fallback. → Yes by default — `session.fork()` handoff; optional `SdkV2SwitchModelAdapter` only after runtime verification (`tests/model-switch.test.ts`) (VERIFIED)
- [x] Define a recovery checkpoint format before implementation. → `RecoveryCheckpoint` in `src/fallback/recovery.ts` (VERIFIED)
- [x] Preserve task goal, user constraints, current plan, completed work, pending work, changed files and test status. → checkpoint fields + §4.3 #7 tests (VERIFIED)
- [x] Avoid blindly replaying tool calls that may have side effects. → no tool replay implemented; resume is context-only (VERIFIED)
- [x] Require confirmation before replaying destructive or externally visible actions. → **VERIFIED** — fail-closed replay gate `src/fallback/replay-safety.ts`: classifies `read-only` / `reversible` / `destructive` / `external-side-effect` / `unknown`, computes an order-sensitive plan fingerprint (tool ids only, never inputs), and requires an `approved` `destructive-operation` / `external-side-effect` approval whose `targetFingerprint` equals the exact plan. `PluginFallbackOrchestrator.maybeContinue` records one pending approval per plan fingerprint and refuses auto-continue until that exact approval is granted; mixed plans use the stricter destructive kind; `trackGoals: false` never resumes blocked plans (`tests/replay-safety.test.ts`, `tests/plugin.test.ts`)
- [x] Test interrupted requests and interrupted tool execution separately. → **PARTIAL**: live session fork + context retention verified (`AUDIT_2026-11-02`); real streamed turn killed at 8 s captured 2026-12-28 (`docs/audits/AUDIT_2026-12-28_MIDFLIGHT_LIVE.md`); a running `bash` tool call was interrupted live on 2026-12-29 (`stateStatus: running` → user abort, final output contains `User aborted the command`, assistant `MessageAbortedError`; plugin ignored the non-recoverable error and wrote no checkpoint — `docs/audits/AUDIT_2026-12-29_MIDFLIGHT_TOOL_LIVE.md`). Provider failure during a running tool call and end-to-end resume after it remain unproven
- [x] Do not claim seamless recovery until integration tests demonstrate it. → Real `SdkSessionForker` is wired into `SessionRecovery`/`FallbackEngine` and **live-verified 2026-11-02** (`forkMode: 'sdk'`, context `9137` preserved, cost 0); the simulated forker remains only the offline default for tests

### 4.3 Fallback integration tests
- [x] Primary model succeeds: no fallback occurs. → `fallback-integration.test.ts` #1 (VERIFIED)
- [x] Primary model rate-limited: fallback occurs only according to policy. → #2 (VERIFIED)
- [x] Primary model quota exhausted: fallback uses another verified free model. → #3 (VERIFIED)
- [x] All free candidates unavailable: task pauses safely. → #4 (VERIFIED)
- [x] Paid model is present in catalog: fallback still refuses it. → #5 (VERIFIED)
- [x] Unknown provider error: bounded safe behavior; no uncontrolled retries. → #6 (VERIFIED)
- [x] Context is preserved across model change or a documented recovery checkpoint is produced. → #7 (VERIFIED)
- [x] No tool action is unintentionally repeated. → #8 (VERIFIED — simulated loop; no live tool execution involved)
- [x] Logs contain no credentials. → #9 (VERIFIED — simulated failures; live logs not yet captured)

**Gate:** Fallback is not production-ready until the above integration tests pass.

### 4.4 Plugin runtime wiring
- [x] Verify plugin load locations and hook payloads against the installed runtime. → probe: `.opencode/plugin/*.js` auto-loads; input exposes `client, project, worktree, directory, experimental_workspace, serverUrl, $`; `event` hook receives events (VERIFIED)
- [x] Use structural plugin/SDK types while pinning `@opencode-ai/plugin` 1.19.5 as a local devDependency. → `src/plugin/types.ts`, `package.json`; older global 1.15.0 not modified (VERIFIED)
- [x] Point the project shim at the built plugin entry and smoke-test it. → `.opencode/plugin/autopilot.mjs` → `../../dist/plugin/index.js`; `tests/plugin-shim.test.ts` (VERIFIED)
- [x] Classify `session.error` with structured signals first (`statusCode`, `responseHeaders`, `isRetryable`), text as fallback. → `src/availability/classification.ts` (VERIFIED unit)
- [x] Default plugin behavior: classify → checkpoint → real SDK fork → persist → notify. No automatic replay of the failed request. → `src/plugin/orchestrator.ts` (VERIFIED live)
- [x] Make auto-continue opt-in and refuse it when the failed assistant turn already contains tool parts. → `AUTOPILOT_AUTO_CONTINUE=true`, `hasToolParts` guard (VERIFIED unit)
- [x] Persist durable runtime state and restore it on restart without duplicate auto-continue. → `RuntimeStateStore` wired into plugin/orchestrator; active session/model, goal, attempts, statuses, `autoContinuedSessions`; `tests/plugin-state.test.ts` (VERIFIED)
- [x] Sanitize all plugin console/app-log/toast paths and preserve actual retry messages. → redacting logger + `retryStatusToErrorEvent`; `tests/plugin-security.test.ts`, `tests/observability-logger.test.ts` (VERIFIED)
- [x] Apply `AUTHORIZED_TEST=true` gate to all live probe paths. → `AvailabilityVerifier` and `defaultVerifier` (VERIFIED)
- [x] v2 `session.switchModel` probe path is opt-in and refuses use without a verification record. → `inspectSwitchModelCapability`, `SdkV2SwitchModelAdapter`, `SessionRecovery.setModelSwitcher`; gated harness `scripts/probe-switch-model.mjs` (`npm run probe:switch-model`) with fake-client tests (`tests/model-switch.test.ts`) verifies session/model/context/cleanup and refuses without `AUTHORIZED_TEST=true`; live probe ran 2026-12-28 against `opencode/flint-v1.1-free` → `opencode/mimo-v2.6-flash-free` (`sourceReply: ACK`, `switchSucceeded: false`, old error formatter emitted `{}`), and 2026-12-29 debug diagnostics pinpointed the server-side cause on OpenCode 1.19.5: v2 `switchModel` → SQLite `FOREIGN KEY constraint failed` on `session_message`; v2 `prompt` → `no such table: session_input`; v2 `wait` → 503. Probe error reporting was hardened to preserve `name`/`message`/`data.ref` instead of `{}` (+2 tests, `describeSwitchError`). Adapter remains **disabled**; verified fork fallback retained. Evidence: `docs/audits/AUDIT_2026-12-28_SWITCH_MODEL_LIVE.md` (BROKEN / NOT SUPPORTED on 1.19.5).
- [x] Fix policy so transient failures at max retries switch to a free alternative when one exists instead of unconditionally cooling down. → `src/fallback/policy.ts` (VERIFIED unit)
- [x] Live end-to-end against `opencode serve`: synthetic 429 → real fork onto a discovered free model, checkpoint with the real task goal, toast + app log, both sessions deleted. → `AUDIT_2026-11-02_LIVE_VERIFICATION.md` §8 (VERIFIED)
- [x] Confirm the **built** entry point loads from a `.opencode/plugin/*.js` wrapper and logs `AutoPilot plugin loaded`. (VERIFIED)
- [x] Capture a **real** provider `session.error` event (not synthetic) to confirm the live structured payload. → **VERIFIED** for captured variants: real `UnknownError` (invalid model, 2026-11-06, `docs/audits/AUDIT_2026-11-06_SESSION_ERROR.md`) and real OpenRouter `APIError` HTTP 401 (`isRetryable: false`, `responseBody`, rate-limit headers, 2026-12-29, `docs/audits/AUDIT_2026-12-29_REAL_PROVIDER_FALLBACK.md`); plugin logged `session.error received {errorName, statusCode}` and in `opencode serve` mode ran classify → `AUTH_ERROR` → checkpoint → SDK fork to metadata-verified free model `openrouter/z-ai/glm-5.3:free` → cleanup. Quota-exhausted and rate-limited live variants remain **UNKNOWN** (`docs/audits/AUDIT_2026-12-29_QUOTA_CAPTURE.md`).

---

## 5. Phase 1.2 — Existing Skills inventory and utilization audit

- [x] Discover Skills in global and project locations supported by the installed OpenCode version. → global root `~/.config/opencode/skills` (25 skills); project roots absent (VERIFIED)
- [x] Inspect configured additional skill paths and plugin-provided Skills where discoverable. → no paths/plugins in `opencode.jsonc` (VERIFIED)
- [x] Read `SKILL.md` metadata and supporting resources without executing scripts. → metadata + file listing only (VERIFIED)
- [x] Record skill name/ID, source path, description, capabilities and dependencies. → `docs/SKILLS_INVENTORY.md` §5 (VERIFIED)
- [x] Classify runtime state: discovered, recognized, disabled, unavailable, incompatible or unknown. → all 25 recognized; none disabled (VERIFIED)
- [x] Identify duplicate IDs and path collisions. → none; single location (VERIFIED)
- [x] Identify risky permissions, scripts or external dependencies. → zero scripts; 2 documented external references (VERIFIED)
- [x] Map Skills to task categories and likely model requirements. → `SKILLS_INVENTORY.md` §6 (INFERRED — metadata-based)
- [x] Recommend practical skill combinations using only Skills actually found. → `SKILLS_INVENTORY.md` §7 (VERIFIED — all IDs exist)
- [x] Create/update `docs/SKILLS_INVENTORY.md`. → created (VERIFIED)
- [x] Create/update `docs/SKILLS_DIRECTORY_MAP.md`. → created (VERIFIED)
- [x] Do not install, update, delete, rename or execute Skills during inventory. → read-only; no modifications (VERIFIED)

**Gate:** Skill Manager implementation remains out of scope until the inventory is reviewed and approved.

---

## 6. Phase 2 — Goal and task orchestration

### 6.1 Core goal/task model
- [x] Define a persistent Goal record with objective, scope, constraints and acceptance criteria. → `GoalRecord` in `src/orchestration/types.ts` (VERIFIED)
- [x] Define task states and resumable checkpoints. → `pending`/`in_progress`/`blocked`/`failed`/`completed`/`cancelled` + `CheckpointRef` to Phase 1 checkpoints (VERIFIED)
- [x] Link task, selected model, selected Skills, session and execution evidence. → `TaskLinks` + `ExecutionEvidence` (VERIFIED)
- [x] Track completed, blocked, failed and pending work distinctly. → `buildProgressReport()` counts and work lists (VERIFIED)
- [x] Require approval for scope changes and high-impact operations. → `requestApproval`/`decideApproval`/`applyScopeChange`; six `HighImpactKind`s (VERIFIED)
- [x] Provide a concise progress report and next-action recommendation. → `buildProgressReport()` + deterministic `recommendNextAction()` (VERIFIED)
- [x] Prevent the agent from marking a goal complete without passing its acceptance criteria. → `evaluateCompletion()` + `completeGoal()` refusal with blockers (VERIFIED)
- [x] Persist goals atomically and reject corrupt/unknown-version files. → `GoalStore` in `src/orchestration/store.ts`, secret scrubbing, capacity guard (VERIFIED)
- [x] Tests: 40 cases across creation, transitions, links, evidence, approvals, completion gate, report and store. → `tests/orchestration.test.ts` (VERIFIED)

### 6.2 Plugin/agent integration (complete — verified 2026-11-06)
- [x] Expose goal/task operations through an OpenCode plugin tool or command. → read-only `autopilot_goal_status` tool (no args) formats `buildProgressReport`: task counts, task list with reasons, acceptance, pending approvals, next action; registered only when tracking is enabled; `tests/plugin-entry.test.ts` (VERIFIED)
- [x] Create/update goals from live session turns. → `chat.message` output text → `in_progress`; `session.idle` → completed; `tests/plugin-entry.test.ts` (VERIFIED)
- [x] Persist progress automatically on each fallback and on blocked/paused outcomes. → plugin entry wires `GoalTracker`; `tests/plugin.test.ts` goal-tracking cases (VERIFIED)
- [x] Surface progress in the TUI. → `GoalTracker.progressMessage()` compact summary shown as a success toast on tracked turn completion; `tests/orchestration-tracker.test.ts`, `tests/plugin.test.ts`, `tests/plugin-entry.test.ts` (VERIFIED)
- [x] Surface pending approvals in the TUI. → `GoalTracker.pendingApprovalsMessage()` (count + up to 3 summaries, `+N more`) shown as a warning "AutoPilot approval" toast after the progress toast on tracked turn completion; silent when none pending; tests cover null/decided/capped cases (VERIFIED)
- [x] Record assistant evidence when a turn completes. → `session.idle` fetches messages, extracts assistant text from the current turn window and sets `links.toolParts`; best-effort fetch; `tests/plugin.test.ts`, `tests/plugin-entry.test.ts`, live `docs/audits/AUDIT_2026-11-06_ASSISTANT_EVIDENCE.md` (VERIFIED)
- [x] Integration-test goal tracking against a live plugin session. → real `opencode run` with the built plugin: `chat.message` → `in_progress`, `session.idle` → `completed`, real session/message ids linked; `docs/audits/AUDIT_2026-11-03_TURN_TRACKING.md` (VERIFIED)

**Gate:** Phase 2 integration items above are implemented, unit-tested and live-verified (2026-11-06). Phase 3 core is implemented, unit-tested and real-root verified (2026-11-06).

---

## 7. Phase 3 — Skill Manager (core complete)

- [x] Build a registry from the verified Skills inventory. → `src/skills/` (`SkillRegistry`, `createVerifiedSkillRegistry`, `VERIFIED_SKILLS_INVENTORY` with 25 skills); deterministic listing, atomic `replaceAll`, duplicate rejection; `tests/skills-registry.test.ts` (VERIFIED)
- [x] Discover and refresh Skills without executing their contents. → `discoverSkills` scans `<root>/<id>/SKILL.md` only (symlinks skipped, 256 KiB cap), parses frontmatter as data, reports invalid entries, sorts by id; `discoverAndRefresh` uses the registry's atomic snapshot; real global root scan 25 skills / 0 errors (`docs/audits/AUDIT_2026-11-06_SKILL_DISCOVERY.md`, `tests/skills-discovery.test.ts`) (VERIFIED)
- [x] Match task intent to Skill capabilities. → `matchSkills`/`recommendSkills` in `src/skills/matcher.ts`: deterministic stemmed token scoring (id 3 / name 2 / description 1), category boost, focus bonus, limit/minScore, sorted by score then id; recommendation only (`tests/skills-matcher.test.ts`) (VERIFIED)
- [x] Check dependencies and model/tool compatibility. → `checkSkillCompatibility` in `src/skills/compatibility.ts`: MCP/binary availability is satisfied/missing/unknown (never guessed), MCP skills require model tool calling, external references are metadata-only; `assessMatches`/`filterCompatibleMatches` annotate and filter recommendations (`tests/skills-compatibility.test.ts`) (VERIFIED)
- [x] Separate recommendation from activation. → `SkillActivationManager` in `src/skills/activation.ts`: `recommend()` records a recommendation, `requestActivation()` is the explicit transition, and `activate()` refuses a raw recommendation with `invalid-transition` (`tests/skills-activation.test.ts`) (VERIFIED)
- [x] Require approval for installation, update, permission expansion or external execution. → `install`/`update`/`permission-expansion`/`external-execution` land in `pending-approval`; `decide()` records the human decision and `activate()` fails closed for pending/rejected records; `evaluateSkillActivation()` is the pure gate (`tests/skills-activation.test.ts`) (VERIFIED)
- [x] Track Skill activation, usage, outcome and failure. → `SkillUsageTracker` in `src/skills/usage.ts`: activation/usage/outcome/failure events, summaries (success rate, durations, latest outcome/error), `rankByReliability`, credential redaction in notes; in-memory only (`tests/skills-usage.test.ts`) (VERIFIED)
- [x] Keep Skills isolated from provider secrets. → metadata validation rejects credential-shaped names/descriptions (`secret-detected`); usage notes and scan excerpts redact credential-shaped fragments (`src/skills/redact.ts`); skills never receive provider credentials (`tests/skills-registry.test.ts`, `tests/skills-scanner.test.ts`, `tests/skills-usage.test.ts`) (VERIFIED)
- [x] Provide disable/rollback controls. → `disable()` deactivates active records; `rollback()` restores a disabled record to active and sets `rolledBackAt`; rollback is state-only (AutoPilot never installs content, so there is no file version to restore) (`tests/skills-activation.test.ts`) (VERIFIED)
- [x] Test duplicate IDs, malformed metadata and untrusted Skill instructions. → duplicate IDs and malformed metadata in `tests/skills-registry.test.ts`; untrusted body patterns in `tests/skills-scanner.test.ts` (instruction override, approval bypass, permission escalation, code execution, secrets, exfiltration); real-root scan 25 skills / 4 defensive-context findings / 0 high (`docs/audits/AUDIT_2026-11-06_SKILL_CONTENT_SCAN.md`) (VERIFIED)

**Phase 3 gate evidence (2026-11-06):**
- `npx tsc --noEmit` → 0 errors; `npm run lint` clean; `npm run build` clean; `npm test` → **473/473 across 22 suites**.
- Real global root: **25 skills / 0 discovery errors** (`docs/audits/AUDIT_2026-11-06_SKILL_DISCOVERY.md`).
- Content scan: 21 clean, 1 low, 3 medium, **0 high**; all flagged matches reviewed as prohibitions/examples (`docs/audits/AUDIT_2026-11-06_SKILL_CONTENT_SCAN.md`).
- Remaining enhancements (not blockers): none.

---

## 8. Quality, security and operational checks

### 8.1 Code quality
- [x] Type/lint checks pass where configured. → `npm run typecheck`, `npm run lint` clean (VERIFIED)
- [x] Unit tests pass. → 619/619 across 35 suites (VERIFIED 2026-12-29)
- [x] Integration tests pass for implemented provider adapters. → discovery/eligibility/plugin tests use fixtures and fake SDK clients; metadata endpoints verified live during audit but default tests make no network calls; live evidence 2026-12-28/29: real provider `APIError` 401 → plugin fork fallback **VERIFIED** (`AUDIT_2026-12-29_REAL_PROVIDER_FALLBACK.md`), v2 `switchModel` **BROKEN** on OpenCode 1.19.5 (`AUDIT_2026-12-28_SWITCH_MODEL_LIVE.md`), running `bash` tool user-abort capture **VERIFIED** (`AUDIT_2026-12-29_MIDFLIGHT_TOOL_LIVE.md`), provider-failure mid-flight **PARTIAL**, quota capture **UNKNOWN** (PARTIAL overall); replay gate unit/integration **VERIFIED** (`tests/replay-safety.test.ts`, `tests/plugin.test.ts`)
- [x] Error paths are tested, not only successful paths. → error handling covered in discovery/eligibility/availability/fallback tests (VERIFIED)
- [x] Configuration validation rejects invalid or unsafe values. → state stores reject corrupt/unknown-version files; verifier blocks unauthorized runs (VERIFIED)
- [x] Logs are structured, useful and secret-safe. → checkpoint scrubbing tests; redaction tests for nested fields and credential-shaped payloads; plugin log/toast paths sanitized (VERIFIED — simulated)
- [x] No unused dependency or generated file is added without reason. → `@opencode-ai/sdk` runtime dependency; `@opencode-ai/plugin` 1.19.5 devDependency for SDK alignment; `dist/`, `node_modules/` gitignored (VERIFIED)
- [x] Documentation stays consistent with code/evidence. → `npm run docs:check` (shim target, cross-doc test/suite count agreement, stale-reference scan, caveat retention) wired into `verify` (`scripts/check-docs.mjs`) (VERIFIED)

### 8.2 Security
- [x] Secret scanning completed. → staged-diff scan found no credentials (VERIFIED — false positives only in "task-"/"queue-microtask")
- [x] `.gitignore` covers local credentials and generated runtime state. → `.env*`, `*.pem`, `*.key`, `.opencode-autopilot/`, `dist/`, `node_modules/` (VERIFIED)
- [x] No credentials appear in tests, fixtures, screenshots or reports. → only fake `sk-...` values used to assert redaction (VERIFIED)
- [x] Provider calls are limited to approved endpoints. → adapters use local `opencode models` CLI for catalog identity plus public metadata endpoints (Zen `/inference/v1/models`, OpenRouter `/api/v1/models`) without credentials; unit tests use injected fixtures (VERIFIED)
- [x] No paid fallback or automatic purchase path exists. → no purchase code; `FreePolicy` gate in fallback (VERIFIED)
- [x] External Skill scripts are not run without explicit review/approval. → no scripts exist; nothing executed (VERIFIED)
- [x] File-system operations are scoped to approved project paths. → state stores default to `.opencode-autopilot/` under project root (VERIFIED)

### 8.3 Git and release
- [x] Working tree reviewed before commit. → `git status` + staged diff scan (VERIFIED)
- [x] Tests and audit checks run before commit. → full gate run pre-commit (VERIFIED)
- [x] Commit message describes the logical change. → "Phase 1: free-model discovery, eligibility, ranking, availability, bounded fallback and recovery (160 tests)" (VERIFIED)
- [x] README and checklist reflect the actual implemented state. → updated 2026-11-02 (VERIFIED)
- [x] Known limitations and unverified behavior are documented. → `CHANGELOG.md` + docs "Honest limitations" sections (VERIFIED)
- [x] Release notes identify breaking changes and migration requirements. → **VERIFIED** — `docs/RELEASE_NOTES_v0.1.0.md` (historical v0.1.0 snapshot) and `docs/RELEASE_NOTES_v0.2.0.md` (2026-12-29: `.mjs` shim target, `@opencode-ai/plugin` 1.19.5 pin, metadata-backed free eligibility fail-closed, disabled v2 `switchModel`, replay confirmation gate, optional `targetFingerprint`/`autoContinuedSessions` compatibility, no DB migrations)

---

## 9. Required project documentation

- [x] `README.md` — project purpose, scope, safety rules, current status and how to work on the project.
- [x] `Build_checklist.md` — this implementation and verification checklist.
- [x] `docs/ENVIRONMENT_AUDIT.md` — verified environment and capability evidence.
- [x] `docs/ARCHITECTURE.md` — architecture decisions and component boundaries.
- [x] `docs/MODEL_CATALOG.md` — discovered models and free-eligibility evidence.
- [x] `docs/FALLBACK_POLICY.md` — availability states, retry and fallback policy.
- [x] `docs/SESSION_RECOVERY.md` — checkpoint and recovery behavior.
- [x] `docs/ORCHESTRATION.md` — goal/task model, completion gate, approvals and progress report.
- [x] `docs/SKILLS_INVENTORY.md` — discovered Skills.
- [x] `docs/SKILLS_DIRECTORY_MAP.md` — Skills locations and discovery status.
- [x] `CHANGELOG.md` — user-visible changes, once implementation begins.

Create only documents required by the active phase; do not generate empty placeholder files for future phases.

---

## 10. AI Coder handoff protocol

For every assigned task, the AI Coder must:

1. Read `README.md`, this checklist and the relevant current reports.
2. Inspect the repository and identify the existing implementation before editing.
3. State the task objective, scope, assumptions and files expected to change.
4. Identify missing evidence and mark it `UNKNOWN`; do not invent APIs or project state.
5. Implement only the approved scope.
6. Run the smallest relevant tests first, then broader tests if appropriate.
7. Report:
   - files inspected;
   - files created/modified/deleted;
   - commands executed;
   - test results;
   - unresolved issues;
   - checklist items completed;
   - evidence and confidence labels.
8. Stop at the phase gate and request approval before starting the next phase.

### Standard task prompt

> Work on OpenCode AutoPilot in `H:\OpenCode-AutoPilot`. First read `README.md`, `Build_checklist.md` and the relevant audit/design documents. Inspect the current repository before making changes. Implement only the specific task I assign. Do not assume undocumented APIs or capabilities; verify them against the installed OpenCode version and mark unknowns explicitly. Do not expose credentials, select paid models, change provider authentication, or make external provider calls unless I explicitly authorize them. Before editing, list the planned files and changes. Make small, controlled changes. Run relevant tests and report exact commands and results. Do not proceed to the next phase without approval.

---

## 11. Current project status

Update this table after each work session. Do not infer completion from a plan or generated code alone.

| Phase | Scope | Status | Evidence / report |
|---|---|---|---|
| Phase 0 | Environment and capability audit | **COMPLETE — verified 2026-11-01** | `docs/ENVIRONMENT_AUDIT.md`, `docs/audits/AUDIT_2026-11-01.md` |
| Phase 1 | Model discovery, free eligibility, availability, fallback and recovery | **COMPLETE — code + tests + live verification 2026-11-02 (real SDK fork and plugin entry)** | 206 tests; `tests/fallback-integration.test.ts`, `tests/forker.test.ts`, `tests/classification.test.ts`, `tests/plugin.test.ts`, `tests/plugin-entry.test.ts`; `docs/audits/AUDIT_2026-11-02_LIVE_VERIFICATION.md` §7–§8 |
| Phase 1 hardening | Shim/SDK alignment, metadata pricing, sanitization, async verifier, durable state, switchModel adapter, replay confirmation gate | **COMPLETE — code + tests 2026-12-28, evidence updated 2026-12-29** (`npm run verify`: 619/619 tests, 35 suites); live evidence: v2 `switchModel` **BROKEN server-side on OpenCode 1.19.5** (SQLite FK constraint / missing `session_input`; adapter disabled), real provider `APIError` 401 → plugin fork fallback **VERIFIED** in `opencode serve`, running `bash` tool user-abort capture **VERIFIED** (provider-failure mid-flight **PARTIAL**), quota capture **UNKNOWN**; replay gate **VERIFIED** unit/integration | `docs/ENVIRONMENT_AUDIT.md` §9; `docs/MODEL_CATALOG.md`; `tests/provider-adapters.test.ts`, `plugin-shim.test.ts`, `plugin-security.test.ts`, `plugin-state.test.ts`, `model-switch.test.ts`, `availability.test.ts`, `observability-logger.test.ts`, `replay-safety.test.ts` (+16), `plugin.test.ts` (28); `docs/audits/AUDIT_2026-12-28_SWITCH_MODEL_LIVE.md`, `docs/audits/AUDIT_2026-12-28_MIDFLIGHT_LIVE.md`, `docs/audits/AUDIT_2026-12-29_QUOTA_CAPTURE.md`, `docs/audits/AUDIT_2026-12-29_REAL_PROVIDER_FALLBACK.md`, `docs/audits/AUDIT_2026-12-29_MIDFLIGHT_TOOL_LIVE.md` |
| Phase 1.2 | Existing Skills inventory | **COMPLETE — verified 2026-11-02** | `docs/SKILLS_INVENTORY.md`, `docs/SKILLS_DIRECTORY_MAP.md` |
| Phase 2 | Goal and task orchestration | **COMPLETE - core, integration and live verification 2026-11-06** | 299 tests at completion; `src/orchestration/`, `tests/orchestration*.test.ts`, `tests/plugin*.test.ts`, `docs/ORCHESTRATION.md`; `docs/audits/AUDIT_2026-11-03_TURN_TRACKING.md`, `docs/audits/AUDIT_2026-11-06_ASSISTANT_EVIDENCE.md` |
| Phase 3 | Skill Manager | **CORE COMPLETE — 2026-11-06** | 145 tests; `src/skills/`, `tests/skills-*.test.ts`, `docs/SKILL_MANAGER.md`; `docs/audits/AUDIT_2026-11-06_SKILL_DISCOVERY.md`, `docs/audits/AUDIT_2026-11-06_SKILL_CONTENT_SCAN.md`; enhancements (watcher/cache freshness, usage persistence, semantic scanning) complete |

### Immediate next action
Phases 0, 1, 1.2, 2 and 3 are complete (Phase 2 live-verified 2026-11-03 and 2026-11-06; Phase 3 real-root verified 2026-11-06). Approved Phase 1 hardening completed 2026-12-28 (`npm run verify`: **619/619 tests across 35 suites**; typecheck/lint/build/docs:check clean): shim/SDK alignment, metadata-backed pricing/capability, sanitized logging, retry classification, async verifier, durable runtime-state wiring, guarded v2 switchModel adapter and the 2026-12-29 replay confirmation gate (`src/fallback/replay-safety.ts`; `docs/ENVIRONMENT_AUDIT.md` §9; `docs/RELEASE_NOTES_v0.2.0.md`). Live evidence updated 2026-12-28/29: v2 `session.switchModel` is **broken server-side on OpenCode 1.19.5** (`switchModel` SQLite FK failure, v2 `prompt` missing `session_input` table; adapter stays disabled — `docs/audits/AUDIT_2026-12-28_SWITCH_MODEL_LIVE.md`); real provider `APIError` 401 → plugin checkpoint + SDK fork to metadata-verified free model **verified** in `opencode serve` mode (`docs/audits/AUDIT_2026-12-29_REAL_PROVIDER_FALLBACK.md`); running `bash` tool interrupted live by user abort, plugin ignored the non-recoverable error (`docs/audits/AUDIT_2026-12-29_MIDFLIGHT_TOOL_LIVE.md`); provider-failure mid-flight interruption **PARTIAL** (`docs/audits/AUDIT_2026-12-28_MIDFLIGHT_LIVE.md`); quota-exhaustion capture **UNKNOWN** (3rd attempt returned normal `DONE`, no quota error captured — `docs/audits/AUDIT_2026-12-29_QUOTA_CAPTURE.md`). Remaining evidence work requires explicit `AUTHORIZED_TEST=true`; no next phase is approved.
