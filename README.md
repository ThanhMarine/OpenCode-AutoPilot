# OpenCode AutoPilot

**OpenCode AutoPilot** is a planned companion/orchestration layer for OpenCode. Its initial objective is to make Vibe Coding sessions more resilient by discovering eligible free models, evaluating their suitability and availability, and switching safely when a model cannot continue a task.

> **Project status:** Phases 0, 1, 1.2, 2 and 3-core implemented — free-only model discovery/ranking/fallback/recovery, the live plugin entry point, goal/task orchestration and the Skill Manager (registry, discovery, matching, compatibility, approval-gated activation, usage tracking, rollback and untrusted-content scanning) - **623 tests across 35 suites** plus live verification on 2026-11-02/03/06 (real SDK session fork, `opencode serve` orchestration, plugin auto-load, live turn tracking, real 25-skill root discovery and content scan). Enhancements completed: usage persistence, cache/freshness, semantic content analysis. Phase 1 hardening completed 2026-12-28: fixed plugin shim and pinned `@opencode-ai/plugin` 1.19.5, metadata-backed free pricing verification for Zen/OpenRouter, capability metadata ranking inputs, sanitized logging and truthful retry classification, async availability verifier, durable runtime-state wiring with restart-safe auto-continue, and a modular v2 `switchModel` adapter plus gated `npm run probe:switch-model` harness. v0.3.0 free-model lifecycle (2026-12-29): 24h verification lease/TTL enforced by `FreePolicy` (expired/unknown/paid fail closed), free-model change watch (`newly-free`/`became-paid`/`became-unverified`/`expired`/`removed`) with ranked verified replacements, non-blocking async catalog cache, `npm run list-free`, and human-only `npm run approvals -- list|approve|reject`. Live probes 2026-12-28/29: v2 `switchModel` is **broken server-side on OpenCode 1.19.5** (SQLite failures; adapter stays disabled), real provider `APIError` 401 → plugin fork fallback verified in `opencode serve`, opt-in `autoContinue` live-verified (real 401 → fork to metadata-verified free model → exactly one resume prompt → real `DONE` reply → anti-duplicate marker → cleanup), replay confirmation gate added 2026-12-29 (fingerprint-bound approval before any destructive/external/unknown replay; `docs/RELEASE_NOTES_v0.2.0.md`), mid-flight capture **PARTIAL** (streamed request + running `bash` tool user abort captured live), quota capture **UNKNOWN** (accepted limitation, `docs/RELEASE_NOTES_v0.3.0.md`).  
> **Project directory:** `H:\OpenCode-AutoPilot`  
> **Important:** Features described as planned are not necessarily implemented.

---

## 1. Project goals

OpenCode AutoPilot is intended to:

1. Discover models exposed by configured OpenCode providers.
2. Identify models that are demonstrably free and exclude paid or unknown-price models from automatic selection.
3. Rank eligible models by task suitability, such as coding, debugging, reasoning, tool use and context capacity.
4. Detect runtime failures such as rate limits, quota exhaustion, provider outages and model unavailability where reliable signals exist.
5. Select another eligible free model when policy allows.
6. Preserve task intent and execution progress so work can be resumed safely.
7. Later, inventory and manage installed OpenCode Skills and match them to tasks.
8. Later, provide Goal tracking so an AI Coder can track objectives, acceptance criteria and unfinished work.

The project prioritizes predictable behavior, transparent decisions, cost control and recoverability over autonomous activity for its own sake.

## 2. Non-goals and boundaries

AutoPilot is not intended to:

- silently use paid models;
- trigger purchases, subscriptions or automatic top-ups;
- bypass provider quotas or access controls;
- expose or collect provider credentials;
- assume a model is available merely because it appears in a catalog;
- claim that a task has resumed correctly without preserving and verifying its state;
- install or execute arbitrary Skills without review and approval;
- rewrite the user's project or change provider configuration without authorization.

AutoPilot does not replace OpenCode. Its integration must use APIs and extension points verified for the OpenCode version actually installed.

## 3. Core operating principles

### 3.1 Free-only automatic model policy

- OpenRouter: treat an exact `:free` model variant as a candidate only after confirming its identity and current metadata.
- OpenCode Zen: include only models whose free status is explicitly verified.
- Unknown pricing: ineligible for automatic selection.
- Paid models: never eligible for automatic fallback.
- Catalog discovery and runtime availability are separate checks.
- Free status can change; record verification time and source. Every `ELIGIBLE` verdict is a lease: `FreePolicy` expires it after `verificationTtlMs` (default 24h), and an expired or invalid timestamp becomes `INELIGIBLE_UNKNOWN` until fresh metadata verification succeeds.
- When a model becomes paid, disappears from the catalog or its verification expires, AutoPilot watches the transition, warns, and names the next verified free model in ranked order; it never falls back to a paid or unknown model.

