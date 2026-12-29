import { describe, it, expect, beforeEach, vi } from 'vitest';
import { FallbackPolicy, type RotationIntent } from '../src/fallback/policy.js';
import { FallbackEngine } from '../src/fallback/engine.js';
import { SessionRecovery, RecoveryCheckpoint } from '../src/fallback/recovery.js';
import { AvailabilityMonitor, AvailabilityVerifier } from '../src/availability/index.js';
import { NormalizedModel, FreeVerificationResult } from '../src/discovery/types.js';
import { AvailabilityState } from '../src/availability/states.js';

function createNormalizedModel(overrides: Partial<NormalizedModel> = {}): NormalizedModel {
  const freeStatus: FreeVerificationResult = {
    modelId: 'test',
    provider: 'test',
    status: 'ELIGIBLE',
    evidence: 'Free model',
    verifiedAt: new Date().toISOString(),
    method: 'catalog-suffix'
  };

  return {
    id: 'test/model',
    provider: 'test',
    providerModelId: 'model',
    displayName: 'Test Model',
    pricing: 'free',
    freeStatus,
    discoveredAt: new Date().toISOString(),
    rawEvidence: {},
    ...overrides
  };
}

function createFallbackContext(overrides: Partial<any> = {}): any {
  return {
    taskGoal: 'Test task',
    constraints: {},
    currentPlan: ['step 1', 'step 2'],
    completedWork: ['done 1'],
    pendingWork: ['todo 1'],
    changedFiles: ['file1.ts'],
    testStatus: 'passing',
    originalModel: createNormalizedModel(),
    originalSessionId: 'session-123',
    fallbackAttempts: 0,
    ...overrides
  };
}

