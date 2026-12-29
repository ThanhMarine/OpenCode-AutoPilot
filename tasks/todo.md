# Task List - Hoàn thiện OpenCode AutoPilot

> Kế hoạch chi tiết: `tasks/plan.md` (lập 2026-12-29, baseline `84a52dd`, 619/619 tests, 35 suites).
> Todos 1-9: **xong** (đã verify xanh qua `npm run verify`). Phiên bản: **0.3.0** (tag local `v0.3.0`; push BLOCKED vì chưa có git remote).

## Phase 1: Discovery & catalog completeness

- [x] **Task 1:** Chuyển catalog CLI sang async non-blocking
  - Acceptance: không còn `execSync`; timeout + cache TTL + dedupe concurrent; test timeout/refresh/dedupe; adapter tests cập nhật
  - Verify: `npm run typecheck`, `npm run lint`, `npx vitest run tests/cli-catalog.test.ts tests/provider-adapters.test.ts tests/discovery.test.ts` — xanh
  - Depends: None | Scope: Medium | Files: `src/discovery/providers/cli-catalog.ts`, `opencode-zen.ts`, `openrouter.ts`, `remote-metadata.ts`, `tests/cli-catalog.test.ts`, `tests/provider-adapters.test.ts`
- [x] **Task 2:** Thêm lệnh `npm run list-free` liệt kê verified free models
  - Acceptance: chỉ gồm `ELIGIBLE`; `--json` có provider/id/evidence/verifiedAt; test formatter/filter; lỗi discovery non-zero an toàn; docs README + MODEL_CATALOG; docs gate xanh
  - Verify: `npx vitest run tests/free-list.test.ts` (7 pass), `npm run docs:check` xanh, `node scripts/list-free-models.mjs --help`
  - Depends: Task 1 | Scope: Medium | Files: `src/discovery/free-list.ts`, `scripts/list-free-models.mjs`, `package.json`, `tests/free-list.test.ts`, `README.md`, `docs/MODEL_CATALOG.md`
- [x] **Task 3:** Khóa hành vi provider ngoài primary + tài liệu mở rộng adapter
  - Acceptance: test provider lạ không eligible; test `registerAdapter` custom; docs nêu rõ Zen/OpenRouter only, Ollama disabled
  - Verify: `npx vitest run tests/provider-adapters.test.ts tests/discovery.test.ts`, `npm run docs:check` — xanh
  - Depends: Task 1 | Scope: Small | Files: `src/discovery/model-registry.ts`, `tests/discovery.test.ts`, `tests/provider-adapters.test.ts`, `docs/MODEL_CATALOG.md`
- [x] **Task 4:** Thống nhất đường xác minh free (`FreeVerificationService`)
  - Quyết định: giữ `FreeVerificationService` tách thành standalone (fail-closed, xóa cache khi lỗi, không cache lỗi); `ModelRegistry`/`FreePolicy` là đường chính plugin gọi. Đã ghi trong `docs/ARCHITECTURE.md`, `docs/MODEL_CATALOG.md`.
  - Verify: `npx vitest run tests/eligibility.test.ts tests/discovery.test.ts tests/provider-adapters.test.ts`, `npm run docs:check` — xanh
  - Depends: Task 1 | Scope: Small-Medium | Files: `src/discovery/model-registry.ts`, `src/eligibility/verification.ts`, `src/eligibility/index.ts`, `tests/eligibility.test.ts`, docs liên quan

### Checkpoint: Discovery complete
- [x] `npm run typecheck && npm run lint` — xanh
- [x] Toàn bộ test discovery/eligibility xanh
- [x] `npm run list-free -- --help` hoạt động, test không gọi network

## Phase 2: Approval UX & live evidence

