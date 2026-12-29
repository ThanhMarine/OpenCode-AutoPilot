# Environment Audit - OpenCode AutoPilot

> **Audit date:** 2026-12-28 (supersedes the 2026-11-01 Phase 0 audit)
> **Repository:** `H:\OpenCode-AutoPilot` at commit `007e7e6` (`v0.1.0`, working tree clean before this document update)
> **Scope:** Read-only environment audit and current-state assessment. **No source code or configuration was changed during the audit itself.** The approved Phase 1 hardening implementation follow-up is recorded in §9; §§1–8 preserve the pre-implementation audit findings.
> **Evidence labels:** VERIFIED (direct command/type inspection), OBSERVED (seen once, not independently reproduced), INFERRED (reasoned, not directly tested), UNKNOWN (not enough evidence), BLOCKED (requires missing approval/condition).
> **Credentials:** No API keys, tokens, auth headers, or credential values are reproduced here. Only presence and type are recorded.

---

## 1. Environment versions (VERIFIED)

| Component | Version | Evidence |
|---|---|---|
| OpenCode CLI | **1.19.5** | `opencode --version` |
| Node.js | **v24.15.0** | `node --version` |
| npm | **8.19.4** | `npm --version` |
| Git | **2.51.0.windows.1** | `git --version` |
| OS | Windows 11 Pro, build 26200 | environment |
| OpenCode CLI path | `C:\Users\Thanh Marine\AppData\Roaming\npm\opencode.ps1` | `Get-Command opencode` |
| Project SDK | `@opencode-ai/sdk` **1.19.5** | `node_modules/@opencode-ai/sdk/package.json` |
| Global plugin SDK | `@opencode-ai/plugin` **1.15.0** (with SDK 1.15.0) | `~/.config/opencode/node_modules/@opencode-ai/plugin/package.json` |
| Latest npm plugin package (observed) | `@opencode-ai/plugin` **1.19.6**; `1.19.5` also published | `npm view @opencode-ai/plugin version` |
| Project version | `opencode-autopilot` **0.1.0** (ESM, TypeScript, Vitest) | `package.json` |

### Project verification baseline (VERIFIED)

`npm run verify` = `tsc --noEmit` + ESLint + `tsc` + Vitest:

- Typecheck: passed
- Lint: passed
- Build: passed (`dist/` generated)
- Tests: **507 passed / 26 suites** (the README says 487 and `docs/RELEASE.md` says 497; see Section 7)

### Current repository status (VERIFIED)

- Phases 0, 1, 1.2, 2 and 3 core are already implemented in the repository, contrary to a greenfield "starting V1" assumption.
- Source modules exist for discovery, eligibility, ranking, availability, fallback, state, orchestration, skills, observability and plugin entry.
- Existing live audits cover real SDK session fork and plugin auto-load (2026-11-02/03/06). Gaps remain around real quota/mid-flight error payloads.
- A **critical local plugin shim defect** was found during this audit (Section 7, item 1).

---

## 2. Provider configuration (VERIFIED, no secret values read)

**Command:** `opencode providers list`

- Credentials file `~/.local/share/opencode/auth.json` contains **2 API-type credentials**:
  - **OpenRouter** (`api`)
  - **OpenCode** (`api`, OpenCode Zen)
- Environment contains **1 provider variable**: `OLLAMA_API_KEY` (Ollama Cloud). Value not read or printed.
- Global config `~/.config/opencode/opencode.jsonc` exists (plus `opencode.jsonc.bak`). It contains:
  - a local Ollama provider definition (`@ai-sdk/openai-compatible`, `http://localhost:11434/v1`, one model),
  - `"disabled_providers": ["ollama"]`,
  - MCP server definitions (GitHub, Playwright, Context7, disabled Windows MCP). Header values use environment placeholders; no secret value was read or recorded.
- **OpenCode Zen and OpenRouter are built-in providers authenticated through credentials**, not via custom `provider` blocks in the global config.
- Ollama Cloud environment credentials exist but the provider is disabled in global config; no Ollama adapter is implemented.

