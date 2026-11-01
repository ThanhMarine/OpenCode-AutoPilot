import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CheckpointStore, scrubSecrets, isCheckpoint } from '../src/state/checkpoint-store.js';
import { RuntimeStateStore } from '../src/state/runtime-state.js';
import type { RecoveryCheckpoint } from '../src/fallback/recovery.js';
import type { AvailabilityStatus } from '../src/availability/states.js';

let tempDir: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'autopilot-state-'));
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

function makeCheckpoint(overrides: Partial<RecoveryCheckpoint> = {}): RecoveryCheckpoint {
  return {
    timestamp: new Date().toISOString(),
    taskGoal: 'Test task',
    constraints: {},
    currentPlan: ['step 1'],
    completedWork: ['done'],
    pendingWork: ['todo'],
    changedFiles: ['a.ts'],
    testStatus: 'passing',
    modelId: 'test/model',
    sessionId: 'session-1',
    fallbackAttempt: 0,
    metadata: {},
    ...overrides
  };
}

function makeStatus(overrides: Partial<AvailabilityStatus> = {}): AvailabilityStatus {
  return {
    modelId: 'test/model',
    provider: 'test',
    state: 'AVAILABLE',
    changedAt: new Date().toISOString(),
    reason: 'ok',
    ...overrides
  };
}

describe('scrubSecrets', () => {
  it('redacts credential-like keys at any depth', () => {
    const input = {
      taskGoal: 'keep',
      apiKey: 'sk-secret',
      nested: { Authorization: 'Bearer xyz', deep: { accessToken: 'tok', keep: 1 } }
    };

    const result = scrubSecrets(input) as Record<string, unknown>;

    expect(result['taskGoal']).toBe('keep');
    expect(result['apiKey']).toBe('[REDACTED]');
    const nested = result['nested'] as Record<string, unknown>;
    expect(nested['Authorization']).toBe('[REDACTED]');
    const deep = nested['deep'] as Record<string, unknown>;
    expect(deep['accessToken']).toBe('[REDACTED]');
    expect(deep['keep']).toBe(1);
  });

  it('scrubs arrays of objects', () => {
    const result = scrubSecrets([{ password: 'p' }, { token: 't' }]) as Array<Record<string, unknown>>;
    expect(result[0]!['password']).toBe('[REDACTED]');
    expect(result[1]!['token']).toBe('[REDACTED]');
  });
});

describe('isCheckpoint', () => {
  it('accepts a valid checkpoint', () => {
    expect(isCheckpoint(makeCheckpoint())).toBe(true);
  });

  it('rejects objects missing required fields', () => {
    expect(isCheckpoint({})).toBe(false);
    expect(isCheckpoint(null)).toBe(false);
    expect(isCheckpoint(makeCheckpoint({ taskGoal: 1 as unknown as string }))).toBe(false);
  });
});

describe('CheckpointStore', () => {
  let store: CheckpointStore;
  let filePath: string;

  beforeEach(() => {
    filePath = join(tempDir, 'checkpoints.json');
    store = new CheckpointStore({ filePath, maxCheckpoints: 3 });
  });

  it('returns empty result when file does not exist', () => {
    const result = store.load();
    expect(result.ok).toBe(true);
    expect(result.data?.checkpoints).toEqual([]);
  });

  it('persists checkpoint to disk', () => {
    store.save(makeCheckpoint());

    expect(existsSync(filePath)).toBe(true);
    const raw = JSON.parse(readFileSync(filePath, 'utf8')) as { checkpoints: unknown[] };
    expect(raw.checkpoints).toHaveLength(1);
  });

  it('round-trips through load', () => {
    store.save(makeCheckpoint({ sessionId: 's-1' }));
    store.save(makeCheckpoint({ sessionId: 's-2' }));

    const fresh = new CheckpointStore({ filePath });
    const result = fresh.load();

    expect(result.ok).toBe(true);
    expect(result.data?.checkpoints).toHaveLength(2);
    expect(result.data?.checkpoints[1]?.sessionId).toBe('s-2');
  });

  it('enforces max checkpoint limit', () => {
    for (let i = 0; i < 5; i++) {
      store.save(makeCheckpoint({ sessionId: `s-${i}` }));
    }

    const all = store.getAll();
    expect(all).toHaveLength(3);
    expect(all[2]?.sessionId).toBe('s-4');
  });

  it('returns error for corrupt JSON', () => {
    writeFileSync(filePath, '{not valid json', 'utf8');

    const result = store.load();
    expect(result.ok).toBe(false);
    expect(result.reason).toContain('invalid JSON');
  });

  it('returns error for wrong format version', () => {
    writeFileSync(filePath, JSON.stringify({ formatVersion: 99, checkpoints: [] }), 'utf8');

    const result = store.load();
    expect(result.ok).toBe(false);
    expect(result.reason).toContain('Unsupported');
  });

  it('returns error for invalid checkpoint entries', () => {
    writeFileSync(filePath, JSON.stringify({ formatVersion: 1, checkpoints: [{ bad: true }] }), 'utf8');

    const result = store.load();
    expect(result.ok).toBe(false);
    expect(result.reason).toContain('invalid entries');
  });

  it('scrubs secrets before persisting', () => {
    store.save(makeCheckpoint({ metadata: { apiKey: 'sk-should-not-persist' } }));

    const raw = readFileSync(filePath, 'utf8');
    expect(raw).not.toContain('sk-should-not-persist');
    expect(raw).toContain('[REDACTED]');
  });

  it('getLatest returns last checkpoint or null', () => {
    expect(store.getLatest()).toBeNull();
    store.save(makeCheckpoint({ sessionId: 'latest' }));
    expect(store.getLatest()?.sessionId).toBe('latest');
  });

  it('clear removes file and cache', () => {
    store.save(makeCheckpoint());
    store.clear();

    expect(existsSync(filePath)).toBe(false);
    expect(store.getAll()).toEqual([]);
  });
});

