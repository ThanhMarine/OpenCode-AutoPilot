import { describe, it, expect } from 'vitest';
import {
  createVerifiedSkillRegistry,
  INVENTORY_DISCOVERED_AT,
  MAX_SKILL_DESCRIPTION_LENGTH,
  SkillRegistry,
  validateSkillMetadata,
  VERIFIED_SKILL_COUNT,
  VERIFIED_SKILLS_INVENTORY
} from '../src/skills/index.js';
import type { SkillMetadata } from '../src/skills/index.js';

function customSkill(overrides: Partial<Record<keyof SkillMetadata, unknown>> = {}): Record<string, unknown> {
  return {
    id: 'custom-skill',
    name: 'Custom Skill',
    description: 'A test skill.',
    categories: ['coding'],
    source: 'project',
    runtimeState: 'recognized',
    dependencies: [],
    discoveredAt: '2026-11-06T00:00:00.000Z',
    ...overrides
  };
}

describe('verified skills inventory', () => {
  it('contains the 25 skills captured in the Phase 1.2 audit', () => {
    expect(VERIFIED_SKILLS_INVENTORY).toHaveLength(VERIFIED_SKILL_COUNT);
    expect(VERIFIED_SKILL_COUNT).toBe(25);
  });

  it('has unique kebab-case ids', () => {
    const ids = VERIFIED_SKILLS_INVENTORY.map(skill => skill.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect(id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    }
  });

  it('passes the same validation applied to untrusted discovery input', () => {
    for (const skill of VERIFIED_SKILLS_INVENTORY) {
      const result = validateSkillMetadata(skill);
      expect(result.ok, skill.id).toBe(true);
    }
  });

  it('records the audit date as the discovery timestamp', () => {
    for (const skill of VERIFIED_SKILLS_INVENTORY) {
      expect(skill.discoveredAt).toBe(INVENTORY_DISCOVERED_AT);
      expect(skill.source).toBe('inventory');
      expect(skill.runtimeState).toBe('recognized');
    }
  });

  it('keeps the documented category mapping', () => {
    const byId = new Map(VERIFIED_SKILLS_INVENTORY.map(skill => [skill.id, skill]));
    expect(byId.get('api-and-interface-design')?.categories).toEqual(['coding']);
    expect(byId.get('doubt-driven-development')?.categories).toEqual(['debugging', 'reasoning']);
    expect(byId.get('context-engineering')?.categories).toEqual(['long-context']);
    expect(byId.get('code-review-and-quality')?.categories).toEqual([]);
  });

  it('keeps documented external dependencies as metadata only', () => {
    const browser = VERIFIED_SKILLS_INVENTORY.find(
      skill => skill.id === 'browser-testing-with-devtools'
    );
    const simplification = VERIFIED_SKILLS_INVENTORY.find(
      skill => skill.id === 'code-simplification'
    );

    expect(browser?.dependencies).toEqual([
      expect.objectContaining({ kind: 'mcp-server', name: 'chrome-devtools' })
    ]);
    expect(simplification?.dependencies).toEqual([
      expect.objectContaining({ kind: 'external-reference' })
    ]);
  });
});

describe('SkillRegistry', () => {
  it('seeds a registry from the verified inventory', () => {
    const registry = createVerifiedSkillRegistry();

    expect(registry.size()).toBe(VERIFIED_SKILL_COUNT);
    expect(registry.errors()).toEqual([]);
    expect(registry.ids()).toEqual([...registry.ids()].sort());
    expect(registry.has('test-driven-development')).toBe(true);
  });

  it('lists skills deterministically by id', () => {
    const registry = createVerifiedSkillRegistry();
    const listed = registry.list().map(skill => skill.id);

    expect(listed).toEqual([...listed].sort());
    expect(listed).toHaveLength(VERIFIED_SKILL_COUNT);
  });

  it('filters by category, source and search text', () => {
    const registry = createVerifiedSkillRegistry();

    expect(registry.list({ category: 'coding' }).map(skill => skill.id)).toEqual([
      'api-and-interface-design',
      'frontend-ui-engineering',
      'incremental-implementation',
      'source-driven-development',
      'test-driven-development'
    ]);
    expect(registry.list({ category: 'tool-use' })).toHaveLength(3);
    expect(registry.list({ source: 'inventory' })).toHaveLength(VERIFIED_SKILL_COUNT);
    expect(registry.list({ source: 'project' })).toEqual([]);
    expect(registry.list({ search: 'BROWSER' }).map(skill => skill.id)).toEqual([
      'browser-testing-with-devtools'
    ]);
  });

  it('gets and removes skills by id', () => {
    const registry = createVerifiedSkillRegistry();

    expect(registry.get('idea-refine')?.categories).toEqual(['reasoning']);
    expect(registry.get('missing-skill')).toBeUndefined();
    expect(registry.remove('idea-refine')).toBe(true);
    expect(registry.remove('idea-refine')).toBe(false);
    expect(registry.size()).toBe(VERIFIED_SKILL_COUNT - 1);
  });

  it('registers a normalised custom skill', () => {
    const registry = new SkillRegistry();
    const result = registry.register(
      customSkill({
        id: '  custom-skill  ',
        name: '  Custom Skill  ',
        description: '  A test skill.  ',
        categories: ['coding', 'coding', 'debugging'],
        dependencies: [{ kind: 'binary', name: 'rg', note: 'optional' }],
        entryFile: 'C:/skills/custom-skill/SKILL.md',
        sizeBytes: 1234
      })
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.skill.id).toBe('custom-skill');
    expect(result.skill.name).toBe('Custom Skill');
    expect(result.skill.description).toBe('A test skill.');
    expect(result.skill.categories).toEqual(['coding', 'debugging']);
    expect(result.skill.dependencies).toEqual([
      { kind: 'binary', name: 'rg', note: 'optional' }
    ]);
    expect(registry.size()).toBe(1);
  });

  it('rejects duplicate ids without overwriting the original', () => {
    const registry = new SkillRegistry([customSkill()]);
    const result = registry.register(customSkill({ description: 'replacement' }));

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('duplicate-id');
    expect(registry.get('custom-skill')?.description).toBe('A test skill.');
    expect(registry.errors()).toHaveLength(1);

    registry.clearErrors();
    expect(registry.errors()).toEqual([]);
  });

  it.each([
    ['null', null, 'invalid-shape'],
    ['array', [], 'invalid-shape'],
    ['missing id', customSkill({ id: undefined }), 'missing-id'],
    ['blank id', customSkill({ id: '   ' }), 'missing-id'],
    ['uppercase id', customSkill({ id: 'Custom-Skill' }), 'invalid-id'],
    ['space in id', customSkill({ id: 'custom skill' }), 'invalid-id'],
    ['overlong id', customSkill({ id: `a${'b'.repeat(64)}` }), 'invalid-id'],
    ['missing name', customSkill({ name: undefined }), 'missing-name'],
    ['overlong name', customSkill({ name: 'x'.repeat(121) }), 'invalid-name'],
    ['missing description', customSkill({ description: '  ' }), 'missing-description'],
    [
      'secret in name',
      customSkill({ name: 'token: abcdefgh1234' }),
      'secret-detected'
    ],
    [
      'secret in description',
      customSkill({ description: 'Use sk-abcdefgh1234 to authenticate' }),
      'secret-detected'
    ],
    [
      'overlong description',
      customSkill({ description: 'x'.repeat(MAX_SKILL_DESCRIPTION_LENGTH + 1) }),
      'description-too-long'
    ],
    ['categories not array', customSkill({ categories: 'coding' }), 'unknown-category'],
    ['unknown category', customSkill({ categories: ['coding', 'nope'] }), 'unknown-category'],
    ['dependencies not array', customSkill({ dependencies: {} }), 'invalid-dependency'],
    [
      'unknown dependency kind',
      customSkill({ dependencies: [{ kind: 'script', name: 'x' }] }),
      'invalid-dependency'
    ],
    ['unknown source', customSkill({ source: 'remote' }), 'unknown-source'],
    ['unknown runtime state', customSkill({ runtimeState: 'broken' }), 'unknown-runtime-state'],
    ['negative size', customSkill({ sizeBytes: -1 }), 'invalid-shape']
  ])('rejects malformed metadata: %s', (_label, input, code) => {
    const registry = new SkillRegistry();
    const result = registry.register(input);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe(code);
    expect(registry.size()).toBe(0);
  });

  it('replaces the whole snapshot on a valid refresh', () => {
    const registry = new SkillRegistry([
      customSkill({ id: 'keep' }),
      customSkill({ id: 'remove-me' })
    ]);

    const result = registry.replaceAll([
      customSkill({ id: 'keep', description: 'updated' }),
      customSkill({ id: 'added' })
    ]);

    expect(result).toEqual({ ok: true, added: 1, updated: 1, rejected: [] });
    expect(registry.ids()).toEqual(['added', 'keep']);
    expect(registry.get('keep')?.description).toBe('updated');
    expect(registry.has('remove-me')).toBe(false);
  });

  it('keeps the previous snapshot when a refresh batch is invalid', () => {
    const registry = new SkillRegistry([customSkill({ id: 'keep' })]);

    const result = registry.replaceAll([
      customSkill({ id: 'keep', description: 'would update' }),
      customSkill({ id: 'bad id' })
    ]);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.rejected).toHaveLength(1);
    expect(result.rejected[0]?.code).toBe('invalid-id');
    expect(registry.ids()).toEqual(['keep']);
    expect(registry.get('keep')?.description).toBe('A test skill.');
    expect(registry.errors()).toHaveLength(1);
  });

  it('rejects duplicate ids inside a refresh batch atomically', () => {
    const registry = new SkillRegistry([customSkill({ id: 'keep' })]);

    const result = registry.replaceAll([
      customSkill({ id: 'dupe' }),
      customSkill({ id: 'dupe', description: 'second copy' })
    ]);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.rejected[0]?.code).toBe('duplicate-id');
    expect(registry.ids()).toEqual(['keep']);
  });
});