### Provider integration methods available

| Method | Status | Notes |
|---|---|---|
| `opencode auth login` / `opencode providers list` (auth.json) | VERIFIED | Current path for Zen and OpenRouter API keys |
| Custom provider block in `opencode.json(c)` (`npm`/`baseURL`/`models`, env var names) | VERIFIED | Current global config uses the v1-style `provider`/`npm`/`options` shape. Official current docs describe a v2 shape (`providers`, `package`, `settings`). Verify against installed CLI before migrating; config edits require backup and approval. |
| Plugin `auth` and `provider` hooks | VERIFIED (types) | Can define auth methods and dynamically register provider models; not used by AutoPilot currently |
| SDK `client.config.providers()` / `client.provider.list()` | VERIFIED (types) | Returns providers and models with metadata such as cost, limits and tool support |
| SDK v2 `client.v2.model.list` (`GET /api/model`) and `client.v2.provider.list` (`GET /api/provider`) | VERIFIED (types in SDK 1.19.5) | Runtime availability through the plugin client is UNKNOWN; global plugin SDK 1.15.0 lacks these v2 typings |
| Direct provider HTTP APIs (Zen / OpenRouter) | VERIFIED (network) | Public model metadata endpoints; see Section 4 |
| Provider billing/quota API | UNKNOWN / not exposed through SDK | No reliable remaining-quota endpoint found; runtime events are the practical signal |

---

## 3. Supported APIs

### 3.1 Installed plugin SDK (`@opencode-ai/plugin` 1.15.0 in global config) - VERIFIED from `dist/index.d.ts`

Plugin input received by a server plugin:

`{ client, project, directory, worktree, experimental_workspace, serverUrl, $ }`

Supported hooks declared in the installed types:

| Hook | Purpose |
|---|---|
| `event` | Global event subscription (`session.error`, `session.idle`, `session.status`, etc.) |
| `config` | Mutate resolved config |
| `tool` | Register custom tools |
| `auth` | Custom auth flows |
| `provider` | Dynamic provider/model discovery |
| `chat.message` | Observe incoming user messages / selected model |
| `chat.params` | Observe/modify model parameters |
| `chat.headers` | Modify request headers |
| `permission.ask` | Override permission decisions |
| `command.execute.before` | Intercept commands |
| `tool.execute.before` / `tool.execute.after` | Intercept tool execution |
| `shell.env` | Modify shell environment |
| `experimental.chat.messages.transform` | Transform message history |
| `experimental.chat.system.transform` | Transform system prompt |
| `experimental.session.compacting` | Customize compaction |
| `experimental.compaction.autocontinue` | Control synthetic continue after compaction |
| `experimental.text.complete` | Text completion hook |
| `tool.definition` | Modify tool definitions |

AutoPilot currently registers: `event`, `chat.message`, `chat.params`, and the read-only `autopilot_goal_status` tool. Plugin factory signature: `async (input, options?) => Promise<Hooks>`.

> Note: the global plugin package is **1.15.0**, while the CLI is **1.19.5**. This is a version-skew risk; pin a matching plugin package version (1.19.5 exists) or keep verified structural typing with explicit compatibility tests. `@opencode-ai/plugin` is not currently a project dependency.

### 3.2 SDK client capabilities (`@opencode-ai/sdk` 1.19.5 project dependency) - VERIFIED from generated types

| Module | Key operations |
|---|---|
| `session` (v1) | list, create, get, update, delete, children, todo, init, fork, abort, share/unshare, diff, summarize, messages, prompt, promptAsync, command, shell, revert, unrevert |
| `config` | get, update, providers |
| `provider` | list, auth, oauth authorize/callback |
| `tool` | ids, list |
| `file` / `find` | list, read, status / text, files, symbols |
| `app` / `mcp` / `tui` | log, agents / status, add, connect / toast, prompt, executeCommand, openModels |
| `event` | SSE subscribe |
| **v2 `session`** | `switchModel`, `switchAgent`, prompt, compact, context, interrupt, revert stage/clear/commit, events |
| **v2 `model` / `provider`** | model list (`GET /api/model`), provider list (`GET /api/provider`) |

