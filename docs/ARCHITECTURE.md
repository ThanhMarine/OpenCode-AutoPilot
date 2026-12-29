# Architecture — OpenCode AutoPilot

> Evidence labels: VERIFIED / OBSERVED / INFERRED / UNKNOWN / BLOCKED per `Build_checklist.md` §0.3.
> Last updated: 2026-12-29 (replay confirmation gate + live evidence).

## 1. Layered design

```
┌─────────────────────────────────────────────────────────┐
│  src/skills      Skill metadata, discovery, matching,   │
│                  compatibility, activation gate, usage  │
│                  tracking and untrusted-content scan    │
├─────────────────────────────────────────────────────────┤
│  src/orchestration Goal/Task model (Phase 2 core)       │
├─────────────────────────────────────────────────────────┤
│  src/fallback    FallbackEngine, FallbackPolicy,        │
│                  SessionRecovery, SdkV2SwitchModelAdapter│
│                  (bounded state machine, fork default)   │
│  src/state       CheckpointStore, RuntimeStateStore      │
│                  (persistent JSON, atomic writes)        │
├─────────────────────────────────────────────────────────┤
│  src/ranking     CapabilityRanker (capability only)      │
│  src/availability AvailabilityMonitor, async Verifier    │
│  src/eligibility FreePolicy (free-only gate)             │
├─────────────────────────────────────────────────────────┤
│  src/discovery   ModelRegistry, ModelCatalog,            │
│                  providers/opencode-zen, openrouter,     │
│                  remote-metadata cache                   │
│                  (provider adapters — no policy logic)   │
└─────────────────────────────────────────────────────────┘
```

## 2. Key decisions

| # | Decision | Rationale | Evidence |
|---|---|---|---|
| A1 | Provider adapters contain no eligibility or ranking logic | Cost policy must be centralized; adapters only normalize metadata | VERIFIED — `src/discovery/providers/*` import only `types.ts` |
| A2 | Free eligibility is a separate gate (`FreePolicy`) applied at selection time | A model can be discovered but still ineligible; capability must never override cost | VERIFIED — `src/eligibility/free-policy.ts` |
| A3 | Capability score and availability are independent inputs | Catalog presence ≠ availability; ranking must not imply health | VERIFIED — `CapabilityRanker` takes no availability argument |
| A4 | Fallback is a bounded state machine: `RETRY → COOLDOWN → FALLBACK → PAUSE` | Prevents uncontrolled retry loops | VERIFIED — `src/fallback/policy.ts`, tests §4.3 #6 |
| A5 | Default fallback uses `session.fork()`; v2 `session.switchModel` is typed in SDK 1.19.5 but broken server-side on OpenCode 1.19.5 | v1 SDK has no direct swap; v2 adapter only activates after an opt-in runtime-verified probe and falls back to fork on failure; live probe 2026-12-28 + server logs 2026-12-29 found SQLite failures (`FOREIGN KEY constraint failed` on `session_message`; missing `session_input` table on v2 prompt), so adapter stays disabled | VERIFIED — `@opencode-ai/sdk` 1.19.5; `docs/audits/AUDIT_2026-12-28_SWITCH_MODEL_LIVE.md` |
| A6 | Checkpoints and runtime state are JSON files with versioned schema, atomic writes and secret scrubbing | Restart-resume without credential exposure; auto-continued sessions persist to prevent duplicate resume | VERIFIED — `src/state/*`, `tests/state.test.ts`, `tests/plugin-state.test.ts` |
| A7 | Live provider verification requires `AUTHORIZED_TEST=true` and runs asynchronously | Cost/behavior control without blocking the plugin event loop | VERIFIED — `AvailabilityVerifier.isAuthorized()`, async probe tests |
| A8 | Test runner Vitest; package manager npm; ESM (`"type": "module"`) | Matches installed Node v24 | VERIFIED |
| A9 | Skills are metadata-only; recommendation, activation and execution are separate | Untrusted `SKILL.md` text must never activate, install or run itself | VERIFIED — `src/skills/*` has no installer/executor; high-impact actions require approval |
| A10 | Free eligibility is metadata-backed (finite zero pricing + provider identity/type rules) and fails closed | Suffix-only trust can select paid models after price changes | VERIFIED - `tests/provider-adapters.test.ts`, `docs/MODEL_CATALOG.md` |
| A11 | Tool replay requires explicit confirmation bound to the exact plan fingerprint | Destructive, externally visible or unclassified actions must never be re-executed automatically; fail closed on unknown tools | VERIFIED - `src/fallback/replay-safety.ts`, `tests/replay-safety.test.ts`, `tests/plugin.test.ts` |

