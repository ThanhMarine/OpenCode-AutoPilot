# Audit - Captured Real Structured `session.error` Payload

> **Date:** 2026-11-06
> **Authorization:** standing approval for `AUTHORIZED_TEST=true` (granted 2026-11-02).
> **Environment:** OpenCode 1.19.5, Node v24.15.0, Windows 11 Pro.
> **Safety:** invalid model id (`opencode/does-not-exist-model`) in an isolated temp project; no credentials; workspace removed afterwards.

## Captured payload

The host emitted a structured `session.error` event (surfaced via `opencode run --format json`):

```json
{
  "type": "error",
  "timestamp": 1793941256882,
  "sessionID": "ses_e50c4c841ffe923adm4OHHha5g",
  "error": {
    "name": "UnknownError",
    "data": {
      "message": "Unexpected server error. Check server logs for details.",
      "ref": "err_d01db18b"
    }
  }
}
```

## Mapping to AutoPilot

- `error.name` → `PluginError.name` (used by `classifyErrorSignals`).
- `error.data.message` → `PluginError.data.message`.
- `error.data.ref` is a server-side reference; not used for classification.
- The plugin's `errorSignals()` already reads `name`, `statusCode`, `message`, `responseBody`,
  `responseHeaders`, `isRetryable` from `error.data`; the captured payload confirms the
  `name`/`data.message` shape is present in real events.

## Impact on caveats

- "Real structured `session.error` payload" moves from **UNKNOWN** to **PARTIALLY VERIFIED**:
  a real payload was captured and its `name`/`data.message` shape matches the plugin's
  `errorSignals()` extraction. Full verification of every provider's payload variants
  (quota-exhausted, rate-limited, etc.) remains outstanding.
- "Quota-exhaustion detection" remains **UNKNOWN** (no quota-exhausted payload captured).
- "Mid-flight interruption" remains **PARTIAL**.

## Reproduce

```powershell
$env:AUTHORIZED_TEST='true'
node .opencode-autopilot/capture-session-error.mjs
```