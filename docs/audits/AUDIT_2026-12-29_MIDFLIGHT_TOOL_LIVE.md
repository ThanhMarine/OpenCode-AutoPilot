# Audit - Live Interrupted Tool Execution Capture (AUTHORIZED_TEST=true)

> **Date:** 2026-12-29  
> **Authorization:** `AUTHORIZED_TEST=true` (standing authority for live probes)  
> **Goal:** Interrupt a real OpenCode turn while a tool call is running and capture the resulting session/plugin evidence, separately from the interrupted-request capture of 2026-12-28.

## Probe configuration

- **Model:** `opencode/deepseek-v4.1-flash-free` (free model)
- **Host:** `opencode serve --port=0` on OpenCode 1.19.5, isolated temp workspace
- **Plugin:** built `dist/plugin/index.js` loaded through a workspace `.opencode/plugin/autopilot.js` shim (`AutoPilot plugin loaded` observed)
- **Prompt:** ask the model to call the `bash` tool with `node -e "setTimeout(() => {}, 60000)"` and wait for it
- **Interrupt:** when the session messages showed the `bash` tool part in state `running`, the probe called `client.session.abort()` (`abortResponse: true`)
- **Harness:** `.opencode-autopilot/probe-midflight-tool.mjs` (gitignored dev script; output saved to `.opencode-autopilot/midflight-tool-out.json`)

## Evidence (final run, session `ses_d4071c622ffeCYtU1lgTcW0Cwn`)

```json
{
  "authorized": true,
  "model": "opencode/deepseek-v4.1-flash-free",
  "command": "node -e \"setTimeout(() => {}, 60000)\"",
  "pluginLoaded": true,
  "sessionId": "ses_d4071c622ffeCYtU1lgTcW0Cwn",
  "toolSeenBeforeAbort": true,
  "toolSnapshotBeforeAbort": [
    {
      "tool": "bash",
      "stateStatus": "running",
      "hasInput": true,
      "outputLength": null,
      "outputPreview": null
    }
  ],
  "abortRequested": true,
  "abortResponse": true,
  "promptSettled": true,
  "promptError": null,
  "finalMessageCount": 2,
  "finalToolParts": [
    {
      "tool": "bash",
      "stateStatus": "completed",
      "hasInput": true,
      "outputLength": 72,
      "outputPreview": "(no output)\n\n<shell_metadata>\nUser aborted the command\n</shell_metadata>"
    }
  ],
  "finalAssistantText": [],
  "messageStatuses": [
    { "role": "user", "error": null },
    { "role": "assistant", "error": "MessageAbortedError" }
  ],
  "pluginErrorEvents": [
    "[AutoPilot:warn] session.error received {\"sessionID\":\"ses_d4071c622ffeCYtU1lgTcW0Cwn\",\"errorName\":\"MessageAbortedError\"}"
  ],
  "pluginIgnoredAbort": true,
  "checkpointWritten": false,
  "goalToolPartsLinked": true,
  "cleanup": { "sessionDeleted": true, "workspaceRemoved": true }
}
```

An earlier run of the same harness (`ses_d40726ce1ffemR1ImVge4o0Yi6`) produced the
same running snapshot and abort metadata; a first run that aborted while the tool
part was still `pending` (`ses_d40730cc6ffexutyw6eV4VOweY`) recorded the tool part
in state `error` with the same `MessageAbortedError` assistant error. The final
OpenCode tool-part status differs between attempts (`completed` with explicit
"User aborted the command" shell metadata vs `error`), so the audit does not rely
on the status label alone: the command output explicitly records the user abort.

## What this verifies

| Claim | Result | Evidence |
|---|---|---|
| Tool call was running when interrupted | **VERIFIED** | `toolSnapshotBeforeAbort[0]`: `bash`, `stateStatus: "running"`, `hasInput: true` |
| Abort stopped the running command | **VERIFIED** | final tool output: `(no output) <shell_metadata> User aborted the command </shell_metadata>` |
| Interrupted tool execution is a distinct case from interrupted text streaming | **VERIFIED** | this run aborts a running `bash` tool part; `AUDIT_2026-12-28_MIDFLIGHT_LIVE.md` aborted a streamed text turn at 8 s |
| Plugin treats user abort as non-recoverable (no fallback, no replay) | **VERIFIED** | `session.error` with `MessageAbortedError` logged; `"Ignored non-recoverable session error"` observed; `checkpointWritten: false` |
| Goal tracking records tool use on the interrupted turn | **VERIFIED** | `goalToolPartsLinked: true` in the workspace goal file |
| Session/workspace cleaned up | **VERIFIED** | `cleanup.sessionDeleted: true`, `cleanup.workspaceRemoved: true` |

## Honest limitations

- This verifies interruption of a real running tool call and the plugin's ignore
  path. It does **not** exercise automatic recovery/fallback for a mid-tool
  provider failure: the interrupt is a user abort (`MessageAbortedError`), which
  by design must not trigger fallback or replay. End-to-end provider-failure
  during a running tool call remains unproven (the verified fallback path is a
  provider `APIError` 401 on the request, `AUDIT_2026-12-29_REAL_PROVIDER_FALLBACK.md`).
- Quota-exhaustion payload capture remains **UNKNOWN**
  (`docs/audits/AUDIT_2026-12-29_QUOTA_CAPTURE.md`).
- The tool-part status label after abort was `completed` in the final run (with
  explicit user-abort shell metadata) and `error` in an earlier attempt; the
  abort evidence is the shell metadata and the assistant `MessageAbortedError`,
  not the tool-part status alone.
