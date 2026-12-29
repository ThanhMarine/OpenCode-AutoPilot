import { describe, it, expect, beforeEach } from 'vitest';
import { FreePolicy, EligibilityStatus } from '../src/eligibility/free-policy.js';
import { FreeVerificationService } from '../src/eligibility/verification.js';
import { NormalizedModel, FreeVerificationResult } from '../src/discovery/types.js';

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

function createFreeVerificationResult(overrides: Partial<FreeVerificationResult> = {}): FreeVerificationResult {
  return {
    modelId: 'test/model',
    provider: 'test',
    status: 'ELIGIBLE',
    evidence: 'Free model',
    verifiedAt: new Date().toISOString(),
    method: 'catalog-suffix',
    ...overrides
  };
}

describe('FreePolicy', () => {
  let policy: FreePolicy;

  beforeEach(() => {
    policy = new FreePolicy();
  });

  it('returns ELIGIBLE for models with ELIGIBLE free status', () => {
    const model = createNormalizedModel({
      freeStatus: createFreeVerificationResult({ status: 'ELIGIBLE' })
    });

    const result = policy.evaluate(model);

    expect(result.status).toBe('ELIGIBLE');
    expect(result.reason).toContain('Free eligibility verified');
  });

  it('returns INELIGIBLE_PAID for models with INELIGIBLE_PAID free status', () => {
    const model = createNormalizedModel({
      freeStatus: createFreeVerificationResult({ status: 'INELIGIBLE_PAID' })
    });

    const result = policy.evaluate(model);

    expect(result.status).toBe('INELIGIBLE_PAID');
    expect(result.reason).toContain('explicitly paid');
  });

  it('returns INELIGIBLE_UNKNOWN for models with INELIGIBLE_UNKNOWN free status', () => {
    const model = createNormalizedModel({
      freeStatus: createFreeVerificationResult({ status: 'INELIGIBLE_UNKNOWN' })
    });

    const result = policy.evaluate(model);

    expect(result.status).toBe('INELIGIBLE_UNKNOWN');
    expect(result.reason).toContain('Pricing unknown');
  });

  it('returns INELIGIBLE_DISABLED for models with INELIGIBLE_DISABLED free status', () => {
    const model = createNormalizedModel({
      freeStatus: createFreeVerificationResult({ status: 'INELIGIBLE_DISABLED' })
    });

    const result = policy.evaluate(model);

    expect(result.status).toBe('INELIGIBLE_DISABLED');
    expect(result.reason).toContain('disabled');
  });

  it('filters eligible models correctly', () => {
    const models = [
      createNormalizedModel({ id: 'test/free-1', freeStatus: createFreeVerificationResult({ status: 'ELIGIBLE' }) }),
      createNormalizedModel({ id: 'test/free-2', freeStatus: createFreeVerificationResult({ status: 'ELIGIBLE' }) }),
      createNormalizedModel({ id: 'test/unknown', freeStatus: createFreeVerificationResult({ status: 'INELIGIBLE_UNKNOWN' }) }),
      createNormalizedModel({ id: 'test/paid', freeStatus: createFreeVerificationResult({ status: 'INELIGIBLE_PAID' }) })
    ];

    const eligible = policy.filterEligible(models);

    expect(eligible).toHaveLength(2);
    expect(eligible.every(m => m.id.startsWith('test/free'))).toBe(true);
  });

  it('isEligible static method works', () => {
    const eligibleResult = { status: 'ELIGIBLE' } as any;
    const ineligibleResult = { status: 'INELIGIBLE_UNKNOWN' } as any;

    expect(FreePolicy.isEligible(eligibleResult)).toBe(true);
    expect(FreePolicy.isEligible(ineligibleResult)).toBe(false);
  });

  it('getIneligibilityReason returns reason', () => {
    const result = { reason: 'Test reason' } as any;
    expect(FreePolicy.getIneligibilityReason(result)).toBe('Test reason');
  });

  it('includes timestamp in evaluation result', () => {
    const model = createNormalizedModel();
    const result = policy.evaluate(model);

    expect(result.evaluatedAt).toBeDefined();
    expect(new Date(result.evaluatedAt).getTime()).toBeLessThanOrEqual(Date.now());
  });
});