## 3. Module boundaries

- **discovery → eligibility:** `NormalizedModel` only. Discovery never marks a model eligible.
- **eligibility → fallback:** `FreePolicy` is called inside `FallbackEngine.getEligibleAlternatives`; the fallback engine cannot select a model that fails this gate.
- **availability → fallback:** `AvailabilityMonitor` state excludes cooling-down/exhausted candidates.
- **state ← fallback/plugin:** `SessionRecovery` produces `RecoveryCheckpoint`; `CheckpointStore` persists it (scrubbed). `RuntimeStateStore` is loaded at plugin startup and persists active session/model, task goal, fallback attempts, availability statuses and auto-continued session markers after model selection, fallback, cooldown, pause and resume.
- **ranking:** used for initial selection ordering; not consulted mid-fallback (availability dominates). Metadata-derived context/tool/reasoning fields flow from provider adapters into `NormalizedModel` and `extractDimensions`; missing metadata remains unknown.
- **orchestration ↔ fallback:** `TaskLinks` reference session/model/checkpoint ids by value; orchestration does not import provider internals or select models. The replay gate (`src/fallback/replay-safety.ts`) only produces approval inputs, while the orchestrator (`src/plugin/orchestrator.ts`) requires an `approved` request whose kind and `targetFingerprint` match the exact replay plan before auto-continuing any tool-using turn.
- **skills:** the Skill Manager reads metadata/content and returns recommendations or approval-gated state transitions; it never installs, downloads, executes or modifies a skill. Usage events are in-memory and separate from provider/fallback state.

## 4. Unknowns (explicit)

- Provider structured error payloads for rate-limit vs quota: **UNKNOWN** — real `UnknownError` (2026-11-06) and `APIError` 401 auth (2026-12-29) payloads are captured and the plugin handled the real 401 live (classify → checkpoint → fork to free model in `opencode serve`), but quota-exhausted and rate-limited variants are still uncaptured.
- Real `session.fork()` behavior with model change: **VERIFIED live 2026-11-02** — `SdkSessionForker` created a new session and preserved context at cost 0 (`AUDIT_2026-11-02_LIVE_VERIFICATION.md` §7); confirmed with real provider `APIError` 401 fallback 2026-12-29 (`AUDIT_2026-12-29_REAL_PROVIDER_FALLBACK.md`).
- v2 `session.switchModel` runtime behavior: **BROKEN on OpenCode 1.19.5** — live probe 2026-12-28 and server-log diagnosis 2026-12-29 show SQLite `FOREIGN KEY constraint failed` on `session_message` for `switchModel`, `no such table: session_input` for v2 `prompt`, and 503 for v2 `wait`; remaining runtime/version behavior is **UNKNOWN**. Adapter refuses to switch until a verification record exists (`tests/model-switch.test.ts`); the gated probe harness (`scripts/probe-switch-model.mjs`, `src/fallback/switch-model-probe.ts`) is fake-client tested and refuses to run without `AUTHORIZED_TEST=true`.
- Quota-exhausted / rate-limited live `session.error` payloads: **UNKNOWN** - 2026-12-29 quota capture returned a normal `DONE` (`docs/audits/AUDIT_2026-12-29_QUOTA_CAPTURE.md`).
- Provider failure during a running tool call: **UNKNOWN/PARTIAL** - live 2026-12-29 probe interrupted a running `bash` tool call via user abort (`MessageAbortedError`; plugin ignored it), not via a provider error (`docs/audits/AUDIT_2026-12-29_MIDFLIGHT_TOOL_LIVE.md`).
- Ollama Cloud provider: configured-but-disabled; not implemented as adapter.