describe('FallbackPolicy', () => {
  let policy: FallbackPolicy;
  let eligibleModels: NormalizedModel[];

  beforeEach(() => {
    policy = new FallbackPolicy({ maxRetriesBeforeCooldown: 3, maxFallbackAttempts: 3 });
    eligibleModels = [
      createNormalizedModel({ id: 'test/model-1', providerModelId: 'model-1' }),
      createNormalizedModel({ id: 'test/model-2', providerModelId: 'model-2' }),
      createNormalizedModel({ id: 'test/model-3', providerModelId: 'model-3' })
    ];
  });

  it('returns RETRY for transient failure with retries remaining', () => {
    const failedModel = createNormalizedModel({ id: 'test/failed' });
    
    const decision = policy.decide(failedModel, 'RATE_LIMITED', eligibleModels, 0, 0);
    
    expect(decision.action).toBe('RETRY');
    expect(decision.reason).toContain('RATE_LIMITED');
    expect(decision.retryAfterMs).toBeGreaterThan(0);
  });

  it('returns RETRY for PROVIDER_UNAVAILABLE with retries remaining', () => {
    const failedModel = createNormalizedModel({ id: 'test/failed' });
    
    const decision = policy.decide(failedModel, 'PROVIDER_UNAVAILABLE', eligibleModels, 1, 0);
    
    expect(decision.action).toBe('RETRY');
  });

  it('returns FALLBACK for RATE_LIMITED after max retries with alternatives', () => {
    const failedModel = createNormalizedModel({ id: 'test/failed' });
    
    const decision = policy.decide(failedModel, 'RATE_LIMITED', eligibleModels, 3, 0);
    
    expect(decision.action).toBe('FALLBACK');
    expect(decision.selectedModel).toBeDefined();
  });

  it('returns COOLDOWN for RATE_LIMITED after max retries with no alternatives', () => {
    const failedModel = createNormalizedModel({ id: 'test/failed' });
    
    const decision = policy.decide(failedModel, 'RATE_LIMITED', [], 3, 0);
    
    expect(decision.action).toBe('COOLDOWN');
    expect(decision.cooldownUntil).toBeDefined();
  });

  it('returns FALLBACK for PROVIDER_UNAVAILABLE after max retries with alternatives', () => {
    const failedModel = createNormalizedModel({ id: 'test/failed' });

    const decision = policy.decide(failedModel, 'PROVIDER_UNAVAILABLE', eligibleModels, 3, 0);

    expect(decision.action).toBe('FALLBACK');
    expect(decision.selectedModel).toBeDefined();
  });

  it('returns FALLBACK for UNKNOWN after max retries with alternatives', () => {
    const failedModel = createNormalizedModel({ id: 'test/failed' });

    const decision = policy.decide(failedModel, 'UNKNOWN', eligibleModels, 3, 0);

    expect(decision.action).toBe('FALLBACK');
    expect(decision.selectedModel).toBeDefined();
  });

  it('returns COOLDOWN for PROVIDER_UNAVAILABLE after max retries with no alternatives', () => {
    const failedModel = createNormalizedModel({ id: 'test/failed' });

    const decision = policy.decide(failedModel, 'PROVIDER_UNAVAILABLE', [], 3, 0);

    expect(decision.action).toBe('COOLDOWN');
  });

  it('returns FALLBACK for QUOTA_EXHAUSTED with alternatives', () => {
    const failedModel = createNormalizedModel({ id: 'test/failed' });
    
    const decision = policy.decide(failedModel, 'QUOTA_EXHAUSTED', eligibleModels, 0, 0);
    
    expect(decision.action).toBe('FALLBACK');
    expect(decision.selectedModel).toBeDefined();
    expect(decision.selectedModel?.id).not.toBe(failedModel.id);
  });

  it('returns FALLBACK for AUTH_ERROR with alternatives', () => {
    const failedModel = createNormalizedModel({ id: 'test/failed' });
    
    const decision = policy.decide(failedModel, 'AUTH_ERROR', eligibleModels, 0, 0);
    
    expect(decision.action).toBe('FALLBACK');
  });

  it('returns FALLBACK for MODEL_UNAVAILABLE with alternatives', () => {
    const failedModel = createNormalizedModel({ id: 'test/failed' });
    
    const decision = policy.decide(failedModel, 'MODEL_UNAVAILABLE', eligibleModels, 0, 0);
    
    expect(decision.action).toBe('FALLBACK');
  });

  it('returns FALLBACK for RATE_LIMITED after max retries with alternatives', () => {
    const failedModel = createNormalizedModel({ id: 'test/failed' });
    
    const decision = policy.decide(failedModel, 'RATE_LIMITED', eligibleModels, 3, 0);
    
    expect(decision.action).toBe('FALLBACK');
  });

  it('returns PAUSE when max fallback attempts reached', () => {
    const failedModel = createNormalizedModel({ id: 'test/failed' });
    
    const decision = policy.decide(failedModel, 'QUOTA_EXHAUSTED', eligibleModels, 0, 3);
    
    expect(decision.action).toBe('PAUSE');
    expect(decision.reason).toContain('Max fallback attempts');
  });

  it('returns PAUSE when no eligible models', () => {
    const failedModel = createNormalizedModel({ id: 'test/failed' });
    
    const decision = policy.decide(failedModel, 'QUOTA_EXHAUSTED', [], 0, 0);
    
    expect(decision.action).toBe('PAUSE');
    expect(decision.reason).toContain('No eligible free models');
  });

  it('returns PAUSE for permanent failure with no alternatives', () => {
    const failedModel = createNormalizedModel({ id: 'test/failed' });
    
    const decision = policy.decide(failedModel, 'AUTH_ERROR', [], 0, 0);
    
    expect(decision.action).toBe('PAUSE');
  });

  it('excludes failed model from alternatives', () => {
    const failedModel = createNormalizedModel({ id: 'test/model-1' });
    const models = [failedModel, createNormalizedModel({ id: 'test/model-2' })];
    
    const decision = policy.decide(failedModel, 'QUOTA_EXHAUSTED', models, 0, 0);
    
    expect(decision.selectedModel?.id).not.toBe(failedModel.id);
  });

  it('preserves ranked candidate order instead of sorting by verification time', () => {
    const failedModel = createNormalizedModel({ id: 'test/failed' });
    const olderButHigherRanked = createNormalizedModel({
      id: 'test/higher-ranked',
      freeStatus: {
        modelId: 'test/higher-ranked',
        provider: 'test',
        status: 'ELIGIBLE',
        evidence: 'Free model',
        verifiedAt: new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString(),
        method: 'api-verification'
      }
    });
    const newerLowerRanked = createNormalizedModel({
      id: 'test/lower-ranked',
      freeStatus: {
        modelId: 'test/lower-ranked',
        provider: 'test',
        status: 'ELIGIBLE',
        evidence: 'Free model',
        verifiedAt: new Date().toISOString(),
        method: 'api-verification'
      }
    });

    const decision = policy.decide(
      failedModel,
      'QUOTA_EXHAUSTED',
      [olderButHigherRanked, newerLowerRanked],
      0,
      0
    );

    // The old verification date is intentionally far in the past (expired by
    // default TTL), so only the fresh candidate is selectable here.
    expect(decision.selectedModel?.id).toBe('test/lower-ranked');

    const freshHigherRanked = createNormalizedModel({
      id: 'test/fresh-higher-ranked',
      freeStatus: {
        modelId: 'test/fresh-higher-ranked',
        provider: 'test',
        status: 'ELIGIBLE',
        evidence: 'Free model',
        verifiedAt: new Date(Date.now() - 1000).toISOString(),
        method: 'api-verification'
      }
    });
    const decision2 = policy.decide(
      failedModel,
      'QUOTA_EXHAUSTED',
      [freshHigherRanked, newerLowerRanked],
      0,
      0
    );
    expect(decision2.selectedModel?.id).toBe('test/fresh-higher-ranked');
  });

  it('rotationPending matching model skips RETRY and falls back to replacement', () => {
    const failedModel = createNormalizedModel({ id: 'test/model-1' });
    const rotation: RotationIntent = {
      fromModel: 'test/model-1',
      toModel: 'test/model-2',
      reason: 'free verification expired',
      detectedAt: new Date().toISOString()
    };

    // Even with 0 retries used (well below max), rotation should force FALLBACK.
    const decision = policy.decide(
      failedModel,
      'RATE_LIMITED',
      eligibleModels,
      0,
      0,
      rotation
    );

    expect(decision.action).toBe('FALLBACK');
    expect(decision.selectedModel?.id).toBe('test/model-2');
    expect(decision.reason).toContain('Rotation pending');
  });

  it('rotationPending matching model with no replacement returns PAUSE', () => {
    const failedModel = createNormalizedModel({ id: 'test/model-1' });
    const rotation: RotationIntent = {
      fromModel: 'test/model-1',
      toModel: null,
      reason: 'no verified free replacement available',
      detectedAt: new Date().toISOString()
    };

    const decision = policy.decide(
      failedModel,
      'RATE_LIMITED',
      eligibleModels,
      0,
      0,
      rotation
    );

    expect(decision.action).toBe('PAUSE');
    expect(decision.selectedModel).toBeUndefined();
    expect(decision.reason).toContain('no verified free replacement');
  });

  it('rotationPending with non-matching model falls back to normal RETRY logic', () => {
    const failedModel = createNormalizedModel({ id: 'test/other' });
    const rotation: RotationIntent = {
      fromModel: 'test/model-1',
      toModel: 'test/model-2',
      reason: 'free verification expired',
      detectedAt: new Date().toISOString()
    };

    const decision = policy.decide(
      failedModel,
      'RATE_LIMITED',
      eligibleModels,
      0,
      0,
      rotation
    );

    expect(decision.action).toBe('RETRY');
  });

  it('rotationPending with replacement not in eligible models returns PAUSE', () => {
    const failedModel = createNormalizedModel({ id: 'test/model-1' });
    const rotation: RotationIntent = {
      fromModel: 'test/model-1',
      toModel: 'test/unknown-model',
      reason: 'model became paid',
      detectedAt: new Date().toISOString()
    };

    const decision = policy.decide(
      failedModel,
      'QUOTA_EXHAUSTED',
      eligibleModels,
      0,
      0,
      rotation
    );

    expect(decision.action).toBe('PAUSE');
    expect(decision.selectedModel).toBeUndefined();
  });
});

