# OpenCode AutoPilot - Project Instructions

## Project Mission

Build an intelligent FREE model discovery, ranking and fallback system for OpenCode.

Primary providers:

1. OpenCode Zen
2. OpenRouter

Target environment:

* Windows 11
* Node.js
* TypeScript
* OpenCode Plugin SDK

## Core Objectives

1. Automatically discover available models.
2. Identify verified free models.
3. Rank models for Vibe Coding.
4. Detect quota exhaustion and provider overload.
5. Switch to another compatible free model.
6. Preserve interrupted task context.
7. Resume safely whenever supported.

## Strict Rules

* FREE models only.
* Never automatically select paid models.
* Never assume unknown pricing is free.
* Never expose API keys.
* Never overwrite existing user configurations without backup.
* Never modify OpenCode source code.
* Never claim automatic recovery without integration tests.
* Never execute duplicate operations after recovery.

## Development Workflow

Work incrementally.

Before modifying a file:

1. Inspect existing project structure.
2. Explain the intended change.
3. Identify dependencies.
4. Avoid unnecessary files.

After modifying a file:

1. Run relevant tests.
2. Check TypeScript errors.
3. Report results.

Do not proceed to another development phase until the current phase passes verification.

## Provider Policy

### OpenCode Zen

Use only models whose free pricing and availability can be verified.

### OpenRouter

Use explicitly free model variants, normally identified by :free.

The openrouter/free dynamic router may be used as an optional fallback, but must be evaluated separately because its selected model can vary between requests.

## Model Selection

Prioritize:

* Coding capability
* Tool calling
* Reasoning
* Context window
* Reliability
* Historical success rate

## Safety

If no suitable free model is available:

* Pause execution.
* Preserve task state.
* Notify the user.

Never silently switch to a paid model.

---

## CTX Adoption (OpenCode context layer)

This project uses CTX as its local context layer for OpenCode/AI coding.
CTX is **local-first by default**: no remote upload, `.ctx/` stays local, and
sensitive attachments (`.env`, private keys, credentials, secrets) are blocked by default.

### Standard setup (run once per repo)
1. Install `ctx`: `cargo install ctx-cli` (or one-line installer / npm / brew)
2. `ctx init`
3. `ctx index`
4. `ctx opencode install`        # default `full` profile; use `--profile core` for a lean surface
5. Open `opencode` in this repo

### Daily workflow inside OpenCode
- `/ctx` — CTX Command Center; shows best next command
- `/ctx-doctor` — verify CTX is operational (`ready: true`)
- `/ctx-memory-bootstrap` — import AGENTS.md / CLAUDE.md / CODEX.md / copilot-instructions into graph memory
- `/ctx-memory-search <query>` — retrieve only task-relevant directives
- `/ctx-plan <task>` — implementation plan from retrieval + graph + memory + pack signals
- `/ctx-pack <task>` — compact task pack (graph, memory, failure, diff, attachments)
- `/ctx-read <file> [mode]` — `full` / `outline` / `digest` with session re-read compression
- `/ctx-run <shell command>` — keeps root cause, stores raw log
- `/ctx-prune-logs` / `/ctx-prune-diff` — remove noise, keep failures & stack frames
- `/ctx-gain` — verify token savings
- `/ctx-dashboard` — live local runtime metrics

### Rules
- Never paste the whole AGENTS.md into the prompt every turn; use `/ctx-memory-search` instead.
- Keep `.ctx/` out of version control (see `.gitignore`).
- Do not send `.env` / keys / secrets to the model; CTX blocks sensitive attachments by default.

### Files produced locally (do not commit)
`.ctx/config.toml`, `.ctx/graph.db`, `.ctx/packs/`, `.ctx/stats/`, `.ctx/audit.log`,
`opencode.json`, `.opencode/commands/ctx.md`, `.opencode/instructions/ctx-host-first.md`
(plus `.opencode/tui.json` and `.opencode/plugins/ctx-dashboard.tsx` on the `full` profile).
