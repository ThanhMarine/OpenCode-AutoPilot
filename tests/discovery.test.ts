import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ModelRegistry } from '../src/discovery/model-registry.js';
import { ModelCatalog } from '../src/discovery/catalog.js';
import { NormalizedModel, ProviderAdapter, ModelMetadata, FreeVerificationResult } from '../src/discovery/types.js';

// Mock adapter for testing
class MockAdapter implements ProviderAdapter {
  readonly providerId = 'mock';
  readonly providerName = 'Mock Provider';
  private models: ModelMetadata[];
  private shouldThrow = false;

  constructor(models: ModelMetadata[] = []) {
    this.models = models;
  }

  setModels(models: ModelMetadata[]): void {
    this.models = models;
  }

  setShouldThrow(shouldThrow: boolean): void {
    this.shouldThrow = shouldThrow;
  }

  async discoverModels(): Promise<ModelMetadata[]> {
    if (this.shouldThrow) throw new Error('Discovery failed');
    return [...this.models];
  }

  async getModelMetadata(modelId: string): Promise<ModelMetadata | null> {
    return this.models.find(m => m.id === modelId) ?? null;
  }

  async verifyFreeStatus(modelId: string): Promise<FreeVerificationResult> {
    const model = this.models.find(m => m.id === modelId);
    if (!model) {
      return {
        modelId,
        provider: this.providerId,
        status: 'INELIGIBLE_UNKNOWN',
        evidence: 'Not found',
        verifiedAt: new Date().toISOString(),
        method: 'catalog-suffix'
      };
    }
    const isFree = model.pricing === 'free';
    return {
      modelId,
      provider: this.providerId,
      status: isFree ? 'ELIGIBLE' : 'INELIGIBLE_UNKNOWN',
      evidence: isFree ? 'Free model' : 'Unknown pricing',
      verifiedAt: new Date().toISOString(),
      method: 'catalog-suffix'
    };
  }
}

function createMockModel(overrides: Partial<ModelMetadata> = {}): ModelMetadata {
  return {
    id: 'mock/test-model',
    displayName: 'Test Model',
    provider: 'mock',
    providerModelId: 'test-model',
    pricing: 'unknown',
    freeIndicator: 'none',
    discoveredAt: new Date().toISOString(),
    rawEvidence: {},
    ...overrides
  };
}

describe('ModelRegistry', () => {
  let registry: ModelRegistry;
  let mockAdapter: MockAdapter;

  beforeEach(() => {
    registry = new ModelRegistry();
    mockAdapter = new MockAdapter();
    // Replace the default adapters
    (registry as any).adapters.clear();
    registry.registerAdapter(mockAdapter);
  });

  it('discovers models from registered adapters', async () => {
    const models = [
      createMockModel({ id: 'mock/model-1', providerModelId: 'model-1' }),
      createMockModel({ id: 'mock/model-2', providerModelId: 'model-2' })
    ];
    mockAdapter.setModels(models);

    const result = await registry.discoverAll();

    expect(result).toHaveLength(2);
    expect(result.map(m => m.id)).toEqual(['mock/model-1', 'mock/model-2']);
  });

  it('normalizes models with free status', async () => {
    const models = [
      createMockModel({ id: 'mock/free-model', providerModelId: 'free-model', pricing: 'free' }),
      createMockModel({ id: 'mock/paid-model', providerModelId: 'paid-model', pricing: 'paid' })
    ];
    mockAdapter.setModels(models);

    const result = await registry.discoverAll();

    expect(result[0].freeStatus.status).toBe('ELIGIBLE');
    expect(result[1].freeStatus.status).toBe('INELIGIBLE_UNKNOWN');
  });

  it('deduplicates models by ID', async () => {
    const model = createMockModel({ id: 'mock/duplicate', providerModelId: 'duplicate' });
    mockAdapter.setModels([model, model]);

    const result = await registry.discoverAll();

    expect(result).toHaveLength(1);
  });

  it('keeps newer model when deduplicating', async () => {
    const oldModel = createMockModel({
      id: 'mock/versioned',
      providerModelId: 'versioned',
      discoveredAt: '2024-01-01T00:00:00.000Z'
    });
    const newModel = createMockModel({
      id: 'mock/versioned',
      providerModelId: 'versioned',
      discoveredAt: '2024-12-31T00:00:00.000Z'
    });
    mockAdapter.setModels([oldModel, newModel]);

    const result = await registry.discoverAll();

    expect(result).toHaveLength(1);
    expect(result[0].discoveredAt).toBe('2024-12-31T00:00:00.000Z');
  });

  it('returns eligible models only', async () => {
    const models = [
      createMockModel({ id: 'mock/free-1', pricing: 'free' }),
      createMockModel({ id: 'mock/free-2', pricing: 'free' }),
      createMockModel({ id: 'mock/unknown', pricing: 'unknown' })
    ];
    mockAdapter.setModels(models);

    await registry.discoverAll();
    const eligible = registry.getEligibleModels();

    expect(eligible).toHaveLength(2);
    expect(eligible.every(m => m.freeStatus.status === 'ELIGIBLE')).toBe(true);
  });

  it('filters by provider', async () => {
    const mockModelsData = [createMockModel({ id: 'mock/model-1', provider: 'mock' })];
    const otherModelsData = [createMockModel({ id: 'other/model-1', provider: 'other' })];

    mockAdapter.setModels(mockModelsData);

    // Add another adapter for 'other' with different providerId
    const otherAdapter = new MockAdapter(otherModelsData);
    (otherAdapter as any).providerId = 'other';
    (otherAdapter as any).providerName = 'Other Provider';
    registry.registerAdapter(otherAdapter);

    await registry.discoverAll();
    const mockModels = registry.getModelsByProvider('mock');
    const otherModels = registry.getModelsByProvider('other');

    expect(mockModels).toHaveLength(1);
    expect(otherModels).toHaveLength(1);
  });

  it('excludes models whose free verification lease expired', async () => {
    const staleAdapter: ProviderAdapter = {
      providerId: 'stale',
      providerName: 'Stale',
      discoverModels: async () => [createMockModel({ id: 'stale/model', provider: 'stale', pricing: 'free' })],
      getModelMetadata: async () => null,
      verifyFreeStatus: async modelId => ({
        modelId,
        provider: 'stale',
        status: 'ELIGIBLE',
        evidence: 'old verification',
        verifiedAt: new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString(),
        method: 'api-verification'
      })
    };
    registry.registerAdapter(staleAdapter);

    await registry.discoverAll();

    expect(registry.getAllModels().some(m => m.id === 'stale/model')).toBe(true);
    expect(registry.getEligibleModels().some(m => m.id === 'stale/model')).toBe(false);
  });

  it('handles adapter errors gracefully', async () => {
    mockAdapter.setShouldThrow(true);

    const result = await registry.discoverAll();

    expect(result).toHaveLength(0);
  });

  it('records discovery history', async () => {
    const models = [createMockModel({ id: 'mock/model-1' })];
    mockAdapter.setModels(models);

    await registry.discoverAll();
    const history = registry.getDiscoveryHistory();

    expect(history).toHaveLength(1);
    expect(history[0].provider).toBe('mock');
    expect(history[0].modelCount).toBe(1);
  });

  it('clears registry', async () => {
    mockAdapter.setModels([createMockModel({ id: 'mock/model-1' })]);
    await registry.discoverAll();

    registry.clear();

    expect(registry.getAllModels()).toHaveLength(0);
    expect(registry.getDiscoveryHistory()).toHaveLength(0);
  });
});

