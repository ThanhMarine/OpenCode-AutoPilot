import { describe, it, expect } from 'vitest';
import {
  createVerifiedSkillRegistry,
  matchSkills,
  recommendSkills,
  SkillRegistry,
  stemTerm,
  tokenizeIntent
} from '../src/skills/index.js';

function ids(matches: ReturnType<typeof matchSkills>): string[] {
  return matches.map(match => match.skill.id);
}

function customSkill(id: string, description: string) {
  return {
    id,
    name: id,
    description,
    categories: [],
    source: 'project',
    runtimeState: 'unknown',
    dependencies: [],
    discoveredAt: '2026-11-06T00:00:00.000Z'
  };
}

describe('stemTerm / tokenizeIntent', () => {
  it('normalizes common plurals and gerunds deterministically', () => {
    expect(stemTerm('tests')).toBe('test');
    expect(stemTerm('debugging')).toBe('debug');
    expect(stemTerm('planning')).toBe('plan');
    expect(stemTerm('designing')).toBe('design');
    expect(stemTerm('apis')).toBe('api');
    expect(stemTerm('quality')).toBe('quality');
  });

  it('lowercases, removes stopwords, dedupes and sorts nothing', () => {
    expect(tokenizeIntent('Please write TESTS for the parser, tests')).toEqual([
      'write',
      'test',
      'parser'
    ]);
    expect(tokenizeIntent('the and for with')).toEqual([]);
    expect(tokenizeIntent('')).toEqual([]);
  });
});

describe('matchSkills', () => {
  it('recommends test-driven-development for a test-writing intent', () => {
    const matches = matchSkills(createVerifiedSkillRegistry(), {
      intent: 'write tests for the parser'
    });

    expect(matches[0]?.skill.id).toBe('test-driven-development');
    expect(matches[0]?.matchedTerms).toEqual(['test']);
    expect(matches[0]?.reasons).toContain('id term: test');
  });

  it('recommends debugging-and-error-recovery for a bug-hunt intent', () => {
    const matches = matchSkills(createVerifiedSkillRegistry(), {
      intent: 'debug a crash'
    });

    expect(matches[0]?.skill.id).toBe('debugging-and-error-recovery');
    expect(matches[0]?.score).toBeGreaterThanOrEqual(6);
  });

  it('recommends code-review-and-quality for a review intent', () => {
    const matches = matchSkills(createVerifiedSkillRegistry(), {
      intent: 'review this pull request'
    });

    expect(matches[0]?.skill.id).toBe('code-review-and-quality');
  });

  it('uses the category as a strong signal and combines it with text', () => {
    const matches = matchSkills(createVerifiedSkillRegistry(), {
      intent: 'build an accessible frontend button',
      category: 'coding'
    });

    expect(matches[0]?.skill.id).toBe('frontend-ui-engineering');
    expect(matches[0]?.reasons).toContain('category match (coding)');
    expect(matches[0]?.reasons).toContain('id term: frontend');
  });

  it('returns category matches when the intent has no usable terms', () => {
    const matches = matchSkills(createVerifiedSkillRegistry(), {
      intent: 'the and for',
      category: 'tool-use'
    });

    expect(matches.map(match => match.skill.id)).toEqual([
      'ci-cd-and-automation',
      'git-workflow-and-versioning',
      'observability-and-instrumentation'
    ]);
    expect(matches.every(match => match.score === 6)).toBe(true);
  });

  it('returns nothing when there is no intent and no category', () => {
    expect(matchSkills(createVerifiedSkillRegistry(), { intent: '' })).toEqual([]);
    expect(matchSkills(createVerifiedSkillRegistry(), { intent: 'the and for' })).toEqual([]);
  });

  it('returns nothing when no registered skill matches', () => {
    expect(
      matchSkills(createVerifiedSkillRegistry(), { intent: 'quantum chromodynamics' })
    ).toEqual([]);
  });

  it('honours limit and minScore', () => {
    const registry = createVerifiedSkillRegistry();

    expect(matchSkills(registry, { intent: 'test', limit: 0 })).toEqual([]);
    expect(matchSkills(registry, { intent: 'test', limit: 1 })).toHaveLength(1);
    expect(matchSkills(registry, { intent: 'test', minScore: 999 })).toEqual([]);
  });

  it('breaks ties deterministically by skill id', () => {
    const registry = new SkillRegistry([
      customSkill('beta-skill', 'Nonsense text.'),
      customSkill('alpha-skill', 'Nonsense text.')
    ]);

    expect(ids(matchSkills(registry, { intent: 'nonsense' }))).toEqual([
      'alpha-skill',
      'beta-skill'
    ]);
  });

  it('does not mutate the registry and only recommends', () => {
    const registry = createVerifiedSkillRegistry();
    const before = registry.ids();

    const matches = matchSkills(registry, { intent: 'debug a crash' });

    expect(registry.ids()).toEqual(before);
    expect(matches.every(match => !('activation' in match))).toBe(true);
  });

  it('exposes recommendSkills as the same recommendation-only function', () => {
    const registry = createVerifiedSkillRegistry();
    expect(recommendSkills).toBe(matchSkills);
  });
});
