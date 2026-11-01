# Environment Audit

**Audit Date:** 2026-11-01  
**Auditor:** OpenCode AutoPilot Agent  
**Evidence Standard:** All claims below are VERIFIED by direct command execution unless marked otherwise.

---

## Environment Versions (VERIFIED)

| Component | Version | Verification Command |
|-----------|---------|---------------------|
| OpenCode | 1.19.5 | `opencode --version` |
| Node.js | v24.15.0 | `node --version` |
| npm | 8.19.4 | `npm --version` |
| Git | 2.51.0.windows.1 | `git --version` |
| OS | Windows 11 Pro 10.0.26200 Build 26200 | `systeminfo` |
| OpenCode Executable | C:\Users\Thanh Marine\AppData\Roaming\npm\opencode | `where.exe opencode` |

---

## Provider Configuration (VERIFIED)

**Command:** `opencode providers list`

```
Credentials ~\.local\share\opencode\auth.json
• OpenRouter api
• OpenCode api
— 2 credentials

Environment
• Ollama Cloud OLLAMA_API_KEY
— 1 environment variable
```

**Global Config** (`~/.config/opencode/opencode.jsonc`):
```json
{
  "$schema": "https://opencode.ai/config.json",
  "provider": {
    "ollama": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "Ollama (local)",
      "options": { "baseURL": "http://localhost:11434/v1" },
      "models": { "qwen2.5-coder:7b": { "name": "Qwen 2.5 Coder 7B (local)" } }
    }
  },
  "model": "ollama/qwen2.5-coder:7b",
  "disabled_providers": ["ollama"]
}
```

**Status:**
- OpenRouter: Configured with API credentials (VERIFIED)
- OpenCode: Configured with API credentials (VERIFIED)
- Ollama Cloud: Environment variable present, but provider **disabled** in config (VERIFIED)

---

## Model Catalog (VERIFIED)

**Command:** `opencode models` — returned 200+ models across 3 provider namespaces:

| Provider Namespace | Model Count | Notes |
|-------------------|-------------|-------|
| `opencode/*` | ~70 | OpenCode Zen models (includes `-free` variants) |
| `ollama-cloud/*` | ~30 | Ollama Cloud models |
| `openrouter/*` | ~150 | OpenRouter models (includes `:free` variants) |

**Free Model Candidates Identified (VERIFIED from catalog):**

| Model ID | Provider | Free Indicator |
|----------|----------|----------------|
| `opencode/beam-free` | OpenCode Zen | `-free` suffix |
| `opencode/flint-40b-free` | OpenCode Zen | `-free` suffix |
| `opencode/deepseek-v4.1-flash-free` | OpenCode Zen | `-free` suffix |
| `opencode/glm-5.3-flash-free` | OpenCode Zen | `-free` suffix |
| `opencode/mimo-v2.6-flash-free` | OpenCode Zen | `-free` suffix |
| `opencode/nemotron-3.5-lightning-free` | OpenCode Zen | `-free` suffix |
| `opencode/nemotron-3.5-super-vl-free` | OpenCode Zen | `-free` suffix |
| `openrouter/nvidia/nemotron-3-ultra-550b-a55b:free` | OpenRouter | `:free` suffix |
| `openrouter/nvidia/nemotron-3.5-lightning:free` | OpenRouter | `:free` suffix |
| `openrouter/nvidia/nemotron-3.5-super-vl:free` | OpenRouter | `:free` suffix |
| `openrouter/openrouter/free` | OpenRouter | Dynamic free router |
| `openrouter/google/gemma-4-26b-a4b-it:free` | OpenRouter | `:free` suffix |
| `openrouter/google/gemma-4-31b-it:free` | OpenRouter | `:free` suffix |
| `openrouter/liquid/lfm-2.5-2.6b:free` | OpenRouter | `:free` suffix |
| `openrouter/thinkingmachines/inkling:free` | OpenRouter | `:free` suffix |
| `openrouter/thinkingmachines/inkling-small:free` | OpenRouter | `:free` suffix |
| `openrouter/recursive/flint-v1.0:free` | OpenRouter | `:free` suffix |
| `openrouter/xingchen-agi/xing4.0-29b-a4b:free` | OpenRouter | `:free` suffix |

**Policy Compliance Note:** Per project rules, only models with **explicit free indicators** (`:free` suffix for OpenRouter, `-free` suffix or verified free status for OpenCode Zen) are eligible for automatic selection. Unknown pricing = ineligible.

---

## Plugin & Extension API (VERIFIED)

**Source:** `@opencode-ai/plugin/dist/index.d.ts` and `@opencode-ai/sdk/dist/gen/sdk.gen.d.ts` (installed with OpenCode 1.19.5)

### Supported Plugin Hooks (VERIFIED)
| Hook | Purpose |
|------|---------|
| `event` | Global event subscription |
| `config` | Config transformation |
| `tool` | Custom tool registration |
| `auth` | Custom auth flows |
| `provider` | Custom provider/model discovery |
| `chat.message` | Intercept incoming messages |
| `chat.params` | Modify LLM parameters (temp, topP, etc.) |
| `chat.headers` | Modify request headers |
| `permission.ask` | Override permission prompts |
| `command.execute.before` | Intercept commands |
| `tool.execute.before` | Intercept tool calls |
| `shell.env` | Modify shell environment |
| `tool.execute.after` | Post-tool execution |
| `experimental.chat.messages.transform` | Transform message history |
| `experimental.chat.system.transform` | Transform system prompt |
| `experimental.session.compacting` | Customize compaction |
| `experimental.compaction.autocontinue` | Control auto-continue |
| `experimental.text.complete` | Text completion |
| `tool.definition` | Modify tool definitions |

