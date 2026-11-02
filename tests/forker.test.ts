import { describe, it, expect, vi } from 'vitest';
import {
  SdkSessionForker,
  HttpSessionForker,
  SimulatedSessionForker
} from '../src/fallback/forker.js';
import type { ForkClientLike, FetchLike } from '../src/fallback/forker.js';
import { SessionRecovery } from '../src/fallback/recovery.js';
import { FallbackEngine } from '../src/fallback/engine.js';
import { FallbackPolicy } from '../src/fallback/policy.js';
import { AvailabilityMonitor } from '../src/availability/monitor.js';
import { AvailabilityVerifier } from '../src/availability/verifier.js';
import type { NormalizedModel } from '../src/discovery/types.js';

function freeModel(id: string): NormalizedModel {
  const provider = id.split('/')[0]!;
  return {
    id,
    provider,
    providerModelId: id.split('/')[1] ?? id,
    displayName: id,
    pricing: 'free',
    freeStatus: {
      modelId: id,
      provider,
      status: 'ELIGIBLE',
      evidence: 'test',
      verifiedAt: new Date().toISOString(),
      method: 'catalog-suffix'
    },
    discoveredAt: new Date().toISOString(),
    rawEvidence: {}
  };
}

describe('SdkSessionForker', () => {
  it('calls client.session.fork with the source session id', async () => {
    const fork = vi.fn().mockResolvedValue({ data: { id: 'ses_new' } });
    const client: ForkClientLike = { session: { fork } };
    const forker = new SdkSessionForker(client);

    const result = await forker.fork({ sourceSessionId: 'ses_old', targetModel: freeModel('opencode/a-free') });

    expect(result).toEqual({ sessionId: 'ses_new', mode: 'sdk' });
    expect(fork).toHaveBeenCalledWith({ path: { id: 'ses_old' } });
  });

  it('passes directory as a query parameter when configured', async () => {
    const fork = vi.fn().mockResolvedValue({ data: { id: 'ses_new' } });
    const client: ForkClientLike = { session: { fork } };
    const forker = new SdkSessionForker(client, 'H:/proj');

    await forker.fork({ sourceSessionId: 'ses_old', targetModel: freeModel('opencode/a-free') });

    expect(fork).toHaveBeenCalledWith({ path: { id: 'ses_old' }, query: { directory: 'H:/proj' } });
  });

  it('throws when the SDK returns no session id', async () => {
    const client: ForkClientLike = { session: { fork: vi.fn().mockResolvedValue({ data: {} }) } };
    const forker = new SdkSessionForker(client);

    await expect(
      forker.fork({ sourceSessionId: 'ses_old', targetModel: freeModel('opencode/a-free') })
    ).rejects.toThrow('no session id');
  });

  it('throws when the SDK returns an error', async () => {
    const client: ForkClientLike = {
      session: { fork: vi.fn().mockResolvedValue({ error: { message: 'not found' } }) }
    };
    const forker = new SdkSessionForker(client);

    await expect(
      forker.fork({ sourceSessionId: 'ses_old', targetModel: freeModel('opencode/a-free') })
    ).rejects.toThrow('not found');
  });
});

describe('HttpSessionForker', () => {
  it('POSTs to /session/{id}/fork and returns the new session id', async () => {
    const fetchImpl = vi.fn<FetchLike>().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ id: 'ses_http_new' })
    });
    const forker = new HttpSessionForker('http://127.0.0.1:4096/', fetchImpl);

    const result = await forker.fork({ sourceSessionId: 'ses_old', targetModel: freeModel('opencode/a-free') });

    expect(result).toEqual({ sessionId: 'ses_http_new', mode: 'http' });
    expect(fetchImpl).toHaveBeenCalledWith(
      'http://127.0.0.1:4096/session/ses_old/fork',
      expect.objectContaining({ method: 'POST' })
    );
  });

  it('adds the directory query parameter', async () => {
    const fetchImpl = vi.fn<FetchLike>().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ id: 'ses_x' })
    });
    const forker = new HttpSessionForker('http://127.0.0.1:4096', fetchImpl);

    await forker.fork({
      sourceSessionId: 'ses_old',
      targetModel: freeModel('opencode/a-free'),
      directory: 'H:/proj'
    });

    expect(fetchImpl.mock.calls[0]?.[0]).toContain('?directory=H%3A%2Fproj');
  });

  it('throws on non-OK HTTP status', async () => {
    const fetchImpl = vi.fn<FetchLike>().mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({})
    });
    const forker = new HttpSessionForker('http://127.0.0.1:4096', fetchImpl);

    await expect(
      forker.fork({ sourceSessionId: 'ses_old', targetModel: freeModel('opencode/a-free') })
    ).rejects.toThrow('HTTP 500');
  });

  it('throws when the response has no id', async () => {
    const fetchImpl = vi.fn<FetchLike>().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({})
    });
    const forker = new HttpSessionForker('http://127.0.0.1:4096', fetchImpl);

    await expect(
      forker.fork({ sourceSessionId: 'ses_old', targetModel: freeModel('opencode/a-free') })
    ).rejects.toThrow('missing session id');
  });
});

