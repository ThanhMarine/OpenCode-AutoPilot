import { describe, it, expect, beforeEach, vi } from 'vitest';
import { 
  AvailabilityState, 
  isValidTransition, 
  isTransientState, 
  isPermanentState, 
  isCooldownState,
  getDefaultRetryDelay,
  TRANSIENT_STATES,
  PERMANENT_STATES,
  COOLDOWN_STATES
} from '../src/availability/states.js';
import { AvailabilityMonitor } from '../src/availability/monitor.js';
import { AvailabilityVerifier } from '../src/availability/verifier.js';
import { classifyErrorSignals } from '../src/availability/classification.js';

describe('Availability States', () => {
  it('has all required states', () => {
    const states: AvailabilityState[] = [
      'AVAILABLE',
      'RATE_LIMITED',
      'QUOTA_EXHAUSTED',
      'PROVIDER_UNAVAILABLE',
      'MODEL_UNAVAILABLE',
      'AUTH_ERROR',
      'REQUEST_REJECTED',
      'UNKNOWN',
      'COOLDOWN'
    ];
    
    for (const state of states) {
      expect(typeof state).toBe('string');
    }
  });

  it('allows valid transitions', () => {
    expect(isValidTransition('AVAILABLE', 'RATE_LIMITED')).toBe(true);
    expect(isValidTransition('RATE_LIMITED', 'AVAILABLE')).toBe(true);
    expect(isValidTransition('AVAILABLE', 'COOLDOWN')).toBe(true);
    expect(isValidTransition('COOLDOWN', 'AVAILABLE')).toBe(true);
    expect(isValidTransition('QUOTA_EXHAUSTED', 'AVAILABLE')).toBe(true);
  });

  it('rejects invalid transitions', () => {
    expect(isValidTransition('AVAILABLE', 'INVALID')).toBe(false);
    expect(isValidTransition('QUOTA_EXHAUSTED', 'RATE_LIMITED')).toBe(false);
  });

  it('allows same-state transitions', () => {
    expect(isValidTransition('AVAILABLE', 'AVAILABLE')).toBe(true);
    expect(isValidTransition('COOLDOWN', 'COOLDOWN')).toBe(true);
  });

  it('identifies transient states', () => {
    expect(isTransientState('RATE_LIMITED')).toBe(true);
    expect(isTransientState('PROVIDER_UNAVAILABLE')).toBe(true);
    expect(isTransientState('MODEL_UNAVAILABLE')).toBe(true);
    expect(isTransientState('REQUEST_REJECTED')).toBe(true);
    expect(isTransientState('UNKNOWN')).toBe(true);
    expect(isTransientState('AVAILABLE')).toBe(false);
    expect(isTransientState('QUOTA_EXHAUSTED')).toBe(false);
    expect(isTransientState('AUTH_ERROR')).toBe(false);
    expect(isTransientState('COOLDOWN')).toBe(false);
  });

  it('identifies permanent states', () => {
    expect(isPermanentState('QUOTA_EXHAUSTED')).toBe(true);
    expect(isPermanentState('AUTH_ERROR')).toBe(true);
    expect(isPermanentState('AVAILABLE')).toBe(false);
    expect(isPermanentState('RATE_LIMITED')).toBe(false);
  });

  it('identifies cooldown states', () => {
    expect(isCooldownState('COOLDOWN')).toBe(true);
    expect(isCooldownState('AVAILABLE')).toBe(false);
  });

  it('calculates retry delays with exponential backoff', () => {
    expect(getDefaultRetryDelay('RATE_LIMITED', 0)).toBe(60000);
    expect(getDefaultRetryDelay('RATE_LIMITED', 1)).toBe(120000);
    expect(getDefaultRetryDelay('RATE_LIMITED', 2)).toBe(240000);
    
    expect(getDefaultRetryDelay('PROVIDER_UNAVAILABLE', 0)).toBe(30000);
    expect(getDefaultRetryDelay('QUOTA_EXHAUSTED', 0)).toBe(3600000);
    expect(getDefaultRetryDelay('AUTH_ERROR', 0)).toBe(0);
  });

  it('caps retry delays at max', () => {
    const delay = getDefaultRetryDelay('RATE_LIMITED', 10);
    expect(delay).toBeLessThanOrEqual(3600000);
  });
});

