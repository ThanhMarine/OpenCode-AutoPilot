# Skills Inventory — OpenCode AutoPilot

> **Phase 1.2 audit (read-only).** Date: 2026-11-01. Tool: OpenCode **1.19.5**.
> Rule honored: **no skill was installed, updated, deleted, renamed or executed** during this inventory.
> Evidence labels: VERIFIED / OBSERVED / INFERRED / UNKNOWN / BLOCKED.

## 1. Discovery scope

| Location checked | Result |
|---|---|
| Global skills dir `C:\Users\Thanh Marine\.config\opencode\skills\` | **25 skills found** (VERIFIED) |
| Project skills dir `H:\OpenCode-AutoPilot\.opencode\skills\` | Not present (VERIFIED) |
| Project skills dir `H:\OpenCode-AutoPilot\skills\` | Not present (VERIFIED) |
| Additional skill paths in `opencode.jsonc` | None configured (VERIFIED — grep of config shows no `skill`/`plugin` entries) |
| Plugin-provided skills | None discovered (VERIFIED — `opencode.jsonc` has no plugin entries) |

## 2. Runtime state classification

All 25 skills are **discovered and recognized**: each appears in the installed OpenCode session's runtime skill list (VERIFIED — the current agent session was launched by OpenCode 1.19.5 with these exact skill IDs available).

No skill is disabled, unavailable, incompatible or unknown.

## 3. Duplicate IDs and path collisions

**None.** 25 directories, 25 unique `name` values, 1 `SKILL.md` each. No ID collisions across locations (only one location exists). (VERIFIED)

## 4. Risky permissions, scripts and external dependencies

**Zero scripts found.** Every skill directory contains exactly one file: `SKILL.md`. No `.sh`, `.ps1`, `.bat`, `.js`, `.py` or executable files exist. (VERIFIED — full recursive file listing)

External-dependency notes found in metadata (documented, not executed):

| Skill | External dependency stated in SKILL.md |
|---|---|
| `browser-testing-with-devtools` | Requires the `chrome-devtools` MCP server to be configured. If absent → unavailable at runtime, but harmless. |
| `code-simplification` | Links to an external reference repo (attribution link only; no code fetched). |

No skill requests credentials, network calls, elevated permissions or file-system writes. **No security concerns identified.** (VERIFIED by metadata/file inspection — full prose of each SKILL.md beyond the header was not audited line-by-line: INFERRED for deep content)

## 5. Inventory table

| # | Skill ID | Description (from SKILL.md frontmatter) | Files | Runtime state |
|---|---|---|---|---|
| 1 | `api-and-interface-design` | Stable API/interface design; REST/GraphQL endpoints, type contracts, module boundaries | 1 (SKILL.md, 14.9 KB) | recognized |
| 2 | `browser-testing-with-devtools` | Real-browser testing via Chrome DevTools MCP; DOM, console, network, performance | 1 (14.5 KB) | recognized (needs chrome-devtools MCP) |
| 3 | `ci-cd-and-automation` | CI/CD pipeline setup; quality gates, test runners, deployment strategies | 1 (11.3 KB) | recognized |
| 4 | `code-review-and-quality` | Multi-axis code review; correctness, readability, architecture, security, performance | 1 (21.0 KB) | recognized |
| 5 | `code-simplification` | Behavior-preserving refactoring for clarity | 1 (13.5 KB) | recognized |
| 6 | `constraint-driven-development` | Written quality-bar contract (CONSTRAINTS.md); detects weakened checks | 1 (21.0 KB) | recognized |
| 7 | `context-engineering` | Agent context setup; rules files, session context curation | 1 (15.5 KB) | recognized |
| 8 | `debugging-and-error-recovery` | Systematic root-cause debugging and triage | 1 (10.9 KB) | recognized |
| 9 | `deprecation-and-migration` | Safe deprecation/migration; expand/contract patterns | 1 (12.6 KB) | recognized |
| 10 | `documentation-and-adrs` | Architecture decision records; decision documentation | 1 (10.9 KB) | recognized |
| 11 | `doubt-driven-development` | Fresh-context adversarial review of non-trivial decisions | 1 (16.6 KB) | recognized |
| 12 | `frontend-ui-engineering` | Accessible, performant, production-quality UIs; WCAG | 1 (11.7 KB) | recognized |
| 13 | `git-workflow-and-versioning` | Git workflow, atomic commits, PRs, releases, changelogs | 1 (14.1 KB) | recognized |
| 14 | `idea-refine` | Divergent/convergent refinement of vague ideas | 1 (9.3 KB) | recognized |
| 15 | `incremental-implementation` | Thin, verifiable implementation slices | 1 (9.6 KB) | recognized |
| 16 | `interview-me` | One-question-at-a-time requirements interview | 1 (15.1 KB) | recognized |
| 17 | `observability-and-instrumentation` | Logging, metrics, tracing, alerting | 1 (13.9 KB) | recognized |
| 18 | `performance-optimization` | Measurement-driven performance work; Core Web Vitals, N+1 | 1 (16.7 KB) | recognized |
| 19 | `planning-and-task-breakdown` | Ordered task decomposition with acceptance criteria | 1 (10.6 KB) | recognized |
| 20 | `security-and-hardening` | OWASP Top Ten, dependency auditing, privacy compliance | 1 (17.6 KB) | recognized |
| 21 | `shipping-and-launch` | Launch checklists, staged rollout, rollback plans | 1 (11.5 KB) | recognized |
| 22 | `source-driven-development` | Official-docs-verified implementation decisions | 1 (10.0 KB) | recognized |
| 23 | `spec-driven-development` | Specs/PRDs before coding; capability decomposition | 1 (13.1 KB) | recognized |
| 24 | `test-driven-development` | Red-green-refactor TDD loop | 1 (16.7 KB) | recognized |
| 25 | `using-agent-skills` | Meta-skill: skill discovery and invocation | 1 (10.4 KB) | recognized |

## 6. Task-category mapping (to AutoPilot's 6 ranking categories)

| AutoPilot category | Best-matched installed skills |
|---|---|
| coding | `api-and-interface-design`, `frontend-ui-engineering`, `incremental-implementation`, `test-driven-development`, `source-driven-development` |
| debugging | `debugging-and-error-recovery`, `browser-testing-with-devtools`, `doubt-driven-development` |
| reasoning | `idea-refine`, `interview-me`, `spec-driven-development`, `doubt-driven-development` |
| tool_use | `git-workflow-and-versioning`, `ci-cd-and-automation`, `observability-and-instrumentation` |
| long_context | `context-engineering`, `documentation-and-adrs`, `deprecation-and-migration` |
| lightweight | `planning-and-task-breakdown`, `code-simplification`, `using-agent-skills` |

**Model-requirement notes (INFERRED, metadata-based):**
- `browser-testing-with-devtools` needs tool calling + MCP support → prefer strong tool-use models.
- `frontend-ui-engineering`, `code-review-and-quality` benefit from larger context (reviewing whole diffs/pages).
- `planning-and-task-breakdown`, `idea-refine`, `using-agent-skills` are process skills → any competent free model can apply them.

## 7. Recommended combinations (using only installed skills)

| Scenario | Combination |
|---|---|
| New feature (end-to-end) | `interview-me` → `spec-driven-development` → `planning-and-task-breakdown` → `incremental-implementation` + `test-driven-development` → `code-review-and-quality` → `git-workflow-and-versioning` |
| Bug hunt | `debugging-and-error-recovery` → (if UI) `browser-testing-with-devtools` → `test-driven-development` (regression test) → `code-review-and-quality` |
| Quality bar setup | `constraint-driven-development` (writes CONSTRAINTS.md) → `ci-cd-and-automation` (enforces it) |
| Refactor/cleanup | `code-simplification` → `test-driven-development` → `deprecation-and-migration` (for removed APIs) |
| Release | `security-and-hardening` → `performance-optimization` → `shipping-and-launch` → `git-workflow-and-versioning` |
| Rescue messy state | `doubt-driven-development` → `planning-and-task-breakdown` → `incremental-implementation` |

## 8. Gaps and honest limitations

- **No provider-integration or OpenCode-plugin skill exists** in the installed set — AutoPilot's own domain is uncovered by existing skills. (VERIFIED)
- Full prose audit of all 25 SKILL.md bodies (~350 KB total) was **not** performed line-by-line; risk assessment is based on file listing + frontmatter + overview sections. (OBSERVED)
- This inventory reflects the global skills directory at audit time; skills added later will not appear until re-inventory. (VERIFIED)
