# Release Notes - OpenCode AutoPilot v0.2.0

> **Date:** 2026-12-29
> **Tag:** `v0.2.0` (local; no git remote configured)
> **Tests at v0.2.0:** **642/642 tests across 35 suites**; typecheck, lint, build and docs:check clean.
> **Previous release:** `docs/RELEASE_NOTES_v0.1.0.md` (historical v0.1.0 snapshot: 26 suites, all passing).

## Summary

v0.2.0 is the Phase 1 hardening release. It makes model discovery and free
eligibility metadata-backed and fail-closed, hardens logging and retry
classification, wires the plugin to durable runtime state, adds a guarded v2
`session.switchModel` probe path, and adds a fail-closed replay-confirmation
gate. Live probes (2026-12-28/29, `AUTHORIZED_TEST=true`) verified real provider
error handling and end-to-end fork fallback in `opencode serve` mode, and
captured a live interrupted tool execution.

## Highlights

- **Metadata-backed free eligibility:** OpenCode Zen and OpenRouter adapters
  verify current zero pricing from provider metadata endpoints
  (`https://opencode.ai/inference/v1/models`,
  `https://openrouter.ai/api/v1/models`) and fail closed to
  `INELIGIBLE_UNKNOWN` on missing/paid/non-chat/network failure. A free-looking
  suffix is no longer trusted on its own. Capability metadata (`contextWindow`,
  `maxOutputTokens`, `supportsTools`, `supportsReasoning`, `inputModalities`)
  flows into ranking dimensions.
- **Sanitized operations:** centralized redacting logger and
  plugin console/app-log/toast sanitization; retry status preserves the real
  provider message without inventing HTTP/quota status.
- **Async availability verifier:** non-blocking `spawn` probe runner with
  injectable delays and the `AUTHORIZED_TEST=true` gate (no `execSync` or
  busy-wait).
- **Durable runtime state:** `RuntimeStateStore` wired into the plugin
  persists active session/model, task goal, attempts, statuses and
  `autoContinuedSessions`, so restart cannot re-send an auto-continue.
- **v2 `switchModel` adapter (disabled) and probe:** opt-in
  `SdkV2SwitchModelAdapter` that refuses use without a runtime verification
  record, plus gated `npm run probe:switch-model`. Live diagnosis showed the v2
  API is broken server-side on OpenCode 1.19.5 (SQLite `FOREIGN KEY constraint
  failed` on `session_message`; v2 `prompt` hits `no such table: session_input`;
  v2 `wait` returns 503). The adapter stays disabled; verified `session.fork()`
  remains the default fallback.
- **Replay confirmation gate:** `src/fallback/replay-safety.ts` classifies
  replay actions (`read-only`, `reversible`, `destructive`,
  `external-side-effect`, `unknown`), computes an order-sensitive plan
  fingerprint, and fails closed for destructive, externally visible or
  unclassified tool actions. The orchestrator records a single pending
  `destructive-operation` / `external-side-effect` approval bound to the exact
  plan fingerprint (new optional `ApprovalRequest.targetFingerprint`) instead of
  auto-continuing; auto-continue proceeds only after an explicit `approved`
  decision matching the exact plan. Read-only / reversible tool turns remain
  conservatively blocked by the existing tool-parts guard.
- **Release/docs gate:** `npm run docs:check` enforces shim target, cross-doc
  test/suite counts, stale-reference removal and required caveats; wired into
  `npm run verify`.

## Breaking changes

- **Plugin shim extension:** the project shim is now
  `.opencode/plugin/autopilot.mjs` (importing `../../dist/plugin/index.js`). Any
  local copy still using the legacy `.js` shim name should be renamed or
  recreated with the `.mjs` extension and an ESM relative import.
- **SDK alignment:** `@opencode-ai/plugin` is pinned to `1.19.5` as a local
  devDependency to match the installed OpenCode runtime. Older globally
  installed plugin types (observed 1.15.0) are not modified and are not used
  for type checking.
