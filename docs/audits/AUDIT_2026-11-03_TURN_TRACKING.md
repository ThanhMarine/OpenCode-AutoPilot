# Audit - Live Verification of Phase 2 Turn Tracking

> **Date:** 2026-11-03
> **Authorization:** the user's standing approval to run real provider calls with `AUTHORIZED_TEST=true` (granted 2026-11-02).
> **Environment:** OpenCode 1.19.5, Node v24.15.0, Windows 11 Pro.
> **Safety:** one minimal prompt (`Live turn tracking probe`), free model only (`opencode/deepseek-v4.1-flash-free`), isolated temp directory, no project data, no credentials printed, session and workspace removed afterwards.

---

## 1. What was verified

The built plugin entry (`dist/plugin/index.js`) was loaded into a **real host session** via `.opencode/plugin/autopilot.js`, and a real `opencode run` was executed:

```powershell
opencode run --format json --print-logs --log-level INFO `
  -m opencode/deepseek-v4.1-flash-free "Live turn tracking probe"
```

| Claim | Result | Evidence |
|---|---|---|
| Plugin entry loads in a real session | **VERIFIED** | stderr: `message="AutoPilot plugin loaded" ... autoContinue=false trackGoals=true` |
| `chat.message` creates an `in_progress` task from the user prompt | **VERIFIED** | task created at `07:59:44Z`, before the model reply |
| Task title comes from the real prompt text | **VERIFIED** | `"title": "Live turn tracking probe"` |
| `session.idle` completes the task | **VERIFIED** | `"state": "completed"`, `updatedAt` after the reply |
| Task links the real session id | **VERIFIED** | `"sessionId": "ses_e5f934225ffeMrzfmRIhE3J8EM"` |
| Task links the real user message id | **VERIFIED** | `"messageId": "msg_1a06cc09c001U0VCPEEfYwJ8a1"` |
| Goal file lives under the project directory | **VERIFIED** | `<temp>/.opencode-autopilot/default/goals.json` |
| Session can be deleted after the run | **VERIFIED** | `cleanup.sessionDeleted: true` |

Script exit code: **0**.

## 2. Captured evidence

Produced by `.opencode-autopilot/live-turn-verify.mjs` (gitignored dev script):

```json
{
  "prompt": "Live turn tracking probe",
  "authorized": true,
  "pluginLoaded": true,
  "taskTitle": "Live turn tracking probe",
  "taskState": "completed",
  "titleMatchesPrompt": true,
  "messageIdLinked": true,
  "sessionId": "ses_e5f934225ffeMrzfmRIhE3J8EM",
  "cleanup": { "sessionDeleted": true, "workspaceRemoved": true },
  "exitCode": 0
}
```

Goal excerpt written during the run:

```json
{
  "id": "default",
  "tasks": [
    {
      "title": "Live turn tracking probe",
      "state": "completed",
      "links": {
        "sessionId": "ses_e5f934225ffeMrzfmRIhE3J8EM",
        "messageId": "msg_1a06cc09c001U0VCPEEfYwJ8a1"
      }
    }
  ],
  "status": "active"
}
```

## 3. Defect found by this live test (and fixed)

The first scripted runs never exited: `opencode run` keeps a **piped stdin** open and waits on it, so the child process hung until the script timeout killed it (which reported a null exit code and lost stdout). Fix: spawn with `stdio: ['ignore', 'pipe', 'pipe']`. After the fix the run exits normally with code 0 in ~9 s. This affects the dev script only, not the plugin.

## 4. Known limitations (honest)

- **No assistant text in evidence yet.** `session.idle` carries only a session id, so `completeTurn()` completes the task without an evidence entry. Capturing the assistant summary requires fetching the last assistant message (`session.messages`) or subscribing to `message.updated`. Tracked in `Build_checklist.md` §6.2.
- **Title generation error is host-side.** OpenCode tries to name the session with `opencode/gpt-5.4-nano`, which reports `Model access is disabled`. This is the host's own title sub-call, unrelated to AutoPilot, and does not affect the tracked task.
- **No goal status surface yet.** The record is only on disk; there is no plugin tool/command or TUI surface. Remaining work.

## 5. Reproduce

```powershell
npm run build
$env:AUTHORIZED_TEST='true'
node .opencode-autopilot/live-turn-verify.mjs   # prints JSON evidence, exit 0 on success
```

The script refuses to run without `AUTHORIZED_TEST=true`, creates its own temp project, and deletes both the session and the workspace on exit (best effort for the workspace on Windows).
