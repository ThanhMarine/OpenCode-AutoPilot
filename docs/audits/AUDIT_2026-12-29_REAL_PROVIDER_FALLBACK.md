# Audit - Real Provider `session.error` Capture and Live Plugin Fallback (AUTHORIZED_TEST=true)

> **Date:** 2026-12-29  
> **Authorization:** `AUTHORIZED_TEST=true`  
> **Environment:** OpenCode 1.19.5, Node v24.15.0, Windows 11 Pro.  
> **Goal:** Capture a real provider-generated `session.error` payload (not synthetic) and verify the built plugin's live error → classify → checkpoint → SDK fork fallback path end-to-end.  
> **Safety:** isolated temporary workspace; built plugin loaded via absolute `file://` import; free-model metadata only; no credentials printed; both probe sessions deleted and workspace removed.

## 1. Real provider error payload

Probe: `.opencode-autopilot/probe-real-provider-error.mjs` ran `opencode run --format json --print-logs --log-level INFO -m openrouter/google/gemma-4-26b-a4b-it:free "Reply DONE"` in a temp workspace with the built plugin shim.

- Process exit code: `1`; plugin loaded (`AutoPilot plugin loaded`).
- Session: `ses_d4082c53fffeu5p4y6fFIpkVEY`.
- Structured stdout event (header values omitted; cookie redacted by omission):

```json
{
  "type": "error",
  "sessionID": "ses_d4082c53fffeu5p4y6fFIpkVEY",
  "error": {
    "name": "APIError",
    "data": {
      "message": "User not found.",
      "statusCode": 401,
      "isRetryable": false,
      "responseBody": "{\"error\":{\"message\":\"User not found.\",\"code\":401}}",
      "responseHeaders": {
        "content-type": "application/json",
        "retry-after": "<present>",
        "x-ratelimit-limit-requests": "<present>",
        "x-ratelimit-remaining-requests": "<present>",
        "x-ratelimit-reset-requests": "<present>",
        "set-cookie": "<redacted>"
      }
    }
  }
}
```

- The plugin logged: `[AutoPilot:warn] session.error received {"sessionID":"ses_d4082c53fffeu5p4y6fFIpkVEY","errorName":"APIError","statusCode":401}`.
- Goal tracking persisted the task ("Reply DONE") and runtime state recorded `activeModelId: "openrouter/google/gemma-4-26b-a4b-it:free"`, `activeSessionId`, `fallbackAttempts: 0`.
- In one-shot `opencode run` mode the plugin's async recovery (metadata discovery + fork) did not finish before the CLI host exited — no checkpoint/fork was written in that mode. This is an observed headless CLI timing limitation, not a classification failure.

## 2. Live plugin fallback in `opencode serve` mode

Probe: `.opencode-autopilot/probe-live-real-fallback.mjs` started `opencode serve --print-logs --log-level=INFO --port=0` in an isolated temp workspace with the built plugin, created a session with the v1 SDK client, and prompted it with the same authenticated-unavailable OpenRouter free model (`openrouter/google/gemma-4-26b-a4b-it:free`), triggering a real provider 401 `APIError`.

Result (exit 0, plugin loaded, cleanup OK):

- **Source session:** `ses_d40804843ffeLZTI68LqifyMLV`
- **Forked session:** `ses_d4080226dffeQWWQWH4ATtBvhS` (title `autopilot-real-error-probe (fork #1)`)
- **Plugin log lines (excerpt):**

  ```text
  [AutoPilot:warn] session.error received {"sessionID":"ses_d40804843ffeLZTI68LqifyMLV","errorName":"APIError","statusCode":401}
  ...
  "Fallback session forked" sourceSessionId=ses_d40804843ffeLZTI68LqifyMLV forkedSessionId=ses_d4080226dffeQWWQWH4ATtBvhS model=openrouter/z-ai/glm-5.3:free forkMode=sdk failure=AUTH_ERROR
  ```

- **Checkpoint persisted** (`.opencode-autopilot/checkpoints.json`): `taskGoal: "Reply DONE"`, `sessionId: "ses_d40804843ffeLZTI68LqifyMLV"`, `modelId: "openrouter/google/gemma-4-26b-a4b-it:free"`, `pendingWork: ["Continue the interrupted request from the forked session"]`.
- **Runtime state** (`.opencode-autopilot/runtime-state.json`): `activeModelId: "openrouter/z-ai/glm-5.3:free"`, `activeSessionId: "ses_d4080226dffeQWWQWH4ATtBvhS"`, `fallbackAttempts: 1`, `taskGoal: "Reply DONE"`, status entry `{ modelId: "openrouter/google/gemma-4-26b-a4b-it:free", provider: "openrouter", state: "AUTH_ERROR", reason: "Fallback to Z Ai Glm 5.3" }`.
- **Selected fallback model:** `openrouter/z-ai/glm-5.3:free` — a `:free` model returned by metadata-verified discovery (`FreePolicy` ELIGIBLE). No paid model was selected.
- **Cleanup:** both sessions deleted (`sessionsDeleted: true`), workspace removed (`workspaceRemoved: true`).
- **Not exercised:** automatic continuation is off by default (`autoContinue=false`); the forked session was created but not prompted, so no duplicate/continued request was sent and the fallback model's generation was not live-tested here.

## 3. Interpretation

- **VERIFIED:** real provider `APIError` (HTTP 401, `isRetryable: false`, structured `responseBody`/headers) reaches the plugin `session.error` hook with the expected NamedError shape (`name`/`data.message`/`data.statusCode`/`data.isRetryable`/`data.responseHeaders`), and `classifyErrorSignals` maps it to `AUTH_ERROR`.
- **VERIFIED:** in `opencode serve` mode, the built plugin handles that real error end-to-end: classify → availability status `AUTH_ERROR` → checkpoint persisted → real SDK `session.fork` to a metadata-verified free model → durable runtime state updated → sessions/workspace cleaned up.
- **Observed limitation:** in one-shot `opencode run` mode the host exits too quickly for the asynchronous discovery/fork recovery to complete; the event is logged but no checkpoint/fork is persisted in that mode.
- **Still UNKNOWN:** quota-exhausted and rate-limited live payload variants (see `AUDIT_2026-12-29_QUOTA_CAPTURE.md`; quota capture remains UNKNOWN). Mid-flight interruption remains PARTIAL (`AUDIT_2026-12-28_MIDFLIGHT_LIVE.md`).

## Reproduce

```powershell
$env:AUTHORIZED_TEST='true'
node .opencode-autopilot/probe-real-provider-error.mjs
node .opencode-autopilot/probe-live-real-fallback.mjs
```