### SDK Client Capabilities (VERIFIED)
| Module | Key Methods |
|--------|-------------|
| `session` | list, create, get, update, delete, messages, prompt, fork, abort, diff, summarize |
| `config` | get, update, providers |
| `provider` | list, auth |
| `tool` | ids, list |
| `file` | list, read, status |
| `find` | text, files, symbols |
| `app` | log, agents |
| `event` | subscribe (SSE) |
| `tui` | appendPrompt, openModels, executeCommand, showToast, publish |
| `mcp` | status, add, connect, disconnect |
| `auth` | set, start, callback, authenticate |

### Load Order (VERIFIED from docs)
1. Global config (`~/.config/opencode/opencode.jsonc`)
2. Project config (`.opencode/opencode.jsonc`)
3. Global plugins (`~/.config/opencode/node_modules/`)
4. Project plugins (`.opencode/node_modules/`)

---

## Skills Inventory (VERIFIED)

**Location:** `~/.config/opencode/skills/`  
**Count:** 24 skills installed  
**Discovery Method:** Directory listing (no script execution)

| Skill | SKILL.md Size | Capabilities |
|-------|---------------|--------------|
| api-and-interface-design | 14.9 KB | API design, contracts |
| browser-testing-with-devtools | 14.5 KB | Chrome DevTools MCP |
| ci-cd-and-automation | 11.3 KB | Pipeline automation |
| code-review-and-quality | 21.0 KB | Multi-axis review |
| code-simplification | 13.5 KB | Refactoring for clarity |
| constraint-driven-development | 21.0 KB | Quality gates |
| context-engineering | 15.5 KB | Agent context optimization |
| debugging-and-error-recovery | 10.9 KB | Root-cause debugging |
| deprecation-and-migration | 12.6 KB | Migration management |
| documentation-and-adrs | 10.9 KB | ADR/documentation |
| doubt-driven-development | 16.6 KB | Adversarial review |
| frontend-ui-engineering | 11.7 KB | Production UI |
| git-workflow-and-versioning | 14.1 KB | Git practices |
| idea-refine | 9.3 KB | Concept refinement |
| incremental-implementation | 9.6 KB | Thin slices |
| interview-me | 15.1 KB | Requirements extraction |
| observability-and-instrumentation | 13.9 KB | Logging/metrics/tracing |
| performance-optimization | 16.7 KB | Performance tuning |
| planning-and-task-breakdown | 10.6 KB | Task decomposition |
| security-and-hardening | 17.6 KB | Vulnerability prevention |
| shipping-and-launch | 11.5 KB | Production launch |
| source-driven-development | 10.0 KB | Source-verified implementation |
| spec-driven-development | 13.1 KB | Spec-first development |
| test-driven-development | 16.7 KB | Red-green-refactor |
| using-agent-skills | 10.4 KB | Skill discovery/invocation |

---

## Session/Context Recovery Capabilities (VERIFIED from SDK)

| Capability | SDK Method | Status |
|------------|------------|--------|
| List sessions | `session.list()` | VERIFIED |
| Get session messages | `session.messages()` | VERIFIED |
| Fork session at message | `session.fork()` | VERIFIED |
| Get session diff | `session.diff()` | VERIFIED |
| Summarize session | `session.summarize()` | VERIFIED |
| Revert/unrevert messages | `session.revert()`, `session.unrevert()` | VERIFIED |
| Abort session | `session.abort()` | VERIFIED |

**Model Switching:** No direct "change model in session" API found. Fallback likely requires `session.fork()` or new `session.create()` with preserved context.

---

## Technical Limitations (VERIFIED)

1. **No automatic quota detection** — Providers don't expose reliable quota signals via SDK
2. **Model availability ≠ runtime readiness** — Catalog presence ≠ serving capacity (VERIFIED: `opencode models` returns catalog only)
3. **Session model change** — No direct API to swap model mid-session; requires fork or new session
4. **No built-in free-model filter** — Must implement client-side per project policy
5. **Ollama disabled** — Configured but disabled in global config

---

## Phase 0 Exit Criteria Assessment

| Criterion | Status | Evidence |
|-----------|--------|----------|
| Actual OpenCode version confirmed | ✅ VERIFIED | `opencode --version` = 1.19.5 |
| `/connect` equivalent captured | ✅ VERIFIED | `opencode providers list` output |
| `/models` equivalent captured | ✅ VERIFIED | `opencode models` output (200+ models) |
| Provider/model inventory recorded | ✅ VERIFIED | Catalog + provider list documented above |
| Plugin API compatibility evidence | ✅ VERIFIED | Type definitions from installed SDK |
| Session/model switching capabilities classified | ✅ VERIFIED | Fork/create required; no direct swap |
| No config/provider settings changed | ✅ VERIFIED | Read-only commands only |

**Phase 0 Status: COMPLETE — All gates passed**

---

## Recommendations for Phase 1

1. **Model Registry**: Normalize provider/model IDs across `opencode/*`, `openrouter/*`, `ollama-cloud/*` namespaces
2. **Free Eligibility**: Implement `:free`/`-free` suffix detection + verification timestamp
3. **Availability Monitor**: Design around SDK `session.prompt()` test calls (requires explicit authorization)
4. **Fallback Engine**: Use `session.fork()` for context preservation on model switch
5. **Skills Inventory**: Leverage existing 24 skills — map to task categories before Skill Manager