### 3.3 Session model switching - VERIFIED from types, runtime UNVERIFIED

- **v1 SDK (1.19.5):** no direct "switch model on the same session" method. `session.fork` creates a new session, and `session.prompt` accepts a model per request.
- **v2 SDK (1.19.5):** `client.v2.session.switchModel` exists:
  - `POST /api/session/{sessionID}/model`
  - body: `{ model: { providerID, id, variant? } }`
  - documented as: *"Switch the model used by subsequent provider turns."*
- **Caveat:** the globally installed plugin package (`@opencode-ai/plugin` 1.15.0) ships SDK 1.15.0 which has **no `switchModel` symbol** (VERIFIED by search). Whether the OpenCode 1.19.5 plugin runtime exposes `client.v2` to a plugin is **UNKNOWN** and needs a live probe against `opencode serve`.
- Existing production fallback uses `session.fork` + `session.prompt` on the new session. Fork still needs the caller to move to the new session or auto-continue safely.

---

## 4. Model discovery methods (VERIFIED live on 2026-12-28)

### 4.1 `opencode models` CLI

- Total: **495** lines across 3 namespaces:
  - `openrouter/*`: 367
  - `opencode/*`: 96 (OpenCode Zen)
  - `ollama-cloud/*`: 32 (provider disabled in config)
- Explicit free indicators in CLI output: **21** (8 `opencode/*-free` + 12 `openrouter/*:free` + `openrouter/openrouter/free` dynamic router).
- AutoPilot's current `ModelRegistry.discoverAll()` with only Zen + OpenRouter adapters returned:
  - **463** normalized models (96 Zen + 367 OpenRouter)
  - **20** `FreePolicy`-eligible (8 Zen + 12 OpenRouter; dynamic `openrouter/free` excluded by policy)
  - wall time **~2.9 s** using the shared 60 s CLI catalog cache.
- CLI output contains only model IDs, no pricing/context/tool metadata.

### 4.2 OpenCode Zen HTTP metadata endpoint

- `GET https://opencode.ai/inference/v1/models` (also observed at `https://opencode.ai/zen/v1/models`) returned **145** models.
- Publicly reachable without credentials in this audit.
- Fields include: `id`, `name`, `type`, `capabilities.tools`, `capabilities.reasoning`, `limit.context`, `limit.output`, `modalities`, and **`cost.text.input.price` / `cost.text.output.price`**.
- Zero-cost models observed: **10** (9 with `-free` suffix plus `big-pickle` without the suffix). `jev-1.13-free` appeared in the metadata API but not in `opencode models` CLI output; `big-pickle` is zero-cost via metadata but has no free suffix.

### 4.3 OpenRouter HTTP models endpoint

- `GET https://openrouter.ai/api/v1/models` returned **491** models.
- Fields include `id`, `context_length`, `supported_parameters` (e.g. `tools`, `reasoning`), and `pricing.prompt` / `pricing.completion` (strings such as `"0"`).
- Observed: **14** IDs ending in `:free`; **18** models with zero prompt+completion price. The zero-price non-`:free` set includes `openrouter/free` (dynamic router) and non-chat entries (e.g. music models), which must not be treated as ordinary free coding chat models.

### 4.4 Other discovery routes

- SDK `client.config.providers()` / `client.provider.list()`: provider+model metadata including cost/limits/tool flags (VERIFIED types, live output not captured in this audit).
- SDK v2 model/provider endpoints (`/api/model`, `/api/provider`): VERIFIED types only; runtime exposure UNKNOWN.
- Plugin `provider` hook: can register dynamic models.
- Config provider definitions: static custom model lists.

### 4.5 Free pricing verification

