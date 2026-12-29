# Fallback Policy — OpenCode AutoPilot

> Implements `Build_checklist.md` §4.1–§4.3. Last updated: 2026-12-29 (live evidence + replay confirmation gate).

## 1. Availability states (`src/availability/states.ts`)

`AVAILABLE`, `RATE_LIMITED`, `QUOTA_EXHAUSTED`, `PROVIDER_UNAVAILABLE`, `MODEL_UNAVAILABLE`, `AUTH_ERROR`, `REQUEST_REJECTED`, `UNKNOWN`, `COOLDOWN`.

- `UNKNOWN` is the safe default for unrecognized errors. (VERIFIED)
- Transient: `RATE_LIMITED`, `PROVIDER_UNAVAILABLE`, `MODEL_UNAVAILABLE`, `REQUEST_REJECTED`, `UNKNOWN`.
- Permanent: `QUOTA_EXHAUSTED`, `AUTH_ERROR`.
- **Retry handling:** `session.status` retries preserve the provider's actual message and do not invent an HTTP status or quota classification; the shared classifier decides the state. (**VERIFIED** — `tests/plugin-security.test.ts`)
- **Honest limitation:** some provider-specific error structures remain **UNKNOWN**; quota-exhaustion live payloads are not captured. Live `session.error` handling is **VERIFIED** for a real `APIError` 401 (2026-12-29) and `UnknownError` (2026-11-06) in `opencode serve`; quota-exhausted and rate-limited `session.error` variants remain **UNKNOWN**. Mapping from `opencode run` exit/stderr is **INFERRED** for uncaptured variants (the headless `opencode run` process exits before async recovery completes, so live fallback verification uses `opencode serve`).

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

## 4.1 Replay confirmation gate

AutoPilot does not replay failed tool actions by default. When the plugin's
opt-in auto-continue (`AUTOPILOT_AUTO_CONTINUE=true`) evaluates a failed turn
that contains tool parts, `src/fallback/replay-safety.ts` classifies every tool
action as `read-only`, `reversible`, `destructive`, `external-side-effect` or
`unknown` and computes an order-sensitive fingerprint of the plan (session id
and tool identifiers only; tool inputs are not included so commands, paths and
secrets never enter approvals or logs).

- Read-only / reversible reasons are safe by classification, but the existing
  conservative tool-parts guard still refuses to resume them without an
  approval.
- Destructive, externally visible and `unknown` (fail-closed, e.g. `bash`)
  actions block continuation. The orchestrator records one pending
  `destructive-operation` (or `external-side-effect` when only external actions
  are present; mixed plans use the stricter destructive kind) request bound to
  the plan fingerprint and shows a warning toast. Repeated failures for the same
  plan reuse the pending request.
- Continuation is allowed only when an `approved` request of the matching kind
  carries the exact plan fingerprint. Rejected, pending or differently bound
  approvals never unblock replay. With `trackGoals: false`, no approval can be
  recorded, so blocked plans never resume.

## 4.2 Proactive free-model rotation (v0.3.0+)

A free-model verification is a time-bound lease, not a permanent fact. When the
plugin's proactive free watch (`checkFreeModelStatus`, enabled by default via
`proactiveFreeWatch` / `AUTOPILOT_FREE_WATCH`) detects that the active session
model is no longer `ELIGIBLE` (verification expired, became paid, became
unverifiable, or removed from the catalog), AutoPilot:

1. Logs a warning and names the next verified free replacement in ranked order.
2. Persists a durable `rotationPending` intent in `RuntimeStateStore`
   (`fromModel`, `toModel`, `reason`, `detectedAt`) so the intent survives a
   restart and the operator can see which model should be rotated off.
3. Does **not** automatically switch the host model outside of a failure —
   OpenCode 1.19.5 has no reliable switch API (`session.switchModel` is broken
   server-side; verified fork remains the fallback). When the next recoverable
   provider error occurs on the rotated-off model, `FallbackPolicy.decide`
   detects the matching `rotationPending` intent, skips RETRY, and switches
   immediately to the verified free replacement (`toModel`). If no replacement
   is available, the task pauses instead of selecting a paid model.
4. Clears `rotationPending` when the active model is `ELIGIBLE` again or when a
   successful fallback moves to a new model.

Operators can proactively identify models nearing expiry with
`npm run list-free --expiring [hours]` (default 6h) and rotate manually before
a failure forces an unplanned switch. No paid or unknown-pricing model is ever
selected automatically.

### Headless `opencode run` limitation

Live fallback verification uses `opencode serve` mode. Headless `opencode run`
exits before asynchronous recovery (checkpoint → fork → resume) can complete,
so end-to-end fallback after a provider error cannot be captured in headless
mode. This is an environment limitation of OpenCode 1.19.5, not an AutoPilot
behavior gap; all live fallback evidence was captured in `opencode serve`
(`docs/audits/AUDIT_2026-12-29_REAL_PROVIDER_FALLBACK.md`,
`docs/audits/AUDIT_2026-12-29_AUTOCONTINUE_LIVE.md`).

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
| Replay confirmation before destructive/external/unknown actions | **VERIFIED** — fail-closed classification, order-sensitive fingerprint, fingerprint-bound approval; orchestrator refuses and records one pending request (`tests/replay-safety.test.ts`, `tests/plugin.test.ts`) |
| Proactive free-model rotation & TTL lease | **VERIFIED** — `FreePolicy` 24h verification lease fails closed on expiry/invalid/pricing mismatch; `FreeModelWatch` reports `newly-free`/`expired`/`became-paid`/`became-unverified`/`removed`; `assessFreeModel`/`selectVerifiedReplacement` pick the ranked replacement; durable `rotationPending` intent persisted in `RuntimeStateStore`; `FallbackPolicy.decide` skips RETRY and switches to the replacement when rotation matches the failed model (`tests/free-lifecycle.test.ts`, `tests/plugin.test.ts`, `tests/fallback.test.ts`) |
| Interrupted tool execution (live) | **VERIFIED for user abort** — running `bash` tool aborted via `session.abort()`; final output contains `User aborted the command`, assistant `MessageAbortedError`, plugin ignored the non-recoverable error and wrote no checkpoint (`docs/audits/AUDIT_2026-12-29_MIDFLIGHT_TOOL_LIVE.md`); provider failure during a running tool call remains **PARTIAL/UNKNOWN** |
| Headless `opencode run` fallback capture | **LIMITATION** — headless `opencode run` exits before async recovery (checkpoint → fork → resume) completes; all live fallback evidence captured in `opencode serve` mode (`docs/audits/AUDIT_2026-12-29_REAL_PROVIDER_FALLBACK.md`) |
