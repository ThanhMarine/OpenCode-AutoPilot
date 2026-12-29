# Audit - Live `autoContinue` Resume After a Real Provider Error (AUTHORIZED_TEST=true)

> **Date:** 2026-12-29  
> **Authorization:** `AUTHORIZED_TEST=true`  
> **Environment:** OpenCode 1.19.5, Node v24.15.0, Windows 11 Pro.  
> **Goal:** Verify opt-in `AUTOPILOT_AUTO_CONTINUE=true` end-to-end with a real provider error: classify → checkpoint → SDK fork to a metadata-verified free model → exactly one resume prompt → persisted anti-duplicate marker → cleanup.  
> **Safety:** isolated temporary workspace; built plugin loaded via absolute `file://` import; free-model metadata only; no credentials printed; both sessions deleted and workspace removed.

## Probe

Script: `.opencode-autopilot/probe-autocontinue-live.mjs` (run with `$env:AUTHORIZED_TEST='true'` after `npm run build`).

- Started `opencode serve --print-logs --log-level=INFO --port=0` in an isolated temp workspace with the built plugin shim and env `AUTOPILOT_AUTO_CONTINUE=true`, `AUTOPILOT_TRACK_GOALS=true`.
- Created a session and prompted `openrouter/google/gemma-4-26b-a4b-it:free` with `Reply DONE`; this model returns a real structured `APIError` HTTP 401 (same real error as `AUDIT_2026-12-29_REAL_PROVIDER_FALLBACK.md`).
- Waited for the plugin to fork, send the resume prompt once, and persist runtime state; then read fork-session messages, assistant reply, and runtime state.

## Result (exit 0, cleanup OK)

- **Plugin loaded:** `true` (`AutoPilot plugin loaded`).
- **Source session:** `ses_d3fc67f07ffeP6xgTDXKvvJCn0`
- **Forked session:** `ses_d3fc63516ffeYmLYxo3H1rz4L3` (title `autopilot-autocontinue-probe (fork #1)`)
- **Real provider error observed:**
  - `[AutoPilot:warn] session.error received {"sessionID":"ses_d3fc67f07ffeP6xgTDXKvvJCn0","errorName":"APIError","statusCode":401}`
  - `Fallback session forked sourceSessionId=... forkedSessionId=ses_d3fc63516ffeYmLYxo3H1rz4L3 model=opencode/hy4-flash-free forkMode=sdk failure=AUTH_ERROR`
- **Selected fallback model:** `opencode/hy4-flash-free` — returned by metadata-verified discovery (`FreePolicy` ELIGIBLE). No paid model was selected.
- **Checkpoint persisted:** `taskGoal: "Reply DONE"`.
- **Auto-continue marker:** runtime state `autoContinuedSessions: ["ses_d3fc63516ffeYmLYxo3H1rz4L3"]`, `activeSessionId: "ses_d3fc63516ffeYmLYxo3H1rz4L3"`, `activeModelId: "opencode/hy4-flash-free"`, `fallbackAttempts: 1`.
- **Fork-session user messages (2 total):**
  1. original user prompt `Reply DONE` copied by the fork
  2. the single resume prompt `Continue the interrupted task using the conversation above. Do not repeat work that is already complete and do not re-run tools that already succeeded.`
- **Resume prompt count:** `1`.
- **Assistant reply on the forked free model:** `DONE` (real generation completed on `opencode/hy4-flash-free`).
- **Cleanup:** both sessions deleted (`sessionsDeleted: true`), workspace removed (`workspaceRemoved: true`).

## Interpretation

- **VERIFIED:** With `AUTOPILOT_AUTO_CONTINUE=true` and no tool parts in the failed turn, a real provider `APIError` 401 leads to classify `AUTH_ERROR` → checkpoint → real SDK fork to a metadata-verified free model → one resume prompt → a real assistant reply on the fallback model.
- **VERIFIED:** The anti-duplicate marker (`autoContinuedSessions`) is persisted for the forked session before the probe ends; the orchestrator refuses a second resume for a marked fork (unit/integration covered by `tests/plugin-state.test.ts` and `tests/plugin.test.ts`).
- **Still UNKNOWN:** quota/rate-limit payload variants (see `AUDIT_2026-12-29_QUOTA_CAPTURE.md`); provider failure during a running tool call (see `AUDIT_2026-12-29_MIDFLIGHT_TOOL_LIVE.md`). Tool-using turns still require a fingerprint-bound approval and are not auto-resumed by default.
- **Limitation:** headless `opencode run` exits before asynchronous recovery completes; the live plugin path is verified in `opencode serve` mode (`AUDIT_2026-12-29_REAL_PROVIDER_FALLBACK.md`).

## Reproduce

```powershell
npm run build
$env:AUTHORIZED_TEST='true'
node .opencode-autopilot/probe-autocontinue-live.mjs
```
