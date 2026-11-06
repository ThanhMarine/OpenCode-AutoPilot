import { describe, it, expect } from 'vitest';
import {
  MAX_USAGE_NOTE_LENGTH,
  redactSensitiveText,
  SkillActivationManager,
  SkillUsageTracker
} from '../src/skills/index.js';

const AT = '2026-11-06T00:00:00.000Z';

function makeTracker(): SkillUsageTracker {
  let counter = 0;
  return new SkillUsageTracker({
    now: () => AT,
    idFactory: () => `use_${++counter}`
  });
}

describe('redactSensitiveText', () => {
  it('redacts API-key-shaped tokens, bearer headers and key/value secrets', () => {
    const redacted = redactSensitiveText(
      'failed with sk-abcdefgh1234 and Bearer abcdefgh.token token: supersecret password=hunter2'
    );

    expect(redacted).not.toContain('abcdefgh1234');
    expect(redacted).not.toContain('supersecret');
    expect(redacted).not.toContain('hunter2');
    expect(redacted).toContain('[redacted]');
  });

  it('leaves ordinary text untouched', () => {
    expect(redactSensitiveText('tests failed on the parser')).toBe(
      'tests failed on the parser'
    );
  });
});

describe('SkillUsageTracker recording', () => {
  it('records an activation event with optional references', () => {
    const tracker = makeTracker();
    const result = tracker.recordActivation({
      skillId: '  test-driven-development  ',
      activationId: 'act_1',
      taskId: 'task_1',
      sessionId: 'ses_1',
      note: '  selected by the matcher  '
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.event).toEqual({
      id: 'use_1',
      skillId: 'test-driven-development',
      kind: 'activation',
      at: AT,
      activationId: 'act_1',
      taskId: 'task_1',
      sessionId: 'ses_1',
      note: 'selected by the matcher'
    });
    expect(tracker.size()).toBe(1);
  });

  it('records usage with and without a duration', () => {
    const tracker = makeTracker();
    const timed = tracker.recordUsage({ skillId: 'idea-refine', durationMs: 1200 });
    const untimed = tracker.recordUsage({ skillId: 'idea-refine' });

    expect(timed.ok).toBe(true);
    if (!timed.ok) return;
    expect(timed.event.durationMs).toBe(1200);
    expect(untimed.ok).toBe(true);
    if (!untimed.ok) return;
    expect(untimed.event.durationMs).toBeUndefined();
  });

  it('records success, partial and failure outcomes', () => {
    const tracker = makeTracker();

    for (const outcome of ['success', 'partial', 'failure'] as const) {
      const result = tracker.recordOutcome({ skillId: 'idea-refine', outcome });
      expect(result.ok, outcome).toBe(true);
      if (!result.ok) return;
      expect(result.event.kind).toBe('outcome');
      expect(result.event.outcome).toBe(outcome);
    }

    expect(tracker.summary('idea-refine')?.totalOutcomes).toBe(3);
  });

  it('records failures as outcome-bearing events with an error code', () => {
    const tracker = makeTracker();
    const result = tracker.recordFailure({
      skillId: 'browser-testing-with-devtools',
      errorCode: '  missing-mcp  ',
      activationId: 'act_9'
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.event.kind).toBe('failure');
    expect(result.event.outcome).toBe('failure');
    expect(result.event.errorCode).toBe('missing-mcp');

    const summary = tracker.summary('browser-testing-with-devtools');
    expect(summary?.failures).toBe(1);
    expect(summary?.lastOutcome).toBe('failure');
    expect(summary?.lastErrorCode).toBe('missing-mcp');
  });

  it('redacts credentials from notes before storing them', () => {
    const tracker = makeTracker();
    const result = tracker.recordUsage({
      skillId: 'idea-refine',
      note: 'failed with sk-abcdefgh1234 and token: supersecret'
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.event.note).not.toContain('abcdefgh1234');
    expect(result.event.note).not.toContain('supersecret');
    expect(tracker.events()[0]?.note).toContain('[redacted]');
  });

  it.each([
    ['null input', null, 'invalid-skill-id'],
    ['missing id', {}, 'invalid-skill-id'],
    ['non-string id', { skillId: 7 }, 'invalid-skill-id'],
    ['blank id', { skillId: '   ' }, 'invalid-skill-id'],
    ['uppercase id', { skillId: 'Idea-Refine' }, 'invalid-skill-id'],
    ['space in id', { skillId: 'idea refine' }, 'invalid-skill-id'],
    ['overlong id', { skillId: `a${'b'.repeat(64)}` }, 'invalid-skill-id'],
    ['non-string note', { skillId: 'idea-refine', note: 5 }, 'invalid-note'],
    [
      'overlong note',
      { skillId: 'idea-refine', note: 'x'.repeat(MAX_USAGE_NOTE_LENGTH + 1) },
      'note-too-long'
    ],
    ['non-string task id', { skillId: 'idea-refine', taskId: 5 }, 'invalid-reference'],
    [
      'overlong session id',
      { skillId: 'idea-refine', sessionId: 'x'.repeat(121) },
      'invalid-reference'
    ]
  ])('rejects malformed events: %s', (_label, input, code) => {
    const tracker = makeTracker();
    const result = tracker.recordActivation(input as never);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe(code);
    expect(tracker.size()).toBe(0);
  });

  it('rejects invalid durations, outcomes and error codes', () => {
    const tracker = makeTracker();

    for (const durationMs of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const result = tracker.recordUsage({ skillId: 'idea-refine', durationMs });
      expect(result.ok, String(durationMs)).toBe(false);
      if (result.ok) return;
      expect(result.error.code).toBe('invalid-duration');
    }

    const badOutcome = tracker.recordOutcome({
      skillId: 'idea-refine',
      outcome: 'great' as never
    });
    expect(badOutcome.ok).toBe(false);
    if (!badOutcome.ok) expect(badOutcome.error.code).toBe('invalid-outcome');

    for (const errorCode of ['', '   ', 'x'.repeat(81)]) {
      const result = tracker.recordFailure({ skillId: 'idea-refine', errorCode });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error.code).toBe('invalid-error-code');
    }

    expect(tracker.size()).toBe(0);
  });

  it('returns copies so callers cannot mutate stored events', () => {
    const tracker = makeTracker();
    const recorded = tracker.recordActivation({ skillId: 'idea-refine' });
    if (!recorded.ok) throw new Error('record failed');

    recorded.event.skillId = 'tampered';
    recorded.event.note = 'tampered';

    expect(tracker.events()[0]?.skillId).toBe('idea-refine');
    expect(tracker.events()[0]?.note).toBeUndefined();
  });
});

describe('SkillUsageTracker summaries', () => {
  it('returns a zero summary for a valid skill with no events', () => {
    const tracker = makeTracker();
    const summary = tracker.summary('never-used');

    expect(summary).toEqual({
      skillId: 'never-used',
      activations: 0,
      usages: 0,
      successes: 0,
      partials: 0,
      failures: 0,
      totalOutcomes: 0,
      successRate: null,
      totalDurationMs: 0,
      durationSamples: 0,
      averageDurationMs: null
    });
  });

  it('rejects invalid summary ids instead of guessing', () => {
    const tracker = makeTracker();

    expect(tracker.summary('')).toBeUndefined();
    expect(tracker.summary('Idea-Refine')).toBeUndefined();
    expect(tracker.summary('idea refine')).toBeUndefined();
  });

  it('aggregates counts, rates, durations and recency', () => {
    const tracker = makeTracker();
    tracker.recordActivation({ skillId: 'idea-refine' });
    tracker.recordActivation({ skillId: 'idea-refine' });
    tracker.recordUsage({ skillId: 'idea-refine', durationMs: 100 });
    tracker.recordUsage({ skillId: 'idea-refine', durationMs: 300 });
    tracker.recordOutcome({ skillId: 'idea-refine', outcome: 'success' });
    tracker.recordOutcome({ skillId: 'idea-refine', outcome: 'partial' });
    tracker.recordFailure({ skillId: 'idea-refine', errorCode: 'timeout' });
    tracker.recordActivation({ skillId: 'other-skill' });

    const summary = tracker.summary('idea-refine');

    expect(summary?.activations).toBe(2);
    expect(summary?.usages).toBe(2);
    expect(summary?.successes).toBe(1);
    expect(summary?.partials).toBe(1);
    expect(summary?.failures).toBe(1);
    expect(summary?.totalOutcomes).toBe(3);
    expect(summary?.successRate).toBeCloseTo(1 / 3);
    expect(summary?.lastOutcome).toBe('failure');
    expect(summary?.lastErrorCode).toBe('timeout');
    expect(summary?.lastUsedAt).toBe(AT);
    expect(summary?.totalDurationMs).toBe(400);
    expect(summary?.durationSamples).toBe(2);
    expect(summary?.averageDurationMs).toBe(200);
  });

  it('lists summaries only for skills with events, sorted by id', () => {
    const tracker = makeTracker();
    tracker.recordOutcome({ skillId: 'zeta', outcome: 'success' });
    tracker.recordActivation({ skillId: 'alpha' });

    expect(tracker.summaries().map(summary => summary.skillId)).toEqual([
      'alpha',
      'zeta'
    ]);
  });

  it('ranks only skills with outcomes by reliability', () => {
    const tracker = makeTracker();

    for (let i = 0; i < 2; i += 1) {
      tracker.recordOutcome({ skillId: 'two-of-three', outcome: 'success' });
    }
    tracker.recordOutcome({ skillId: 'two-of-three', outcome: 'failure' });
    tracker.recordOutcome({ skillId: 'always', outcome: 'success' });
    tracker.recordOutcome({ skillId: 'never', outcome: 'failure' });
    tracker.recordActivation({ skillId: 'no-outcome' });

    expect(tracker.rankByReliability().map(summary => summary.skillId)).toEqual([
      'always',
      'two-of-three',
      'never'
    ]);
    expect(tracker.rankByReliability(2).map(summary => summary.skillId)).toEqual([
      'always',
      'two-of-three'
    ]);
    expect(tracker.rankByReliability(0)).toEqual([]);
  });

  it('orders equal success rates by sample size and then id', () => {
    const tracker = makeTracker();
    tracker.recordOutcome({ skillId: 'single', outcome: 'success' });
    tracker.recordOutcome({ skillId: 'two-samples', outcome: 'success' });
    tracker.recordOutcome({ skillId: 'two-samples', outcome: 'success' });

    expect(tracker.rankByReliability().map(summary => summary.skillId)).toEqual([
      'two-samples',
      'single'
    ]);
  });

  it('does not expose mutable internal state through summaries', () => {
    const tracker = makeTracker();
    tracker.recordOutcome({ skillId: 'idea-refine', outcome: 'success' });

    const summary = tracker.summary('idea-refine');
    if (summary) summary.successes = 999;

    expect(tracker.summary('idea-refine')?.successes).toBe(1);
  });
});

describe('SkillUsageTracker queries', () => {
  it('filters by skill and kind in insertion order', () => {
    const tracker = makeTracker();
    tracker.recordActivation({ skillId: 'alpha' });
    tracker.recordUsage({ skillId: 'beta' });
    tracker.recordActivation({ skillId: 'beta' });
    tracker.recordOutcome({ skillId: 'beta', outcome: 'success' });

    expect(tracker.events().map(event => event.id)).toEqual([
      'use_1',
      'use_2',
      'use_3',
      'use_4'
    ]);
    expect(tracker.events({ skillId: 'beta' }).map(event => event.id)).toEqual([
      'use_2',
      'use_3',
      'use_4'
    ]);
    expect(tracker.events({ kind: 'activation' }).map(event => event.id)).toEqual([
      'use_1',
      'use_3'
    ]);
    expect(tracker.events({ skillId: 'beta', kind: 'activation' })).toHaveLength(1);
  });

  it('honours limits and unknown kinds', () => {
    const tracker = makeTracker();
    tracker.recordActivation({ skillId: 'alpha' });
    tracker.recordActivation({ skillId: 'alpha' });

    expect(tracker.events({ limit: 1 })).toHaveLength(1);
    expect(tracker.events({ limit: 0 })).toEqual([]);
    expect(tracker.events({ kind: 'nope' as never })).toEqual([]);
  });
});

describe('SkillUsageTracker with activation flow', () => {
  it('tracks a full activation and successful outcome', () => {
    const manager = new SkillActivationManager({
      now: () => AT,
      idFactory: () => 'act_1'
    });
    const tracker = makeTracker();

    const recommended = manager.recommend({ skillId: 'test-driven-development' });
    if (!recommended.ok) throw new Error('recommend failed');

    const requested = manager.requestActivation({
      skillId: 'test-driven-development',
      action: 'activate',
      fromRecommendationId: recommended.record.id
    });
    if (!requested.ok) throw new Error('request failed');

    const activated = manager.activate(requested.record.id);
    if (!activated.ok) throw new Error('activate failed');

    tracker.recordActivation({
      skillId: activated.record.skillId,
      activationId: activated.record.id
    });
    tracker.recordUsage({
      skillId: activated.record.skillId,
      activationId: activated.record.id,
      durationMs: 250
    });
    tracker.recordOutcome({
      skillId: activated.record.skillId,
      activationId: activated.record.id,
      outcome: 'success'
    });

    const summary = tracker.summary('test-driven-development');
    expect(summary?.activations).toBe(1);
    expect(summary?.usages).toBe(1);
    expect(summary?.successRate).toBe(1);
    expect(tracker.events({ kind: 'activation' })[0]?.activationId).toBe('act_1');
    expect(manager.get('act_1')?.status).toBe('active');
  });
});