describe('RuntimeStateStore', () => {
  let store: RuntimeStateStore;
  let filePath: string;

  beforeEach(() => {
    filePath = join(tempDir, 'runtime-state.json');
    store = new RuntimeStateStore({ filePath });
  });

  it('starts with empty state', () => {
    const state = store.getState();
    expect(state.activeModelId).toBeNull();
    expect(state.activeSessionId).toBeNull();
    expect(state.taskGoal).toBeNull();
    expect(state.fallbackAttempts).toBe(0);
    expect(state.statuses).toEqual([]);
  });

  it('persists and reloads state', () => {
    store.setActive('provider/model', 'session-abc');
    store.setTaskGoal('Build feature X');
    store.setFallbackAttempts(2);
    store.setStatuses([makeStatus(), makeStatus({ modelId: 'other', state: 'COOLDOWN' })]);
    store.save();

    const fresh = new RuntimeStateStore({ filePath });
    const result = fresh.load();

    expect(result.ok).toBe(true);
    const state = fresh.getState();
    expect(state.activeModelId).toBe('provider/model');
    expect(state.activeSessionId).toBe('session-abc');
    expect(state.taskGoal).toBe('Build feature X');
    expect(state.fallbackAttempts).toBe(2);
    expect(state.statuses).toHaveLength(2);
    expect(state.statuses[1]?.state).toBe('COOLDOWN');
  });

  it('resets negative or fractional fallback attempts', () => {
    store.setFallbackAttempts(-5);
    expect(store.getState().fallbackAttempts).toBe(0);
    store.setFallbackAttempts(2.7);
    expect(store.getState().fallbackAttempts).toBe(2);
  });

  it('returns empty state when file missing', () => {
    const result = store.load();
    expect(result.ok).toBe(true);
    expect(result.data?.activeModelId).toBeNull();
  });

  it('returns error for corrupt JSON', () => {
    writeFileSync(filePath, 'garbage', 'utf8');
    const result = store.load();
    expect(result.ok).toBe(false);
    expect(result.reason).toContain('invalid JSON');
  });

  it('rejects invalid status states', () => {
    writeFileSync(
      filePath,
      JSON.stringify({
        formatVersion: 1,
        activeModelId: null,
        activeSessionId: null,
        taskGoal: null,
        fallbackAttempts: 0,
        statuses: [{ modelId: 'm', provider: 'p', state: 'NOT_A_STATE', changedAt: '', reason: '' }]
      }),
      'utf8'
    );
    const result = store.load();
    expect(result.ok).toBe(false);
    expect(result.reason).toContain('statuses');
  });

  it('rejects wrong format version', () => {
    writeFileSync(filePath, JSON.stringify({ formatVersion: 42, statuses: [] }), 'utf8');
    const result = store.load();
    expect(result.ok).toBe(false);
    expect(result.reason).toContain('Unsupported');
  });

  it('reset clears state and file', () => {
    store.setActive('m', 's');
    store.save();
    store.reset();

    expect(existsSync(filePath)).toBe(false);
    expect(store.getState().activeModelId).toBeNull();
  });

  it('state contains no credential fields by design', () => {
    store.setActive('provider/model', 'session-1');
    store.setStatuses([makeStatus({ reason: 'ok', errorDetails: undefined })]);
    store.save();

    const raw = readFileSync(filePath, 'utf8').toLowerCase();
    expect(raw).not.toContain('api_key');
    expect(raw).not.toContain('apikey');
    expect(raw).not.toContain('token');
    expect(raw).not.toContain('secret');
    expect(raw).not.toContain('authorization');
  });
});
