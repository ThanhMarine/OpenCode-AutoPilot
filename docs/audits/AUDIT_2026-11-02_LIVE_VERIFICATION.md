# Audit — Live Verification of Phase 1 (Real Provider Calls)

> **Date:** 2026-11-02
> **Authorization:** explicit user approval ("cho phép gỡ blocker live verification bằng cách chạy kiểm chứng thật với AUTHORIZED_TEST=true").
> **Environment:** OpenCode 1.19.5, Node v24.15.0, Windows 11 Pro. Working directory for live runs: `C:\Users\Thanh Marine\AppData\Local\Temp\opencode` (isolated from project context).
> **Safety:** minimal prompts only ("Say OK if you can respond.", "Remember this number…"), no project data, no credentials printed, free models only.

---

## 1. Live discovery — VERIFIED

| Check | Result | Evidence |
|---|---|---|
| `opencode models` total entries | **443** | CLI run |
| Free-eligible after `FreePolicy` | **20** (7 OpenCode Zen + 13 OpenRouter) | `ModelRegistry.discoverAll()` |
| Free-looking models wrongly ineligible | **0** | consistency check |
| Discovery wall time after fix | **2,344 ms** | timed run |

**Defect found by live testing (and fixed):** `verifyFreeStatus()` re-invoked `discoverModels()` for every model, spawning `opencode models` ~200× per discovery. Real discovery exceeded 180 s (timeout). Fixed by adding `src/discovery/providers/cli-catalog.ts` — a shared, TTL-cached CLI catalog (`CatalogCache`, 60 s TTL) used by both adapters. Added `tests/cli-catalog.test.ts` (4 tests). Suite: **164 passing**.

## 2. Live availability verification — VERIFIED (partial)

`AUTHORIZED_TEST=true` set; `AvailabilityVerifier` run against 3 free models with the minimal probe.

| Model | State | Success | Latency | Reason |
|---|---|---|---|---|
| `opencode/deepseek-v4.1-flash-free` | **AVAILABLE** | ✅ | 4,607 ms | Test prompt succeeded |
| `opencode/glm-5.3-flash-free` | **AVAILABLE** | ✅ | 5,173 ms | Test prompt succeeded |
| `openrouter/google/gemma-4-26b-a4b-it:free` | **RATE_LIMITED** | ❌ | 72,706 ms | Rate limited by provider |

**Significance:** the error classifier matched a **real** provider rate-limit response, not a simulated one. This validates §3.1's "RATE_LIMITED" mapping end-to-end. Quota-exhaustion mapping remains **UNVERIFIED** (no exhausted account was available to test; and doing so is not authorized/destructive).

## 3. Live session fork with model change — VERIFIED

This closes the largest open gap (§4.2: "test interrupted requests…", "do not claim seamless recovery").

| Step | Command | Result |
|---|---|---|
| 1. Create session on model A | `opencode run --format json -m opencode/deepseek-v4.1-flash-free "Remember this number: 4271. Reply with just: ACK"` | Session `ses_e6567c29affeD48At5ioJ6tPMe`; reply `ACK`; **cost 0** |
| 2. Fork onto model B | `opencode run --format json --session ses_e656… --fork -m opencode/glm-5.3-flash-free "What number did I ask you to remember?"` | New session `ses_e65679d2affedrfZZfdmMvtMIe`; reply **`4271`** |

**Verified conclusions:**
1. `--fork` creates a **new session ID** (fork ≠ mutate original). (VERIFIED)
2. **Context is preserved across the model change** — model B answered with model A's context. (VERIFIED)
3. Free models completed both runs at **cost 0**. (VERIFIED)

**Implication for the fallback engine:** the platform primitive AutoPilot depends on (`session.fork` / CLI `--fork`) works as designed. The SDK wiring has since landed and is live-verified against a running server — see §7.

## 4. Clarifications / reclassifications

| Item | Before | Now |
|---|---|---|
| "Session fork may not preserve context" | UNKNOWN | **VERIFIED — context preserved** |
| "Rate-limit classification is guessed" | INFERRED | **VERIFIED on a real response** |
| "Discovery is usable at scale" | UNKNOWN (timeout) | **VERIFIED after cache fix (2.3 s / 443 models)** |
| Quota exhaustion detection | UNKNOWN | **UNKNOWN** (cannot test without exhausting a free account; not authorized) |
| Provider structured error payloads | UNKNOWN | **UNKNOWN** (CLI hides them; only exit/stderr text observed) |
| Real `SessionRecovery` wiring into plugin | Not implemented | **VERIFIED - 2026-11-02 follow-up** (`SdkSessionForker`, see §7) |
| Plugin entry reacting to `session.error` | Not implemented | **VERIFIED - 2026-11-02 follow-up** (classify → checkpoint → real fork → notify, see §8) |
| `HttpSessionForker` (headless HTTP path) | Not implemented | Unit-tested only (no live run; the SDK path is the production path) |

## 5. Commands executed (exact)

```
opencode models
node --input-type=module -e "...ModelRegistry.discoverAll()..."
$env:AUTHORIZED_TEST='true'; node live-verify.mjs        # in temp dir
opencode run --format json -m "opencode/deepseek-v4.1-flash-free" "Remember this number: 4271. Reply with just: ACK"
opencode run --format json --session ses_e6567c29affeD48At5ioJ6tPMe --fork -m "opencode/glm-5.3-flash-free" "What number did I ask you to remember? Reply with just the number."
# follow-up (§7):
opencode serve --port 4319
node .opencode-autopilot/live-fork-verify.mjs     # create → prompt A → SdkSessionForker.fork → prompt B
```

## 6. Security notes

