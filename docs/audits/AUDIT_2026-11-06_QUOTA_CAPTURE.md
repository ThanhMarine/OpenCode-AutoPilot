# Audit - Quota-Exhaustion Payload Capture Attempt

> **Date:** 2026-11-06
> **Authorization:** standing approval for `AUTHORIZED_TEST=true` (granted 2026-11-02).
> **Goal:** Trigger a quota-exhausted `session.error` payload to verify AutoPilot's
> quota-exhaustion detection.

## Attempted

- Ran `.opencode-autopilot/capture-quota.mjs` (3 sequential `opencode run` probes against
  `opencode/deepseek-v4.1-flash-free`).
- Result: **timed out** (exceeded 300 s) before producing evidence; no quota-exhausted
  payload was captured.

## Status

- "Quota-exhaustion detection" remains **UNKNOWN**. Triggering quota exhaustion on a free
  model on demand is not reliable in this environment, and no quota-exhausted
  `session.error` payload was captured.
- AutoPilot's classification logic (`classifyErrorSignals` / `AvailabilityMonitor`) is
  unit-tested for quota states, but end-to-end verification against a real payload
  remains outstanding.
- The capture script is gated by `AUTHORIZED_TEST=true`; it has not been re-run since
  the first attempt timed out (exceeded 300 s) without producing evidence.

## Reproduce

```powershell
$env:AUTHORIZED_TEST='true'
node .opencode-autopilot/capture-quota.mjs
```