A free model label does not guarantee remaining quota, uptime, latency or suitability for every task.

### 3.2 Safe fallback

Fallback should be bounded and explainable:

1. Classify the failure using verified signals.
2. Decide whether retry, cooldown or fallback is appropriate.
3. Select only from the free-eligible candidate set.
4. Preserve the task objective, constraints and progress.
5. Record the reason for switching.
6. Pause and ask the user if no safe candidate remains.

Do not blindly replay tools or side-effecting operations after interruption.

### 3.3 Evidence before implementation

Every important capability must be classified as:

- **VERIFIED** — reproduced or supported by authoritative evidence.
- **OBSERVED** — seen in the environment but not independently reproduced.
- **INFERRED** — plausible conclusion, not directly verified.
- **UNKNOWN** — evidence is insufficient.
- **BLOCKED** — requires a missing permission, dependency or decision.

Do not present assumptions as verified facts.

## 4. Planned component boundaries

The following is a conceptual target architecture, not a claim that these modules already exist.

| Component | Responsibility |
|---|---|
| Provider Discovery | Discover configured providers and their exposed model catalogs |
| Model Registry | Normalize provider/model identity and metadata |
| Free Eligibility Policy | Enforce free-only selection and exclude unknown pricing |
| Capability Ranker | Rank eligible models for a task type |
| Availability Monitor | Classify provider/model runtime signals |
| Fallback Engine | Select another eligible model under bounded policy |
| Task/Session Recovery | Preserve task state and support safe continuation |
| Skills Inventory / Manager | Discover, classify, recommend and later manage Skills |
| Goal Manager | Track objectives, acceptance criteria, progress and blockers |
| Audit and Logs | Record decisions, evidence and sanitized operational events |

Keep provider-specific logic separate from policy and orchestration. A provider adapter should not independently decide whether a model is allowed to incur cost.

## 5. Initial provider scope

The initial provider scope is:

- **OpenCode Zen**
- **OpenRouter**

Other providers may be considered later, but should not be added until the first two are understood and tested.

### Model discovery is not quota detection

A catalog can establish that a model is known to a provider or OpenCode. It does not necessarily establish that:
- the account is authenticated;
- the account has remaining quota;
- the model is currently serving requests;
- the model supports the required tools;
- the model is suitable for the current task.

These are separate facts and should have separate fields/statuses.

## 6. Skills strategy

AutoPilot helps the user make better use of Skills already installed in OpenCode. It never installs, updates or executes a Skill automatically.

The implemented Skill Manager:
- locates Skills using paths supported by the installed OpenCode version;
- inspects metadata and `SKILL.md` text without executing scripts;
- records discovery and runtime-recognition status;
- identifies duplicates, malformed metadata, missing dependencies and security concerns;
- maps existing Skills to real coding tasks;
- recommends combinations based only on Skills actually found;
- keeps recommendation separate from activation, requires approval for install/update/permission expansion/external execution, and tracks usage/outcome history.

See `docs/SKILL_MANAGER.md` for the API and `docs/audits/AUDIT_2026-11-06_SKILL_DISCOVERY.md` / `AUDIT_2026-11-06_SKILL_CONTENT_SCAN.md` for real-root evidence.

## 7. Development workflow

The project is developed in small, reviewable phases. AI Coders must read `Build_checklist.md` before starting work.

### Current phases

| Phase | Objective | Current status |
|---|---|---|
| Phase 0 | Verify environment, providers, models and installed-version extension capabilities | **Complete — verified 2026-11-01** |
| Phase 1 | Model catalog, free eligibility, availability, fallback and task recovery | **Complete — 206 tests + live verification 2026-11-02 (incl. real `SdkSessionForker` and plugin entry)** |
| Phase 1 hardening | Shim/SDK alignment, metadata pricing, sanitization, async verifier, durable state, switchModel adapter | **Complete — code + tests 2026-12-28/29; live probes 2026-12-29: v2 switchModel broken on OpenCode 1.19.5 (adapter disabled), real provider error → fork fallback verified, opt-in autoContinue resume verified live, running tool interrupted by user abort verified, provider-failure mid-flight PARTIAL, quota UNKNOWN** |
| Phase 1 hardening follow-up (v0.3.0) | Free-model verification lease/TTL and change watch, async catalog cache, list-free CLI, human-only approvals CLI | **Complete - code + tests 2026-12-29 (623 tests / 35 suites)** |
| Phase 1.2 | Inventory installed Skills and identify practical uses | **Complete — verified 2026-11-02 (25 skills)** |
| Phase 2 | Goal and task orchestration | **Complete — live-verified 2026-11-03 and 2026-11-06 (goal/task model, completion gate, approvals, store, turn tracking, evidence, TUI toasts, read-only status tool)** |
| Phase 3 | Skill Manager | **Core complete — 2026-11-06 (145 tests; registry, read-only discovery, matching, compatibility, approval-gated activation, usage tracking, disable/rollback, secret isolation, content scan)** |

