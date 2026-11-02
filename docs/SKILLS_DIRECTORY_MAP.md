# Skills Directory Map — OpenCode AutoPilot

> **Phase 1.2 audit (read-only).** Date: 2026-11-01. OpenCode **1.19.5**.

## 1. Locations inspected

| # | Path | Type | Exists | Contents |
|---|---|---|---|---|
| 1 | `C:\Users\Thanh Marine\.config\opencode\skills\` | **Global skills root** | ✅ | 25 skill dirs, each with exactly 1 `SKILL.md` |
| 2 | `C:\Users\Thanh Marine\.config\opencode\opencode.jsonc` | Global config | ✅ | No `skill`/`plugin` path entries |
| 3 | `H:\OpenCode-AutoPilot\.opencode\skills\` | Project skills root | ❌ | Not present |
| 4 | `H:\OpenCode-AutoPilot\skills\` | Project skills (alternate) | ❌ | Not present |
| 5 | `C:\Users\Thanh Marine\.opencode\` | User data dir | ✅ | `bin/`, `node_modules/` only — **no skills** |
| 6 | Plugin-provided skills | via `opencode.jsonc` plugins | ❌ | No plugins configured |

## 2. Directory structure observed

```
C:\Users\Thanh Marine\.config\opencode\
├── opencode.jsonc          (config — no skill/plugin entries)
├── service.json
├── package.json / package-lock.json / node_modules   (config-dir package workspace)
└── skills\                 ← GLOBAL SKILLS ROOT (only active location)
    ├── api-and-interface-design\SKILL.md
    ├── browser-testing-with-devtools\SKILL.md
    ├── ci-cd-and-automation\SKILL.md
    ├── code-review-and-quality\SKILL.md
    ├── code-simplification\SKILL.md
    ├── constraint-driven-development\SKILL.md
    ├── context-engineering\SKILL.md
    ├── debugging-and-error-recovery\SKILL.md
    ├── deprecation-and-migration\SKILL.md
    ├── documentation-and-adrs\SKILL.md
    ├── doubt-driven-development\SKILL.md
    ├── frontend-ui-engineering\SKILL.md
    ├── git-workflow-and-versioning\SKILL.md
    ├── idea-refine\SKILL.md
    ├── incremental-implementation\SKILL.md
    ├── interview-me\SKILL.md
    ├── observability-and-instrumentation\SKILL.md
    ├── performance-optimization\SKILL.md
    ├── planning-and-task-breakdown\SKILL.md
    ├── security-and-hardening\SKILL.md
    ├── shipping-and-launch\SKILL.md
    ├── source-driven-development\SKILL.md
    ├── spec-driven-development\SKILL.md
    ├── test-driven-development\SKILL.md
    └── using-agent-skills\SKILL.md
```

## 3. Key findings

1. **Single source of truth:** all skills live in one global directory; no project-level or plugin-provided skills exist. No ID collisions or path conflicts possible today. (VERIFIED)
2. **Metadata-only skills:** total 25 files across the entire skills tree. Zero scripts, zero supporting resources, zero executables. (VERIFIED)
3. **Uniform structure:** every skill follows `<skill-id>/SKILL.md` with YAML frontmatter (`name`, `description`). (VERIFIED)
4. **Runtime recognition:** all 25 IDs are present in the live OpenCode 1.19.5 session skill list. (VERIFIED)
5. **No configured skill-path extensions:** `opencode.jsonc` declares no additional discovery paths and no plugins. (VERIFIED)

## 4. Discovery implications for AutoPilot (Phase 3 Skill Manager)

- Skills discovery = enumerate directories under the global root (+ optional project root when created) and parse `SKILL.md` frontmatter. No script execution is ever required — matching Phase 3's "discover without executing" requirement.
- Because all current skills are metadata-only, the Phase 3 security surface for *installed* skills is low; the real Phase 3 risk control should target **future** skills containing scripts, which currently do not exist.
- A project-level skills directory does not exist; if AutoPilot later recommends installing a skill, the project root `.opencode/skills/` would be the natural scoped location (unconfirmed against docs → **UNKNOWN**, verify before Phase 3 implementation).

## 5. Changes made during audit

**None.** Read-only listing and file reads. No skill installed, updated, deleted, renamed or executed. (VERIFIED)
