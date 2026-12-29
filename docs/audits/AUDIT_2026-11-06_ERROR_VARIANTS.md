# Audit - Real Provider Error Payload Capture Attempts (Summary)

> **Date:** 2026-11-06
> **Authorization:** standing approval for `AUTHORIZED_TEST=true` (granted 2026-11-02).
> **Environment:** OpenCode 1.19.5, Node v24.15.0, Windows 11 Pro.
> **Goal:** Capture real provider error payloads (`session.error`) to verify
> quota-exhaustion detection and other error-variant handling end-to-end.

## Attempts made

| Attempt | Script | Result |
|---|---|---|
| Single `session.error` capture | `capture-session-error.mjs` (invalid model `opencode/does-not-exist-model`) | **SUCCESS** — captured `UnknownError` payload with `name`/`data.message`/`data.ref`. |
| Quota-exhaustion capture | `capture-quota.mjs` (3 sequential `opencode run` on free model) | **TIMEOUT** (>300 s), no payload captured. |
| Mid-flight interruption capture | `capture-midflight.mjs` (long story prompt, kill after 8 s) | **TIMEOUT** (>120 s), no payload captured. |
| Error-variants capture | `capture-error-variants.mjs` (3 scenarios: unknown-model, rapid-calls, empty-prompt) | **TIMEOUT** (>180 s), no new payload captured. |

## Captured payload (only successful attempt)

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

## What was verified

- The plugin's `errorSignals()` extraction (`name`, `code`, `statusCode`, `status`, `message`,
  `responseBody`, `responseHeaders`, `isRetryable`) matches the real `UnknownError` payload shape.
- `classifyErrorSignals()` correctly classifies this captured payload as `UNKNOWN`.
- Provider error code variants (`QUOTA_EXHAUSTED`, `RATE_LIMITED`, `AUTH_FAILED`, etc.) and
  `isRetryable` fallback are unit-tested in `tests/classification.test.ts`.

## What remains unverified

| Caveat | Status | Reason |
|---|---|---|
| Real quota-exhausted `session.error` payload | **UNKNOWN** | Live provider calls hang; quota exhaustion cannot be triggered on demand in this environment. |
| Real mid-flight interruption payload | **PARTIAL** | Checkpoint/fork logic unit-tested; real interrupted turn not captured end-to-end. |
| Other provider error variants (rate-limited, auth-failed, etc.) | **UNKNOWN** | Live provider calls hang; only `UnknownError` payload captured. |

## Conclusion

The classification logic is robust and unit-tested against all known provider error variants.
However, end-to-end verification against real provider payloads is limited by the inability
to trigger specific provider error conditions (quota exhaustion, rate limiting, mid-flight
interruption) on demand in this environment. These caveats remain explicitly documented and
are not closed.

## Update 2026-12-29

A real provider `APIError` (HTTP 401, `isRetryable: false`, structured `responseBody` and rate-limit headers) from `openrouter/google/gemma-4-26b-a4b-it:free` was captured, and the built plugin handled it live in `opencode serve` mode: `session.error` → `AUTH_ERROR` → checkpoint → SDK fork to metadata-verified free model `openrouter/z-ai/glm-5.3:free` → cleanup. See `docs/audits/AUDIT_2026-12-29_REAL_PROVIDER_FALLBACK.md`. Quota-exhausted and rate-limited live payload variants remain **UNKNOWN**.

## Reproduce

```powershell
$env:AUTHORIZED_TEST='true'
node .opencode-autopilot/capture-error-variants.mjs   # will likely timeout; see above
```