describe('ModelCatalog', () => {
  let catalog: ModelCatalog;
  let mockAdapter: MockAdapter;

  beforeEach(() => {
    mockAdapter = new MockAdapter();
    const registry = new ModelRegistry();
    (registry as any).adapters.clear();
    registry.registerAdapter(mockAdapter);
    catalog = new ModelCatalog(registry);
  });

  it('refreshes and returns models', async () => {
    mockAdapter.setModels([createMockModel({ id: 'mock/model-1' })]);

    const models = await catalog.refresh();

    expect(models).toHaveLength(1);
  });

  it('returns all models', async () => {
    mockAdapter.setModels([
      createMockModel({ id: 'mock/model-1' }),
      createMockModel({ id: 'mock/model-2' })
    ]);
    await catalog.refresh();

    expect(catalog.getAll()).toHaveLength(2);
  });

  it('returns eligible models', async () => {
    mockAdapter.setModels([
      createMockModel({ id: 'mock/free', pricing: 'free' }),
      createMockModel({ id: 'mock/unknown', pricing: 'unknown' })
    ]);
    await catalog.refresh();

    expect(catalog.getEligible()).toHaveLength(1);
    expect(catalog.getEligible()[0].id).toBe('mock/free');
  });

  it('returns models by provider', async () => {
    mockAdapter.setModels([createMockModel({ id: 'mock/model-1', provider: 'mock' })]);
    await catalog.refresh();

    const models = catalog.getByProvider('mock');
    expect(models).toHaveLength(1);
  });

  it('returns model by ID', async () => {
    mockAdapter.setModels([createMockModel({ id: 'mock/specific' })]);
    await catalog.refresh();

    const model = catalog.getById('mock/specific');
    expect(model).toBeDefined();
    expect(model?.id).toBe('mock/specific');
  });

  it('returns undefined for missing model', async () => {
    mockAdapter.setModels([createMockModel({ id: 'mock/existing' })]);
    await catalog.refresh();

    expect(catalog.getById('mock/missing')).toBeUndefined();
  });

  it('tracks last discovery time', async () => {
    expect(catalog.getLastDiscoveryTime()).toBeNull();

    mockAdapter.setModels([createMockModel({ id: 'mock/model-1' })]);
    await catalog.refresh();

    expect(catalog.getLastDiscoveryTime()).toBeInstanceOf(Date);
  });

  it('returns discovery history', async () => {
    mockAdapter.setModels([createMockModel({ id: 'mock/model-1' })]);
    await catalog.refresh();

    const history = catalog.getDiscoveryHistory();
    expect(history).toHaveLength(1);
  });
});