# Goal and Task Orchestration (Phase 2)

> **Status:** core model implemented 2026-11-02. Plugin wiring for fallback,
> failure outcomes, turn tracking and assistant evidence implemented and
> live-verified 2026-11-03/06. Pending approvals are surfaced through TUI
> toasts and `pendingApprovalsMessage()`. 2026-12-29 adds fingerprint-bound
> replay confirmation: `destructive-operation` / `external-side-effect`
> approvals carry an optional `targetFingerprint` and block auto-continue until
> explicitly approved. Human-only local approve/reject via `npm run approvals`
> (requires `--by` and `--reason`; not exposed as a plugin tool).

## 1. Purpose

Phase 1 can recover a failed session onto another free model. Phase 2 adds the
record that makes recovery *meaningful*: what the user is trying to achieve,
what counts as done, which work is finished, blocked, failed or still pending,
and what should happen next.

The core is provider-agnostic. It links to models, Skills, sessions and Phase 1
checkpoints by reference and does not import provider internals.

## 2. Records

### Goal

| Field | Meaning |
|---|---|
| `id` | Stable goal id |
| `objective` | What the user wants, in one sentence |
| `scope.included` / `scope.excluded` | Explicit in/out of scope |
| `constraints` | Free-form constraints (free-only, no auth changes, ...) |
| `acceptanceCriteria` | Verifiable conditions required for completion |
| `tasks` | Ordered work items |
| `approvals` | Pending and decided high-impact requests |
| `status` | `active`, `blocked`, `completed`, `cancelled` |

### Task

Each task carries:

- `state`: `pending`, `in_progress`, `blocked`, `failed`, `completed`, `cancelled`;
- `blockedReason` / `failureReason` (required for those states);
- `links`: model id, Skill ids, session id and an optional checkpoint reference
  (`sessionId`, `modelId`, `timestamp`);
- `evidence`: timestamped tests, commands, files or notes with success/failure.

### Acceptance criterion

`pending` → `passed` or `failed`, with optional evidence and a verification
timestamp. A goal cannot be completed while any criterion is not `passed`.

## 3. Task state transitions

```
pending     -> in_progress | blocked | failed | completed | cancelled
in_progress -> completed | blocked | failed | cancelled
blocked     -> pending | in_progress | failed | cancelled
failed      -> pending | in_progress | cancelled
completed   -> (terminal)
cancelled   -> (terminal)
```

Invalid transitions throw. Blocking or failing a task requires a reason so the
progress report is actionable.

## 4. Completion gate

`evaluateCompletion(goal)` returns `canComplete: false` and a list of blockers
when any of the following hold:

1. the goal is cancelled;
2. the goal has no acceptance criteria;
3. any criterion is `pending` or `failed`;
4. any task is `pending`, `in_progress`, `blocked` or `failed`;
5. any approval request is still `pending`.

`completeGoal(goal)` refuses to set `completedAt` while blockers exist. This is
the enforcement of Build_checklist §6 "prevent the agent from marking a goal
complete without passing its acceptance criteria".

## 5. High-impact approvals

All of these require an explicit approval before they are applied:

- `scope-change`
- `destructive-operation`
- `external-side-effect`
- `permission-expansion`
- `paid-model`
- `config-change`

`applyScopeChange()` only mutates scope after a **decided and approved**
`scope-change` request. A rejected or pending request cannot change scope, and
a non-scope approval cannot be reused for one.

Approvals may carry an optional `targetFingerprint` binding the decision to one
exact operation. The replay gate (`src/fallback/replay-safety.ts`) uses it for
replay plans: a destructive, externally visible or unclassified replay plan
records a pending request whose fingerprint is the order-sensitive hash of the
plan, and auto-continue proceeds only when an `approved` request of the matching
kind carries the same fingerprint. Approvals without a matching fingerprint are
never accepted for replay. The field is optional, so existing goal files remain
valid.

## 6. Progress report

`buildProgressReport(goal)` returns:

- task counts per state;
- acceptance criteria totals;
- completed, pending, blocked and failed work;
- pending approval count;
- a deterministic next action;
- a one-line summary.

Next-action priority:

