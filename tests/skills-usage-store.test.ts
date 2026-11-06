import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  normalizePersistedSkillUsageEvent,
  SKILL_USAGE_FORMAT_VERSION,
  SkillUsageStore,
  SkillUsageTracker
} from '../src/skills/index.js';
import type { SkillUsageEvent } from '../src/skills/index.js';

const AT = '2026-11-06T00:00:00.000Z';

let tempDir: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'autopilot-usage-store-'));
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

function makeTracker(): SkillUsageTracker {
  let counter = 0;
  return new SkillUsageTracker({
    now: () => AT,
    idFactory: () => `use_${++counter}`
  });
}

function seededTracker(): SkillUsageTracker {
  const tracker = makeTracker();
  tracker.recordActivation({
    skillId: 'test-driven-development',
    activationId: 'act_1',
    taskId: 'task_1',
    sessionId: 'ses_1',
    note: 'selected by matcher'
  });
  tracker.recordUsage({
    skillId: 'test-driven-development',
    activationId: 'act_1',
    durationMs: 250
  });
  tracker.recordOutcome({
    skillId: 'test-driven-development',
    activationId: 'act_1',
    outcome: 'success'
  });
  tracker.recordFailure({
    skillId: 'browser-testing-with-devtools',
    errorCode: 'missing-mcp'
  });
  return tracker;
}

function storePath(): string {
  return join(tempDir, 'nested', 'skill-usage.json');
}

function writeRaw(content: string): string {
  const file = storePath();
  mkdirSync(join(tempDir, 'nested'), { recursive: true });
  writeFileSync(file, content, 'utf8');
  return file;
}

describe('normalizePersistedSkillUsageEvent', () => {
  it('preserves ids, timestamps and optional references', () => {
    const source = seededTracker().events()[0];
    if (!source) throw new Error('seed failed');

    const normalized = normalizePersistedSkillUsageEvent(source);

    expect(normalized.ok).toBe(true);
    if (!normalized.ok) return;
    expect(normalized.event).toEqual(source);
  });

  it.each([
    ['missing id', { ...eventBase(), id: undefined }, 'id'],
    ['bad timestamp', { ...eventBase(), at: 'not-a-date' }, 'timestamp'],
    ['unknown kind', { ...eventBase(), kind: 'mystery' }, 'kind'],
    ['activation with outcome', { ...eventBase(), outcome: 'success' }, 'outcome'],
    ['usage with error', { ...eventBase(), kind: 'usage', errorCode: 'x' }, 'outcome'],
    [
      'outcome without outcome',
      { ...eventBase(), kind: 'outcome' },
      'outcome'
    ],
    [
      'failure without errorCode',
      { ...eventBase(), kind: 'failure', outcome: 'failure' },
      'errorCode'
    ],
    [
      'failure with wrong outcome',
      { ...eventBase(), kind: 'failure', outcome: 'success', errorCode: 'x' },
      'failure'
    ],
    ['negative duration', { ...eventBase(), kind: 'usage', durationMs: -1 }, 'duration']
  ])('rejects %s', (_label, input, reasonFragment) => {
    const result = normalizePersistedSkillUsageEvent(input);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason.toLowerCase()).toContain(reasonFragment.toLowerCase());
  });
});

function eventBase(): Record<string, unknown> {
  return {
    id: 'use_1',
    skillId: 'idea-refine',
    kind: 'activation',
    at: AT
  };
}

describe('SkillUsageStore save/load', () => {
  it('writes a versioned file and reports counts', () => {
    const tracker = seededTracker();
    const store = new SkillUsageStore({ filePath: storePath() });

    const result = store.save(tracker.events());

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.saved).toBe(4);
    expect(result.trimmed).toBe(0);
    expect(result.filePath).toBe(storePath());

    const raw = JSON.parse(readFileSync(storePath(), 'utf8')) as {
      formatVersion: number;
      events: unknown[];
    };
    expect(raw.formatVersion).toBe(SKILL_USAGE_FORMAT_VERSION);
    expect(raw.events).toHaveLength(4);
  });

  it('round-trips events into a new tracker', () => {
    const source = seededTracker();
    const store = new SkillUsageStore({ filePath: storePath() });
    expect(store.save(source.events()).ok).toBe(true);

    const loaded = store.load();
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;

    const restored = makeTracker();
    const result = restored.restore(loaded.data.events);

    expect(result).toEqual({ restored: 4, rejected: 0 });
    expect(restored.events()).toEqual(source.events());
    expect(restored.summary('test-driven-development')).toEqual(
      source.summary('test-driven-development')
    );
    expect(restored.rankByReliability().map(summary => summary.skillId)).toEqual(
      source.rankByReliability().map(summary => summary.skillId)
    );
  });

  it('treats a missing file as empty history', () => {
    const store = new SkillUsageStore({ filePath: storePath() });
    const loaded = store.load();

    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.data.events).toEqual([]);
    expect(loaded.data.formatVersion).toBe(SKILL_USAGE_FORMAT_VERSION);
    expect(typeof loaded.data.savedAt).toBe('string');
  });

  it('creates parent directories', () => {
    const store = new SkillUsageStore({ filePath: storePath() });
    expect(store.save([]).ok).toBe(true);
    expect(readdirSync(join(tempDir, 'nested'))).toEqual(['skill-usage.json']);
  });

  it('leaves no temporary files after a successful save', () => {
    const store = new SkillUsageStore({ filePath: storePath() });
    store.save(seededTracker().events());

    const entries = readdirSync(join(tempDir, 'nested'));
    expect(entries.filter(entry => entry.startsWith('.tmp-'))).toEqual([]);
  });

  it.each([
    ['invalid JSON', '{not json'],
    ['not an object', '[]'],
    ['wrong version', JSON.stringify({ formatVersion: 99, events: [] })],
    ['events not array', JSON.stringify({ formatVersion: 1, events: {} })],
    [
      'invalid event',
      JSON.stringify({
        formatVersion: 1,
        events: [{ ...eventBase(), skillId: 'Bad Skill' }]
      })
    ]
  ])('rejects a corrupt file: %s', (_label, content) => {
    const file = writeRaw(content);
    const store = new SkillUsageStore({ filePath: file });

    const result = store.load();
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.data).toBeNull();
  });

  it('accepts a file whose note is credential-shaped by redacting it', () => {
    const file = writeRaw(
      JSON.stringify({
        formatVersion: 1,
        events: [{ ...eventBase(), note: 'password: hunter2hunter2' }]
      })
    );
    const store = new SkillUsageStore({ filePath: file });

    const result = store.load();

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.events[0]?.note).toBe('password=[redacted]');
  });
});

