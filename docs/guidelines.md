# OpenCode AutoPilot — Development Guidelines

This document is loaded by OpenCode as project instructions (`opencode.json` → `instructions`).
Keep it concise and consistent with `AGENTS.md`, `Build_checklist.md` and `docs/`.

## Working rules

1. **Work incrementally.** One logical change per step. Before modifying a file:
   - Inspect the existing project structure.
   - Explain the intended change.
   - Identify dependencies.
   - Avoid unnecessary files.

2. **After modifying a file:**
   - Run relevant tests.
   - Check TypeScript errors (`npm run typecheck`).
   - Report results.

3. **Do not proceed to another development phase until the current phase passes verification.**

## Verification workflow

The full gate is `npm run verify`:

```
npm run verify
# = typecheck + lint + build + docs:check + tests
```

- `docs:check` enforces test/suite count agreement across status docs
  (`README.md`, `Build_checklist.md`, `docs/RELEASE.md`, release notes, audits).
  When a test is added or removed, update every status doc accordingly.
- Historical release notes keep the count recorded at their release time; only
  current-status docs must track the live test tree.

## Code style

- TypeScript strict mode; ESM (`"type": "module"`), `.js` import specifiers.
- Lint: `eslint src/**/*.ts` (must be clean).
- Tests: vitest, colocated under `tests/*.test.ts`; keep them deterministic and
  offline (no network calls by default).

## Documentation discipline

- Use evidence labels: **VERIFIED / OBSERVED / INFERRED / UNKNOWN / BLOCKED**.
- Do not turn assumptions into facts.
- Do not mark a checklist item complete without a reproducible check or evidence
  reference (`Build_checklist.md` §0.3).

## Model policy (short form)

- FREE models only — never automatically select paid models.
- Never assume unknown pricing is free.
- The `openrouter/free` dynamic router is an optional fallback and must be
  evaluated separately.