- No API key, token, header or credential was printed, logged or written.
- The follow-up live test (§7) used a local `opencode serve` bound to `127.0.0.1` only; the process was stopped and both test sessions were deleted immediately afterwards.
- Sessions were created in an isolated temp workspace, not the project workspace.
- Both verification sessions may be removed at any time with `opencode session delete <id>`.
- All models used carry explicit free indicators (`-free` / `:free`).

## 7. Follow-up — real `SdkSessionForker` against `opencode serve` — VERIFIED

> **Date:** 2026-11-02 (same authorization).
> **Purpose:** replace the simulated stub with the production SDK fork path and prove it end-to-end.

**Implementation under test:** `SdkSessionForker` (`src/fallback/forker.ts`), wired into `SessionRecovery` → `FallbackEngine`. Verified SDK signature (installed 1.19.5): `client.session.fork({ path: { id }, query?: { directory } })` → `{ data: Session }`.

| Step | Operation | Result |
|---|---|---|
| 1 | `opencode serve --port 4319` (localhost only) | listening on `http://127.0.0.1:4319` |
| 2 | `client.session.create()` | source `ses_e65545eedffeXSKZQp9xDs0asZ` |
| 3 | prompt model A (`opencode/deepseek-v4.1-flash-free`): "Remember 9137… ACK" | reply **`ACK`**; **cost 0** |
| 4 | `new SdkSessionForker(client).fork({ sourceSessionId })` | new session `ses_e65544fa9ffewj2b3UB8q8Yl4y`; `mode: "sdk"` |
| 5 | prompt forked session with model B (`opencode/glm-5.3-flash-free`): "What number…?" | reply **`9137`** |
| 6 | delete both sessions | `sourceDeleted: true`, `forkDeleted: true` |

**Verified conclusions:**
1. The production `SdkSessionForker` calls the real SDK and returns the **new session id** with `forkMode: 'sdk'`. (VERIFIED)
2. **Context is preserved across the model change through the real fork path**, not just the CLI. (VERIFIED)
3. Both models completed at **cost 0**. (VERIFIED)
4. Failure behavior is covered by unit tests: a throwing SDK call makes the engine **PAUSE with `error: 'FORK_FAILED'`**, leaves the current session/model unchanged, and never retries the fork in a loop. (VERIFIED — `tests/forker.test.ts`, 13 tests)

**Remaining honest caveat:** `HttpSessionForker` (headless REST variant) is unit-tested but not live-tested; the SDK path is the one the plugin runtime uses. Mid-flight request/tool interruption is still **PARTIAL** (§4.2).

**Test suite:** 177 passing / 9 suites (`tests/forker.test.ts` added).

## 8. Follow-up - plugin entry against live `opencode serve` - VERIFIED (synthetic error)

> **Date:** 2026-11-02 (same authorization).
> **Purpose:** prove the shipped plugin entry (`src/plugin/index.ts` → `PluginFallbackOrchestrator`) performs the real recovery path, not just the unit-tested pieces.

**Implementation under test:** `PluginFallbackOrchestrator` with the injected SDK client, real `ModelRegistry` discovery, real `SdkSessionForker`, and a real `CheckpointStore`.

| Step | Operation | Result |
|---|---|---|
| 1 | `opencode serve --port 4319` (localhost only, isolated temp workspace) | listening on `http://127.0.0.1:4319` |
| 2 | create session + prompt free model (`opencode/deepseek-v4.1-flash-free`): "Remember 4271. ACK" | source `ses_e64e0e4d0ffeq5Po2klT9GeRSq` |
| 3 | inject synthetic `session.error` `{ statusCode: 429 }` for that session | classified **`RATE_LIMITED`** |
| 4 | discovery + free-only ranking | **20** free candidates |
| 5 | orchestrator fallback | **`FALLBACK`**, `forkMode: "sdk"`, new session `ses_e64e0ccc4ffeUztImH02gWbGEW` |
| 6 | selected target | `openrouter/xingchen-agi/xing4.0-29b-a4b:free` (explicit `:free`) |
| 7 | checkpoint persisted | `checkpointSaved: true`; goal **"Remember this number: 4271. Reply with just: ACK"** |
| 8 | notification + log | toast variant `success` + app log `Fallback session forked` (`failure: "RATE_LIMITED"`) |
| 9 | delete both sessions | `sourceDeleted: true`, `forkDeleted: true` |

**Built entry point loading:** a temp `.opencode/plugin/autopilot.js` wrapper re-exported `dist/plugin/index.js`; `opencode run --print-logs --log-level INFO` emitted:

```
message="AutoPilot plugin loaded" directory="...\plugin-entry-live" autoContinue=false
```

and the same run replied `OK` on the free model. The wrapper and temp workspace were removed afterwards; the run session was deleted.

**Verified conclusions:**
1. A `session.error` event drives the **real** plugin path end-to-end: classify → discover → rank → checkpoint → real SDK fork → persist → notify. (VERIFIED)
2. Default mode does **not** replay the failed request (`autoContinue=false`). (VERIFIED)
3. Only a verified free model was selected. (VERIFIED)
4. The **built** plugin entry loads from `.opencode/plugin/*.js` and registers without touching user config. (VERIFIED)

**Honest caveats:**
- The injected error is **synthetic**; a real provider `session.error` payload has not yet been captured. The classifier shape follows the installed SDK types. (UNKNOWN end-to-end)
- `AUTOPILOT_AUTO_CONTINUE=true` was unit-tested but not exercised live.
- Quota exhaustion remains untestable without exhausting an account (not authorized).

**Test suite:** 206 passing / 12 suites (`classification`, `plugin`, `plugin-entry` added).