- [x] **Task 5:** Lệnh human-run approve/reject approval
  - Acceptance: `npm run approvals -- list|approve|reject` dùng goal layer; yêu cầu id + decidedBy/reason; không expose plugin tool; test temp dir; docs cập nhật
  - Verify: `npx vitest run tests/approval-cli.test.ts` (13 pass), `npm run docs:check` — xanh
  - Depends: Task 2 | Scope: Medium | Files: `src/orchestration/approval-cli.ts`, `scripts/approvals.mjs`, `package.json`, `tests/approval-cli.test.ts`, `docs/ORCHESTRATION.md`, `README.md`
- [x] **Task 6:** Live probe opt-in `autoContinue` sau lỗi provider thật
  - Acceptance: `AUTHORIZED_TEST=true`, temp workspace, model free verified; audit chứng minh fork + resume prompt đúng một lần + chống trùng; cleanup
  - Verify: probe chạy OK (exit 0, cleanup true), `npm run verify` xanh
  - Depends: Phase 1 | Scope: Medium | Files: `.opencode-autopilot/probe-autocontinue-live.mjs`, `docs/audits/AUDIT_2026-12-29_AUTOCONTINUE_LIVE.md`, `docs/SESSION_RECOVERY.md`, `Build_checklist.md`, `CHANGELOG.md`
- [x] **Task 7:** Quota/rate-limit capture timeboxed + quyết định limitation
  - Quyết định: chấp nhận **UNKNOWN** (accepted limitation) — 3 attempt 2026-12-29 đều trả `DONE`, không có payload quota; không dùng paid model, không cạn quota ý định. Ghi trong `docs/RELEASE.md`, `docs/FALLBACK_POLICY.md`, `docs/audits/AUDIT_2026-12-29_QUOTA_CAPTURE.md`.
  - Verify: `npm run docs:check` xanh, `npm run verify` xanh
  - Depends: Task 6 | Scope: Small | Files: `docs/audits/AUDIT_2026-12-29_QUOTA_CAPTURE.md`, `docs/RELEASE.md`, `docs/FALLBACK_POLICY.md`, `Build_checklist.md`

### Checkpoint: Recovery & approval
- [x] Approval CLI hoạt động, agent không thể tự gọi (chỉ expose `autopilot_goal_status` read-only)
- [x] Có audit autoContinue live: `docs/audits/AUDIT_2026-12-29_AUTOCONTINUE_LIVE.md` (VERIFIED)
- [x] Quota capture: accepted UNKNOWN limitation

## Phase 3: Docs consistency & release closure

- [x] **Task 8:** Đồng bộ tài liệu stale + tăng cường docs gate
  - Đã sửa: `MODEL_CATALOG` switchModel BROKEN (1.19.5), `SKILL_MANAGER` activation/§13, `Build_checklist` Phase 3 row, `ORCHESTRATION` approval CLI, `RELEASE` v0.3.0 + quota UNKNOWN + autoContinue; count khớp 619/35; docs gate xanh
  - Verify: `npm run build && npm run docs:check`, `npm run verify` — xanh
  - Depends: Tasks 1-7 | Scope: Small | Files: `docs/MODEL_CATALOG.md`, `docs/SKILL_MANAGER.md`, `Build_checklist.md`, `docs/ORCHESTRATION.md`, `docs/RELEASE.md`, `README.md`, count docs
- [x] **Task 9:** Chốt release + quyết định push
  - Acceptance: full gate xanh; version + release notes + CHANGELOG + tag khớp; báo rõ push blocked nếu chưa có remote
  - Verify: `npm run verify` xanh, `git status --short`, `git tag -n` — v0.3.0 tag local
  - Depends: Tasks 1-8 | Scope: Small | Files: `package.json` (0.3.0), `CHANGELOG.md`, `docs/RELEASE_NOTES_v0.3.0.md`, `docs/RELEASE.md`, count docs

### Checkpoint: Complete
- [x] Mọi acceptance criteria Tasks 1-9 đạt
- [x] Không claim sai UNKNOWN/PARTIAL thành VERIFIED (quota = UNKNOWN accepted; mid-flight = PARTIAL)
- [x] Người dùng đã giao toàn quyền quyết định; phiên bản 0.3.0, tag local `v0.3.0`, push BLOCKED (chưa có git remote)

