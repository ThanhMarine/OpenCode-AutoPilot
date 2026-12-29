# Implementation Plan: Hoàn thiện OpenCode AutoPilot (sau v0.2.0)

## Overview

Baseline hiện tại (2026-12-29): `HEAD 84a52dd`, tag `v0.2.0`, working tree sạch,
`npm run verify` xanh với **619/619 tests across 35 suites**, `Build_checklist.md`
không còn checkbox mở. Các phase 0, 1, 1.2, 2 và 3-core đã hoàn tất; phần còn
lại để "hoàn thành nhiệm vụ AutoPilot" là đóng các khoảng trống vận hành, bằng
chứng live còn thiếu, trải nghiệm approval và độ nhất quán tài liệu - **không**
phải viết lại kiến trúc hay thêm provider chưa được xác minh.

Kế hoạch này chia thành các nhóm việc nhỏ, mỗi task có acceptance criteria và
verification riêng, theo thứ tự dependency và vertical slice.

## Baseline & Gap Analysis

| Hạng mục | Trạng thái hiện tại | Khoảng trống / rủi ro | Task |
|---|---|---|---|
| Discovery free models | **VERIFIED** - `src/discovery/*`, `FreePolicy`, metadata-backed fail-closed | `cli-catalog.ts` dùng `execSync('opencode models')` có thể block event loop tới 60s trong plugin; chưa có lệnh liệt kê free models cho người vận hành | T1, T2 |
| Provider coverage | **VERIFIED** cho OpenCode Zen + OpenRouter | Provider khác trong `opencode models` bị bỏ qua im lặng; chưa có test/tài liệu khẳng định rõ và hướng dẫn thêm adapter | T3 |
| Verification layer | `FreeVerificationService` tồn tại + test nhưng plugin/ModelRegistry không dùng | Hai đường xác minh song song (adapter verify trong `ModelRegistry` vs service cache 24h) dễ lệch hành vi | T4 |
| Approval UX | Pending approvals hiện qua toast/tool; replay gate **VERIFIED** | Chưa có lệnh human-run để approve/reject; approval chỉ qua API/test | T5 |
| Live recovery evidence | Real 401 → fork fallback **VERIFIED**; user-abort tool **VERIFIED**; runtime-state/autoContinue **VERIFIED unit** | Chưa live-verify opt-in `autoContinue` end-to-end sau lỗi provider thật, gồm chống gửi resume trùng | T6 |
| Quota / rate-limit payload | **UNKNOWN** - nhiều lần capture chỉ ra `DONE` | Chưa có payload quota/rate-limit thật; cần timeboxed attempt hoặc chính thức ghi nhận limitation | T7 |
| Tài liệu & release | Release notes v0.2.0 đã có; docs gate xanh | Một số câu stale (`MODEL_CATALOG` nói switchModel UNKNOWN chờ probe; `SKILL_MANAGER` nói activation chưa implement; `Build_checklist` Phase 3 row còn liệt kê enhancement đã xong); chưa có remote để push | T8, T9 |

## Architecture Decisions

- **Giữ primary providers đúng AGENTS.md:** chỉ OpenCode Zen và OpenRouter có
  adapter được xác minh. Không thêm adapter provider mới (kể cả Ollama) nếu
  chưa có metadata pricing và quy tắc fail-closed; mọi model không xác minh
  được giữ `INELIGIBLE_UNKNOWN`.
- **Free-only invariant:** `FreePolicy` và `freeStatus === 'ELIGIBLE'` vẫn là
  cổng duy nhất cho automatic selection/fallback; metadata lỗi fail-closed.
- **Async non-blocking discovery:** loại bỏ `execSync` khỏi đường plugin runtime;
  dùng process bất đồng bộ có timeout, cache dùng chung và chống gọi trùng.
- **Human-only approval:** không thêm tool cho agent tự approve. Approval
  CLI/script dành cho người vận hành, yêu cầu approval id + reason tường minh.
- **Không replay tool mặc định:** replay gate hiện tại tiếp tục fail-closed;
  T5/T6 không nới lỏng guard cho tool turns.
- **Bằng chứng trung thực:** live probe chỉ chạy khi `AUTHORIZED_TEST=true`,
  workspace cô lập, cleanup session/workspace, ghi audit dưới `docs/audits/`;
  không đạt thì giữ UNKNOWN/PARTIAL thay vì suy diễn.
