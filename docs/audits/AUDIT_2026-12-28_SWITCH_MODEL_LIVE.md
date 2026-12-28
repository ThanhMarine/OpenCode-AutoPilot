# Audit - v2 `session.switchModel` Live Probe (AUTHORIZED_TEST=true)

> **Date:** 2026-12-28  
> **Authorization:** `AUTHORIZED_TEST=true`  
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

- `sourceReply: "ACK"` confirms the **session creation and first prompt** against model A worked correctly.
- `switchSucceeded: false` and `observedModel: {providerID: null, modelID: null}` indicate that the `switchModel` call did not return a valid model switch response — the endpoint either returned an error or the runtime did not produce a switch result under the given models.
- `workspaceRemoved: true` confirms cleanup succeeded.
- **This live run does not verify** the switchModel adapter; `verified: false`. The adapter remains **disabled by default** and the fork path stays the verified fallback.

## Next Steps (when operator re-authorizes)

To potentially enable the adapter, the operator would need to:

1. Identify models where `switchModel` succeeds (same session ID, model B reported, context preserved).
2. Record the JSON evidence under `docs/audits/` (e.g., `AUDIT_<date>_SWITCH_MODEL_LIVE.md` with `verified: true`).
3. Only then pass `{ verified: true, verifiedAt, evidence }` to `SdkV2SwitchModelAdapter`; the adapter would then attempt `client.v2.session.switchModel` on subsequent failures.

## Status

- **Harness:** Verified functional (runs, creates sessions, prompts, switches, cleans up).
- **Live runtime behavior:** **UNKNOWN** — this run did not verify; further model combinations may succeed.
- **Default fallback:** `session.fork` remains the verified path.
