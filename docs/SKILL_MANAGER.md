# Skill Manager (Phase 3)

> Status: **core complete** (2026-11-06). Registry + metadata validation, read-only disk
> discovery/refresh, intent matching, dependency/model compatibility checks,
> recommendation/activation separation + approval gate, activation/usage/outcome/failure
> tracking, disable + state rollback, untrusted-content scanning (pattern + semantic),
> usage persistence, cache/freshness all landed 2026-11-06. Enhancements closed.

## 1. Principles

- **Metadata only.** AutoPilot never executes, imports or evaluates a skill's
  contents. `SKILL.md` is parsed as data.
- **Untrusted input.** Every record goes through the same validator whether it
  comes from the verified inventory or from disk discovery.
- **Recommendation is not activation.** The registry can rank and recommend
  skills; activating one is a separate, approval-gated action implemented in `src/skills/activation.ts` (`requestActivation` → `decide` → `activate`, fail-closed for pending/rejected).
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
├── discovery.ts  read-only SKILL.md scan + atomic refresh
├── matcher.ts    intent-to-skill recommendation (no activation)
├── compatibility.ts  dependency/model/tool checks
├── activation.ts recommendation/activation split + approval gate
├── usage.ts      activation/usage/outcome/failure history
├── redact.ts     credential-shaped text detection/redaction
├── scanner.ts    advisory untrusted-content scanner
├── catalog.ts    cache + freshness (SkillCatalog)
├── usage-store.ts atomic/versioned usage persistence (SkillUsageStore)
├── semantic.ts    semantic (non-pattern) content analysis
└── index.ts      public exports
```

## 3. Metadata model

`SkillMetadata` carries:

- `id` — lowercase kebab-case, max 64 chars, unique;
- `name` — max 120 chars;
- `description` — max 2000 chars, treated as untrusted prose;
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
| `missing-description` / `description-too-long` | absent/blank or over 2000 chars |
| `secret-detected` | the name or description contains a credential-shaped value |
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

## 6. Discovery and refresh

`discoverSkills({ roots, categoryHints?, maxEntryBytes?, now? })` scans each
root's immediate child directories:

- only `<root>/<id>/SKILL.md` is opened; symlinks and non-directories are
  skipped, and the entry file is capped at **256 KiB**;
- the frontmatter parser reads only `name` and `description` (simple scalars,
  quotes, `|` and `>` blocks); YAML anchors/tags/nesting are ignored, and no
  value is evaluated;
- records are built with `source` from the root, `runtimeState: 'unknown'`
  (discovery cannot confirm host recognition), the real `entryFile` and
  `sizeBytes`, and category hints from the verified inventory by id;
- every record goes through `validateSkillMetadata`; invalid entries are
  reported in `errors` and do not appear in `skills`;
- results are sorted by id and roots are reported individually.

`discoverAndRefresh(registry, options)` combines discovery with the registry's
atomic `replaceAll`: valid skills replace the snapshot, missing skills disappear,
and a duplicate id or any rejected record keeps the previous snapshot.

Verified read-only against the real global skills root on 2026-11-06: **25
skills, 0 errors**, no scripts executed (`docs/audits/AUDIT_2026-11-06_SKILL_DISCOVERY.md`).

## 7. Verified inventory

`VERIFIED_SKILLS_INVENTORY` mirrors `docs/SKILLS_INVENTORY.md`: 25 skills, all
metadata-only, all `recognized` at audit time. Documented dependencies are kept
as metadata:

- `browser-testing-with-devtools` → `mcp-server: chrome-devtools`;
- `code-simplification` → `external-reference` (attribution link only).

Category assignments mirror the inventory's best-match table; five skills
(`code-review-and-quality`, `constraint-driven-development`,
`performance-optimization`, `security-and-hardening`, `shipping-and-launch`)
were not mapped by the audit and therefore have `categories: []`.

## 8. Intent matching

`matchSkills(registry, { intent, category?, limit?, minScore? })` (alias
`recommendSkills`) ranks registered skills for a task description:

- intent text is lowercased, split on non-alphanumerics, stopwords removed,
  light stemming applied (`tests → test`, `debugging → debug`,
  `planning → plan`) and terms are de-duplicated;
- an id match scores 3, a name match 2 and a description match 1; description
  prose does not double-count a term already found in the id/name;
- a matching `category` adds 6;
- a capped focus bonus prefers a skill that matches a larger fraction of its own
  vocabulary, so a focused skill outranks a broad one with the same term;
- results sort by score, then by id, and are capped by `limit` (default 5) and
  filtered by `minScore` (default 1).

It is **recommendation only**: the function reads the registry and returns
matches with their `reasons`; it never activates a skill, changes goal state or
installs anything. Empty intent without a category returns `[]`.

## 9. Dependency and capability compatibility

`checkSkillCompatibility(skill, context)` evaluates each requirement as
`satisfied`, `missing` or `unknown`:

- `mcp-server` dependencies are checked against `availableMcpServers`
  (case-insensitive); a skill with an MCP dependency also requires model tool
  calling when `context.model` is supplied (`supportsTools`);
- `binary` dependencies are checked against `availableBinaries`;
- `external-reference` dependencies are metadata only and always satisfied —
  the reference is never fetched or executed;
- omitting an availability list yields `unknown`, never a false `satisfied`.

A skill is `incompatible` if any check is `missing`, `unknown` if any check is
`unknown`, otherwise `compatible`. `assessMatches()` annotates recommendations
without reordering them; `filterCompatibleMatches()` drops only provably
incompatible skills, keeping unknown ones visible.

## 10. Recommendation vs activation and approvals

`SkillActivationManager` keeps recommendations and activation as separate
records/states:

```
recommended -> pending-approval -> approved -> active -> disabled
                    \-> rejected