describe('SessionRecovery', () => {
  let recovery: SessionRecovery;
  let context: any;
  let model: NormalizedModel;

  beforeEach(() => {
    recovery = new SessionRecovery({ maxCheckpointHistory: 5 });
    context = createFallbackContext();
    model = createNormalizedModel({ id: 'test/model' });
  });

  it('creates checkpoint with all context data', () => {
    const checkpoint = recovery.createCheckpoint(context, model, 'session-123');
    
    expect(checkpoint.taskGoal).toBe('Test task');
    expect(checkpoint.constraints).toEqual({});
    expect(checkpoint.currentPlan).toEqual(['step 1', 'step 2']);
    expect(checkpoint.completedWork).toEqual(['done 1']);
    expect(checkpoint.pendingWork).toEqual(['todo 1']);
    expect(checkpoint.changedFiles).toEqual(['file1.ts']);
    expect(checkpoint.testStatus).toBe('passing');
    expect(checkpoint.modelId).toBe('test/model');
    expect(checkpoint.sessionId).toBe('session-123');
    expect(checkpoint.fallbackAttempt).toBe(0);
    expect(checkpoint.timestamp).toBeDefined();
  });

  it('stores checkpoints in history', () => {
    recovery.createCheckpoint(context, model, 'session-1');
    recovery.createCheckpoint(context, model, 'session-2');
    recovery.createCheckpoint(context, model, 'session-3');
    
    const checkpoints = recovery.getCheckpoints();
    expect(checkpoints).toHaveLength(3);
  });

  it('limits checkpoint history', () => {
    for (let i = 0; i < 7; i++) {
      recovery.createCheckpoint(context, model, `session-${i}`);
    }
    
    const checkpoints = recovery.getCheckpoints();
    expect(checkpoints).toHaveLength(5);
  });

  it('returns latest checkpoint', () => {
    recovery.createCheckpoint(context, model, 'session-1');
    recovery.createCheckpoint(context, model, 'session-2');
    
    const latest = recovery.getLatestCheckpoint();
    expect(latest?.sessionId).toBe('session-2');
  });

  it('returns null for latest when empty', () => {
    expect(recovery.getLatestCheckpoint()).toBeNull();
  });

  it('finds checkpoint by session ID', () => {
    recovery.createCheckpoint(context, model, 'session-target');
    
    const found = recovery.getCheckpointBySessionId('session-target');
    expect(found).toBeDefined();
    expect(found?.sessionId).toBe('session-target');
  });

  it('returns null for unknown session ID', () => {
    expect(recovery.getCheckpointBySessionId('unknown')).toBeNull();
  });

  it('exports and imports checkpoints', () => {
    const checkpoint = recovery.createCheckpoint(context, model, 'session-export');
    const json = recovery.exportCheckpoint(checkpoint);
    
    const imported = recovery.importCheckpoint(json);
    expect(imported.sessionId).toBe('session-export');
    expect(imported.taskGoal).toBe('Test task');
  });

  it('clears checkpoints', () => {
    recovery.createCheckpoint(context, model, 'session-1');
    recovery.clearCheckpoints();
    
    expect(recovery.getCheckpoints()).toHaveLength(0);
  });

  it('forkSession returns the forker result', async () => {
    const result = await recovery.forkSession('session-original', model, context);

    expect(result.sessionId).toContain('sim-session-original');
    expect(result.mode).toBe('simulated');
    expect(recovery.getLastFork()).toEqual(result);
  });
});

