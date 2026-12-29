# Model Catalog & Free-Eligibility Evidence — OpenCode AutoPilot

> Last updated: 2026-12-28 (Phase 1 hardening). Discovery metadata and provider rules verified against `docs/ENVIRONMENT_AUDIT.md`.

## 1. Discovery method

| Provider | Identity catalog | Pricing/capability metadata | Evidence label |
|---|---|---|---|
| OpenCode Zen | `opencode models` (installed v1.19.5) | `GET https://opencode.ai/inference/v1/models` | VERIFIED (2026-12-28 audit + fixture tests) |
| OpenRouter | `opencode models` (OpenCode's OpenRouter integration) | `GET https://openrouter.ai/api/v1/models` | VERIFIED (2026-12-28 audit + fixture tests) |
| Ollama Cloud | configured but **disabled** — no adapter implemented | none | OBSERVED |

Catalog refresh: `ModelCatalog.ensureFresh(maxAgeMs=24h)` re-runs discovery when stale; provider metadata is cached for 60 s per adapter (`RemoteJsonCache`) with a 5 s request timeout. Metadata failures are cached for the same TTL and fail closed to **INELIGIBLE_UNKNOWN**, never paid. (**VERIFIED** — `src/discovery/providers/remote-metadata.ts`, `tests/provider-adapters.test.ts`)

> Live `discoverAll()` now requires network access to the two public metadata endpoints. Default unit tests inject fixture fetch functions and make no network calls.

## 2. Observed scale (2026-12-28 audit, pre-hardening snapshot)

| Observation | Value |
|---|---|
| `opencode models` CLI total | **495** (96 Zen + 367 OpenRouter + 32 disabled Ollama Cloud) |
| Zen metadata API | **145** models; **10** zero-cost (9 `-free` + `big-pickle` without suffix) |
| OpenRouter metadata API | **491** models; **14** `:free` IDs; **18** zero prompt+completion price (includes non-chat and `openrouter/free`) |
| `ModelRegistry.discoverAll()` before hardening | 463 normalized models; 20 `FreePolicy`-eligible (8 Zen + 12 OpenRouter) |

Sources: `docs/ENVIRONMENT_AUDIT.md` §4, `docs/audits/AUDIT_2026-11-02_LIVE_VERIFICATION.md`. These are snapshots, not guaranteed live counts; run discovery for current data.

## 3. Free-eligibility rules (enforced in code)

| Provider | Eligible only if | Rejected/unknown cases |
|---|---|---|
| OpenCode Zen (`providers/opencode-zen.ts`) | Metadata record exists; `cost.text.input.price` and `cost.text.output.price` are finite non-negative numbers and both `0`; `type === 'chat'` | Paid price (`>0`) → **INELIGIBLE_PAID**; missing/non-finite/negative price, missing record, non-chat type, or metadata API failure → **INELIGIBLE_UNKNOWN** |
| OpenRouter (`providers/openrouter.ts`) | Metadata record exists; `pricing.prompt`/`pricing.completion` are finite non-negative and both `0`; model ID ends with `:free`; text→text modality | Paid price (`>0`) → **INELIGIBLE_PAID**; zero-price non-`:free` model, dynamic `openrouter/free` router, non-text model, missing record, or metadata API failure → **INELIGIBLE_UNKNOWN** |
| Any (`eligibility/free-policy.ts`) | `pricing === 'free'` and `freeStatus.status === 'ELIGIBLE'` | Unknown pricing → **INELIGIBLE_UNKNOWN**; paid → **INELIGIBLE_PAID**, never in any fallback path |

Every classification records `verifiedAt` and `method` (`api-verification` for these adapters; `manual` for unverified plugin-session models). Suffix alone is **not** trusted: `normalizeSessionModel` marks an active session model unknown until it matches fresh metadata-verified candidates. (**VERIFIED** — `tests/provider-adapters.test.ts`, `tests/plugin-state.test.ts`)

## 4. Capability metadata imported

| Field | Zen source | OpenRouter source |
|---|---|---|
| `contextWindow` | `limit.context` | `context_length` or `top_provider.context_length` |
| `maxOutputTokens` | `limit.output` | `top_provider.max_completion_tokens` |
| `supportsTools` | `capabilities.tools.supported` | `supported_parameters` includes `tools` |
| `supportsReasoning` | `capabilities.reasoning.supported` | `supported_parameters` includes `reasoning` (or `reasoning` field presence) |
| `inputModalities` | `modalities.input` | `architecture.input_modalities` |

Missing values stay `undefined` and are treated as unknown by the capability ranker; they are never fabricated. (**VERIFIED** — `ModelRegistry` pass-through and `tests/provider-adapters.test.ts`)

## 5. Honest limitations

- Metadata endpoints are public snapshots and can change or be unavailable; a failed fetch makes models ineligible for automatic fallback until metadata recovers.
- `verifiedAt` is stamped at verification time, not a live request/quota check; catalog presence and availability remain separate facts.
- Quota/rate-limit signals per model: **UNKNOWN** until authorized live capture (`AUTHORIZED_TEST=true`).
- Capability ranking uses metadata-derived dimensions only — **no benchmark scores are assigned or implied**. (**VERIFIED**)
- v2 `session.switchModel` is typed in SDK 1.19.5 but is **BROKEN server-side on OpenCode 1.19.5** (`switchModel` SQLite `FOREIGN KEY constraint failed` on `session_message`; v2 `prompt` `no such table: session_input`; v2 `wait` 503). The `SdkV2SwitchModelAdapter` stays disabled; verified `session.fork` remains the fallback. Live probe: `docs/audits/AUDIT_2026-12-28_SWITCH_MODEL_LIVE.md`.
