import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, it, expect, vi } from 'vitest';
import {
  inspectSwitchModelCapability,
  SdkV2SwitchModelAdapter
} from '../src/fallback/model-switch.js';
import {
  assertSwitchModelProbeAuthorized,
  runSwitchModelProbe
} from '../src/fallback/switch-model-probe.js';
import { SessionRecovery } from '../src/fallback/recovery.js';
import type { NormalizedModel } from '../src/discovery/types.js';
import type { SessionForker } from '../src/fallback/forker.js';

function model(id: string): NormalizedModel {
  const provider = id.split('/')[0]!;
  return {
    id,
    provider,
    providerModelId: id.slice(provider.length + 1),
    displayName: id,
    pricing: 'free',
    freeStatus: {
      modelId: id,
      provider,
      status: 'ELIGIBLE',
      evidence: 'test fixture',
      verifiedAt: new Date().toISOString(),
      method: 'api-verification'
    },
    discoveredAt: new Date().toISOString(),
    rawEvidence: {}
  };
}

const context = {
  taskGoal: 'fix bug',
  constraints: {},
  currentPlan: [],
  completedWork: [],
  pendingWork: [],
  changedFiles: [],
  testStatus: 'unknown' as const,
  fallbackAttempts: 0
};

describe('v2 session.switchModel capability', () => {
  it('reports unavailable for the v1 fork-only client shape', () => {
    const capability = inspectSwitchModelCapability({
      session: { fork: vi.fn() }
    });

    expect(capability.available).toBe(false);
    expect(capability.verified).toBe(false);
    expect(capability.source).toBe('none');
    expect(capability.reason).toContain('fork');
  });

  it('detects client.v2.session.switchModel but never treats it as verified by itself', () => {
    const capability = inspectSwitchModelCapability({
      v2: { session: { switchModel: vi.fn() } }
    });

    expect(capability.available).toBe(true);
    expect(capability.verified).toBe(false);
    expect(capability.source).toBe('client.v2.session.switchModel');
    expect(capability.reason).toContain('live probe');
  });

  it('refuses to switch until a live probe verification record exists', async () => {
    const switchModel = vi.fn();
    const adapter = new SdkV2SwitchModelAdapter(
      { v2: { session: { switchModel } } },
      { verified: false }
    );

    expect(adapter.isVerified()).toBe(false);
    await expect(
      adapter.switchModel({ sessionId: 'ses_1', targetModel: model('openrouter/alt:free') })
    ).rejects.toThrow('not been runtime-verified');
    expect(switchModel).not.toHaveBeenCalled();
  });

  it('calls v2 switchModel with the generated SDK argument shape when verified', async () => {
    const switchModel = vi.fn().mockResolvedValue({ data: undefined });
    const adapter = new SdkV2SwitchModelAdapter(
      { v2: { session: { switchModel } } },
      { verified: true, verifiedAt: '2026-12-28T00:00:00.000Z' }
    );

    const result = await adapter.switchModel({
      sessionId: 'ses_1',
      targetModel: model('openrouter/alt:free')
    });

    expect(result).toEqual({ sessionId: 'ses_1', mode: 'switch-model' });
    expect(switchModel).toHaveBeenCalledWith({
      sessionID: 'ses_1',
      model: { id: 'alt:free', providerID: 'openrouter' }
    });
  });

  it('surfaces switchModel errors when verified', async () => {
    const switchModel = vi.fn().mockResolvedValue({
      error: { message: 'session not found', authorization: 'Bearer secret-value' }
    });
    const adapter = new SdkV2SwitchModelAdapter(
      { v2: { session: { switchModel } } },
      { verified: true }
    );

    await expect(
      adapter.switchModel({ sessionId: 'ses_missing', targetModel: model('openrouter/alt:free') })
    ).rejects.toThrow('v2 session.switchModel failed');
  });
});

