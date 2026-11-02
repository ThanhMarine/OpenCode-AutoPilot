# Model Catalog & Free-Eligibility Evidence — OpenCode AutoPilot

> Last updated: 2026-11-01 (Phase 1). Discovery evidence sourced from Phase 0 audit (`docs/ENVIRONMENT_AUDIT.md`).

## 1. Discovery method

| Provider | Source | Evidence label |
|---|---|---|
| OpenCode Zen | `opencode models` (installed v1.19.5) | VERIFIED (Phase 0) |
| OpenRouter | `opencode models` (OpenCode's OpenRouter integration) | VERIFIED (Phase 0) |
| Ollama Cloud | configured but **disabled** — no adapter implemented | OBSERVED |

Catalog refresh: `ModelCatalog.ensureFresh(maxAgeMs=24h)` re-runs discovery when stale. (**VERIFIED** — `src/discovery/catalog.ts`)

## 2. Scale (Phase 0 observation)

- `opencode/*` — ~70 models (includes `-free` variants)
- `openrouter/*` — ~150 models (includes `:free` variants)
- Total: 200+ models across 3 namespaces.

### Live refresh — 2026-11-02 (authorized verification)

| Metric | Value |
|---|---|
| Total models discovered | **443** |
| Free-eligible (`FreePolicy`) | **20** (7 Zen + 13 OpenRouter) |
| Free-looking but ineligible | **0** |
| Discovery wall time | **2,344 ms** (after shared CLI-catalog cache fix) |

Full evidence: `docs/audits/AUDIT_2026-11-02_LIVE_VERIFICATION.md`.

## 3. Free-eligibility rules (enforced in code)

| Provider | Eligible only if | Code |
|---|---|---|
| OpenRouter | exact model ID ends with `:free` (or verified free router entry) | `providers/openrouter.ts` |
| OpenCode Zen | `-free` suffix **and** present in hardcoded allowlist | `providers/opencode-zen.ts` |
| Any | unknown pricing → **INELIGIBLE_UNKNOWN** | `eligibility/free-policy.ts` |
| Any | paid → **INELIGIBLE_PAID**, never in any fallback path | `eligibility/free-policy.ts` |

Every classification stores `verifiedAt` + `method` (`catalog-suffix` / `allowlist` / `api-verification` / `manual`). (**VERIFIED**)

## 4. Sample of explicitly free models observed (Phase 0)

**OpenCode Zen (`-free` allowlist):**
`beam-free`, `flint-40b-free`, `deepseek-v4.1-flash-free`, `glm-5.3-flash-free`, `mimo-v2.6-flash-free`, `nemotron-3.5-lightning-free`, `nemotron-3.5-super-vl-free`

**OpenRouter (`:free` suffix):**
`nvidia/nemotron-3-ultra-550b-a55b:free`, `nvidia/nemotron-3.5-lightning:free`, `google/gemma-4-26b-a4b-it:free`, `google/gemma-4-31b-it:free`, `liquid/lfm-2.5-2.6b:free`, `thinkingmachines/inkling:free`, `thinkingmachines/inkling-small:free`, `recursive/flint-v1.0:free`, `xingchen-agi/xing4.0-29b-a4b:free`, plus `openrouter/free` dynamic router (evaluated separately per policy — its selected model varies per request).

> This is a Phase 0 snapshot, not a live query. Run discovery (`ModelRegistry.discoverAll()`) for current data; availability is **never** inferred from catalog presence.

## 5. Known limitations (honest status)

- Quota/rate-limit signals per model: **UNKNOWN** until live verification is authorized (`AUTHORIZED_TEST=true`).
- Capability ranking uses metadata-derived dimensions only — **no benchmark scores are assigned or implied**. (**VERIFIED**)
- Stale free-pricing: recheck interval 24h (`verification.ts recheckIntervalMs`). (**VERIFIED**)