| Provider | How free status can be verified | Current implementation | Gap |
|---|---|---|---|
| OpenCode Zen | Metadata API `cost.text.input.price === 0` and `cost.text.output.price === 0`, plus explicit `-free` policy signal; record source + timestamp | CLI ID suffix `-free` or stale hardcoded allowlist (suffix OR allowlist) | Does not use official metadata cost; misses `big-pickle` zero-cost; stale allowlist includes models no longer listed; metadata (context/tools) not imported |
| OpenRouter | Metadata API `pricing.prompt === "0"` and `pricing.completion === "0"` **and** explicit `:free` variant identity policy; treat `openrouter/free` separately | CLI ID suffix `:free` only | Does not cross-check live pricing/capability metadata; dynamic router/non-chat zero-price entries need explicit rules |
| Any other/unknown | Unknown pricing => `INELIGIBLE_UNKNOWN` | Enforced in `FreePolicy` | Keep this invariant |

**Policy note:** zero price is necessary but not sufficient. Eligibility should also require chat-compatible type and explicit free-variant identity for OpenRouter, and must be re-verified with timestamp/TTL because free status can change.

---

## 5. Fallback implementation feasibility (VERIFIED / PARTIAL)

| Capability | Evidence | Feasibility |
|---|---|---|
| Detect `session.error` / `session.status` events | Plugin events registered; real `UnknownError` (2026-11-06) and real `APIError` 401 (2026-12-29, with live `opencode serve` fallback) payloads captured | VERIFIED for auth/unknown; real quota/rate-limit variants remain UNKNOWN |
| Classify failures | Unit tests for code/status/text/`isRetryable`; real `RATE_LIMITED` observed 2026-11-02 | FEASIBLE; live quota-exhaustion not reproduced |
| Free-only candidate selection | `FreePolicy` gate inside fallback engine; 20 eligible candidates discovered | FEASIBLE; tighten pricing verification |
| Switch to another free model | `session.fork` + `session.prompt` live-verified 2026-11-02 against `opencode serve`; context preserved; cost 0 | FEASIBLE and already wired |
| Same-session model switch | v2 `session.switchModel` present in SDK 1.19.5 types; live probe + server logs 2026-12-28/29 show v2 API broken server-side on OpenCode 1.19.5 (SQLite FK constraint / missing `session_input` table) | NOT USABLE on OpenCode 1.19.5; adapter disabled, fork remains verified path (`docs/audits/AUDIT_2026-12-28_SWITCH_MODEL_LIVE.md`) |
| Preserve task context | Checkpoint store writes scrubbed JSON atomically; session fork carries history | PARTIAL: plugin `buildContext` currently fills plan/completedWork/changedFiles/testStatus with placeholders and uses last user message as goal |
| Resume safely without duplicate side effects | `autoContinue` defaults false; refuses if failed turn has tool parts; no tool replay code | FEASIBLE as opt-in; real interrupted turn not captured end-to-end (PARTIAL/UNKNOWN) |
| Pause when no free model remains | Engine returns `PAUSE` with checkpoint; plugin notifies and records blocked goal | VERIFIED by tests |

### Current fallback flow

`session.error` / `session.status` retry -> classify -> dedupe -> resolve failed model -> record availability -> discover free candidates -> bounded policy -> checkpoint -> `session.fork` -> optional `session.prompt` -> persist/notify/goal update.

### Important limitations in the current flow

- `session.status` with `status.type === "retry"` is converted into a synthetic `QuotaExhaustedError` with hardcoded message/status regardless of the actual retry reason (misclassification risk; see `src/plugin/index.ts`).
- `session.error` and `session.status` handlers log raw `JSON.stringify(event.properties)` via `console.error`, bypassing the redacting logger (potential credential/header leak if provider payloads contain them).
- Plugin fallback builds minimal task context; it does not reconstruct completed work, changed files, or test state from the session.
- `RuntimeStateStore` exists in `src/state/` but is not referenced by the plugin entry (grep VERIFIED); restart resume of active fallback state is therefore not wired.
- The forked session gets a new ID; the plugin notifies the user but does not switch the interactive TUI to the forked session automatically.

---

## 6. Technical limitations (honest list)

