# Fallback Policy — OpenCode AutoPilot

> Implements `Build_checklist.md` §4.1–§4.3. Last updated: 2026-12-28 (Phase 1 hardening).

## 1. Availability states (`src/availability/states.ts`)

`AVAILABLE`, `RATE_LIMITED`, `QUOTA_EXHAUSTED`, `PROVIDER_UNAVAILABLE`, `MODEL_UNAVAILABLE`, `AUTH_ERROR`, `REQUEST_REJECTED`, `UNKNOWN`, `COOLDOWN`.

- `UNKNOWN` is the safe default for unrecognized errors. (VERIFIED)
- Transient: `RATE_LIMITED`, `PROVIDER_UNAVAILABLE`, `MODEL_UNAVAILABLE`, `REQUEST_REJECTED`, `UNKNOWN`.
- Permanent: `QUOTA_EXHAUSTED`, `AUTH_ERROR`.
- **Retry handling:** `session.status` retries preserve the provider's actual message and do not invent an HTTP status or quota classification; the shared classifier decides the state. (**VERIFIED** — `tests/plugin-security.test.ts`)
- **Honest limitation:** some provider-specific error structures remain **UNKNOWN**; quota-exhaustion live payloads are not captured. Mapping from `opencode run` exit/stderr is **INFERRED** until authorized live tests produce evidence.

## 2. Bounded state machine (`src/fallback/policy.ts`)

```
failure ──► transient & retries < max ──► RETRY (exponential backoff)
   │
   ├─► transient & retries ≥ max ──► FALLBACK (RATE_LIMITED) or COOLDOWN
   │
   ├─► QUOTA_EXHAUSTED / AUTH_ERROR / MODEL_UNAVAILABLE ──► FALLBACK (if alternative exists)
   │
   └─► no alternative / attempts ≥ max ──► PAUSE (ask user)
```

Config defaults: `maxRetriesBeforeCooldown=3`, `maxFallbackAttempts=3`, `cooldownMs=60000`.
Backoff: base delay × 2^attempt (RATE_LIMITED 60s, PROVIDER_UNAVAILABLE 30s, REQUEST_REJECTED/UNKNOWN 10s).

## 3. Candidate selection rules (`FallbackEngine.getEligibleAlternatives`)

A candidate is eligible for fallback only if **all** hold:

1. `FreePolicy.evaluate(candidate).status === 'ELIGIBLE'` — paid and unknown-pricing models are **never** selectable. (VERIFIED — test §4.3 #5)
2. It is not the model that just failed.
3. Its monitor state is not `COOLDOWN`/`QUOTA_EXHAUSTED`/`AUTH_ERROR`/`MODEL_UNAVAILABLE`.
4. It is not actively cooling down (`isInCooldown`).

## 4. Pause behavior

When no candidate remains or the attempt cap is reached, the engine returns `PAUSE` with a `RecoveryCheckpoint` that is persisted by `CheckpointStore`. The task state is preserved for the user; **no silent paid fallback exists anywhere in the code path.**

## 5. Verification status

| Claim | Status |
|---|---|
| Bounded retries, no infinite loops | VERIFIED — simulated integration tests |
| Paid model refusal in fallback | VERIFIED — simulated integration tests |
| Context preserved in checkpoint | VERIFIED — simulated integration tests |
| Live provider rate-limit signal classification | **VERIFIED — real RATE_LIMITED response observed 2026-11-02** |
| Live model availability probe | **VERIFIED — 2/3 free models AVAILABLE (4.6–5.2 s)** |
| Real session fork on failure (platform primitive) | **VERIFIED — context preserved across model change** |
| `FallbackEngine` wired to real fork | **VERIFIED — 2026-11-02 follow-up**: `SdkSessionForker` live test, `forkMode: 'sdk'`, context preserved; fork failure → `PAUSE` / `FORK_FAILED` (unit-tested) |
| Quota exhaustion detection | **UNKNOWN** — unit-tested; 2026-12-29 live capture attempt returned a normal `DONE` response, no quota-exhaustion payload captured (`docs/audits/AUDIT_2026-12-29_QUOTA_CAPTURE.md`) |
| Real provider `session.error` → fallback | **VERIFIED 2026-12-29** — OpenRouter `APIError` 401 → plugin `AUTH_ERROR` → checkpoint → real SDK fork to metadata-verified free model → cleanup in `opencode serve` (`docs/audits/AUDIT_2026-12-29_REAL_PROVIDER_FALLBACK.md`) |
| Metadata-backed free candidate gating | **VERIFIED** — Zen/OpenRouter adapters fail closed to `INELIGIBLE_UNKNOWN` on missing/paid/non-chat/network failure (`tests/provider-adapters.test.ts`) |
| Async availability verifier | **VERIFIED** — non-blocking probe runner, timed delay and auth gate; no `execSync`/busy-wait (`tests/availability.test.ts`) |
| v2 `switchModel` fallback strategy | **BROKEN on OpenCode 1.19.5** — live probe 2026-12-28 and server-log diagnosis 2026-12-29: `switchModel` fails with SQLite `FOREIGN KEY constraint failed` on `session_message`, v2 `prompt` fails with `no such table: session_input`, v2 `wait` returns 503; adapter stays disabled, default remains verified fork (`docs/audits/AUDIT_2026-12-28_SWITCH_MODEL_LIVE.md`) |
| Runtime-state persistence across restart | **VERIFIED** — active session/model, attempts, statuses and auto-continued markers (`tests/plugin-state.test.ts`) |