describe('FreeVerificationService', () => {
  let service: FreeVerificationService;
  let mockAdapter: {
    providerId: string;
    verifyFreeStatus: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    service = new FreeVerificationService({ recheckIntervalMs: 1000, allowStaleCache: true });
    mockAdapter = {
      providerId: 'mock',
      verifyFreeStatus: vi.fn()
    };
    service.registerAdapter(mockAdapter);
  });

  it('verifies model using registered adapter', async () => {
    const expectedResult = createFreeVerificationResult({ modelId: 'mock/model', provider: 'mock' });
    mockAdapter.verifyFreeStatus.mockResolvedValue(expectedResult);

    const result = await service.verify('mock/model', 'mock');

    expect(result).toEqual(expectedResult);
    expect(mockAdapter.verifyFreeStatus).toHaveBeenCalledWith('mock/model');
  });

  it('returns INELIGIBLE_UNKNOWN for unknown provider', async () => {
    const result = await service.verify('mock/model', 'unknown-provider');

    expect(result.status).toBe('INELIGIBLE_UNKNOWN');
    expect(result.evidence).toContain('No adapter registered');
  });

  it('caches verification results', async () => {
    const result1 = createFreeVerificationResult({ modelId: 'mock/model', verifiedAt: '2024-01-01T00:00:00.000Z' });
    const result2 = createFreeVerificationResult({ modelId: 'mock/model', verifiedAt: '2024-01-01T00:00:01.000Z' });
    mockAdapter.verifyFreeStatus
      .mockResolvedValueOnce(result1)
      .mockResolvedValueOnce(result2);

    await service.verify('mock/model', 'mock');
    await service.verify('mock/model', 'mock');

    expect(mockAdapter.verifyFreeStatus).toHaveBeenCalledTimes(1);
  });

  it('re-verifies after cache expires', async () => {
    const shortCacheService = new FreeVerificationService({ recheckIntervalMs: 10, allowStaleCache: true });
    shortCacheService.registerAdapter(mockAdapter);

    const result1 = createFreeVerificationResult({ verifiedAt: '2024-01-01T00:00:00.000Z' });
    const result2 = createFreeVerificationResult({ verifiedAt: '2024-01-01T00:00:00.010Z' });
    mockAdapter.verifyFreeStatus
      .mockResolvedValueOnce(result1)
      .mockResolvedValueOnce(result2);

    await shortCacheService.verify('mock/model', 'mock');
    await new Promise(r => setTimeout(r, 20));
    await shortCacheService.verify('mock/model', 'mock');

    expect(mockAdapter.verifyFreeStatus).toHaveBeenCalledTimes(2);
  });

  it('bypasses cache when allowStaleCache is false', async () => {
    const noCacheService = new FreeVerificationService({ recheckIntervalMs: 1000, allowStaleCache: false });
    noCacheService.registerAdapter(mockAdapter);

    const result1 = createFreeVerificationResult({ verifiedAt: '2024-01-01T00:00:00.000Z' });
    const result2 = createFreeVerificationResult({ verifiedAt: '2024-01-01T00:00:00.001Z' });
    mockAdapter.verifyFreeStatus
      .mockResolvedValueOnce(result1)
      .mockResolvedValueOnce(result2);

    await noCacheService.verify('mock/model', 'mock');
    await noCacheService.verify('mock/model', 'mock');

    expect(mockAdapter.verifyFreeStatus).toHaveBeenCalledTimes(2);
  });

  it('reverifyAll clears cache and re-verifies', async () => {
    const result1 = createFreeVerificationResult({ modelId: 'mock/1' });
    const result2 = createFreeVerificationResult({ modelId: 'mock/2' });
    mockAdapter.verifyFreeStatus
      .mockResolvedValueOnce(result1)
      .mockResolvedValueOnce(result2);

    await service.reverifyAll([
      { modelId: 'mock/1', providerId: 'mock' },
      { modelId: 'mock/2', providerId: 'mock' }
    ]);

    expect(mockAdapter.verifyFreeStatus).toHaveBeenCalledTimes(2);
  });

  it('clearCache empties cache', async () => {
    const result = createFreeVerificationResult();
    mockAdapter.verifyFreeStatus.mockResolvedValue(result);

    await service.verify('mock/model', 'mock');
    service.clearCache();
    await service.verify('mock/model', 'mock');

    expect(mockAdapter.verifyFreeStatus).toHaveBeenCalledTimes(2);
  });

  it('getCacheStats returns cache info', async () => {
    const result = createFreeVerificationResult({ modelId: 'mock/model' });
    mockAdapter.verifyFreeStatus.mockResolvedValue(result);

    await service.verify('mock/model', 'mock');
    const stats = service.getCacheStats();

    expect(stats.size).toBe(1);
    expect(stats.entries[0].key).toBe('mock:mock/model');
    expect(stats.entries[0].status).toBe('ELIGIBLE');
  });

  it('fails closed and does not cache when the adapter throws', async () => {
    mockAdapter.verifyFreeStatus.mockRejectedValue(new Error('network down with key sk-secret123'));

    const result = await service.verify('mock/model', 'mock');

    expect(result.status).toBe('INELIGIBLE_UNKNOWN');
    expect(result.evidence).toContain('Free verification failed');
    expect(result.evidence).not.toContain('sk-secret123');
    expect(service.getCacheStats().size).toBe(0);
    expect(mockAdapter.verifyFreeStatus).toHaveBeenCalledTimes(1);
  });

  it('drops a cached ELIGIBLE result after a failed re-verification', async () => {
    const shortCacheService = new FreeVerificationService({ recheckIntervalMs: 5, allowStaleCache: true });
    shortCacheService.registerAdapter(mockAdapter);
    const eligible = createFreeVerificationResult({ modelId: 'mock/model' });
    mockAdapter.verifyFreeStatus
      .mockResolvedValueOnce(eligible)
      .mockRejectedValueOnce(new Error('provider metadata unavailable'))
      .mockRejectedValueOnce(new Error('provider metadata still unavailable'));

    expect((await shortCacheService.verify('mock/model', 'mock')).status).toBe('ELIGIBLE');
    await new Promise(r => setTimeout(r, 10));

    const failed = await shortCacheService.verify('mock/model', 'mock');
    expect(failed.status).toBe('INELIGIBLE_UNKNOWN');
    expect(shortCacheService.getCacheStats().size).toBe(0);

    const again = await shortCacheService.verify('mock/model', 'mock');
    expect(again.status).toBe('INELIGIBLE_UNKNOWN');
    expect(mockAdapter.verifyFreeStatus).toHaveBeenCalledTimes(3);
  });
});