1. **Broken project plugin shim (VERIFIED):** `.opencode/plugin/autopilot.mjs` imports `../dist/plugin/index.js`, which resolves to `.opencode/dist/plugin/index.js` (does not exist). `import('./.opencode/plugin/autopilot.mjs')` fails with `ERR_MODULE_NOT_FOUND`. The built entry is at `dist/plugin/index.js` (needs `../../dist/plugin/index.js` or an absolute path).
2. **Plugin SDK version skew (VERIFIED):** global `@opencode-ai/plugin` 1.15.0 vs CLI/SDK 1.19.5. Project uses structural local types, so `client.v2`/new hooks are outside its typed surface.
3. **Pricing verification is heuristic (VERIFIED):** current free gate relies on ID suffixes/allowlist, not live provider pricing metadata. It cannot automatically detect price changes and does not recognize zero-cost models without the expected suffix.
4. **Capability metadata not enriched (VERIFIED):** adapters leave `contextWindow`/`supportsTools` undefined; ranker falls back to 4096 context / no tools for every model, so ranking is mostly equal-weight/default rather than evidence-driven.
5. **Quota truth unavailable (UNKNOWN):** providers expose no reliable remaining-quota signal to the SDK; no live quota-exhausted payload captured. `session.error` only captured as `UnknownError`; live calls have hung in earlier audits.
6. **Mid-flight interruption only PARTIAL:** checkpoint/fork logic is unit/integration tested, but a real interrupted in-flight turn was not captured.
7. **Error attribution gap:** retry status synthesis assumes quota exhaustion; error classification still depends on message/code text variants.
8. **Sensitive log exposure risk:** raw error/event payloads printed to console; observability logger exists but these paths bypass it.
9. **Catalog drift / snapshot differences:** CLI (495 models; 96 Zen) vs Zen API (145 models) vs OpenRouter API (491 models); model lists and free status change over time. CLI discovery is relatively slow (~2.9 s) and requires the `opencode` binary on PATH.
10. **No direct same-session swap:** `session.fork` creates a new session; v2 `switchModel` is present in SDK 1.19.5 types but broken server-side on OpenCode 1.19.5 (SQLite failures, see §9), so fallback relies on fork + re-prompting.
11. **State wiring gaps:** checkpoint store is file-based and scrubbed, but plugin task context is placeholder-level and `RuntimeStateStore` is not wired; multi-goal handling uses a single `default` goal tracker.
12. **Verifier is blocking:** `AvailabilityVerifier` uses `execSync('opencode run ...')` and busy-wait loops, unsuitable for a plugin event loop; live checks require `AUTHORIZED_TEST=true`.
13. **Documentation drift:** README test count 487, `docs/RELEASE.md` 497, actual 507; `docs/MODEL_CATALOG.md` still shows Nov-1 model narrative and an AND rule that differs from code (suffix OR allowlist); release checklist mentions `.js` shim while repo has `.mjs`.

---

## 7. Recommended Phase 1 implementation plan (hardening / completion; no code yet)

> Assumes approval to proceed after this audit. Existing core is functional; this plan closes correctness, safety and evidence gaps before adding features.

