# Skill Manager (Phase 3)

> Status: **in progress**. Registry + metadata validation landed 2026-11-06.
> Discovery, matching, recommendation/activation, approvals, usage tracking and
> disable/rollback controls are still pending.

## 1. Principles

- **Metadata only.** AutoPilot never executes, imports or evaluates a skill's
  contents. `SKILL.md` is parsed as data.
- **Untrusted input.** Every record goes through the same validator whether it
  comes from the verified inventory or from disk discovery.
- **Recommendation is not activation.** The registry can rank and recommend
  skills; activating one is a separate, approval-gated action (not implemented).
- **No secrets.** Skill metadata never carries credentials; dependency notes are
  descriptive strings only.
- **Deterministic.** Listing is sorted by id; refresh is atomic.

## 2. Layout

```
src/skills/
├── types.ts      SkillMetadata, dependencies, query and result types
├── validate.ts   metadata validation + normalization
├── inventory.ts  verified 25-skill inventory (Phase 1.2 audit)
├── registry.ts   SkillRegistry and createVerifiedSkillRegistry()
└── index.ts      public exports
```

## 3. Metadata model

`SkillMetadata` carries:

- `id` — lowercase kebab-case, max 64 chars, unique;
- `name` — max 120 chars;
- `description` — max 600 chars, treated as untrusted prose;
- `categories` — subset of the ranking task categories (`coding`, `debugging`,
  `reasoning`, `tool-use`, `long-context`, `lightweight`); may be empty when the
  Phase 1.2 audit did not map the skill;
- `source` — `global` | `project` | `plugin` | `inventory`;
- `runtimeState` — `recognized` | `unavailable` | `unknown`;
- `dependencies` — typed metadata (`mcp-server`, `external-reference`, `binary`)
  with a name and optional note; never resolved or installed here;
- `entryFile` / `sizeBytes` — optional discovery facts;
- `discoveredAt` — ISO timestamp.

## 4. Validation

`validateSkillMetadata(input)` rejects:

| Code | Cause |
|---|---|
| `invalid-shape` | not an object, or invalid `sizeBytes` |
| `missing-id` / `invalid-id` | absent/blank id, uppercase, spaces, too long |
| `missing-name` / `invalid-name` | absent/blank or over 120 chars |
| `missing-description` / `description-too-long` | absent/blank or over 600 chars |
| `unknown-category` | categories not an array or a category outside the set |
| `invalid-dependency` | dependency not an object, unknown kind or missing name |
| `unknown-source` / `unknown-runtime-state` | values outside their unions |
| `duplicate-id` | registry-level duplicate |

Strings are trimmed, categories are de-duplicated and defaults are applied
(`source: 'inventory'`, `runtimeState: 'unknown'`, `categories: []`,
`dependencies: []`). No prose is interpreted.

## 5. Registry API

```ts
const registry = createVerifiedSkillRegistry(); // 25 seeded skills

registry.register(input);        // validate + reject duplicates
registry.replaceAll(inputs);     // atomic refresh; all-or-nothing
registry.get(id);                // metadata or undefined
registry.has(id);
registry.remove(id);
registry.list({ category, source, search });
registry.ids();                  // sorted
registry.size();
registry.errors();               // rejected operations
registry.clearErrors();
```

`replaceAll` is intentionally atomic: a discovery pass that produces one
malformed or duplicate record keeps the previous snapshot, so a partial scan can
never corrupt the registry.

## 6. Verified inventory

`VERIFIED_SKILLS_INVENTORY` mirrors `docs/SKILLS_INVENTORY.md`: 25 skills, all
metadata-only, all `recognized` at audit time. Documented dependencies are kept
as metadata:

- `browser-testing-with-devtools` → `mcp-server: chrome-devtools`;
- `code-simplification` → `external-reference` (attribution link only).

Category assignments mirror the inventory's best-match table; five skills
(`code-review-and-quality`, `constraint-driven-development`,
`performance-optimization`, `security-and-hardening`, `shipping-and-launch`)
were not mapped by the audit and therefore have `categories: []`.

## 7. Remaining work

- Disk discovery/refresh of `<root>/<id>/SKILL.md` (read-only; no execution).
- Intent-to-skill matching and dependency/model/tool compatibility checks.
- Recommendation separate from activation; approval for install/update/
  permission expansion/external execution.
- Activation/outcome/failure tracking and disable/rollback controls.
- Untrusted-instruction scanning of SKILL.md bodies (metadata validation exists;
  content scanning does not).