describe('SimulatedSessionForker', () => {
  it('reports mode simulated and unique ids', async () => {
    const forker = new SimulatedSessionForker();

    const a = await forker.fork({ sourceSessionId: 'ses_1', targetModel: freeModel('opencode/a-free') });
    const b = await forker.fork({ sourceSessionId: 'ses_1', targetModel: freeModel('opencode/a-free') });

    expect(a.mode).toBe('simulated');
    expect(a.sessionId).not.toBe(b.sessionId);
  });
});

describe('SessionRecovery forker integration', () => {
  it('records fork mode in the latest checkpoint metadata', async () => {
    const fork = vi.fn().mockResolvedValue({ data: { id: 'ses_real' } });
    const recovery = new SessionRecovery({}, new SdkSessionForker({ session: { fork } }));

    recovery.createCheckpoint(
      {
        taskGoal: 'goal',
        constraints: {},
        currentPlan: [],
        completedWork: [],
        pendingWork: [],
        changedFiles: [],
        testStatus: 'unknown',
        fallbackAttempts: 0
      },
      freeModel('opencode/a-free'),
      'ses_source'
    );

    const result = await recovery.forkSession('ses_source', freeModel('opencode/b-free'), {
      taskGoal: 'goal',
      constraints: {},
      currentPlan: [],
      completedWork: [],
      pendingWork: [],
      changedFiles: [],
      testStatus: 'unknown',
      fallbackAttempts: 0
    });

    expect(result.sessionId).toBe('ses_real');
    const meta = recovery.getLatestCheckpoint()?.metadata;
    expect(meta?.['forkMode']).toBe('sdk');
    expect(meta?.['forkedSessionId']).toBe('ses_real');
  });
});

describe('FallbackEngine with SDK fork', () => {
  function makeEngine(forker: SdkSessionForker): { engine: FallbackEngine; monitor: AvailabilityMonitor } {
    const monitor = new AvailabilityMonitor();
    const recovery = new SessionRecovery({}, forker);
    const engine = new FallbackEngine(
      new FallbackPolicy({ maxFallbackAttempts: 3 }),
      monitor,
      new AvailabilityVerifier(monitor, { requireExplicitAuth: false }),
      recovery
    );
    return { engine, monitor };
  }

  function makeContext(primary: NormalizedModel): Parameters<FallbackEngine['initialize']>[0] {
    return {
      taskGoal: 'task',
      constraints: {},
      currentPlan: [],
      completedWork: [],
      pendingWork: [],
      changedFiles: [],
      testStatus: 'unknown',
      originalModel: primary,
      originalSessionId: 'ses_source',
      fallbackAttempts: 0
    };
  }

  it('uses the SDK session id and reports forkMode sdk', async () => {
    const fork = vi.fn().mockResolvedValue({ data: { id: 'ses_forked' } });
    const { engine } = makeEngine(new SdkSessionForker({ session: { fork } }));
    const primary = freeModel('opencode/a-free');
    engine.initialize(makeContext(primary));
    engine.setCandidates([primary, freeModel('opencode/b-free')]);

    const result = await engine.handleFailure('QUOTA_EXHAUSTED', 0);

    expect(result.action).toBe('FALLBACK');
    expect(result.newSessionId).toBe('ses_forked');
    expect(result.forkMode).toBe('sdk');
    expect(engine.getCurrentSessionId()).toBe('ses_forked');
    expect(fork).toHaveBeenCalledTimes(1);
  });

  it('pauses with a checkpoint when the fork throws', async () => {
    const fork = vi.fn().mockRejectedValue(new Error('server down'));
    const { engine } = makeEngine(new SdkSessionForker({ session: { fork } }));
    const primary = freeModel('opencode/a-free');
    engine.initialize(makeContext(primary));
    engine.setCandidates([primary, freeModel('opencode/b-free')]);

    const result = await engine.handleFailure('QUOTA_EXHAUSTED', 0);

    expect(result.success).toBe(false);
    expect(result.action).toBe('PAUSE');
    expect(result.error).toBe('FORK_FAILED');
    expect(result.checkpoint).toBeDefined();
    // current session/model unchanged after failed fork
    expect(engine.getCurrentSessionId()).toBe('ses_source');
    expect(engine.getCurrentModel()?.id).toBe(primary.id);
  });

  it('never retries the fork more than once per failure', async () => {
    const fork = vi.fn().mockResolvedValue({ data: { id: 'ses_forked' } });
    const { engine } = makeEngine(new SdkSessionForker({ session: { fork } }));
    const primary = freeModel('opencode/a-free');
    engine.initialize(makeContext(primary));
    engine.setCandidates([primary, freeModel('opencode/b-free')]);

    await engine.handleFailure('QUOTA_EXHAUSTED', 0);
    expect(fork).toHaveBeenCalledTimes(1);
  });
});