| Priority | Work package | Changes | Acceptance criteria |
|---|---|---|---|
| P0 | **1. Fix plugin shim and version alignment** | Correct `.opencode/plugin/autopilot.mjs` import to the real built path; add a smoke test that imports the shim; pin `@opencode-ai/plugin` 1.19.5 as a dev dependency (or align global config with backup) and document compatibility | `node -e "import('./.opencode/plugin/autopilot.mjs')"` resolves; plugin loads in `opencode run --print-logs`; `npm run verify` green; no user config silently overwritten |
| P0 | **2. Make free verification metadata-backed** | Extend Zen adapter to query `GET https://opencode.ai/inference/v1/models` and verify `cost.text.input.price === 0` + output price 0; extend OpenRouter adapter with `GET https://openrouter.ai/api/v1/models` pricing/capability cross-check; keep conservative policy for unknown/non-chat/dynamic router; cache with TTL + `verifiedAt`/source; handle catalog/API differences and failures safely (fallback to CLI suffix only if policy allows, else unknown) | Unit tests with mocked API fixtures for free/paid/unknown/zero-cost-non-suffix/non-chat; network failure -> ineligible/unknown, never paid; free set matches verified metadata; no hardcoded stale allowlist dependency |
| P1 | **3. Enrich model metadata and ranking inputs** | Populate `contextWindow`, `supportsTools`, reasoning/modality metadata from provider APIs into `NormalizedModel`; rank using real capability evidence where available with explicit unknown handling | Tests prove context/tool metadata flows to `extractDimensions`; ranking differentiates models; missing metadata does not silently mark model eligible |
| P1 | **4. Test v2 `session.switchModel` feasibility** | Write an isolated, `AUTHORIZED_TEST`-gated live probe using `opencode serve` + free model: create session, prompt model A, call `client.v2.session.switchModel` (`POST /api/session/{id}/model`) if exposed, prompt model B, verify same session ID and context; clean up sessions | Probe result recorded in `docs/audits/`; if verified, implement switchModel-first with fork fallback; if unavailable, keep fork as verified path. No tool replay/duplicate requests |
| P1 | **5. Harden event classification and logging** | Do not synthesize `QuotaExhaustedError` for every retry; pass actual status/message/code through classifier and add tests; redact/sanitize all plugin logs (including app log) and remove raw event payload logging; add a regression test with credential-shaped payload | Unit tests for retry reasons and redaction; no secret-shaped string reaches console/app log; classification for 429/quota/auth/unknown remains tested |
| P1 | **6. Wire durable recovery state** | Wire `RuntimeStateStore` into plugin lifecycle; persist active/forked session, model, attempts, checkpoints; make restart recovery idempotent; improve `buildContext` to carry available message-derived state (avoid claiming full task reconstruction); keep autoContinue opt-in and tool-turn refusal | Restart/resume integration tests pass; no duplicate auto-continue; checkpoint scrub tests pass; explicit PARTIAL labels remain until live evidence exists |
| P2 | **7. Live evidence closures** | Attempt controlled real payload capture for rate-limit/quota/auth and mid-flight interruption using isolated temp workspace and free models only; record exact evidence in `docs/audits/` | Each caveat either VERIFIED with captured payload/probe or remains explicitly UNKNOWN/PARTIAL; no unauthorized account exhaustion |
| P2 | **8. Docs and release hygiene** | Align test counts (507), shim filename, model catalog counts/rules and audit date; add a doc consistency check if practical; ensure README status matches evidence | `grep` shows consistent counts; docs reference this audit; no claims exceed evidence |

### Suggested test strategy for Phase 1

- Pure unit tests for API-to-model normalization, pricing verification (zero, paid, missing fields, non-chat, dynamic router, network/HTTP errors), and TTL/cache behavior.
- Fixture-based contract tests for Zen and OpenRouter endpoints (no network in the default test suite).
- Integration tests with fake SDK client for switchModel vs fork decision, error classification, retry status, redaction, and restart persistence.
- One opt-in live probe per external capability behind `AUTHORIZED_TEST=true`; always use free models, isolated workspace, minimal prompts, and cleanup sessions.

### Explicitly out of scope for Phase 1

- Automatic selection of paid models.
- Modifying OpenCode source code.
- Installing/executing Skills.
- Exhausting provider quotas to test quota detection.
- Changing user provider configuration without backup and approval.

---

## 8. Phase 0 exit assessment

| Criterion | Status | Evidence |
|---|---|---|
| Actual OpenCode version confirmed | VERIFIED | `opencode --version` = 1.19.5 |
| Node/npm versions confirmed | VERIFIED | v24.15.0 / 8.19.4 |
| Installed Plugin SDK and official docs inspected | VERIFIED | global plugin types 1.15.0, local SDK 1.19.5, Context7 docs checked |
| Provider configuration verified without exposing secrets | VERIFIED | `opencode providers list`; config presence checked |
| Model catalog discovery methods identified | VERIFIED | CLI 495; Zen API 145; OpenRouter API 491 |
| Free pricing verification options identified | VERIFIED | Zen `cost` fields, OpenRouter `pricing` fields; current suffix-only gap recorded |
| Fallback feasibility and limitations assessed | VERIFIED / PARTIAL | Fork live-verified; switchModel typed but unverified; limits recorded |
| Source code implemented or modified | NOT DONE | Audit-only; only this document updated |
| Current defects identified for completion | VERIFIED | Broken shim, SDK skew, raw logging, retry misclassification, docs drift |