- **Docs gate là một phần của Definition of Done:** mọi thay đổi feature/test
  cập nhật count trong các file được `scripts/check-docs.mjs` kiểm tra.

## Task List

### Phase 1: Discovery & catalog completeness

## Task 1: Chuyển catalog CLI sang async non-blocking

**Description:** Thay `execSync('opencode models')` bằng process bất đồng bộ
(`spawn`/`execFile` + timeout) trong `CatalogCache`, cập nhật adapter và test để
discovery không block event loop của OpenCode khi plugin xử lý `session.error`.

**Acceptance criteria:**
- [ ] `src/` không còn `execSync`; `fetchCatalogLines` bất đồng bộ, có timeout và reject/timeout rõ ràng.
- [ ] `CatalogCache` cache TTL giữ nguyên, dedupe các lần gọi đồng thời và không cache lỗi như thành công.
- [ ] `OpenCodeZenAdapter`/`OpenRouterAdapter` vẫn hoạt động với fake catalog; test cũ được cập nhật.
- [ ] Có test timeout/refresh/dedupe cho catalog async.

**Verification:**
- [ ] `npm run typecheck`
- [ ] `npm run lint`
- [ ] `npx vitest run tests/cli-catalog.test.ts tests/provider-adapters.test.ts tests/discovery.test.ts`

**Dependencies:** None

**Files likely touched:** `src/discovery/providers/cli-catalog.ts`,
`src/discovery/providers/opencode-zen.ts`, `src/discovery/providers/openrouter.ts`,
`src/discovery/providers/remote-metadata.ts`, `tests/cli-catalog.test.ts`,
`tests/provider-adapters.test.ts`

**Estimated scope:** Medium (6 files, 2 là test)

## Task 2: Thêm lệnh liệt kê verified free models

**Description:** Thêm hàm thuần format danh sách model `ELIGIBLE`/ineligible từ
`ModelRegistry` + `FreePolicy` và script `npm run list-free` (hỗ trợ `--json`)
để người dùng/operator xem free models đã xác minh kèm evidence, không lộ
credential và không tự chọn model nào.

**Acceptance criteria:**
- [ ] `npm run list-free` in bảng chỉ gồm `ELIGIBLE`; `--json` xuất dữ liệu có provider, model id, evidence, verifiedAt.
- [ ] Mặc định không mark paid/unknown là free; `INELIGIBLE_*` chỉ xuất khi có flag rõ ràng (nếu thêm).
- [ ] Có unit test cho formatter/filter với fixture; lỗi discovery thoát non-zero với thông báo an toàn.
- [ ] README và `docs/MODEL_CATALOG.md` hướng dẫn lệnh; `scripts/check-docs.mjs` vẫn xanh.

**Verification:**
- [ ] `npx vitest run tests/free-list.test.ts`
- [ ] `npm run docs:check`
- [ ] `npm run build` rồi chạy thử `node scripts/list-free-models.mjs --help` (không cần gọi mạng)

**Dependencies:** Task 1

**Files likely touched:** `src/discovery/free-list.ts` (new),
`scripts/list-free-models.mjs` (new), `package.json`, `tests/free-list.test.ts` (new),
`README.md`, `docs/MODEL_CATALOG.md`

**Estimated scope:** Medium (6 files)

## Task 3: Khóa hành vi provider ngoài primary + tài liệu mở rộng

**Description:** Làm rõ và test rằng model từ provider không có adapter được
xác minh sẽ không bao giờ trở thành eligible; bổ sung hướng dẫn thêm adapter
mới qua `ProviderAdapter`/`registerAdapter` mà không thêm provider chưa xác minh.

**Acceptance criteria:**
- [ ] Test chứng minh output `opencode models` chứa provider lạ (ví dụ `ollama/...`) bị bỏ qua/không eligible bởi các adapter hiện có.
- [ ] `ModelRegistry.registerAdapter` có test cho adapter tùy chỉnh và vẫn dedupe theo id.
- [ ] `docs/MODEL_CATALOG.md` ghi rõ chỉ Zen/OpenRouter được hỗ trợ, Ollama disabled/chưa có adapter, checklist thêm provider mới (metadata pricing + fail-closed + tests).

**Verification:**
- [ ] `npx vitest run tests/provider-adapters.test.ts tests/discovery.test.ts`
- [ ] `npm run docs:check`