describe('SkillUsageStore validation', () => {
  it('rejects duplicate ids in a save batch and when loading a file', () => {
    const store = new SkillUsageStore({ filePath: storePath() });
    const event = seededTracker().events()[0];
    if (!event) throw new Error('seed failed');

    const duplicate = { ...event, id: 'same-id' };
    const second = { ...event, id: 'same-id' };

    const saved = store.save([duplicate, second]);
    expect(saved.ok).toBe(false);
    if (!saved.ok) expect(saved.reason).toContain('Duplicate event id');

    const file = writeRaw(
      JSON.stringify({ formatVersion: 1, events: [eventBase(), eventBase()] })
    );
    const loaded = new SkillUsageStore({ filePath: file }).load();
    expect(loaded.ok).toBe(false);
    if (!loaded.ok) expect(loaded.reason).toContain('Duplicate event id');
  });

  it('rejects invalid events without overwriting the previous file', () => {
    const store = new SkillUsageStore({ filePath: storePath() });
    const good = seededTracker().events();
    expect(store.save(good).ok).toBe(true);
    const before = readFileSync(storePath(), 'utf8');

    const invalid = {
      id: 'bad',
      skillId: 'idea-refine',
      kind: 'failure',
      at: AT,
      outcome: 'failure'
    } as SkillUsageEvent;
    const result = store.save([invalid]);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('errorCode');
    expect(readFileSync(storePath(), 'utf8')).toBe(before);
  });

  it('rejects credential-shaped references', () => {
    const store = new SkillUsageStore({ filePath: storePath() });
    const tracker = makeTracker();
    tracker.recordActivation({ skillId: 'idea-refine' });
    const event = tracker.events()[0];
    if (!event) throw new Error('seed failed');

    const result = store.save([{ ...event, taskId: 'sk-abcdefgh1234' }]);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('credential');
  });

  it('redacts secrets in notes on save and on load', () => {
    const store = new SkillUsageStore({ filePath: storePath() });
    const tracker = makeTracker();
    tracker.recordUsage({ skillId: 'idea-refine' });
    const event = tracker.events()[0];
    if (!event) throw new Error('seed failed');

    expect(store.save([{ ...event, note: 'token: supersecret' }]).ok).toBe(true);
    const firstLoad = store.load();
    expect(firstLoad.ok).toBe(true);
    if (!firstLoad.ok) return;
    expect(firstLoad.data.events[0]?.note).toBe('token=[redacted]');

    const raw = JSON.parse(readFileSync(storePath(), 'utf8')) as {
      events: Array<Record<string, unknown>>;
    };
    const first = raw.events[0];
    if (!first) throw new Error('missing event');
    first.note = 'password: hunter2hunter2';
    writeFileSync(storePath(), JSON.stringify(raw), 'utf8');

    const secondLoad = store.load();
    expect(secondLoad.ok).toBe(true);
    if (!secondLoad.ok) return;
    expect(secondLoad.data.events[0]?.note).toBe('password=[redacted]');
  });

  it('trims the oldest events when the cap is exceeded', () => {
    const tracker = seededTracker();
    const store = new SkillUsageStore({ filePath: storePath(), maxEvents: 2 });

    const result = store.save(tracker.events());

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.saved).toBe(2);
    expect(result.trimmed).toBe(2);

    const loaded = store.load();
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.data.events.map(event => event.id)).toEqual(['use_3', 'use_4']);
  });

  it('refuses to load a file above the cap', () => {
    const store = new SkillUsageStore({ filePath: storePath(), maxEvents: 2 });
    const source = seededTracker().events();
    expect(source).toHaveLength(4);

    writeRaw(
      JSON.stringify({ formatVersion: 1, savedAt: AT, events: source })
    );

    const result = store.load();
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toContain('maxEvents');
  });
});

describe('SkillUsageTracker.restore', () => {
  it('skips invalid and duplicate events and reports why', () => {
    const source = seededTracker().events();
    const tracker = makeTracker();

    const result = tracker.restore([
      source[0],
      { ...source[0], skillId: 'Bad Skill' },
      source[0],
      source[1]
    ]);

    expect(result.restored).toBe(2);
    expect(result.rejected).toBe(2);
    expect(result.reasons).toEqual([
      expect.stringContaining('lowercase kebab-case'),
      expect.stringContaining('Duplicate event id')
    ]);
    expect(tracker.size()).toBe(2);
  });

  it('can be cleared and restored again', () => {
    const source = seededTracker();
    const loaded = source.events();
    const tracker = makeTracker();
    tracker.restore(loaded);
    tracker.clear();

    expect(tracker.size()).toBe(0);
    expect(tracker.summary('test-driven-development')?.totalOutcomes).toBe(0);
    expect(tracker.restore(loaded).restored).toBe(4);
  });
});