**Phase 0 status: COMPLETE — audit refreshed; approval was given and Phase 1 hardening was implemented (see §9).**

---

## 9. Phase 1 hardening implementation follow-up (2026-12-28, approved)

The operator approved proceeding with implementation ("Đồng ý, bạn hãy tiến hành sửa chữa"). Implemented slices and verification evidence:

| Slice | Implemented change | Evidence |
|---|---|---|
| 1. Shim/SDK alignment | `.opencode/plugin/autopilot.mjs` imports `../../dist/plugin/index.js`; `@opencode-ai/plugin@1.19.5` pinned as local devDependency; global user config untouched | `tests/plugin-shim.test.ts` (2 tests) |
| 2. Metadata-backed pricing/capabilities | Zen adapter queries `https://opencode.ai/inference/v1/models` (finite zero input/output price + `type === 'chat'`); OpenRouter queries `https://openrouter.ai/api/v1/models` (finite zero prompt/completion + `:free` + text→text; `openrouter/free` excluded); TTL/timeout/failure cache; failures fail closed to `INELIGIBLE_UNKNOWN`; capability fields flow into `NormalizedModel`/`ModelRegistry` | `src/discovery/providers/remote-metadata.ts`, `opencode-zen.ts`, `openrouter.ts`; `tests/provider-adapters.test.ts` (9 tests) |
| 3. Logging/retry safety | Nested-field/sensitive-key log redaction; plugin console/app-log/toast sanitization; retry status preserves actual message and does not synthesize quota/HTTP status | `src/observability/logger.ts`, `src/plugin/index.ts`, `tests/observability-logger.test.ts` (+1), `tests/plugin-security.test.ts` (4) |
| 4. Metadata trust/context/state | `normalizeSessionModel` no longer trusts free suffix; matches fresh metadata candidates when available; `buildContext` extracts assistant text, edit/write paths and explicit `testStatus` metadata only; `RuntimeStateStore` wired into plugin/orchestrator with active session/model, goal, attempts, statuses and restart-safe `autoContinuedSessions` | `tests/plugin-state.test.ts` (6), `tests/state.test.ts` |
| 5. Async verifier | Replaced `execSync`/busy-wait with async non-blocking `spawn`, injectable probe runner/sleep; `AUTHORIZED_TEST=true` gate retained | `src/availability/verifier.ts`; `tests/availability.test.ts` (32, +3) |
| 6. v2 switchModel | Added capability inspection + `SdkV2SwitchModelAdapter` that refuses use without a runtime verification record; `SessionRecovery` tries verified switch first and falls back to fork on error; default remains fork. Added `AUTHORIZED_TEST`-gated live probe harness (`src/fallback/switch-model-probe.ts`, `scripts/probe-switch-model.mjs`, `npm run probe:switch-model`) with fake-client tests for same-session/model/context/cleanup and redacted errors. Live probe ran 2026-12-28 (`opencode/flint-v1.1-free` → `opencode/mimo-v2.6-flash-free`: first prompt `ACK`, switch failed); 2026-12-29 server-log diagnosis proved the v2 API is broken server-side on OpenCode 1.19.5: `switchModel` hits SQLite `FOREIGN KEY constraint failed` on `session_message`, v2 `prompt` hits `no such table: session_input`, v2 `wait` returns 503. Error reporting hardened (`describeSwitchError` preserves `name`/`message`/`data` instead of `{}`) and tests expanded (+2). Adapter stays disabled; fork remains fallback | `src/fallback/model-switch.ts`, `switch-model-probe.ts`, `scripts/probe-switch-model.mjs`, `recovery.ts`; `tests/model-switch.test.ts` (18); `docs/audits/AUDIT_2026-12-28_SWITCH_MODEL_LIVE.md` |
| 7. Docs consistency | Aligned test counts, shim filename, model rules/counts, architecture/fallback/session-recovery/release docs and this follow-up; added automated `npm run docs:check` (shim target, cross-doc test/suite count agreement, stale-path/count scan, metadata/switchModel caveats) wired into `verify` | `README.md`, `docs/MODEL_CATALOG.md`, `docs/RELEASE.md`, `docs/RELEASE_NOTES_v0.1.0.md`, `Build_checklist.md`, `CHANGELOG.md`, `scripts/check-docs.mjs`, `package.json` |