### Immediate next action

Phases 0, 1, 1.2, 2 and 3 are complete. Phase 3 core is implemented and real-root verified: 25 skills discovered with 0 errors and 0 high-risk content findings (`docs/SKILL_MANAGER.md`, `docs/audits/AUDIT_2026-11-06_SKILL_DISCOVERY.md`, `docs/audits/AUDIT_2026-11-06_SKILL_CONTENT_SCAN.md`). Phase 1 hardening (approved 2026-12-28) is implemented and unit/integration-tested; see `docs/ENVIRONMENT_AUDIT.md` §9 and `docs/RELEASE.md`. v0.3.0 free-model lifecycle work (2026-12-29) is implemented: `FreePolicy` enforces a 24h verification lease (`verificationTtlMs`, injectable clock), `FreeModelWatch`/`assessFreeModel` report `newly-free` / `became-paid` / `became-unverified` / `expired` / `removed` and pick the first verified free replacement in ranked order, the plugin preflight warns when the active free model is no longer eligible, catalog discovery is fully async with timeout/in-flight dedupe, `npm run list-free` lists only verified-fresh free models, and `npm run approvals -- list|approve|reject` decides pending goals approvals locally (never exposed as a plugin tool). Live evidence (2026-12-28/29, explicit `AUTHORIZED_TEST=true`): v2 `session.switchModel` was probed and diagnosed **broken server-side on OpenCode 1.19.5** (SQLite failures; adapter stays disabled), so live re-test requires a newer OpenCode; a real provider `APIError` 401 was captured and the plugin's checkpoint + fork fallback verified in `opencode serve` mode (`docs/audits/AUDIT_2026-12-29_REAL_PROVIDER_FALLBACK.md`); opt-in `autoContinue` live probe verified exactly one resume prompt on the forked free model with a real `DONE` reply and persisted anti-duplicate marker (`docs/audits/AUDIT_2026-12-29_AUTOCONTINUE_LIVE.md`); a running `bash` tool call was interrupted live by user abort and the plugin ignored the non-recoverable error (`docs/audits/AUDIT_2026-12-29_MIDFLIGHT_TOOL_LIVE.md`); provider-failure mid-flight recovery is **PARTIAL**; quota-exhaustion capture remains accepted **UNKNOWN** (`docs/audits/AUDIT_2026-12-29_QUOTA_CAPTURE.md`). The replay confirmation gate is implemented and unit/integration tested (`docs/RELEASE_NOTES_v0.2.0.md`); v0.3.0 changes are in `docs/RELEASE_NOTES_v0.3.0.md`. No next phase is approved.

### Using the plugin

Build the project, then load the built entry point from your own project:

```js
// .opencode/plugin/autopilot.mjs in this repository
import { AutoPilotPlugin } from '../../dist/plugin/index.js';
export default AutoPilotPlugin;

// In another project, use an absolute path to the built entry instead:
// import { AutoPilotPlugin } from 'file:///H:/OpenCode-AutoPilot/dist/plugin/index.js';
```

Runtime behavior:

- Listens for `session.error` events (rate limit, quota, auth, provider outage, model unavailable) and `session.status` retries (actual retry message, no invented status code).
- Discovers free-eligible candidates using provider metadata (`cost`/`pricing`, type, modalities, capabilities); network/metadata failure fails closed to unknown, never paid. Discovery runs `opencode models` asynchronously with a timeout and shares one in-flight fetch across adapters; failed fetches are never cached as an empty catalog.
- Every `ELIGIBLE` verdict carries a 24h verification lease. Before a request is sent, the plugin checks the active model against fresh discovery (`AUTOPILOT_FREE_WATCH=false` or `watchFreeModels: false` disables this warning): if the model became paid, unverified, expired or disappeared, AutoPilot warns and names the next ranked verified free model instead of switching silently (the v2 host switch API is broken on 1.19.5).
- Forks the failed session with the real SDK, saves a checkpoint, persists runtime state, and notifies you.
- `npm run list-free` prints verified-fresh free models (`--json`, `--all`, `--ttl-hours N`); `npm run approvals -- list|approve|reject` is a local human-only decision surface for high-impact approvals (requires `--by` and `--reason`; the plugin exposes only the read-only `autopilot_goal_status` tool).
- Does **not** replay the failed request by default, so tool side effects are never duplicated. When opt-in auto-continue encounters a failed turn with tool parts, destructive / externally visible / unclassified actions require an explicit approval bound to the exact replay-plan fingerprint; unapproved or unmatched plans never resume.
- `AUTOPILOT_AUTO_CONTINUE=true` opts into continuation; it is refused when the failed assistant turn already ran tools and is recorded so a restart does not send a duplicate resume.
- `AUTOPILOT_DISABLED=true` disables the plugin.
- Checkpoints and runtime state are written to `<project>/.opencode-autopilot/checkpoints.json` and `runtime-state.json` (gitignored by this repo).
- v2 `session.switchModel` is wired only through an opt-in adapter that requires a runtime-verified probe; on OpenCode 1.19.5 the v2 API is broken server-side (SQLite errors), so the adapter stays disabled and the default remains the verified fork path.
- The user's `opencode.json(c)` is never modified.