1. pending approval;
2. failed acceptance criterion;
3. blocked task;
4. failed task;
5. in-progress task;
6. pending task;
7. unverified acceptance criterion;
8. mark the goal complete;
9. review the goal.

## 7. Persistence

`GoalStore` writes `.opencode-autopilot/goals.json` with:

```json
{ "formatVersion": 1, "savedAt": "...", "goals": [] }
```

- atomic write (temp file + rename);
- rejects unsupported format versions, corrupt JSON, invalid records and
  duplicate goal ids;
- scrubs credential-like keys before writing (reuses `scrubSecrets`);
- refuses to exceed `maxGoals` instead of silently dropping goals;
- upserts by goal id.

## 8. Safety boundaries

- No provider calls and no model selection in this layer.
- No Skill installation or execution.
- No automatic approval: a human (or an explicitly authorized caller) must
  decide high-impact requests.
- A goal is never marked complete by inference; only `completeGoal()` can do
  that, and only when the gate passes.

## 9. Plugin wiring

The plugin entry point creates a `GoalTracker` under
`<directory>/.opencode-autopilot/default/goals.json` and passes it to
`PluginFallbackOrchestrator`:

- `chat.message` (user role) → records an `in_progress` task titled from the
  message text and linked to the session/message id;
- `session.idle` → completes matching `in_progress` tasks (never blocked tasks).
  Before completing, the plugin fetches the session messages and attaches the
  assistant's text from the current turn (messages after the last user message)
  as evidence, setting `links.toolParts` when that turn used tools. The fetch is
  best-effort: if it fails, the turn still completes without evidence. It then
  shows a one-line `GoalTracker.progressMessage()` toast (completed/total,
  blocked/failed counts, next action); if approvals are still pending it then
  shows a second `warning` toast titled "AutoPilot approval" with
  `GoalTracker.pendingApprovalsMessage()` (count, up to 3 summaries, `+N more`);
  idle events for untracked sessions are silent;
- `session.error` → fallback: records a completed task linking the source
  session, forked session and forked model;
- `session.error` → cooldown/pause: marks the matching session task `blocked`
  with the preserved reason;
- auto-continue replay gate: before resuming a failed turn, the failed turn's
  tool parts are classified and fingerprinted. Destructive / externally visible
  / unclassified plans record a pending approval (once per exact plan) and show
  a warning toast instead of resuming; read-only / reversible tool turns stay
  conservatively blocked without an approval;
- goal tracking can be disabled with `trackGoals: false` or
  `AUTOPILOT_TRACK_GOALS=false`.

The plugin also exposes a read-only tool, `autopilot_goal_status` (no
arguments), that formats the current goal with `buildProgressReport`: task
counts per state, acceptance totals, the task list with reasons and session
ids, pending approval count and the deterministic next action. It reads
`goalTracker.currentGoal` only and never writes. It is registered only when
goal tracking is enabled.

Recording is synchronous, file-backed and cannot alter model selection.

Turn tracking was verified against a real `opencode run` session on 2026-11-03:
`chat.message` produced an `in_progress` task with the real prompt text, and
`session.idle` completed it with real session/message ids linked. Evidence:
`docs/audits/AUDIT_2026-11-03_TURN_TRACKING.md`.

Assistant evidence was verified live on 2026-11-06: a real `opencode run`
produced a completed task whose evidence summary was the assistant's reply, and
a tool-using probe linked `toolParts: true`. Evidence:
`docs/audits/AUDIT_2026-11-06_ASSISTANT_EVIDENCE.md`.

## 10. Remaining work (honest)

- Phase 2 integration items are complete. Phase 3 (Skill Manager) core is
  complete and real-root verified 2026-11-06 (`docs/SKILL_MANAGER.md`).
- Evidence is text-only: a purely tool-calling turn completes without a text
  summary (flagged through `links.toolParts`).
- Approval decisions are recorded through the API (`requestApproval` /
  `decideApproval`) and pending requests are surfaced in toasts/tool output.
  Human-only local approve/reject is available via `npm run approvals -- list|approve|reject`
  (requires `--by` and `--reason`; not exposed as a plugin tool).
- Auto-continue still refuses tool-using turns after replay classification
  unless an approval bound to the exact plan fingerprint was granted; the
  interrupted-tool live probe covers a user abort, not provider-failure recovery.