describe('AvailabilityMonitor', () => {
  let monitor: AvailabilityMonitor;

  beforeEach(() => {
    monitor = new AvailabilityMonitor({ maxRetries: 3, defaultCooldownMs: 1000, maxCooldownMs: 5000 });
  });

  it('gets and sets status', () => {
    monitor.setStatus({
      modelId: 'test/model',
      provider: 'test',
      state: 'AVAILABLE',
      changedAt: new Date().toISOString(),
      reason: 'Initial'
    });

    const status = monitor.getStatus('test/model', 'test');
    expect(status).toBeDefined();
    expect(status?.state).toBe('AVAILABLE');
  });

  it('returns undefined for unknown model', () => {
    expect(monitor.getStatus('unknown/model', 'test')).toBeUndefined();
  });

  it('filters available models', () => {
    monitor.setStatus({ modelId: 'test/a', provider: 'test', state: 'AVAILABLE', changedAt: new Date().toISOString(), reason: 'ok' });
    monitor.setStatus({ modelId: 'test/b', provider: 'test', state: 'RATE_LIMITED', changedAt: new Date().toISOString(), reason: 'rate limited' });
    monitor.setStatus({ modelId: 'test/c', provider: 'test', state: 'AVAILABLE', changedAt: new Date().toISOString(), reason: 'ok' });

    const available = monitor.getAvailableModels();
    expect(available).toHaveLength(2);
    expect(available.every(s => s.state === 'AVAILABLE')).toBe(true);
  });

  it('records success and transitions to AVAILABLE', () => {
    monitor.setStatus({ modelId: 'test/model', provider: 'test', state: 'RATE_LIMITED', changedAt: new Date().toISOString(), reason: 'rate limited' });
    
    monitor.recordSuccess('test/model', 'test');
    
    const status = monitor.getStatus('test/model', 'test');
    expect(status?.state).toBe('AVAILABLE');
    expect(status?.previousState).toBe('RATE_LIMITED');
  });

  it('records failure and increments retry count', () => {
    monitor.recordFailure('test/model', 'test', 'RATE_LIMITED', 'Rate limited');
    
    const status = monitor.getStatus('test/model', 'test');
    expect(status?.state).toBe('RATE_LIMITED');
    expect(monitor.getRetryCount('test/model', 'test')).toBe(1);
  });

  it('transitions to COOLDOWN after max retries', () => {
    monitor.recordFailure('test/model', 'test', 'RATE_LIMITED', 'Rate limited');
    monitor.recordFailure('test/model', 'test', 'RATE_LIMITED', 'Rate limited');
    monitor.recordFailure('test/model', 'test', 'RATE_LIMITED', 'Rate limited');
    
    const status = monitor.getStatus('test/model', 'test');
    expect(status?.state).toBe('COOLDOWN');
    expect(status?.cooldownUntil).toBeDefined();
  });

  it('tracks retry counts separately per model', () => {
    monitor.recordFailure('test/model-a', 'test', 'RATE_LIMITED', 'Rate limited');
    monitor.recordFailure('test/model-a', 'test', 'RATE_LIMITED', 'Rate limited');
    monitor.recordFailure('test/model-b', 'test', 'RATE_LIMITED', 'Rate limited');
    
    expect(monitor.getRetryCount('test/model-a', 'test')).toBe(2);
    expect(monitor.getRetryCount('test/model-b', 'test')).toBe(1);
  });

  it('detects cooldown status', () => {
    monitor.recordFailure('test/model', 'test', 'RATE_LIMITED', 'Rate limited');
    monitor.recordFailure('test/model', 'test', 'RATE_LIMITED', 'Rate limited');
    monitor.recordFailure('test/model', 'test', 'RATE_LIMITED', 'Rate limited');
    
    expect(monitor.isInCooldown('test/model', 'test')).toBe(true);
  });

  it('returns stats summary', () => {
    monitor.setStatus({ modelId: 'test/a', provider: 'test', state: 'AVAILABLE', changedAt: new Date().toISOString(), reason: 'ok' });
    monitor.setStatus({ modelId: 'test/b', provider: 'test', state: 'RATE_LIMITED', changedAt: new Date().toISOString(), reason: 'rate limited' });
    monitor.setStatus({ modelId: 'test/c', provider: 'test', state: 'COOLDOWN', changedAt: new Date().toISOString(), reason: 'cooldown' });
    
    const stats = monitor.getStats();
    expect(stats.total).toBe(3);
    expect(stats.available).toBe(1);
    expect(stats.byState.AVAILABLE).toBe(1);
    expect(stats.byState.RATE_LIMITED).toBe(1);
    expect(stats.byState.COOLDOWN).toBe(1);
    expect(stats.inCooldown).toBe(1);
  });

  it('clears specific model', () => {
    monitor.setStatus({ modelId: 'test/a', provider: 'test', state: 'AVAILABLE', changedAt: new Date().toISOString(), reason: 'ok' });
    monitor.setStatus({ modelId: 'test/b', provider: 'test', state: 'AVAILABLE', changedAt: new Date().toISOString(), reason: 'ok' });
    
    monitor.clear('test/a', 'test');
    
    expect(monitor.getStatus('test/a', 'test')).toBeUndefined();
    expect(monitor.getStatus('test/b', 'test')).toBeDefined();
  });

  it('clears all', () => {
    monitor.setStatus({ modelId: 'test/a', provider: 'test', state: 'AVAILABLE', changedAt: new Date().toISOString(), reason: 'ok' });
    monitor.clear();
    
    expect(monitor.getAllStatuses()).toHaveLength(0);
  });

  it('rejects invalid state transitions', () => {
    monitor.setStatus({ modelId: 'test/model', provider: 'test', state: 'AVAILABLE', changedAt: new Date().toISOString(), reason: 'ok' });
    
    // Try invalid transition: AVAILABLE -> QUOTA_EXHAUSTED is valid
    // But QUOTA_EXHAUSTED -> RATE_LIMITED is NOT valid
    monitor.setStatus({ modelId: 'test/model', provider: 'test', state: 'QUOTA_EXHAUSTED', changedAt: new Date().toISOString(), reason: 'quota' });
    
    // This should be rejected
    monitor.setStatus({ modelId: 'test/model', provider: 'test', state: 'RATE_LIMITED', changedAt: new Date().toISOString(), reason: 'rate' });
    
    const status = monitor.getStatus('test/model', 'test');
    expect(status?.state).toBe('QUOTA_EXHAUSTED');
  });
});