## 8. Security and configuration rules

- Keep secrets out of source control and documentation.
- Use environment variables or supported local credential mechanisms.
- Never print API keys or authorization headers.
- Do not modify provider authentication during an audit.
- Do not make real provider requests without explicit authorization.
- Do not choose paid models automatically.
- Do not execute Skill scripts during inventory.
- Scope file operations to the project directory unless explicitly approved.
- Review every dependency addition and configuration change.

## 9. Repository documentation

Expected documentation as the project grows:

```text
H:\OpenCode-AutoPilot
├── README.md
├── Build_checklist.md
├── CHANGELOG.md
└── docs
    ├── ENVIRONMENT_AUDIT.md
    ├── ARCHITECTURE.md
    ├── MODEL_CATALOG.md
    ├── FALLBACK_POLICY.md
    ├── SESSION_RECOVERY.md
    ├── ORCHESTRATION.md
    ├── SKILL_MANAGER.md
    ├── SKILLS_INVENTORY.md
    ├── SKILLS_DIRECTORY_MAP.md
    ├── PLUGIN_INSTALL.md
    ├── RELEASE.md
    ├── RELEASE_NOTES_v0.1.0.md
    ├── RELEASE_NOTES_v0.2.0.md
    ├── RELEASE_NOTES_v0.3.0.md
    └── audits
        ├── AUDIT_2026-11-02_LIVE_VERIFICATION.md
        ├── AUDIT_2026-11-03_TURN_TRACKING.md
        ├── AUDIT_2026-11-06_ASSISTANT_EVIDENCE.md
        ├── AUDIT_2026-11-06_SKILL_DISCOVERY.md
        ├── AUDIT_2026-11-06_SKILL_CONTENT_SCAN.md
        ├── AUDIT_2026-12-28_MIDFLIGHT_LIVE.md
        ├── AUDIT_2026-12-28_SWITCH_MODEL_LIVE.md
        ├── AUDIT_2026-12-29_AUTOCONTINUE_LIVE.md
        ├── AUDIT_2026-12-29_MIDFLIGHT_TOOL_LIVE.md
        ├── AUDIT_2026-12-29_QUOTA_CAPTURE.md
        └── AUDIT_2026-12-29_REAL_PROVIDER_FALLBACK.md
```

This is a documentation target, not a requirement to create every future file immediately. Add documents when the corresponding phase needs them.

## 10. AI Coder working agreement

Before changing code, an AI Coder must:

1. Read this README, `Build_checklist.md` and relevant reports.
2. Inspect the current repository and identify existing implementations.
3. State the proposed scope and files to be changed.
4. Verify APIs against the installed OpenCode version.
5. Mark unknowns explicitly and avoid inventing project state.
6. Make only the approved changes.
7. Run relevant tests and report exact commands/results.
8. List created, modified and deleted files.
9. Stop at phase gates and request approval before proceeding.

### Reusable instruction

> Work on OpenCode AutoPilot in `H:\OpenCode-AutoPilot`. Read `README.md`, `Build_checklist.md` and relevant project reports first. Inspect the repository before editing. Implement only the task I specify, in small controlled changes. Verify OpenCode APIs against the installed version. Do not invent capabilities or mark unverified behavior as complete. Never expose credentials, automatically select paid models, change provider authentication or make external provider calls unless explicitly authorized. Before editing, list the planned files and changes. After editing, run relevant tests and report exact commands, results, changed files, unresolved issues and evidence. Stop at the phase gate and wait for approval.

---

## 11. Definition of success

The first meaningful release should demonstrate, through repeatable tests, that AutoPilot can:

- discover the intended providers and models;
- distinguish verified-free models from paid or unknown-price models;
- avoid paid models under all automatic selection/fallback paths;
- identify supported runtime failure conditions;
- switch only to an eligible alternative;
- preserve or explicitly checkpoint task state;
- stop safely when no eligible model remains;
- produce useful, secret-safe audit logs.

Do not declare these capabilities complete until their tests pass on the actual target OpenCode version.
