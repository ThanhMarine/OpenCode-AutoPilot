# Changelog

All notable changes to OpenCode AutoPilot are documented here.

## [Unreleased] — 2026-11-01

### Added — Phase 0 (complete)
- Environment and capability audit (`docs/ENVIRONMENT_AUDIT.md`, `docs/audits/AUDIT_2026-11-01.md`).
- Verified OpenCode **1.19.5**, Node v24.15.0, npm 8.19.4, Git 2.51.0, Windows 11 Pro.

### Added — Phase 1 (complete, simulated verification)
- **Discovery** (`src/discovery/`): provider adapters for OpenCode Zen and OpenRouter, model registry with dedupe, freshness-aware catalog.
- **Free eligibility** (`src/eligibility/`): `FreePolicy` — `:free`/`-free`+allowlist detection, unknown-pricing exclusion, 24h recheck.
- **Ranking** (`src/ranking/`): 6 task categories, evidence-based dimensions, deterministic tie-breaking, configurable threshold, `explainRanking`.
- **Availability** (`src/availability/`): 9-state machine, monitor with retry/cooldown, `opencode run`-based verifier gated by `AUTHORIZED_TEST=true`.
- **Fallback** (`src/fallback/`): bounded `RETRY→COOLDOWN→FALLBACK→PAUSE` policy, `FallbackEngine` with free-only candidate selection, `SessionRecovery` checkpoints.
- **State persistence** (`src/state/`): versioned, atomic, secret-scrubbed `CheckpointStore` and `RuntimeStateStore`.
- **Tests:** 160 passing (7 suites), including all 9 Build_checklist §4.3 fallback integration scenarios.
- **Docs:** `ARCHITECTURE.md`, `MODEL_CATALOG.md`, `FALLBACK_POLICY.md`, `SESSION_RECOVERY.md`.

### Known limitations (not yet verified)
- Real `session.fork()` fallback on a live OpenCode session — requires explicit `AUTHORIZED_TEST=true`.
- Live provider rate-limit/quota signal accuracy — **UNKNOWN**.
- Interrupted-request / interrupted-tool-execution recovery tests — **BLOCKED** (need live session).
- No real provider calls have been made; all Phase 1 verification is simulated.

### Added — Phase 1.2 (complete)
- Read-only Skills inventory audit of OpenCode 1.19.5 global skills directory: **25 skills, metadata-only, zero scripts**.
- `docs/SKILLS_INVENTORY.md`: inventory table, runtime classification, task-category mapping, recommended combinations, gaps.
- `docs/SKILLS_DIRECTORY_MAP.md`: inspected locations, directory structure, discovery implications for the Phase 3 Skill Manager.
- No skill was installed, updated, deleted, renamed or executed; no configuration was changed.