describe('AvailabilityVerifier', () => {
  let monitor: AvailabilityMonitor;
  let verifier: AvailabilityVerifier;

  beforeEach(() => {
    monitor = new AvailabilityMonitor();
    verifier = new AvailabilityVerifier(monitor, { 
      requireExplicitAuth: false,
      testPrompt: 'test'
    });
  });

  it('returns UNKNOWN when not authorized', async () => {
    const authorizedVerifier = new AvailabilityVerifier(monitor, { requireExplicitAuth: true });
    
    // Mock isAuthorized to return false
    vi.spyOn(authorizedVerifier as any, 'isAuthorized').mockReturnValue(false);
    
    const result = await authorizedVerifier.verify('test/model', 'test');
    
    expect(result.state).toBe('UNKNOWN');
    expect(result.success).toBe(false);
    expect(result.reason).toContain('not authorized');
  });

  it('runs probes asynchronously and records success without blocking', async () => {
    const probeRunner = vi.fn().mockResolvedValue({ stdout: 'OK', stderr: '' });
    monitor.setStatus({
      modelId: 'test/model',
      provider: 'test',
      state: 'RATE_LIMITED',
      changedAt: new Date().toISOString(),
      reason: 'initial fixture'
    });
    const asyncVerifier = new AvailabilityVerifier(monitor, {
      requireExplicitAuth: false,
      probeRunner
    });

    const pending = asyncVerifier.verify('test/model', 'test');
    expect(pending).toBeInstanceOf(Promise);
    const result = await pending;

    expect(result.state).toBe('AVAILABLE');
    expect(result.success).toBe(true);
    expect(probeRunner).toHaveBeenCalledWith('test/model', 'Say OK if you can respond.', 30000);
    expect(monitor.getStatus('test/model', 'test')?.state).toBe('AVAILABLE');
  });

  it('classifies failed probe runs through the shared classifier', async () => {
    const error = Object.assign(new Error('command failed'), {
      stderr: '429 Too Many Requests'
    });
    const probeRunner = vi.fn().mockRejectedValue(error);
    const asyncVerifier = new AvailabilityVerifier(monitor, {
      requireExplicitAuth: false,
      probeRunner
    });

    const result = await asyncVerifier.verify('test/model', 'test');

    expect(result.state).toBe('RATE_LIMITED');
    expect(result.success).toBe(false);
    expect(monitor.getStatus('test/model', 'test')?.state).toBe('RATE_LIMITED');
  });

  it('awaits a non-busy delay between sequential verifications', async () => {
    const probeRunner = vi.fn().mockResolvedValue({ stdout: 'OK', stderr: '' });
    const sleep = vi.fn().mockResolvedValue(undefined);
    const asyncVerifier = new AvailabilityVerifier(monitor, {
      requireExplicitAuth: false,
      probeRunner,
      sleep,
      delayBetweenMs: 25
    });

    const results = await asyncVerifier.verifyMultiple([
      { modelId: 'test/a', provider: 'test' },
      { modelId: 'test/b', provider: 'test' }
    ]);

    expect(results).toHaveLength(2);
    expect(results.every(r => r.success)).toBe(true);
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep).toHaveBeenCalledWith(25);
  });

  it('classifies rate limit errors', () => {
    const error = new Error('Rate limit exceeded');
    (error as any).stderr = '429 Too Many Requests';
    
    const { state, reason } = (verifier as any).classifyError(error);
    expect(state).toBe('RATE_LIMITED');
  });

  it('classifies quota exhausted errors', () => {
    const error = new Error('Quota exhausted');
    (error as any).stderr = 'Insufficient credits';
    
    const { state, reason } = (verifier as any).classifyError(error);
    expect(state).toBe('QUOTA_EXHAUSTED');
  });

  it('classifies auth errors', () => {
    const error = new Error('Unauthorized');
    (error as any).stderr = '401 Invalid API key';
    
    const { state, reason } = (verifier as any).classifyError(error);
    expect(state).toBe('AUTH_ERROR');
  });

  it('classifies model unavailable errors', () => {
    const error = new Error('Model not found');
    (error as any).stderr = 'Model does not exist';
    
    const { state, reason } = (verifier as any).classifyError(error);
    expect(state).toBe('MODEL_UNAVAILABLE');
  });

  it('classifies provider unavailable errors', () => {
    const error = new Error('Provider down');
    (error as any).stderr = '503 Service Unavailable';
    
    const { state, reason } = (verifier as any).classifyError(error);
    expect(state).toBe('PROVIDER_UNAVAILABLE');
  });

  it('classifies timeout errors', () => {
    const error = new Error('Timeout');
    (error as any).stderr = 'Request timed out';
    
    const { state, reason } = (verifier as any).classifyError(error);
    expect(state).toBe('REQUEST_REJECTED');
  });

  it('defaults to UNKNOWN for unrecognized errors', () => {
    const error = new Error('Some weird error');
    (error as any).stderr = 'Unknown problem';
    
    const { state, reason } = (verifier as any).classifyError(error);
    expect(state).toBe('UNKNOWN');
  });
});

