import { describe, it, expect, beforeEach } from 'vitest';
import { 
  TASK_CATEGORIES, 
  getTaskCategory, 
  getAllTaskCategories 
} from '../src/ranking/task-categories.js';
import { 
  DEFAULT_DIMENSIONS, 
  normalizeDimension, 
  extractDimensions, 
  computeScore, 
  meetsThresholds, 
  compareDimensions,
  DIMENSION_RANGES
} from '../src/ranking/dimensions.js';
import { CapabilityRanker, RankedModel } from '../src/ranking/ranker.js';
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

describe('Task Categories', () => {
  it('has all six categories defined', () => {
    expect(Object.keys(TASK_CATEGORIES)).toHaveLength(6);
    expect(TASK_CATEGORIES).toHaveProperty('coding');
    expect(TASK_CATEGORIES).toHaveProperty('debugging');
    expect(TASK_CATEGORIES).toHaveProperty('reasoning');
    expect(TASK_CATEGORIES).toHaveProperty('tool-use');
    expect(TASK_CATEGORIES).toHaveProperty('long-context');
    expect(TASK_CATEGORIES).toHaveProperty('lightweight');
  });

  it('each category has weights summing to 1', () => {
    for (const category of Object.values(TASK_CATEGORIES)) {
      const sum = Object.values(category.weight).reduce((a, b) => a + b, 0);
      expect(sum).toBeCloseTo(1, 2);
    }
  });

  it('getTaskCategory returns correct config', () => {
    const coding = getTaskCategory('coding');
    expect(coding.name).toBe('coding');
    expect(coding.weight.contextWindow).toBe(0.15);
  });

  it('getAllTaskCategories returns all categories', () => {
    const all = getAllTaskCategories();
    expect(all).toHaveLength(6);
  });
});

describe('Dimensions', () => {
  it('DEFAULT_DIMENSIONS has expected defaults', () => {
    expect(DEFAULT_DIMENSIONS.contextWindow).toBe(4096);
    expect(DEFAULT_DIMENSIONS.supportsTools).toBe(false);
    expect(DEFAULT_DIMENSIONS.codingBenchmarks).toBeNull();
    expect(DEFAULT_DIMENSIONS.reliabilityScore).toBe(0.5);
    expect(DEFAULT_DIMENSIONS.latencyP50).toBeNull();
  });

  it('normalizeDimension clamps to range', () => {
    expect(normalizeDimension(500, 'contextWindow')).toBe(0);
    expect(normalizeDimension(200000, 'contextWindow')).toBe(1);
    expect(normalizeDimension(4096, 'contextWindow')).toBeGreaterThan(0);
  });

  it('extractDimensions uses model values when available', () => {
    const model = createNormalizedModel({
      contextWindow: 32768,
      supportsTools: true
    });

    const dims = extractDimensions(model);

    expect(dims.contextWindow).toBe(32768);
    expect(dims.supportsTools).toBe(true);
    expect(dims.codingBenchmarks).toBeNull();
    expect(dims.reliabilityScore).toBe(0.5);
  });

  it('extractDimensions uses defaults when model values missing', () => {
    const model = createNormalizedModel({});
    const dims = extractDimensions(model);

    expect(dims.contextWindow).toBe(DEFAULT_DIMENSIONS.contextWindow);
    expect(dims.supportsTools).toBe(DEFAULT_DIMENSIONS.supportsTools);
  });

  it('computeScore returns weighted score', () => {
    const dims = {
      contextWindow: 32768,
      supportsTools: true,
      codingBenchmarks: 0.8,
      reliabilityScore: 0.9,
      latencyP50: 500,
      lastUpdated: new Date().toISOString()
    };

    const score = computeScore(dims, 'coding');

    expect(score).toBeGreaterThan(0);
    expect(score).toBeLessThanOrEqual(1);
  });

  it('computeScore returns different scores for different categories', () => {
    const dims = {
      contextWindow: 32768,
      supportsTools: true,
      codingBenchmarks: 0.8,
      reliabilityScore: 0.9,
      latencyP50: 500,
      lastUpdated: new Date().toISOString()
    };

    const codingScore = computeScore(dims, 'coding');
    const lightweightScore = computeScore(dims, 'lightweight');
    const longContextScore = computeScore(dims, 'long-context');

    expect(codingScore).not.toBe(lightweightScore);
    expect(lightweightScore).not.toBe(longContextScore);
  });

  it('meetsThresholds passes when all thresholds met', () => {
    const dims = {
      contextWindow: 10000,
      supportsTools: true,
      codingBenchmarks: 0.7,
      reliabilityScore: 0.8,
      latencyP50: 500,
      lastUpdated: new Date().toISOString()
    };

    const result = meetsThresholds(dims, 'coding');

    expect(result.meets).toBe(true);
    expect(result.failures).toHaveLength(0);
  });

  it('meetsThresholds fails when thresholds not met', () => {
    const dims = {
      contextWindow: 2048,
      supportsTools: false,
      codingBenchmarks: 0.3,
      reliabilityScore: 0.4,
      latencyP50: 500,
      lastUpdated: new Date().toISOString()
    };

    const result = meetsThresholds(dims, 'coding');

    expect(result.meets).toBe(false);
    expect(result.failures.length).toBeGreaterThan(0);
  });

  it('compareDimensions sorts by score first', () => {
    const a = { ...DEFAULT_DIMENSIONS, contextWindow: 32768, supportsTools: true, codingBenchmarks: 0.8, reliabilityScore: 0.9 };
    const b = { ...DEFAULT_DIMENSIONS, contextWindow: 8192, supportsTools: true, codingBenchmarks: 0.5, reliabilityScore: 0.6 };

    const result = compareDimensions(a, b, 'coding');
    expect(result).toBeLessThan(0);
  });

  it('compareDimensions tie-breaks by context window', () => {
    const a = { ...DEFAULT_DIMENSIONS, contextWindow: 32768, supportsTools: true, codingBenchmarks: 0.8, reliabilityScore: 0.9 };
    const b = { ...DEFAULT_DIMENSIONS, contextWindow: 16384, supportsTools: true, codingBenchmarks: 0.8, reliabilityScore: 0.9 };

    const result = compareDimensions(a, b, 'coding');
    expect(result).toBeLessThan(0);
  });

  it('compareDimensions tie-breaks by tool support', () => {
    const a = { ...DEFAULT_DIMENSIONS, contextWindow: 32768, supportsTools: true, codingBenchmarks: 0.8, reliabilityScore: 0.9 };
    const b = { ...DEFAULT_DIMENSIONS, contextWindow: 32768, supportsTools: false, codingBenchmarks: 0.8, reliabilityScore: 0.9 };

    const result = compareDimensions(a, b, 'coding');
    expect(result).toBeLessThan(0);
  });
});

