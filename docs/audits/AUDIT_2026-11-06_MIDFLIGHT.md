# Audit - Mid-Flight Interruption Capture Attempt

> **Date:** 2026-11-06
> **Authorization:** standing approval for `AUTHORIZED_TEST=true` (granted 2026-11-02).
> **Goal:** Trigger a mid-flight interruption to verify checkpoint/fork recovery end-to-end.

## Attempted

- Ran `.opencode-autopilot/capture-midflight.mjs`: a long story prompt against
  `opencode/deepseek-v4.1-flash-free`, killed after 8 s.
- Result: **timed out** (exceeded 120 s) without producing the JSON evidence block;
  the host process did not exit cleanly on kill in this environment.

## Status

- "Mid-flight interruption" remains **PARTIAL**. Checkpoint/fork/recovery logic is
  covered by unit and integration tests, but a real interrupted turn was not captured
  end-to-end in this attempt.
- The capture script is gated by `AUTHORIZED_TEST=true`; the first attempt timed out
  (exceeded 120 s) without producing the JSON evidence block. No code changes were made.

## Reproduce

```powershell
$env:AUTHORIZED_TEST='true'
node .opencode-autopilot/capture-midflight.mjs
```