```

- `recommend()` creates a `recommended` record and never activates;
- `requestActivation()` is the explicit transition (optionally from a
  recommendation id), and rejects incompatible or unavailable skills;
- `install`, `update`, `permission-expansion` and `external-execution` always
  land in `pending-approval`;
- `decide()` accepts `approved`/`rejected` only for a pending record;
- `activate()` only accepts an approved record — a raw recommendation and a
  pending/rejected record are refused with distinct error codes;
- `disable()` deactivates an active record;
- `rollback()` restores a disabled record to `active` and sets `rolledBackAt`.

**Rollback scope:** AutoPilot never installs skill content, so rollback is a
state rollback (undo a disable), not a file/content version restore. The next
slice adds content scanning, not installation.

`evaluateSkillActivation()` is the pure gate behind these rules and fails closed:
high-impact actions without an explicit `approved` decision are never allowed.
The manager stores state in memory only; it does not install, download, execute
or modify skills, and no network access occurs.

## 11. Usage tracking

`SkillUsageTracker` records history without changing skill or activation state:

- `recordActivation({ skillId, activationId?, taskId?, sessionId?, note? })`;
- `recordUsage({ ...base, durationMs? })`;
- `recordOutcome({ ...base, outcome: 'success' | 'partial' | 'failure' })`;
- `recordFailure({ ...base, errorCode })` records an outcome-bearing failure.

Events keep their insertion order and are returned as copies. `summary(skillId)`
aggregates activations, usages, outcome counts, success rate (`null` when no
outcome exists), duration totals/average and the latest outcome/error code;
`summaries()` lists only skills with events, sorted by id.
`rankByReliability(limit?)` orders skills that actually have outcomes by success
rate, then sample size, then id — skills without outcomes are excluded rather
than assumed reliable.

Free-form notes are capped at 500 chars and credential-shaped fragments
(`sk-…`, `Bearer …`, `token: …`, `api_key=…`) are redacted before storage.
The tracker is in-memory only and never installs, executes or contacts a
provider.

## 12. Untrusted content scanning

`scanSkillContent(content, options?)` and `scanSkillFile(path, options?)` are
**advisory** scanners for `SKILL.md` bodies:

- they only read text and match fixed patterns — nothing is executed, imported,
  evaluated or followed;
- they report `instruction-override`, `approval-bypass`,
  `permission-escalation`, `code-execution`, `secret-exposure` and
  `data-exfiltration` findings with a 1-based line and a redacted excerpt;
- findings inside an explicit prohibition or quoted example are lowered one
  severity level and tagged `context: 'prohibited' | 'example'`;
- risk is the highest finding severity (`none`/`low`/`medium`/`high`);
- file reads are capped (default 256 KiB) and never execute the file.

Real-root result (2026-11-06): 25 skills discovered, 0 errors, 21 with no
findings, 1 low, 3 medium, 0 high; all four flagged matches were defensive
prohibitions or quoted examples (`docs/audits/AUDIT_2026-11-06_SKILL_CONTENT_SCAN.md`).

Credential isolation is enforced in two places: metadata validation rejects
credential-shaped names/descriptions (`secret-detected`), and usage notes plus
scan excerpts redact credential-shaped fragments before storage or display.
Skills never receive provider credentials.

## 13. Remaining work

- The three enhancement items (watcher/cache freshness, usage persistence, semantic
  content analysis) are now implemented: `src/skills/catalog.ts` (SkillCatalog),
  `src/skills/usage-store.ts` (SkillUsageStore) and `src/skills/semantic.ts`.
- The content scanner remains advisory: it is not a sandbox, and paraphrased
  attacks can still evade it. Pattern + semantic heuristics reduce but do not
  eliminate that risk.
- Phase 1 caveats: mid-flight interruption is PARTIAL; quota-exhaustion detection
  logic is unit-tested but real end-to-end quota-exhausted payload capture is an
  accepted **UNKNOWN** limitation (`docs/audits/AUDIT_2026-12-29_QUOTA_CAPTURE.md`);
  real structured `session.error` payload is VERIFIED (OpenRouter `APIError` 401
  → checkpoint → SDK fork to metadata-verified free model, `docs/audits/AUDIT_2026-12-29_REAL_PROVIDER_FALLBACK.md`).