**Dependencies:** Task 1

**Files likely touched:** `src/discovery/model-registry.ts`,
`tests/discovery.test.ts`, `tests/provider-adapters.test.ts`,
`docs/MODEL_CATALOG.md`

**Estimated scope:** Small (4 files)

## Task 4: Thống nhất đường xác minh free (`FreeVerificationService`)

**Description:** Rà soát `FreeVerificationService` đang tách khỏi luồng plugin:
chọn một trong hai hướng và ghi quyết định - (a) tích hợp nó vào
`ModelRegistry`/plugin với cache 24h có test, hoặc (b) giữ nó là dịch vụ độc
lập có chủ đích, ghi rõ trong docs và thêm test bảo đảm không có hành vi mâu
thuẫn. Không phá vỡ hành vi fail-closed hiện tại.

**Acceptance criteria:**
- [ ] Quyết định được ghi trong `docs/ARCHITECTURE.md` hoặc `docs/MODEL_CATALOG.md`.
- [ ] Nếu tích hợp: plugin/registry dùng verifier và test cache/stale/failure; nếu giữ tách: có test/ghi chú rõ `ModelRegistry` là đường duy nhất được plugin gọi.
- [ ] Không có credential xuất hiện trong log/error; test hiện tại vẫn xanh.

**Verification:**
- [ ] `npx vitest run tests/eligibility.test.ts tests/discovery.test.ts tests/provider-adapters.test.ts`
- [ ] `npm run docs:check`

**Dependencies:** Task 1

**Files likely touched:** `src/discovery/model-registry.ts`,
`src/eligibility/verification.ts`, `src/eligibility/index.ts`,
`tests/eligibility.test.ts`, `docs/ARCHITECTURE.md` / `docs/MODEL_CATALOG.md`

**Estimated scope:** Small-Medium (5 files)

### Checkpoint: Discovery complete
- [ ] `npm run typecheck && npm run lint`
- [ ] Toàn bộ test discovery/eligibility xanh
- [ ] `npm run list-free -- --help` hoạt động, không gọi network trong test
- [ ] Dừng và báo cáo trước khi sang Phase 2

### Phase 2: Approval UX & live evidence

## Task 5: Lệnh human-run approve/reject approval

**Description:** Thêm CLI cục bộ cho người vận hành đọc/duyệt approval trong
`<project>/.opencode-autopilot/default/goals.json` (list pending, approve,
reject) dùng store/goal logic hiện có. Không đăng ký như tool cho agent để
tránh tự động approval; yêu cầu approval id và reason/decidedBy tường minh.

**Acceptance criteria:**
- [ ] `npm run approvals -- list` liệt kê pending approvals kèm kind/fingerprint rút gọn (không in secret).
- [ ] `approve <id> --by <name> --reason <text>` và `reject ...` cập nhật đúng trạng thái qua goal layer, từ chối id không tồn tại/không pending, không sửa file hỏng.
- [ ] Không có tool/command nào được agent gọi để tự approve trong plugin.
- [ ] Unit tests với temp directory bao phủ approve/reject/invalid/corrupt; docs ORCHESTRATION/README cập nhật.

**Verification:**
- [ ] `npx vitest run tests/approval-cli.test.ts tests/orchestration.test.ts tests/orchestration-tracker.test.ts`
- [ ] `npm run docs:check`

**Dependencies:** Task 2 (cùng convention scripts/CLI; có thể làm song song sau Task 1)

**Files likely touched:** `src/orchestration/approval-cli.ts` (new),
`scripts/approvals.mjs` (new), `package.json`, `tests/approval-cli.test.ts` (new),
`docs/ORCHESTRATION.md`, `README.md`

**Estimated scope:** Medium (6 files)

## Task 6: Live probe cho opt-in autoContinue sau lỗi provider thật

**Description:** Trong `opencode serve` với `AUTHORIZED_TEST=true`, dùng một
turn không có tool + lỗi provider thật đã
verify (ví dụ OpenRouter 401) và bật `AUTOPILOT_AUTO_CONTINUE=true`: xác minh
plugin fork, ghi checkpoint/runtime state, gửi resume một lần và không gửi
trùng khi restart/retry. Ghi audit trung thực; nếu phát hiện bug thì tạo task fix.

