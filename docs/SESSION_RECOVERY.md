# Session Recovery — OpenCode AutoPilot

> Implements `Build_checklist.md` §4.2. Last updated: 2026-12-29 (live probe evidence).

## 1. OpenCode session capabilities (installed v1.19.5)

Verified from installed type definitions (`@opencode-ai/plugin/dist/index.d.ts`) in Phase 0:

- `session.messages()`, `session.fork()`, `session.diff()` exist. (**VERIFIED** — types)
- v1 SDK 1.19.5 has **no direct "swap model on current session" API**; fallback defaults to `session.fork()`. (**VERIFIED** — types)
- v2 SDK 1.19.5 declares `client.v2.session.switchModel` (`POST /api/session/{sessionID}/model`), but the live probe 2026-12-28 and server-log diagnosis 2026-12-29 show the v2 API is **broken server-side on OpenCode 1.19.5**: `switchModel` fails with SQLite `FOREIGN KEY constraint failed` on `session_message`, v2 `prompt` fails with `no such table: session_input`, and v2 `wait` returns 503. `SdkV2SwitchModelAdapter` refuses to call it unless a verification record exists and `SessionRecovery` falls back to the verified fork path on failure. (**VERIFIED** code/tests; runtime **BROKEN** on 1.19.5, `docs/audits/AUDIT_2026-12-28_SWITCH_MODEL_LIVE.md`)
- The opt-in live probe is `npm run probe:switch-model` (`scripts/probe-switch-model.mjs` + `src/fallback/switch-model-probe.ts`). It refuses to run unless `AUTHORIZED_TEST=true`, uses metadata-verified free models in an isolated temp workspace, checks that the same session ID reports model B with the remembered number, and deletes the session. Its result must be recorded under `docs/audits/` before enabling the adapter; 2026-12-28 run did not verify and 2026-12-29 error reporting was hardened to preserve `name`/`message`/`data` instead of `{}`. (**VERIFIED** fake-client tests 18; live probe recorded, adapter disabled)
- Live real-provider error handling: OpenRouter `APIError` 401 → checkpoint + real SDK fork to metadata-verified free model verified 2026-12-29 in `opencode serve` mode (`docs/audits/AUDIT_2026-12-29_REAL_PROVIDER_FALLBACK.md`).

## 2. Checkpoint format (`RecoveryCheckpoint`)

Defined in `src/fallback/recovery.ts` **before** implementation use:

| Field | Purpose |
|---|---|
| `timestamp` | When the checkpoint was taken |
| `taskGoal` | Original user objective (never modified by fallback) |
| `constraints` | User constraints — copied verbatim, never dropped |
| `currentPlan` | Remaining plan steps |
| `completedWork` | Finished steps (not re-run on resume) |
| `pendingWork` | Outstanding steps (disjoint from `completedWork` — tested) |
| `changedFiles` | Files touched so far |
| `testStatus` | `passing` / `failing` / `unknown` |
| `modelId`, `sessionId` | Where the failure occurred |
| `fallbackAttempt` | Which fallback hop this is |
| `metadata` | Extensible; **secret-scrubbed before persistence** |

## 3. Persistence (`src/state/`)

- `CheckpointStore` — JSON file, versioned (`formatVersion=1`), atomic write (temp + rename), max-history cap, corrupt-file detection returning structured errors (never throws, never trusts the file).
- `RuntimeStateStore` — active model/session, task goal, fallback attempts, availability statuses and `autoContinuedSessions` for restart-resume. Wired into `AutoPilotPlugin`: loaded at startup, restored into orchestrator/monitor, and persisted after model selection, fallback, cooldown, pause and auto-continue. Older files without `autoContinuedSessions` load as an empty list. (**VERIFIED** — `tests/plugin-state.test.ts`, `tests/state.test.ts`)
- Plugin `buildContext` now carries message-derived assistant text (`completedWork`), changed file paths from edit/write tool inputs, and explicit tool metadata `testStatus` only when present; otherwise `unknown`. It does **not** claim full task reconstruction. (**VERIFIED** — `tests/plugin-state.test.ts`)
- **Secret scrubbing:** any key matching `api_key|token|secret|password|authorization|credential|bearer` is written as `[REDACTED]`. (**VERIFIED** — tests §4.3 #9)

## 4. Tool-replay safety

- AutoPilot performs **no tool replay** on resume: recovery transfers *context* (plan/completed/pending/files), not a re-execution queue. (**VERIFIED** — no replay code exists)
- Confirmation-before-replay for destructive actions: **BLOCKED** — no replay mechanism exists; rule reserved for Phase 2.
- Interrupted-request vs interrupted-tool-execution testing: **PARTIAL** — live session control is now authorized and fork/context transfer is verified; mid-flight kill/interrupt scenarios are still untested.

## 5. Honest recovery claims

| Claim | Status |
|---|---|
| Checkpoint captures full task context | VERIFIED — simulated tests §4.3 #7 |
| Checkpoint survives process restart | VERIFIED — reload test |
| Runtime state survives process restart and auto-continue is not duplicated | VERIFIED — `tests/plugin-state.test.ts` |
| No duplicate work items after recovery | VERIFIED — simulated tests §4.3 #8 |
| `session.fork` creates a new session and preserves context across a model change | **VERIFIED — live, 2026-11-02** (`AUDIT_2026-11-02_LIVE_VERIFICATION.md`) |
| AutoPilot's `SessionRecovery` wired to the real fork | **VERIFIED — 2026-11-02 follow-up** — `SdkSessionForker` live against `opencode serve`: new session id, `forkMode: 'sdk'`, context `9137` preserved, cost 0 |
| Seamless recovery on a real OpenCode session | **Context transfer verified end-to-end**; mid-flight interrupted-request handling remains **PARTIAL** (no blocked-request control) |