describe('SessionRecovery switchModel strategy', () => {
  it('uses the verified switchModel adapter before the forker', async () => {
    const fork = vi.fn().mockResolvedValue({ sessionId: 'ses_fork', mode: 'sdk' });
    const forker: SessionForker = { fork };
    const recovery = new SessionRecovery({}, forker);
    const switchModel = vi.fn().mockResolvedValue({ sessionId: 'ses_1', mode: 'switch-model' });
    recovery.setModelSwitcher({ isVerified: () => true, switchModel });

    const result = await recovery.forkSession('ses_1', model('openrouter/alt:free'), context);

    expect(result).toEqual({ sessionId: 'ses_1', mode: 'switch-model' });
    expect(switchModel).toHaveBeenCalledTimes(1);
    expect(fork).not.toHaveBeenCalled();
  });

  it('falls back to the verified fork path when switchModel throws', async () => {
    const fork = vi.fn().mockResolvedValue({ sessionId: 'ses_fork', mode: 'sdk' });
    const forker: SessionForker = { fork };
    const recovery = new SessionRecovery({}, forker);
    recovery.setModelSwitcher({
      isVerified: () => true,
      switchModel: vi.fn().mockRejectedValue(new Error('unsupported'))
    });

    const result = await recovery.forkSession('ses_1', model('openrouter/alt:free'), context);

    expect(result).toEqual({ sessionId: 'ses_fork', mode: 'sdk' });
    expect(fork).toHaveBeenCalledTimes(1);
    expect(recovery.getLatestCheckpoint()).toBeNull();
  });

  it('keeps fork when switchModel is not verified', async () => {
    const fork = vi.fn().mockResolvedValue({ sessionId: 'ses_fork', mode: 'sdk' });
    const recovery = new SessionRecovery({}, { fork });
    const switchModel = vi.fn();
    recovery.setModelSwitcher({ isVerified: () => false, switchModel });

    const result = await recovery.forkSession('ses_1', model('openrouter/alt:free'), context);

    expect(result.mode).toBe('sdk');
    expect(switchModel).not.toHaveBeenCalled();
    expect(fork).toHaveBeenCalledTimes(1);
  });
});