**Acceptance criteria:**
- [ ] Probe cô lập temp workspace, dùng model free đã xác minh, cleanup session/workspace.
- [ ] Audit ghi rõ: fork xảy ra, resume prompt được gửi đúng một lần, `autoContinuedSessions`/runtime state chặn gửi trùng; mã hóa/redact log.
- [ ] Nếu không tái hiện được lỗi provider thật, dừng và ghi rõ UNKNOWN thay vì claim VERIFIED.
- [ ] Cập nhật `docs/audits/` + trạng thái tương ứng trong `docs/SESSION_RECOVERY.md`/release notes.

**Verification:**
- [ ] Chạy probe với `$env:AUTHORIZED_TEST='true'`; kiểm tra JSON evidence + cleanup true.
- [ ] `npm run verify` sau khi cập nhật docs/count.

**Dependencies:** Phase 1 hoàn tất, README/docs count hiện hành

**Files likely touched:** `.opencode-autopilot/` probe (gitignored), `docs/audits/AUDIT_2026-12-29_AUTOCONTINUE_LIVE.md` (new),
`docs/SESSION_RECOVERY.md`, `Build_checklist.md`, `CHANGELOG.md` (và count docs nếu thêm test)

**Estimated scope:** Medium (audit + docs; code chỉ sửa nếu bug)

## Task 7: Quota/rate-limit capture timeboxed + quyết định limitation

**Description:** Thực hiện tối đa 2 attempt có kiểm soát (free models, temp
workspace, timeout ngắn, `AUTHORIZED_TEST=true`) để tìm payload quota/rate-limit
thật; nếu vẫn không có, ghi nhận chính thức là **accepted UNKNOWN limitation**
trong RELEASE/checklist thay vì để trạng thái lửng lơ.

**Acceptance criteria:**
- [ ] Có audit ghi rõ từng attempt, model, thời gian, kết quả; không che giấu failure.
- [ ] Nếu không capture được: `docs/RELEASE.md` và `docs/FALLBACK_POLICY.md` ghi accepted limitation + điều kiện tái thử (OpenCode/provider version mới).
- [ ] Nếu capture được: thêm payload đã redact + test classification tương ứng, cập nhật checklist/docs counts.
- [ ] Không làm cạn quota tài khoản có chủ đích/không dùng paid model.

**Verification:**
- [ ] `npm run docs:check`; `npm run verify` nếu có thay đổi code/test.

**Dependencies:** Task 6 (cùng harness live; có thể chạy tuần tự)

**Files likely touched:** `docs/audits/AUDIT_2026-12-29_QUOTA_CAPTURE.md` (cập nhật),
`docs/RELEASE.md`, `docs/FALLBACK_POLICY.md`, `Build_checklist.md` (và tests nếu capture được)

**Estimated scope:** Small (docs + probe)

### Checkpoint: Recovery & approval
- [ ] Approval CLI hoạt động và không thể bị agent tự gọi
- [ ] Có audit autoContinue live hoặc ghi rõ UNKNOWN
- [ ] Quota capture có kết quả hoặc accepted limitation
- [ ] Dừng và báo cáo trước khi chốt release

### Phase 3: Docs consistency & release closure

## Task 8: Đồng bộ tài liệu stale và tăng cường docs gate

**Description:** Sửa các câu stale đã phát hiện: `docs/MODEL_CATALOG.md` nói
v2 `switchModel` UNKNOWN chờ probe (thực tế BROKEN trên 1.19.5);
`docs/SKILL_MANAGER.md` nói activation chưa implement / §13 stale;
`Build_checklist.md` Phase 3 row còn liệt kê enhancement đã hoàn tất. Cập nhật
`sections`, count tests/suites và mở rộng `scripts/check-docs.mjs` nếu cần để
ngăn tái phát.

**Acceptance criteria:**
- [ ] Không còn tuyên bố mâu thuẫn với code/evidence trong các docs active.
- [ ] Tất cả count test/suite khớp test tree; docs gate xanh.
- [ ] Nếu thêm check mới, `scripts/check-docs.mjs` vẫn pass trên repo sạch.

**Verification:**
- [ ] `npm run build && npm run docs:check`
- [ ] `npm run verify`

**Dependencies:** Tasks 1-7 (để count/evidence cuối cùng ổn định)

**Files likely touched:** `docs/MODEL_CATALOG.md`, `docs/SKILL_MANAGER.md`,
`Build_checklist.md`, `scripts/check-docs.mjs`, các file count docs nếu cần