describe('FallbackEngine', () => {
  let engine: FallbackEngine;
  let policy: FallbackPolicy;
  let monitor: AvailabilityMonitor;
  let verifier: AvailabilityVerifier;
  let recovery: SessionRecovery;
  let context: any;
  let model: NormalizedModel;

  beforeEach(() => {
    policy = new FallbackPolicy({ maxRetriesBeforeCooldown: 2, maxFallbackAttempts: 2 });
    monitor = new AvailabilityMonitor();
    verifier = new AvailabilityVerifier(monitor, { requireExplicitAuth: false });
    recovery = new SessionRecovery();
    engine = new FallbackEngine(policy, monitor, verifier, recovery);
    
    model = createNormalizedModel({ id: 'test/original' });
    context = createFallbackContext({ originalModel: model });
  });

  it('initializes with context', () => {
    engine.initialize(context);
    
    expect(engine.getCurrentModel()).toBe(model);
    expect(engine.getCurrentSessionId()).toBe('session-123');
    expect(engine.getContext()?.taskGoal).toBe('Test task');
  });

  it('handles RETRY action', async () => {
    engine.initialize(context);
    
    const result = await engine.handleFailure('RATE_LIMITED', 0);
    
    expect(result.success).toBe(true);
    expect(result.action).toBe('RETRY');
    expect(result.reason).toContain('RATE_LIMITED');
  });

  it('handles COOLDOWN action after max retries', async () => {
    engine.initialize(context);
    
    const result = await engine.handleFailure('RATE_LIMITED', 2);
    
    expect(result.success).toBe(true);
    expect(result.action).toBe('COOLDOWN');
    expect(result.cooldownUntil).toBeDefined();
  });

  it('handles FALLBACK action for QUOTA_EXHAUSTED', async () => {
    engine.initialize(context);
    
    const altModel = createNormalizedModel({ id: 'test/alternative' });
    // Mock getEligibleAlternatives to return alternative
    (engine as any).getEligibleAlternatives = vi.fn().mockReturnValue([altModel]);
    
    const result = await engine.handleFailure('QUOTA_EXHAUSTED', 0);
    
    expect(result.success).toBe(true);
    expect(result.action).toBe('FALLBACK');
    expect(result.newModel).toBeDefined();
    expect(result.newSessionId).toBeDefined();
    expect(result.checkpoint).toBeDefined();
    expect(engine.getCurrentModel()?.id).toBe('test/alternative');
    expect(engine.getContext()?.fallbackAttempts).toBe(1);
  });

  it('handles PAUSE when no alternatives', async () => {
    engine.initialize(context);
    (engine as any).getEligibleAlternatives = vi.fn().mockReturnValue([]);
    
    const result = await engine.handleFailure('QUOTA_EXHAUSTED', 0);
    
    expect(result.success).toBe(false);
    expect(result.action).toBe('PAUSE');
    expect(result.checkpoint).toBeDefined();
  });

  it('creates checkpoint on fallback', async () => {
    engine.initialize(context);
    const altModel = createNormalizedModel({ id: 'test/alternative' });
    (engine as any).getEligibleAlternatives = vi.fn().mockReturnValue([altModel]);
    
    const result = await engine.handleFailure('QUOTA_EXHAUSTED', 0);
    
    expect(result.checkpoint).toBeDefined();
    expect(result.checkpoint?.taskGoal).toBe('Test task');
    expect(result.checkpoint?.modelId).toBe('test/original');
    expect(result.checkpoint?.fallbackAttempt).toBe(0);
  });

  it('creates checkpoint on pause', async () => {
    engine.initialize(context);
    (engine as any).getEligibleAlternatives = vi.fn().mockReturnValue([]);
    
    const result = await engine.handleFailure('QUOTA_EXHAUSTED', 0);
    
    expect(result.checkpoint).toBeDefined();
    expect(result.checkpoint?.fallbackAttempt).toBe(0);
  });

  it('increments fallback attempts on fallback', async () => {
    engine.initialize(context);
    const altModel1 = createNormalizedModel({ id: 'test/alternative-1' });
    const altModel2 = createNormalizedModel({ id: 'test/alternative-2' });
    (engine as any).getEligibleAlternatives = vi.fn()
      .mockReturnValueOnce([altModel1, altModel2])
      .mockReturnValueOnce([altModel2]);
    
    await engine.handleFailure('QUOTA_EXHAUSTED', 0);
    await engine.handleFailure('QUOTA_EXHAUSTED', 0);
    
    expect(engine.getContext()?.fallbackAttempts).toBe(2);
  });

  it('updates current model and session on fallback', async () => {
    engine.initialize(context);
    const altModel = createNormalizedModel({ id: 'test/alternative' });
    (engine as any).getEligibleAlternatives = vi.fn().mockReturnValue([altModel]);
    
    await engine.handleFailure('QUOTA_EXHAUSTED', 0);
    
    expect(engine.getCurrentModel()?.id).toBe('test/alternative');
    expect(engine.getCurrentSessionId()).not.toBe('session-123');
  });
});