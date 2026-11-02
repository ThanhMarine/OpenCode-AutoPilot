# Changelog

All notable changes to OpenCode AutoPilot are documented here.

## [Unreleased] — 2026-11-01

### Added — Phase 0 (complete)
- Environment and capability audit (`docs/ENVIRONMENT_AUDIT.md`, `docs/audits/AUDIT_2026-11-01.md`).
- Verified OpenCode **1.19.5**, Node v24.15.0, npm 8.19.4, Git 2.51.0, Windows 11 Pro.

### Added — Phase 1 (complete)
- **Discovery** (`src/discovery/`): provider adapters for OpenCode Zen and OpenRouter, model registry with dedupe, freshness-aware catalog.
- **Free eligibility** (`src/eligibility/`): `FreePolicy` — `:free`/`-free`+allowlist detection, unknown-pricing exclusion, 24h recheck.
- **Ranking** (`src/ranking/`): 6 task categories, evidence-based dimensions, deterministic tie-breaking, configurable threshold, `explainRanking`.
- **Availability** (`src/availability/`): 9-state machine, monitor with retry/cooldown, `opencode run`-based verifier gated by `AUTHORIZED_TEST=true`.
- **Fallback** (`src/fallback/`): bounded `RETRY→COOLDOWN→FALLBACK→PAUSE` policy, `FallbackEngine` with free-only candidate selection, `SessionRecovery` checkpoints.
- **State persistence** (`src/state/`): versioned, atomic, secret-scrubbed `CheckpointStore` and `RuntimeStateStore`.
- **Tests:** 160 passing at the time (suite now 177), including all 9 Build_checklist §4.3 fallback integration scenarios.
- **Docs:** `ARCHITECTURE.md`, `MODEL_CATALOG.md`, `FALLBACK_POLICY.md`, `SESSION_RECOVERY.md`.

### Known limitations
- Quota-exhaustion detection — **UNKNOWN** (cannot exhaust an account; not authorized).
- Structured provider error payloads — **UNKNOWN** (the CLI only exposes exit/stderr text).
- Mid-flight interrupted request / interrupted tool execution — **PARTIAL** (fork and context transfer verified; kill/interrupt scenarios not tested).
- `HttpSessionForker` — unit-tested only; production uses `SdkSessionForker`.

### Added — Phase 1.2 (complete)
- Read-only Skills inventory audit of OpenCode 1.19.5 global skills directory: **25 skills, metadata-only, zero scripts**.
- `docs/SKILLS_INVENTORY.md`: inventory table, runtime classification, task-category mapping, recommended combinations, gaps.
- `docs/SKILLS_DIRECTORY_MAP.md`: inspected locations, directory structure, discovery implications for the Phase 3 Skill Manager.
- No skill was installed, updated, deleted, renamed or executed; no configuration was changed.

### Changed — Live verification hardening (authorized 2026-11-02)
- **Fix:** discovery re-ran `opencode models` once per model during free-status verification (~200 CLI spawns; >180 s). Added shared TTL-cached CLI catalog (`src/discovery/providers/cli-catalog.ts`); discovery now **2.3 s for 443 models**.
- **Verified live:** 20 free-eligible models (7 Zen + 13 OpenRouter); real rate-limit classification; real session fork preserving context across a model change at cost 0.
- New: `docs/audits/AUDIT_2026-11-02_LIVE_VERIFICATION.md`; `tests/cli-catalog.test.ts` (4 tests) → 164 total.

### Added — Real SDK fork wiring (authorized 2026-11-02)
- `src/fallback/forker.ts`: `SessionForker` interface with `SdkSessionForker` (production, injected SDK client), `HttpSessionForker` (headless `opencode serve`) and `SimulatedSessionForker` (offline default; reports `mode: 'simulated'`).
- `SessionRecovery.forkSession()` is now **async** and returns `ForkResult` (`sessionId`, `mode`); `FallbackEngine` exposes `forkMode` and pauses with `error: 'FORK_FAILED'` if the fork throws, leaving the current session/model unchanged.
- **Verified live:** `opencode serve` + `createOpencodeClient` → real `client.session.fork()` returned a new session id (`forkMode: 'sdk'`), and the fallback model answered `9137` from the source session's context at **cost 0**. Both test sessions deleted.
- `tests/forker.test.ts` (13 tests) → **177 total / 9 suites**. Evidence: `docs/audits/AUDIT_2026-11-02_LIVE_VERIFICATION.md` §7.