**Verification result (`npm run verify`, 2026-12-29; first completed 2026-12-28):** typecheck passed, lint passed, build passed, docs:check passed, **642/642 tests across 35 suites** passed (baseline 507/26; +43 tests, +5 suites). No user provider configuration or OpenCode source was modified; no API keys/headers were written to logs or docs.

### Live evidence update (2026-12-28/29, `AUTHORIZED_TEST=true`)

- **v2 `session.switchModel`: BROKEN / NOT SUPPORTED on OpenCode 1.19.5** — live probe 2026-12-28 (first prompt `ACK`, switch failed, old formatter emitted `{}`); 2026-12-29 server-log diagnosis showed `switchModel` fails with SQLite `FOREIGN KEY constraint failed` inserting into `session_message`, v2 `prompt` fails with `no such table: session_input`, and v2 `wait` returns 503 `Session wait is not available yet`. Not a model or harness issue; adapter remains disabled and fork remains the verified path. Evidence: `docs/audits/AUDIT_2026-12-28_SWITCH_MODEL_LIVE.md`.
- **Real provider `session.error` + live fallback: VERIFIED** — OpenRouter free call returned a real structured `APIError` HTTP 401 (`isRetryable: false`, structured `responseBody`/headers); in `opencode serve` mode the built plugin classified it `AUTH_ERROR`, persisted a checkpoint and runtime state, forked via real SDK to metadata-verified free model `openrouter/z-ai/glm-5.3:free`, and cleaned up both sessions/workspace. Earlier real `UnknownError` capture remains in `docs/audits/AUDIT_2026-11-06_SESSION_ERROR.md`; headless `opencode run` exited before async recovery completed. Evidence: `docs/audits/AUDIT_2026-12-29_REAL_PROVIDER_FALLBACK.md`.
- **Quota-exhaustion capture: UNKNOWN** — 2026-12-29 capture attempts: two killed at 90 s; attempt 3 completed with a normal `DONE` response (cost 0), no quota error payload. Follow-up quick checks returned `DONE` on `opencode/flint-v1.1-free` (~21 s) and `opencode/deepseek-v4.1-flash-free` (~10.5 s); OpenRouter call returned a real 401 auth error, not quota. Evidence: `docs/audits/AUDIT_2026-12-29_QUOTA_CAPTURE.md`.
- **Mid-flight interruption: PARTIAL** — 2026-12-28 live run captured a real streamed turn killed after 8 s (`AUDIT_2026-12-28_MIDFLIGHT_LIVE.md`); checkpoint/fork/recovery logic is covered by unit/integration tests and real provider error fallback above, but interrupted tool execution / end-to-end resume remains unproven.

### Remaining evidence gaps (explicit)

- **Quota-exhausted and rate-limited live `session.error` variants: UNKNOWN** — classification logic is unit-tested; no real quota/rate-limit payload has been captured (auth and unknown payloads are verified).
- **v2 `session.switchModel` verification: BLOCKED on OpenCode 1.19.5** — server-side SQLite/schema failures prevent verification; re-test on a newer OpenCode version with `npm run probe:switch-model` before enabling the adapter.
- **Mid-flight interrupted tool execution: PARTIAL** — a real interrupted turn is captured; tool-side-effect interruption and full resume remain unproven.
- **Global plugin SDK skew:** global install remains 1.15.0 (not modified); project now pins 1.19.5 locally and uses structural plugin types.
