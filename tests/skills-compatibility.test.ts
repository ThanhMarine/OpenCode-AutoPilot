import { describe, it, expect } from 'vitest';
import {
  assessMatches,
  checkSkillCompatibility,
  createVerifiedSkillRegistry,
  filterCompatibleMatches,
  matchSkills
} from '../src/skills/index.js';
import type { SkillMetadata } from '../src/skills/index.js';

function skill(overrides: Partial<SkillMetadata> = {}): SkillMetadata {
  return {
    id: 'custom-skill',
    name: 'custom-skill',
    description: 'A test skill.',
    categories: [],
    source: 'project',
    runtimeState: 'unknown',
    dependencies: [],
    discoveredAt: '2026-11-06T00:00:00.000Z',
    ...overrides
  };
}

function browserSkill(): SkillMetadata {
  const found = createVerifiedSkillRegistry().get('browser-testing-with-devtools');
  if (!found) throw new Error('inventory is missing browser-testing-with-devtools');
  return found;
}

describe('checkSkillCompatibility', () => {
  it('reports skills without requirements as compatible', () => {
    const result = checkSkillCompatibility(skill());

    expect(result.status).toBe('compatible');
    expect(result.checks).toEqual([]);
    expect(result.reasons).toEqual([]);
  });

  it('reports unknown when MCP availability is not supplied', () => {
    const result = checkSkillCompatibility(browserSkill());

    expect(result.status).toBe('unknown');
    expect(result.checks).toEqual([
      expect.objectContaining({
        kind: 'dependency',
        requirement: 'chrome-devtools',
        status: 'unknown'
      })
    ]);
    expect(result.reasons[0]).toContain('availability is unknown');
  });

  it('reports incompatible when the MCP server is provably absent', () => {
    const result = checkSkillCompatibility(browserSkill(), { availableMcpServers: [] });

    expect(result.status).toBe('incompatible');
    expect(result.reasons[0]).toContain('is not available');
  });

  it('matches MCP server names case-insensitively', () => {
    const result = checkSkillCompatibility(browserSkill(), {
      availableMcpServers: ['Chrome-DevTools']
    });

    expect(result.status).toBe('compatible');
    expect(result.checks[0]?.status).toBe('satisfied');
  });

  it('requires model tool calling when a skill needs an MCP server', () => {
    const base = { availableMcpServers: ['chrome-devtools'] };

    expect(checkSkillCompatibility(browserSkill(), { ...base, model: { supportsTools: false } }).status).toBe(
      'incompatible'
    );
    expect(checkSkillCompatibility(browserSkill(), { ...base, model: { supportsTools: true } }).status).toBe(
      'compatible'
    );
    expect(checkSkillCompatibility(browserSkill(), { ...base, model: {} }).status).toBe('unknown');
  });

  it('does not add a tool-calling check when the skill has no MCP dependency', () => {
    const result = checkSkillCompatibility(skill(), { model: { supportsTools: false } });

    expect(result.status).toBe('compatible');
    expect(result.checks).toEqual([]);
  });

  it('checks binary dependencies from the supplied list', () => {
    const withBinary = skill({
      dependencies: [{ kind: 'binary', name: 'rg' }]
    });

    expect(checkSkillCompatibility(withBinary).status).toBe('unknown');
    expect(
      checkSkillCompatibility(withBinary, { availableBinaries: ['git', 'rg'] }).status
    ).toBe('compatible');
    expect(
      checkSkillCompatibility(withBinary, { availableBinaries: ['git'] }).status
    ).toBe('incompatible');
  });

  it('treats external references as metadata-only and satisfied', () => {
    const simplification = createVerifiedSkillRegistry().get('code-simplification');
    if (!simplification) throw new Error('inventory is missing code-simplification');

    const result = checkSkillCompatibility(simplification);

    expect(result.status).toBe('compatible');
    expect(result.checks[0]).toEqual(
      expect.objectContaining({ kind: 'dependency', status: 'satisfied' })
    );
    expect(result.checks[0]?.detail).toContain('never fetched or executed');
  });

  it('aggregates multiple requirements with missing beating unknown', () => {
    const multi = skill({
      dependencies: [
        { kind: 'mcp-server', name: 'chrome-devtools' },
        { kind: 'binary', name: 'rg' }
      ]
    });

    const result = checkSkillCompatibility(multi, {
      availableMcpServers: ['chrome-devtools'],
      availableBinaries: []
    });

    expect(result.status).toBe('incompatible');
    expect(result.checks).toHaveLength(2);
    expect(result.reasons).toEqual([expect.stringContaining('Binary "rg" is not available')]);
  });
});

describe('assessMatches / filterCompatibleMatches', () => {
  it('annotates recommendations without changing their order', () => {
    const registry = createVerifiedSkillRegistry();
    const matches = matchSkills(registry, { intent: 'debug a crash' });

    const assessed = assessMatches(matches, { availableMcpServers: [] });

    expect(matches.length).toBeGreaterThan(0);
    expect(assessed.map(entry => entry.match)).toEqual(matches);
    expect(assessed[0]?.compatibility.skillId).toBe(matches[0]?.skill.id);
  });

  it('keeps compatible and unknown skills but drops provably incompatible ones', () => {
    const browser = browserSkill();
    const matches = [
      { skill: browser, score: 10, matchedTerms: [], reasons: [] },
      { skill: skill({ id: 'plain-skill' }), score: 5, matchedTerms: [], reasons: [] },
      {
        skill: skill({
          id: 'binary-skill',
          dependencies: [{ kind: 'binary', name: 'rg' }]
        }),
        score: 1,
        matchedTerms: [],
        reasons: []
      }
    ];

    const kept = filterCompatibleMatches(matches, { availableMcpServers: [] });

    expect(kept.map(entry => entry.compatibility.skillId)).toEqual(['plain-skill', 'binary-skill']);
    expect(kept[1]?.compatibility.status).toBe('unknown');
  });
});
