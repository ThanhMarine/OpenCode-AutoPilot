import { describe, it, expect, vi } from 'vitest';
import {
  inspectSwitchModelCapability,
  SdkV2SwitchModelAdapter
} from '../src/fallback/model-switch.js';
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
