# Architecture — OpenCode AutoPilot

> Evidence labels: VERIFIED / OBSERVED / INFERRED / UNKNOWN / BLOCKED per `Build_checklist.md` §0.3.
> Last updated: 2026-11-06 (Phase 3 core).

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
│                  SessionRecovery  (bounded state machine)│
│  src/state       CheckpointStore, RuntimeStateStore      │
│                  (persistent JSON, atomic writes)        │
├─────────────────────────────────────────────────────────┤
│  src/ranking     CapabilityRanker (capability only)      │
│  src/availability AvailabilityMonitor, AvailabilityVerifier│
│  src/eligibility FreePolicy (free-only gate)             │
├─────────────────────────────────────────────────────────┤
│  src/discovery   ModelRegistry, ModelCatalog,            │
│                  providers/opencode-zen, openrouter      │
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
| A5 | No direct model swap exists in OpenCode 1.19.5; fallback uses `session.fork()` | Verified against installed SDK type definitions | VERIFIED (Phase 0) — `@opencode-ai/plugin` types |
| A6 | Checkpoints are JSON files with versioned schema, atomic writes and secret scrubbing | Restart-resume without credential exposure | VERIFIED — `src/state/*`, tests §4.3 #9 |
| A7 | Real provider verification requires `AUTHORIZED_TEST=true` | Cost/behavior control per project rules | VERIFIED — `AvailabilityVerifier.isAuthorized()` |
| A8 | Test runner Vitest; package manager npm; ESM (`"type": "module"`) | Matches installed Node v24 | VERIFIED |
| A9 | Skills are metadata-only; recommendation, activation and execution are separate | Untrusted `SKILL.md` text must never activate, install or run itself | VERIFIED — `src/skills/*` has no installer/executor; high-impact actions require approval |

## 3. Module boundaries

- **discovery → eligibility:** `NormalizedModel` only. Discovery never marks a model eligible.
- **eligibility → fallback:** `FreePolicy` is called inside `FallbackEngine.getEligibleAlternatives`; the fallback engine cannot select a model that fails this gate.
- **availability → fallback:** `AvailabilityMonitor` state excludes cooling-down/exhausted candidates.
- **state ← fallback:** `SessionRecovery` produces `RecoveryCheckpoint`; `CheckpointStore` persists it (scrubbed).
- **ranking:** used for initial selection ordering; not consulted mid-fallback (availability dominates).
- **orchestration ↔ fallback:** `TaskLinks` reference session/model/checkpoint ids by value; orchestration does not import provider internals or select models.
- **skills:** the Skill Manager reads metadata/content and returns recommendations or approval-gated state transitions; it never installs, downloads, executes or modifies a skill. Usage events are in-memory and separate from provider/fallback state.

## 4. Unknowns (explicit)

- Provider structured error payloads for rate-limit vs quota: **UNKNOWN** (the CLI only exposes exit/stderr text; a real rate-limit was observed live).
- Real `session.fork()` behavior with model change: **VERIFIED live 2026-11-02** — `SdkSessionForker` created a new session and preserved context at cost 0 (`AUDIT_2026-11-02_LIVE_VERIFICATION.md` §7).
- Ollama Cloud provider: configured-but-disabled; not implemented as adapter.
