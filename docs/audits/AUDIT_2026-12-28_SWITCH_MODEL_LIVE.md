# Audit - v2 `session.switchModel` Live Probe (AUTHORIZED_TEST=true)

> **Date:** 2026-12-28  
> **Authorization:** `AUTHORIZED_TEST=true`  
> **Updated:** 2026-12-29 (root-cause diagnosis added)  
> **Goal:** Run the gated live-probe harness to verify whether `client.v2.session.switchModel` can switch a session's model without losing context.

## Probe Configuration

- **Model A:** `opencode/flint-v1.1-free` (metadata-verified free model)
- **Model B:** `opencode/mimo-v2.6-flash-free` (metadata-verified free model)
- **Number to remember:** `4097`
- **Session operations:** create → prompt model A → `switchModel` → prompt same session → cleanup

## Evidence

The probe produced the following JSON evidence (exit code 1 — live run did **not** verify, but output is recorded):

```json
{
  "capability": {
    "available": true,
    "verified": false,
    "source": "client.v2.session.switchModel",
    "reason": "client.v2.session.switchModel is structurally present but has not passed the opt-in live probe"
  },
  "runtimeCapability": {
    "available": false,
    "verified": false,
    "source": "none",
    "reason": "Runtime client does not expose v2 session.switchModel; retain the verified fork path"
  },
  "modelA": {
    "provider": "opencode",
    "providerModelId": "flint-v1.1-free"
  },
  "modelB": {
    "provider": "opencode",
    "providerModelId": "mimo-v2.6-flash-free"
  },
  "number": "4097",
  "sourceSessionId": "ses_d42b89eb1ffeD3bHS9YBj450w4",
  "sourceReply": "ACK",
  "sourceCost": 0,
  "switchSucceeded": false,
  "switchError": null,
  "switchedSessionId": null,
  "sameSessionId": null,
  "secondReply": null,
  "secondCost": null,
  "observedModel": {
    "providerID": null,
    "modelID": null
  },
  "modelSwitched": null,
  "contextPreserved": false,
  "cleanup": {
    "sessionDeleted": true,
    "error": null
  },
  "verified": false,
  "error": "{}",
  "workspaceRemoved": true
}
```

## Interpretation

- `sourceReply: "ACK"` confirms the **session creation and first prompt** against model A worked correctly (legacy v1 session API).
- `switchSucceeded: false` and `observedModel: {providerID: null, modelID: null}` indicate that the `switchModel` call threw before returning a usable result; the probe's old error formatter turned the `Error` instance into `{}` (fixed 2026-12-29: `describeSwitchError` now preserves `name`, `message` and nested `data`).
- `workspaceRemoved: true` confirms cleanup succeeded.
- **This live run does not verify** the switchModel adapter; `verified: false`. The adapter remains **disabled by default** and the fork path stays the verified fallback.

## Root-cause diagnosis (2026-12-29, AUTHORIZED_TEST=true)

A follow-up diagnostic (`opencode serve --print-logs --log-level=DEBUG --pure --port=0`, v2 client from `@opencode-ai/sdk/v2/client`) isolated the server-side failure:

- **v2 `session.create` / `session.get`:** succeed (`create` response is double-wrapped: `result.data.data.id`); legacy v1 `session.delete` cleans the session up.
- **v2 `session.switchModel` (`POST /api/session/{sessionID}/model`):** fails with `UnknownError` (`data.message: "Unexpected server error. Check server logs for details."`, `data.ref: "err_..."`). Server log tail at `V2Session.switchModel`:

  ```text
  EffectDrizzleQueryError ... insert into "session_message" ... params: ... (cause: SQLiteError: FOREIGN KEY constraint failed)
  ```

- **v2 `session.prompt` (`POST /api/session/{sessionID}/prompt`):** also fails with `UnknownError`. Server log tail at `V2Session.prompt`:

  ```text
  SQLiteError: no such table: session_input
  ```

- **v2 `session.wait`:** returns `ServiceUnavailableError` (`"Session wait is not available yet"`).
- **v2 `session.messages`:** returns an empty result even for the created session.

This is a **server-side persistence/schema failure in OpenCode 1.19.5**, not a model-pair or probe-configuration issue. Changing models cannot make v2 `switchModel` succeed on this installed version.

## Status

- **Harness:** Verified functional (runs, creates sessions, prompts, switches, cleans up); error reporting hardened 2026-12-29 to surface `name`/`message`/`data.ref` instead of `{}`, with fake-client tests (`tests/model-switch.test.ts`).
- **Live runtime behavior:** **BROKEN / NOT SUPPORTED on OpenCode 1.19.5** — v2 `session.switchModel` hits a SQLite `FOREIGN KEY constraint failed` on `session_message`; v2 `session.prompt` hits `no such table: session_input`; v2 `session.wait` returns 503. The `SdkV2SwitchModelAdapter` stays **disabled**; no verification record exists.
- **Default fallback:** `session.fork` remains the verified path.
- **Re-test only after upgrading OpenCode:** rerun the gated probe on a newer OpenCode version and verify same-session ID, model B reported, remembered context preserved, and cleanup before recording `verified: true`.