**Estimated scope:** Small (5 files)

## Task 9: Chốt release và quyết định push

**Description:** Chạy full gate, cập nhật CHANGELOG/release notes cho phiên bản
mới (đề xuất `0.3.0` nếu có feature CLI/async discovery/approval; hoặc `0.2.1`
nếu chỉ fix/docs), tạo tag local. Push chỉ thực hiện nếu người dùng cung cấp
remote; hiện repo chưa có git remote.

**Acceptance criteria:**
- [ ] `npm run verify` xanh; working tree sạch sau commit.
- [ ] `package.json` version, release notes, CHANGELOG, tag khớp nhau.
- [ ] Báo cáo rõ trạng thái push (blocked nếu chưa có remote) và không tự tạo remote ngoài phạm vi.

**Verification:**
- [ ] `npm run verify`
- [ ] `git status --short` sạch; `git tag -n` có tag mới.

**Dependencies:** Tasks 1-8

**Files likely touched:** `package.json`, `CHANGELOG.md`,
`docs/RELEASE_NOTES_v0.3.0.md` (nếu bump minor), `docs/RELEASE.md`, count docs

**Estimated scope:** Small

### Checkpoint: Complete
- [ ] Mọi acceptance criteria của Tasks 1-9 đạt
- [ ] Không có UNKNOWN/PARTIAL nào bị claim sai thành VERIFIED
- [ ] Người dùng review và chấp thuận release/tag/push

## Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Chuyển `cli-catalog` sang async làm vỡ fake catalog/test cũ | Medium | Cập nhật test cùng task; giữ interface nhỏ `getLines(): Promise<string[]>`; test timeout/dedupe riêng |
| Metadata endpoint hoặc CLI thay đổi định dạng | High | Fail closed đã có; test fixture + lỗi mạng; không tự fallback sang suffix-only |
| Approval CLI vô tình bị agent gọi | High | Không đăng ký làm plugin tool; chỉ npm script local; yêu cầu id + decidedBy tường minh; test không có tool approve |
| Live probe không tái hiện được lỗi (401/quota) hoặc treo | Medium | Timeout ngắn, workspace cô lập, cleanup `taskkill` + xóa session; ghi UNKNOWN nếu không đạt |
| Probe autoContinue gửi resume trùng | High | Chỉ chạy temp workspace; kiểm tra `autoContinuedSessions`; nếu phát hiện bug, dừng và fix trước khi claim |
| Docs count drift sau khi thêm test | Medium | Chạy `npm run docs:check` sau mỗi task; cập nhật tất cả pattern trong `scripts/check-docs.mjs` |
| Không có remote nên không thể push | Low | Ghi rõ BLOCKED; không tự tạo remote/credential |

## Parallelization Opportunities

- **Safe to parallelize sau Task 1:** Task 2 (list-free CLI) và Task 3 (provider guard/docs) và Task 4 (verification decision) độc lập tương đối.
- **Safe to parallelize sau Phase 1:** Task 5 (approval CLI), Task 6/7 (live probes) khác vùng file, nhưng live probe nên chạy tuần tự để tránh nhiễu quota/port.
- **Must be sequential:** Task 8 (docs gate) sau tất cả task code/test; Task 9 sau Task 8.
- **Shared contract:** `CatalogCache.getLines()` async là contract dùng bởi Task 1/2/3; chốt Task 1 trước khi làm song song.

## Open Questions

1. Có muốn bổ sung lệnh `npm run list-free` (Task 2) không, hay chỉ cần module nội bộ như hiện tại?
2. Task 4: ưu tiên tích hợp `FreeVerificationService` vào `ModelRegistry` (cache 24h) hay giữ tách và chỉ ghi rõ kiến trúc?
3. Task 5: approval CLI nên thao tác trực tiếp file goals trong project (`npm run approvals`) hay cung cấp API/plugin command riêng? Đề xuất: CLI local cho người vận hành, không expose cho agent.
4. Task 7: chấp nhận dừng ở **UNKNOWN** cho quota payload nếu 2 attempt không đạt, hay muốn thử thêm phương án khác (ví dụ chờ provider trả lỗi thật)?
5. Task 9: version tiếp theo nên là `0.3.0` (có CLI/feature mới) hay `0.2.1` (chỉ hardening/docs)? Có remote git để push không?
