# Audit - Mid-Flight Interruption Live Capture (AUTHORIZED_TEST=true)

> **Date:** 2026-12-28  
> **Authorization:** `AUTHORIZED_TEST=true`  
> **Goal:** Trigger a mid-flight interruption to capture checkpoint/fork recovery evidence end-to-end.

## Probe Configuration

- **Model:** `opencode/deepseek-v4.1-flash-free`
- **Prompt:** "Write a very long story, at least 2000 words, about a robot."
- **Interrupt:** process killed after 8 seconds via `proc.kill()`
- **Timeout:** 60 seconds maximum

## Evidence

The run produced real streamed output before interruption:

- **Session created:** `ses_d42ae1bebffedutBzv5W0Khyu9` (slug: `tidy-meadow`, workspaceID: `undefined`, cost: 0)
- **Stream started:** providerID=opencode, modelID=deepseek-v4.1-flash-free, small=false, mode=primary
- **Content generated:** Robot story "The Long Return of Index-12" began streaming — approximately 1,400+ words generated before interruption at step 1
- **Interrupt timing:** `setTimeout(() => proc.kill(), 8000)` — killed at 8s mark
- **Exit code:** `null` (process killed mid-flight)
- **Stdout:** 6,000 chars captured (story text + JSONL event stream)
- **Stderr:** Full OpenCode server logs captured (53 log entries)

## Streamed content (excerpt)

```
# The Long Return of Index-12
I
The robot's name was Index-12, but the last curator of the Meridian Museum of Everyday Life had called it Dex...
[continued ~1,400+ words before interruption]
```

## Interpretation

- Session was created successfully
- Real LLM streaming was active (deepseek-v4.1-flash-free generating story content)
- Process was interrupted mid-flight at 8s
- **This confirms mid-flight interruption is achievable** — the flow can produce a real interrupted turn
- However, the capture was killed before AutoPilot's plugin could react (the script only captures raw `opencode run` output, not plugin hook events)
- **Checkpoint/fork recovery was NOT demonstrated** end-to-end — only the interruption itself was captured

## Status

- **Mid-flight interruption capture:** **PARTIAL** — real interrupted turn captured (process killed at 8s), but checkpoint/fork recovery not yet demonstrated end-to-end via plugin hooks
- **Previous audit:** `docs/audits/AUDIT_2026-11-06_MIDFLIGHT.md` marked PARTIAL; this run confirms interruption is achievable but still needs plugin-level recovery demonstration
