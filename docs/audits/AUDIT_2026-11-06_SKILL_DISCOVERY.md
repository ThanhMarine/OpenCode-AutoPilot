# Audit - Read-only Skill Discovery Against the Real Skills Root

> **Date:** 2026-11-06
> **Scope:** local, read-only scan of the installed global skills directory.
> **Authorization:** none required (no provider calls, no network, no installs).
> **Environment:** OpenCode 1.19.5, Node v24.15.0, Windows 11 Pro.

---

## 1. Method

The built `dist/skills/index.js` was imported by a one-off Node script and
`discoverSkills()` was pointed at the real global root from the Phase 1.2 audit:

```js
const result = discoverSkills({
  roots: [{ path: 'C:/Users/Thanh Marine/.config/opencode/skills', source: 'global' }]
});
```

`discoverSkills()` only:

- enumerates immediate child directories (symlinks skipped);
- opens `<id>/SKILL.md` and nothing else;
- caps the entry file at 256 KiB;
- parses `name` and `description` from the frontmatter as data;
- validates the resulting metadata with the registry validator.

No skill was installed, updated, deleted, renamed, imported or executed.

## 2. Result

```json
{
  "skills": 25,
  "errors": [],
  "rootReports": [
    {
      "path": "C:\\Users\\Thanh Marine\\.config\\opencode\\skills",
      "source": "global",
      "exists": true,
      "skills": 25
    }
  ],
  "sources": ["global"],
  "categories": [
    "code-review-and-quality",
    "constraint-driven-development",
    "performance-optimization",
    "security-and-hardening",
    "shipping-and-launch"
  ]
}
```

| Claim | Result | Evidence |
|---|---|---|
| All 25 audited skills are discovered | **VERIFIED** | `skills: 25` |
| Discovery is clean on the real tree | **VERIFIED** | `errors: []` |
| Records come from disk, not the inventory | **VERIFIED** | `source: "global"`, real `sizeBytes` |
| Unknown ids get no category | **VERIFIED** | the five skills not mapped by the Phase 1.2 audit have `categories: []` |
| Known ids reuse verified categories | **VERIFIED** | regression test in `tests/skills-discovery.test.ts` |
| No skill content is executed | **VERIFIED by construction** | only `SKILL.md` is read; scripts in a skill dir are ignored (test) |

## 3. Notes and limitations

- `runtimeState` is `unknown` for discovered records: discovery cannot confirm
  host recognition, so it does not claim `recognized`.
- The first run exposed an over-strict 600-char description cap
  (`constraint-driven-development` has an 880-char description). The cap was
  raised to 2000 chars, then the scan returned 25/25 with no errors.
- Freshness is per-call: no watcher or cache is implemented yet.