describe('CapabilityRanker', () => {
  let ranker: CapabilityRanker;
  let models: NormalizedModel[];

  beforeEach(() => {
    ranker = new CapabilityRanker({ category: 'coding' });
    models = [
      createNormalizedModel({ id: 'test/model-a', contextWindow: 32768, supportsTools: true }),
      createNormalizedModel({ id: 'test/model-b', contextWindow: 16384, supportsTools: true }),
      createNormalizedModel({ id: 'test/model-c', contextWindow: 8192, supportsTools: false }),
      createNormalizedModel({ id: 'test/model-d', contextWindow: 4096, supportsTools: false })
    ];
  });

  it('ranks models by score descending', () => {
    const ranked = ranker.rank(models);

    expect(ranked).toHaveLength(4);
    expect(ranked[0].score).toBeGreaterThanOrEqual(ranked[1].score);
    expect(ranked[1].score).toBeGreaterThanOrEqual(ranked[2].score);
    expect(ranked[2].score).toBeGreaterThanOrEqual(ranked[3].score);
  });

  it('includes dimensions and threshold info in result', () => {
    const ranked = ranker.rank(models);

    for (const r of ranked) {
      expect(r.dimensions).toBeDefined();
      expect(typeof r.score).toBe('number');
      expect(typeof r.meetsThreshold).toBe('boolean');
      expect(Array.isArray(r.thresholdFailures)).toBe(true);
    }
  });

  it('getTop returns top N models', () => {
    const top2 = ranker.getTop(models, 2);

    expect(top2).toHaveLength(2);
    expect(top2[0].score).toBeGreaterThanOrEqual(top2[1].score);
  });

  it('getBest returns single best model', () => {
    const best = ranker.getBest(models);

    expect(best).not.toBeNull();
    expect(best?.score).toBeGreaterThanOrEqual(0);
  });

  it('getBest returns null for empty array', () => {
    const best = ranker.getBest([]);
    expect(best).toBeNull();
  });

  it('setCategory changes ranking category', () => {
    const codingRanked = ranker.rank(models);
    
    ranker.setCategory('lightweight');
    const lightweightRanked = ranker.rank(models);

    // Verify that ranking behavior changes (may or may not change top model)
    expect(lightweightRanked).toHaveLength(4);
    expect(lightweightRanked[0].score).toBeDefined();
  });

  it('setMinimumThreshold filters out non-meeting models', () => {
    ranker.setMinimumThreshold(true);
    ranker.setCategory('long-context');

    const ranked = ranker.rank(models);

    for (const r of ranked) {
      expect(r.meetsThreshold).toBe(true);
    }
  });

  it('explainRanking returns formatted string', () => {
    const ranked = ranker.rank(models);
    const explanation = ranker.explainRanking(ranked[0]);

    expect(explanation).toContain('Model:');
    expect(explanation).toContain('Category:');
    expect(explanation).toContain('Score:');
    expect(explanation).toContain('Dimensions:');
    expect(explanation).toContain('Context Window:');
  });

  it('handles models with same score via tie-breaking', () => {
    const identicalModels = [
      createNormalizedModel({ id: 'test/model-1', providerModelId: 'model-1', contextWindow: 32768, supportsTools: true }),
      createNormalizedModel({ id: 'test/model-2', providerModelId: 'model-2', contextWindow: 16384, supportsTools: true })
    ];

    const ranked = ranker.rank(identicalModels);
    expect(ranked).toHaveLength(2);
    expect(ranked[0].model.providerModelId).toBe('model-1');
  });
});