describe('v2 switchModel live probe harness', () => {
  const modelA = { provider: 'opencode', providerModelId: 'model-a-free' };
  const modelB = { provider: 'opencode', providerModelId: 'model-b-free' };
  const number = '4271';

  function promptResponse(modelID: string, text: string) {
    return {
      data: {
        info: { sessionID: 'ses_probe', providerID: 'opencode', modelID, cost: 0 },
        parts: [{ type: 'text', text }]
      }
    };
  }

  it('refuses to run without explicit AUTHORIZED_TEST=true', () => {
    expect(() => assertSwitchModelProbeAuthorized({})).toThrow('AUTHORIZED_TEST=true');
    expect(() => assertSwitchModelProbeAuthorized({ AUTHORIZED_TEST: 'false' })).toThrow(
      'AUTHORIZED_TEST=true'
    );
    expect(() =>
      assertSwitchModelProbeAuthorized({ AUTHORIZED_TEST: 'true' })
    ).not.toThrow();
  });

  it('verifies same-session switch when model B answers with remembered context', async () => {
    const create = vi.fn().mockResolvedValue({ data: { id: 'ses_probe' } });
    const prompt = vi
      .fn()
      .mockResolvedValueOnce(promptResponse('model-a-free', 'ACK'))
      .mockResolvedValueOnce(promptResponse('model-b-free', number));
    const del = vi.fn().mockResolvedValue({ data: true });
    const switchModel = vi.fn().mockResolvedValue({ data: undefined });
    const client = {
      session: { create, prompt, delete: del },
      v2: { session: { switchModel } }
    };

    const evidence = await runSwitchModelProbe({ client, modelA, modelB, number });

    expect(evidence.verified).toBe(true);
    expect(evidence.switchSucceeded).toBe(true);
    expect(evidence.sameSessionId).toBe(true);
    expect(evidence.modelSwitched).toBe(true);
    expect(evidence.contextPreserved).toBe(true);
    expect(evidence.observedModel).toEqual({
      providerID: 'opencode',
      modelID: 'model-b-free'
    });
    expect(evidence.cleanup).toEqual({ sessionDeleted: true, error: null });
    expect(switchModel).toHaveBeenCalledWith({
      sessionID: 'ses_probe',
      model: { id: 'model-b-free', providerID: 'opencode' }
    });
    expect(prompt).toHaveBeenNthCalledWith(1, {
      path: { id: 'ses_probe' },
      body: {
        model: { providerID: 'opencode', modelID: 'model-a-free' },
        parts: [{ type: 'text', text: `Remember this number: ${number}. Reply with just: ACK` }]
      }
    });
    expect(prompt).toHaveBeenNthCalledWith(2, {
      path: { id: 'ses_probe' },
      body: {
        parts: [
          {
            type: 'text',
            text: 'What number did I ask you to remember? Reply with just the number.'
          }
        ]
      }
    });
    expect(del).toHaveBeenCalledWith({ path: { id: 'ses_probe' } });
  });

  it('redacts switch errors and skips the second prompt while still cleaning up', async () => {
    const create = vi.fn().mockResolvedValue({ data: { id: 'ses_probe' } });
    const prompt = vi.fn().mockResolvedValueOnce(promptResponse('model-a-free', 'ACK'));
    const del = vi.fn().mockResolvedValue({ data: true });
    const switchModel = vi.fn().mockResolvedValue({
      error: { message: 'Bearer secret-token-value123' }
    });
    const client = {
      session: { create, prompt, delete: del },
      v2: { session: { switchModel } }
    };

    const evidence = await runSwitchModelProbe({ client, modelA, modelB, number });

    expect(evidence.verified).toBe(false);
    expect(evidence.switchSucceeded).toBe(false);
    expect(evidence.switchError).not.toContain('secret-token-value123');
    expect(evidence.switchError).toContain('Bearer [redacted]');
    expect(evidence.sameSessionId).toBeNull();
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(evidence.cleanup).toEqual({ sessionDeleted: true, error: null });
    expect(evidence.verified).toBe(false);
  });

  it('does not verify when the second turn still reports the original model', async () => {
    const create = vi.fn().mockResolvedValue({ data: { id: 'ses_probe' } });
    const prompt = vi
      .fn()
      .mockResolvedValueOnce(promptResponse('model-a-free', 'ACK'))
      .mockResolvedValueOnce(promptResponse('model-a-free', number));
    const del = vi.fn().mockResolvedValue({ data: true });
    const switchModel = vi.fn().mockResolvedValue({ data: undefined });
    const client = {
      session: { create, prompt, delete: del },
      v2: { session: { switchModel } }
    };

    const evidence = await runSwitchModelProbe({ client, modelA, modelB, number });

    expect(evidence.switchSucceeded).toBe(true);
    expect(evidence.sameSessionId).toBe(true);
    expect(evidence.contextPreserved).toBe(true);
    expect(evidence.modelSwitched).toBe(false);
    expect(evidence.verified).toBe(false);
  });

  it('does not verify when cleanup fails', async () => {
    const create = vi.fn().mockResolvedValue({ data: { id: 'ses_probe' } });
    const prompt = vi
      .fn()
      .mockResolvedValueOnce(promptResponse('model-a-free', 'ACK'))
      .mockResolvedValueOnce(promptResponse('model-b-free', number));
    const del = vi.fn().mockResolvedValue({ error: { message: 'delete failed' } });
    const switchModel = vi.fn().mockResolvedValue({ data: undefined });
    const client = {
      session: { create, prompt, delete: del },
      v2: { session: { switchModel } }
    };

    const evidence = await runSwitchModelProbe({ client, modelA, modelB, number });

    expect(evidence.cleanup.sessionDeleted).toBe(false);
    expect(evidence.cleanup.error).toContain('delete failed');
    expect(evidence.verified).toBe(false);
  });

  it('captures thrown Error name/message/data instead of serializing to {}', async () => {
    const create = vi.fn().mockResolvedValue({ data: { id: 'ses_probe' } });
    const prompt = vi.fn().mockResolvedValueOnce(promptResponse('model-a-free', 'ACK'));
    const del = vi.fn().mockResolvedValue({ data: true });
    const thrown = Object.assign(new Error('Unexpected server error'), {
      name: 'UnknownError',
      data: { message: 'Unexpected server error', ref: 'err_test123', statusCode: 500 }
    });
    const switchModel = vi.fn().mockRejectedValue(thrown);
    const client = {
      session: { create, prompt, delete: del },
      v2: { session: { switchModel } }
    };

    const evidence = await runSwitchModelProbe({ client, modelA, modelB, number });

    expect(evidence.error).not.toBe('{}');
    expect(evidence.error).toContain('UnknownError');
    expect(evidence.error).toContain('Unexpected server error');
    expect(evidence.error).toContain('err_test123');
    expect(evidence.switchSucceeded).toBe(false);
    expect(evidence.verified).toBe(false);
    expect(evidence.cleanup).toEqual({ sessionDeleted: true, error: null });
  });

  it('formats structured switch error name/data and redacts secrets', async () => {
    const create = vi.fn().mockResolvedValue({ data: { id: 'ses_probe' } });
    const prompt = vi.fn().mockResolvedValueOnce(promptResponse('model-a-free', 'ACK'));
    const del = vi.fn().mockResolvedValue({ data: true });
    const switchModel = vi.fn().mockResolvedValue({
      error: {
        name: 'UnknownError',
        data: { message: 'Bearer secret-token-value123', ref: 'err_abc', statusCode: 500 }
      }
    });
    const client = {
      session: { create, prompt, delete: del },
      v2: { session: { switchModel } }
    };

    const evidence = await runSwitchModelProbe({ client, modelA, modelB, number });

    expect(evidence.switchSucceeded).toBe(false);
    expect(evidence.switchError).toContain('UnknownError');
    expect(evidence.switchError).toContain('err_abc');
    expect(evidence.switchError).toContain('Bearer [redacted]');
    expect(evidence.switchError).not.toContain('secret-token-value123');
    expect(evidence.verified).toBe(false);
  });

  it('returns unavailable evidence without creating a session when switchModel is absent', async () => {
    const create = vi.fn();
    const client = { session: { create, prompt: vi.fn(), delete: vi.fn() } };

    const evidence = await runSwitchModelProbe({ client, modelA, modelB, number });

    expect(evidence.capability.available).toBe(false);
    expect(evidence.verified).toBe(false);
    expect(evidence.error).toContain('fork');
    expect(create).not.toHaveBeenCalled();
  });

  it('uses a separate v2 client for switchModel while recording the root client capability', async () => {
    const create = vi.fn().mockResolvedValue({ data: { id: 'ses_probe' } });
    const prompt = vi
      .fn()
      .mockResolvedValueOnce(promptResponse('model-a-free', 'ACK'))
      .mockResolvedValueOnce(promptResponse('model-b-free', number));
    const del = vi.fn().mockResolvedValue({ data: true });
    const switchModel = vi.fn().mockResolvedValue({ data: undefined });
    const legacyClient = { session: { create, prompt, delete: del } };
    const v2Client = { v2: { session: { switchModel } } };

    const evidence = await runSwitchModelProbe({
      client: legacyClient,
      switchClient: v2Client,
      modelA,
      modelB,
      number
    });

    expect(evidence.runtimeCapability.available).toBe(false);
    expect(evidence.capability.available).toBe(true);
    expect(evidence.capability.source).toBe('client.v2.session.switchModel');
    expect(evidence.verified).toBe(true);
    expect(switchModel).toHaveBeenCalledWith({
      sessionID: 'ses_probe',
      model: { id: 'model-b-free', providerID: 'opencode' }
    });
    expect(del).toHaveBeenCalledWith({ path: { id: 'ses_probe' } });
  });

  it('CLI script refuses to start without AUTHORIZED_TEST=true', () => {
    const env = { ...process.env };
    delete env['AUTHORIZED_TEST'];
    const result = spawnSync(process.execPath, [resolve('scripts/probe-switch-model.mjs')], {
      cwd: resolve('.'),
      env,
      encoding: 'utf8',
      timeout: 15_000
    });

    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('AUTHORIZED_TEST=true');
  });
});