describe('classifyErrorSignals (quota / rate-limit)', () => {
  it('classifies provider code containing QUOTA as QUOTA_EXHAUSTED', () => {
    const result = classifyErrorSignals({ name: 'ApiError', code: 'QUOTA_EXCEEDED', message: 'quota exceeded' });
    expect(result.state).toBe('QUOTA_EXHAUSTED');
    expect(result.reason).toContain('Quota exhausted');
  });

  it('classifies provider code containing EXHAUSTED as QUOTA_EXHAUSTED', () => {
    const result = classifyErrorSignals({ name: 'ApiError', code: 'INSUFFICIENT_QUOTA', message: 'insufficient quota' });
    expect(result.state).toBe('QUOTA_EXHAUSTED');
  });

  it('classifies provider code containing BILLING as QUOTA_EXHAUSTED', () => {
    const result = classifyErrorSignals({ name: 'ApiError', code: 'BILLING_NOT_ENABLED', message: 'billing not enabled' });
    expect(result.state).toBe('QUOTA_EXHAUSTED');
  });

  it('classifies HTTP status 402 as QUOTA_EXHAUSTED', () => {
    const result = classifyErrorSignals({ name: 'ApiError', statusCode: 402, message: 'payment required' });
    expect(result.state).toBe('QUOTA_EXHAUSTED');
  });

  it('classifies HTTP status 403 with quota text as QUOTA_EXHAUSTED', () => {
    const result = classifyErrorSignals({ name: 'ApiError', statusCode: 403, message: 'quota exhausted for this model' });
    expect(result.state).toBe('QUOTA_EXHAUSTED');
  });

  it('classifies HTTP status 403 without quota text as REQUEST_REJECTED', () => {
    const result = classifyErrorSignals({ name: 'ApiError', statusCode: 403, message: 'forbidden' });
    expect(result.state).toBe('REQUEST_REJECTED');
  });

  it('classifies provider code containing RATE as RATE_LIMITED', () => {
    const result = classifyErrorSignals({ name: 'ApiError', code: 'RATE_LIMIT_EXCEEDED', message: 'too many requests' });
    expect(result.state).toBe('RATE_LIMITED');
  });

  it('classifies HTTP status 429 as RATE_LIMITED', () => {
    const result = classifyErrorSignals({ name: 'ApiError', statusCode: 429, message: 'too many requests' });
    expect(result.state).toBe('RATE_LIMITED');
    expect(result.retryAfterMs).toBeUndefined();
  });

  it('extracts retry-after header for RATE_LIMITED', () => {
    const result = classifyErrorSignals({
      name: 'ApiError',
      statusCode: 429,
      message: 'too many requests',
      responseHeaders: { 'retry-after': '30' }
    });
    expect(result.state).toBe('RATE_LIMITED');
    expect(result.retryAfterMs).toBe(30000);
  });

  it('classifies text containing quota as QUOTA_EXHAUSTED', () => {
    const result = classifyErrorSignals({ name: 'ApiError', message: 'Your quota has been exhausted' });
    expect(result.state).toBe('QUOTA_EXHAUSTED');
  });

  it('classifies text containing insufficient credits as QUOTA_EXHAUSTED', () => {
    const result = classifyErrorSignals({ name: 'ApiError', message: 'insufficient credits remaining' });
    expect(result.state).toBe('QUOTA_EXHAUSTED');
  });

  it('classifies text containing billing as QUOTA_EXHAUSTED', () => {
    const result = classifyErrorSignals({ name: 'ApiError', message: 'billing account not found' });
    expect(result.state).toBe('QUOTA_EXHAUSTED');
  });

  it('classifies HTTP status 401 as AUTH_ERROR', () => {
    const result = classifyErrorSignals({ name: 'ApiError', statusCode: 401, message: 'invalid api key' });
    expect(result.state).toBe('AUTH_ERROR');
  });

  it('classifies provider code containing AUTH as AUTH_ERROR', () => {
    const result = classifyErrorSignals({ name: 'ApiError', code: 'UNAUTHORIZED', message: 'unauthorized' });
    expect(result.state).toBe('AUTH_ERROR');
  });

  it('classifies retryable flag without specific match as PROVIDER_UNAVAILABLE', () => {
    const result = classifyErrorSignals({ name: 'ApiError', message: 'something failed', isRetryable: true });
    expect(result.state).toBe('PROVIDER_UNAVAILABLE');
  });

  it('defaults to UNKNOWN for unrecognized errors', () => {
    const result = classifyErrorSignals({ name: 'ApiError', message: 'some weird error' });
    expect(result.state).toBe('UNKNOWN');
  });
});