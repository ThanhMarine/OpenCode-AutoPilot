# Audit - Live Verification of Assistant Evidence on Turn Completion

> **Date:** 2026-11-06
> **Authorization:** the user's standing approval to run real provider calls with `AUTHORIZED_TEST=true` (granted 2026-11-02).
> **Environment:** OpenCode 1.19.5, Node v24.15.0, Windows 11 Pro.
> **Safety:** one minimal prompt (`Do not use any tools. Reply with the single word: DONE`), free model only (`opencode/deepseek-v4.1-flash-free`), isolated temp directory, no project data, no credentials printed, session and workspace removed afterwards.

---

## 1. What was verified

`session.idle` carries only a session id, so the plugin now fetches the session
messages, extracts assistant text from the current turn window (messages after
the last user message) and flags tool usage, then completes the matching
`in_progress` task with that evidence.

The built plugin entry (`dist/plugin/index.js`) was loaded into a **real host
session** via `.opencode/plugin/autopilot.js`, and a real `opencode run` was
executed from an isolated temp project:

```powershell
opencode run --format json --print-logs --log-level INFO `
  -m opencode/deepseek-v4.1-flash-free "Do not use any tools. Reply with the single word: DONE"
```

| Claim | Result | Evidence |
|---|---|---|
| Plugin entry loads in a real session | **VERIFIED** | stderr: `message="AutoPilot plugin loaded"` |
| `chat.message` creates an `in_progress` task from the prompt | **VERIFIED** | `"taskTitle": "Do not use any tools. Reply with the single word: DONE"` |
| `session.idle` completes the task | **VERIFIED** | `"taskState": "completed"` |
| Task links the real session id | **VERIFIED** | `"sessionId": "ses_e517fef89ffeIBGG4kD634myfv"` |
| Task links the real user message id | **VERIFIED** | `"messageIdLinked": true` |
| Assistant evidence is recorded on completion | **VERIFIED** | `"evidenceRecorded": true`, `"evidenceSummaryLength": 4` (the reply `DONE`) |
| Tool usage is linked when the turn uses tools | **VERIFIED (separate run)** | a tool-using probe produced `"toolPartsLinked": true` |
| Session and workspace cleaned up | **VERIFIED** | `cleanup.sessionDeleted: true`, `cleanup.workspaceRemoved: true` |

Script exit code: **0**.

## 2. Captured evidence

Produced by `.opencode-autopilot/live-turn-verify.mjs` (gitignored dev script):

```json
{
  "prompt": "Do not use any tools. Reply with the single word: DONE",
  "authorized": true,
  "pluginLoaded": true,
  "taskTitle": "Do not use any tools. Reply with the single word: DONE",
  "taskState": "completed",
  "titleMatchesPrompt": true,
  "messageIdLinked": true,
  "evidenceRecorded": true,
  "evidenceSummaryLength": 4,
  "toolPartsLinked": null,
  "sessionId": "ses_e517fef89ffeIBGG4kD634myfv",
  "cleanup": { "sessionDeleted": true, "workspaceRemoved": true },
  "exitCode": 0
}
```

## 3. Honest limitations

- Evidence is the assistant's **text output**. A turn that produces only tool
  calls has no text to record; the task is still completed and
  `links.toolParts` is set to `true`.
- The message fetch is best-effort: if it fails, the turn still completes
  without evidence (covered by unit tests).
- Multi-step turns are handled by collecting text from every assistant message
  after the last user message, so a trailing tool-only step does not hide the
  assistant text.