## Open Questions đã tự quyết (theo toàn quyền của người dùng)

- [x] `npm run list-free` CLI: **CÓ** — đã implement (`scripts/list-free-models.mjs`, 7 tests).
- [x] `FreeVerificationService`: **Giữ tách** standalone (fail-closed, xóa cache khi lỗi), `ModelRegistry`/`FreePolicy` là đường plugin dùng — đã ghi docs.
- [x] Approval CLI local (`npm run approvals`): **CÓ** — đã implement, không expose plugin tool (chỉ `autopilot_goal_status` read-only).
- [x] Quota payload: **Chấp nhận UNKNOWN** sau 3 attempt — đã ghi accepted limitation trong RELEASE/FALLBACK_POLICY/audit.
- [x] Version: **0.3.0** (có feature mới: CLI, TTL/watch, async catalog). Push: **BLOCKED** (repo chưa có git remote; không tự tạo remote).

## Phase 4: Free-Model Rotation Hardening (mới mở)

- [x] **Task 4.1:** Lưu intent quay đổi (`rotationPending`) bền vững khi active model hết hạn/đổi trạng thái
  - `PersistedRuntimeState` thêm trường `rotationPending` (`fromModel`, `toModel`, `reason`, `detectedAt`).
  - `RuntimeStateStore`: `setRotationPending`/`clearRotationPending`/`hasRotationPending`/`getRotationPending`; validation + load/restore; `emptyState`/`getState` đồng bộ.
  - Orchestrator `checkFreeModelStatus`: set `rotationPending` khi model không còn ELIGIBLE, clear khi ELIGIBLE lại hoặc khi fallback thành công sang model mới.
  - Verify: `npm run typecheck && npm run lint` xanh; `tests/state.test.ts` (23) + `tests/free-list.test.ts` (7) xanh.
  - Files: `src/state/types.ts`, `src/state/runtime-state.ts`, `src/plugin/orchestrator.ts`.

- [x] **Task 4.2:** Lệnh `list-free --expiring [H]` liệt kê model free gần hết hạn TTL
  - Thêm option `--expiring [H]` (mặc định 6h) vào `scripts/list-free-models.mjs`; lọc entries `eligible` và `0 < remainingMs <= H*3600*1000`; in JSON hoặc bảng kèm thông báo số lượng cần rotation.
  - Verify: `npm run list-free -- --help` exit 0; `npm run lint` xanh (script mjs không qua eslint src).
  - Files: `scripts/list-free-models.mjs`.

- [x] **Task 4.3:** Ghi khoảng cách trung thực (rotation + quota + mid-flight)
  - `docs/FALLBACK_POLICY.md`: section 4.2 Proactive free-model rotation; bảng Verification status bổ sung dòng rotation TTL.
  - `docs/RELEASE.md`: đã ghi quota UNKNOWN accepted, mid-flight PARTIAL, autoContinue verified.
  - Verify: `npm run docs:check` xanh.
  - Files: `docs/FALLBACK_POLICY.md`, `docs/RELEASE.md`.

- [x] **Task 4.4:** Chốt Phase 4: full gate xanh, commit + tag local
  - `npm run verify` → 619/619 tests, 35 suites, typecheck/lint/build/docs:check clean.
  - Commit + tag local (push BLOCKED: chưa có git remote).
  - Files: tất cả file đã thay đổi.

### Checkpoint Phase 4
- [x] `rotationPending` lưu intent quay đổi bền vững qua restart.
- [x] `list-free --expiring` hỗ trợ vận hành viên chủ động rotate trước khi hết hạn.
- [x] Khoảng cách trung thực: quota UNKNOWN, mid-flight PARTIAL, headless limitation.
- [x] Không claim sai UNKNOWN/PARTIAL thành VERIFIED.

