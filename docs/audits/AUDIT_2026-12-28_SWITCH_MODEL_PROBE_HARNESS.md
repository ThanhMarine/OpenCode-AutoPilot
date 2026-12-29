# Audit - v2 `session.switchModel` Live‑Probe Harness (not run)

> **Date:** 2026-12-28
> **Authorization:** none yet — the live probe requires explicit `AUTHORIZED_TEST=true`
> **Goal:** Provide a gated, deterministic harness that, when run live, verifies whether
> `client.v2.session.switchModel` (`POST /api/session/{sessionID}/model`) can switch a
> session's model in place without losing context, so the `SdkV2SwitchModelAdapter` can
> be enabled on evidence instead of assumption.

## What was implemented

- `src/fallback/switch-model-probe.ts`
  - `assertSwitchModelProbeAuthorized()` refuses to run unless `AUTHORIZED_TEST=true`.
  - `runSwitchModelProbe()` performs, against a **v2 client** for the switch call and the
    **v1 root client** for legacy session `create/prompt/delete`:
    1. create a session with a fixed title;
    2. prompt model A to remember a random 4-digit number (`ACK`);
    3. call `switchModel({ sessionID, model: { id, providerID } })` to model B;
    4. prompt the **same** session without a model override, asking for the number;
    5. require: same session ID, observed model == model B, reply contains the number,
       and session cleanup succeeded.
  - Errors are redacted through `redactSensitiveText`; cleanup runs in `finally`.
  - Evidence (`SwitchModelProbeEvidence`) is JSON-serializable and must be stored under
    `docs/audits/` by the operator before the adapter is enabled.
- `scripts/probe-switch-model.mjs` (`npm run probe:switch-model`)
  - Refuses to start unless `AUTHORIZED_TEST=true` (exits 1, no network calls).
  - Uses only metadata-verified **free** models from `ModelRegistry` (or explicit
    `SWITCH_PROBE_MODEL_A/B` = `provider/model-id`).
  - Starts `opencode serve` on a free local port inside an isolated temp workspace via
    SDK `createOpencode`, creates a **v2 client** (`@opencode-ai/sdk/v2/client`) for the
    switch call, closes the server, removes the workspace and prints the JSON evidence.
- `tests/model-switch.test.ts` (16 tests)
  - Fake‑client tests: authorization refusal; successful verification; redaction of
    switch errors; unchanged‑model failure; cleanup failure; missing capability;
    **separate v2 client** with root‑client capability recorded as unavailable; CLI
    gate refusal via `spawnSync`.

## Why the runtime probe is still UNKNOWN

- Live provider calls are prohibited without explicit operator authorization
  (`AUTHORIZED_TEST=true`), which has not been granted for this run.
- SDK 1.19.5 types confirm `client.v2.session.switchModel` exists on the **v2** client,
  but the root/plugin client (v1 shape) does **not** expose it, so actual server behavior
  of `POST /api/session/{sessionID}/model` under OpenCode 1.19.5 is unverified.

## Required operator steps (when authorization is granted)

```powershell
npm run build
$env:AUTHORIZED_TEST='true'
npm run probe:switch-model
```

- Exit code `0` means `evidence.verified === true` (same session ID, model B answered,
  remembered number preserved, cleanup OK). Any other code means the probe did not
  verify and the adapter **must stay disabled** (fork remains the default fallback).
- Save the JSON evidence as a new `docs/audits/AUDIT_<date>_SWITCH_MODEL_LIVE.md` and
  only then pass `{ verified: true, verifiedAt, evidence }` to `SdkV2SwitchModelAdapter`.

## Status (updated 2026-12-29)

- Harness: **VERIFIED (code + fake‑client tests, now 18/18 after error-formatting hardening)**
- Live runtime behavior of v2 `switchModel`: **BROKEN on OpenCode 1.19.5** — live probe ran 2026-12-28 (see `AUDIT_2026-12-28_SWITCH_MODEL_LIVE.md`); 2026-12-29 server logs showed SQLite `FOREIGN KEY constraint failed` on `session_message` for `switchModel` and `no such table: session_input` for v2 `prompt`. Adapter stays disabled.
- Default fallback remains the live‑verified `session.fork` path; real provider `APIError` 401 fallback verified 2026-12-29 (`AUDIT_2026-12-29_REAL_PROVIDER_FALLBACK.md`).