- **Free eligibility is metadata-backed:** models whose metadata cannot be
  fetched or verified are now `INELIGIBLE_UNKNOWN` and are not auto-selected,
  even when their id ends in `:free` or `-free`. If metadata endpoints are
  unreachable, automatic selection fails closed instead of trusting suffixes.
- **v2 `session.switchModel` is not available on OpenCode 1.19.5:** the adapter
  is disabled and refuses to switch without a verification record. Fallback
  uses `session.fork()`.
- **Auto-continue the replay gate:** tool-using turns are still not resumed by
  default. Destructive / external / unclassified replay plans now record a
  pending approval request and notify instead of resuming; an explicit approval
  bound to the plan fingerprint is required. With `trackGoals: false`, no
  approval can be recorded, so such turns never auto-continue.

## Compatibility and migration

- **No database migrations and no file-format version bump.** Goals written by
  v0.1.0 remain valid: the new `ApprovalRequest.targetFingerprint` field is
  optional and validated only as an optional string.
- **Runtime state:** older runtime-state files without `autoContinuedSessions`
  load with an empty list.
- **User configuration is not overwritten.** Existing `opencode.jsonc`,
  provider credentials, and global OpenCode files are untouched; the project
  plugin is loaded through the `.opencode/plugin/autopilot.mjs` shim after
  `npm run build`.
- **New package scripts:** `npm run verify` (typecheck, lint, build,
  docs:check, test), `npm run docs:check` and `npm run probe:switch-model`
  (requires `AUTHORIZED_TEST=true`).

## Honest limitations

- **v2 `session.switchModel` is BROKEN / NOT SUPPORTED on OpenCode 1.19.5**
  (server-side SQLite errors). Re-testing requires a newer OpenCode.
- **Quota-exhaustion live payload capture is UNKNOWN:** 2026-12-29 attempts
  either returned a normal `DONE` or did not produce a quota error
  (`docs/audits/AUDIT_2026-12-29_QUOTA_CAPTURE.md`).
- **Mid-flight interrupted-request recovery is PARTIAL:** an interrupted
  streaming request (2026-12-28) and an interrupted running tool call
  (2026-12-29, `AUDIT_2026-12-29_MIDFLIGHT_TOOL_LIVE.md`, user abort with
  `MessageAbortedError`, plugin ignores non-recoverable errors) were captured
  live, but automatic fallback/recovery from a provider failure during a
  running tool call and end-to-end resume remain unproven.
- **Headless `opencode run` limitation:** the one-shot CLI exits before the
  plugin's async recovery completes; live fallback is verified in
  `opencode serve` mode (`docs/audits/AUDIT_2026-12-29_REAL_PROVIDER_FALLBACK.md`).
- **README/usage wording:** auto-continue remains opt-in
  (`AUTOPILOT_AUTO_CONTINUE=true`) and is conservative for any tool-using turn.

## Verification

- `npm run verify` -> typecheck, lint, build, docs:check and **642/642 tests
  across 35 suites** pass.
- Live evidence (all authorized with `AUTHORIZED_TEST=true`, isolated temp
  workspaces, sessions and workspaces cleaned up):
  - `docs/audits/AUDIT_2026-12-28_SWITCH_MODEL_LIVE.md` - v2 `switchModel`
    broken on OpenCode 1.19.5.
  - `docs/audits/AUDIT_2026-12-28_MIDFLIGHT_LIVE.md` - streamed turn interrupted
    mid-flight.
  - `docs/audits/AUDIT_2026-12-29_QUOTA_CAPTURE.md` - quota payload not captured
    (UNKNOWN).
  - `docs/audits/AUDIT_2026-12-29_REAL_PROVIDER_FALLBACK.md` - real provider
    `APIError` 401 -> checkpoint -> SDK fork to metadata-verified free model ->
    cleanup in `opencode serve`.
  - `docs/audits/AUDIT_2026-12-29_MIDFLIGHT_TOOL_LIVE.md` - running `bash` tool
    interrupted by user abort; plugin ignores the non-recoverable error.
