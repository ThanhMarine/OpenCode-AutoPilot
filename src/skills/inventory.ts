/**
 * Verified Skills inventory captured read-only on 2026-11-01 (Phase 1.2).
 *
 * Source: `docs/SKILLS_INVENTORY.md` and `docs/SKILLS_DIRECTORY_MAP.md`.
 * The records below are metadata only; no SKILL.md body is copied or executed.
 * Category assignments mirror the inventory's "best-matched" table, so some
 * skills intentionally have no category (the audit did not map them).
 */

import type { SkillMetadata } from './types.js';

export const INVENTORY_DISCOVERED_AT = '2026-11-01T00:00:00.000Z';
export const VERIFIED_SKILL_COUNT = 25;

export const VERIFIED_SKILLS_INVENTORY: readonly SkillMetadata[] = [
  {
    id: 'api-and-interface-design',
    name: 'api-and-interface-design',
    description:
      'Stable API/interface design; REST or GraphQL endpoints, type contracts and module boundaries.',
    categories: ['coding'],
    source: 'inventory',
    runtimeState: 'recognized',
    dependencies: [],
    discoveredAt: INVENTORY_DISCOVERED_AT
  },
  {
    id: 'browser-testing-with-devtools',
    name: 'browser-testing-with-devtools',
    description:
      'Real-browser testing via Chrome DevTools MCP; DOM, console, network and performance.',
    categories: ['debugging'],
    source: 'inventory',
    runtimeState: 'recognized',
    dependencies: [
      {
        kind: 'mcp-server',
        name: 'chrome-devtools',
        note: 'Unavailable at runtime when the MCP server is not configured; harmless.'
      }
    ],
    discoveredAt: INVENTORY_DISCOVERED_AT
  },
  {
    id: 'ci-cd-and-automation',
    name: 'ci-cd-and-automation',
    description:
      'CI/CD pipeline setup; quality gates, test runners and deployment strategies.',
    categories: ['tool-use'],
    source: 'inventory',
    runtimeState: 'recognized',
    dependencies: [],
    discoveredAt: INVENTORY_DISCOVERED_AT
  },
  {
    id: 'code-review-and-quality',
    name: 'code-review-and-quality',
    description:
      'Multi-axis code review; correctness, readability, architecture, security and performance.',
    categories: [],
    source: 'inventory',
    runtimeState: 'recognized',
    dependencies: [],
    discoveredAt: INVENTORY_DISCOVERED_AT
  },
  {
    id: 'code-simplification',
    name: 'code-simplification',
    description: 'Behavior-preserving refactoring for clarity.',
    categories: ['lightweight'],
    source: 'inventory',
    runtimeState: 'recognized',
    dependencies: [
      {
        kind: 'external-reference',
        name: 'attribution link',
        note: 'Documentation link only; no code is fetched or executed.'
      }
    ],
    discoveredAt: INVENTORY_DISCOVERED_AT
  },
  {
    id: 'constraint-driven-development',
    name: 'constraint-driven-development',
    description:
      'Written quality-bar contract (CONSTRAINTS.md); detects weakened checks.',
    categories: [],
    source: 'inventory',
    runtimeState: 'recognized',
    dependencies: [],
    discoveredAt: INVENTORY_DISCOVERED_AT
  },
  {
    id: 'context-engineering',
    name: 'context-engineering',
    description: 'Agent context setup; rules files and session context curation.',
    categories: ['long-context'],
    source: 'inventory',
    runtimeState: 'recognized',
    dependencies: [],
    discoveredAt: INVENTORY_DISCOVERED_AT
  },
  {
    id: 'debugging-and-error-recovery',
    name: 'debugging-and-error-recovery',
    description: 'Systematic root-cause debugging and triage.',
    categories: ['debugging'],
    source: 'inventory',
    runtimeState: 'recognized',
    dependencies: [],
    discoveredAt: INVENTORY_DISCOVERED_AT
  },
  {
    id: 'deprecation-and-migration',
    name: 'deprecation-and-migration',
    description: 'Safe deprecation and migration; expand/contract patterns.',
    categories: ['long-context'],
    source: 'inventory',
    runtimeState: 'recognized',
    dependencies: [],
    discoveredAt: INVENTORY_DISCOVERED_AT
  },
  {
    id: 'documentation-and-adrs',
    name: 'documentation-and-adrs',
    description: 'Architecture decision records and decision documentation.',
    categories: ['long-context'],
    source: 'inventory',
    runtimeState: 'recognized',
    dependencies: [],
    discoveredAt: INVENTORY_DISCOVERED_AT
  },
  {
    id: 'doubt-driven-development',
    name: 'doubt-driven-development',
    description: 'Fresh-context adversarial review of non-trivial decisions.',
    categories: ['debugging', 'reasoning'],
    source: 'inventory',
    runtimeState: 'recognized',
    dependencies: [],
    discoveredAt: INVENTORY_DISCOVERED_AT
  },
  {
    id: 'frontend-ui-engineering',
    name: 'frontend-ui-engineering',
    description: 'Accessible, performant, production-quality UIs; WCAG.',
    categories: ['coding'],
    source: 'inventory',
    runtimeState: 'recognized',
    dependencies: [],
    discoveredAt: INVENTORY_DISCOVERED_AT
  },
  {
    id: 'git-workflow-and-versioning',
    name: 'git-workflow-and-versioning',
    description: 'Git workflow, atomic commits, PRs, releases and changelogs.',
    categories: ['tool-use'],
    source: 'inventory',
    runtimeState: 'recognized',
    dependencies: [],
    discoveredAt: INVENTORY_DISCOVERED_AT
  },
  {
    id: 'idea-refine',
    name: 'idea-refine',
    description: 'Divergent and convergent refinement of vague ideas.',
    categories: ['reasoning'],
    source: 'inventory',
    runtimeState: 'recognized',
    dependencies: [],
    discoveredAt: INVENTORY_DISCOVERED_AT
  },
  {
    id: 'incremental-implementation',
    name: 'incremental-implementation',
    description: 'Thin, verifiable implementation slices.',
    categories: ['coding'],
    source: 'inventory',
    runtimeState: 'recognized',
    dependencies: [],
    discoveredAt: INVENTORY_DISCOVERED_AT
  },
  {
    id: 'interview-me',
    name: 'interview-me',
    description: 'One-question-at-a-time requirements interview.',
    categories: ['reasoning'],
    source: 'inventory',
    runtimeState: 'recognized',
    dependencies: [],
    discoveredAt: INVENTORY_DISCOVERED_AT
  },
  {
    id: 'observability-and-instrumentation',
    name: 'observability-and-instrumentation',
    description: 'Logging, metrics, tracing and alerting.',
    categories: ['tool-use'],
    source: 'inventory',
    runtimeState: 'recognized',
    dependencies: [],
    discoveredAt: INVENTORY_DISCOVERED_AT
  },
  {
    id: 'performance-optimization',
    name: 'performance-optimization',
    description: 'Measurement-driven performance work; Core Web Vitals and N+1 queries.',
    categories: [],
    source: 'inventory',
    runtimeState: 'recognized',
    dependencies: [],
    discoveredAt: INVENTORY_DISCOVERED_AT
  },
  {
    id: 'planning-and-task-breakdown',
    name: 'planning-and-task-breakdown',
    description: 'Ordered task decomposition with acceptance criteria.',
    categories: ['lightweight'],
    source: 'inventory',
    runtimeState: 'recognized',
    dependencies: [],
    discoveredAt: INVENTORY_DISCOVERED_AT
  },
  {
    id: 'security-and-hardening',
    name: 'security-and-hardening',
    description: 'OWASP Top Ten, dependency auditing and privacy compliance.',
    categories: [],
    source: 'inventory',
    runtimeState: 'recognized',
    dependencies: [],
    discoveredAt: INVENTORY_DISCOVERED_AT
  },
  {
    id: 'shipping-and-launch',
    name: 'shipping-and-launch',
    description: 'Launch checklists, staged rollout and rollback plans.',
    categories: [],
    source: 'inventory',
    runtimeState: 'recognized',
    dependencies: [],
    discoveredAt: INVENTORY_DISCOVERED_AT
  },
  {
    id: 'source-driven-development',
    name: 'source-driven-development',
    description: 'Official-docs-verified implementation decisions.',
    categories: ['coding'],
    source: 'inventory',
    runtimeState: 'recognized',
    dependencies: [],
    discoveredAt: INVENTORY_DISCOVERED_AT
  },
  {
    id: 'spec-driven-development',
    name: 'spec-driven-development',
    description: 'Specs and PRDs before coding; capability decomposition.',
    categories: ['reasoning'],
    source: 'inventory',
    runtimeState: 'recognized',
    dependencies: [],
    discoveredAt: INVENTORY_DISCOVERED_AT
  },
  {
    id: 'test-driven-development',
    name: 'test-driven-development',
    description: 'Red-green-refactor TDD loop.',
    categories: ['coding'],
    source: 'inventory',
    runtimeState: 'recognized',
    dependencies: [],
    discoveredAt: INVENTORY_DISCOVERED_AT
  },
  {
    id: 'using-agent-skills',
    name: 'using-agent-skills',
    description: 'Meta-skill: skill discovery and invocation.',
    categories: ['lightweight'],
    source: 'inventory',
    runtimeState: 'recognized',
    dependencies: [],
    discoveredAt: INVENTORY_DISCOVERED_AT
  }
];
