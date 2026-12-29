import { describe, it, expect, vi } from 'vitest';
import { CatalogCache } from '../src/discovery/providers/cli-catalog.js';
import { OpenCodeZenAdapter } from '../src/discovery/providers/opencode-zen.js';
import { OpenRouterAdapter } from '../src/discovery/providers/openrouter.js';
import type { MetadataFetch } from '../src/discovery/providers/remote-metadata.js';
import { ModelRegistry } from '../src/discovery/model-registry.js';
import type { ModelMetadata, ProviderAdapter } from '../src/discovery/types.js';
import { CapabilityRanker } from '../src/ranking/ranker.js';
import { extractDimensions } from '../src/ranking/dimensions.js';

function catalogWith(lines: string[]): CatalogCache {
  return new CatalogCache(() => lines, 60_000);
}

function jsonResponse(body: unknown, init: { ok?: boolean; status?: number } = {}): MetadataFetch {
  return vi.fn().mockResolvedValue({
    ok: init.ok ?? true,
    status: init.status ?? 200,
    json: () => Promise.resolve(body)
  });
}

const zenFixture = [
  {
    id: 'big-pickle',
    type: 'chat',
    capabilities: { tools: { supported: true }, reasoning: { supported: true } },
    limit: { context: 200000, output: 32000 },
    modalities: { input: ['text'], output: ['text'] },
    cost: { text: { input: { price: 0 }, output: { price: 0 } } }
  },
  {
    id: 'deepseek-v4.1-flash-free',
    type: 'chat',
    capabilities: { tools: { supported: true }, reasoning: { supported: false } },
    limit: { context: 128000, output: 16000 },
    cost: { text: { input: { price: 0 }, output: { price: 0 } } }
  },
  {
    id: 'paid-model',
    type: 'chat',
    cost: { text: { input: { price: 0.001 }, output: { price: 0.002 } } }
  },
  {
    id: 'embed-zero',
    type: 'embedding',
    cost: { text: { input: { price: 0 }, output: { price: 0 } } }
  },
  {
    id: 'missing-price',
    type: 'chat',
    cost: { text: { input: {}, output: {} } }
  },
  {
    id: 'jev-1.13-free',
    type: 'chat',
    cost: { text: { input: { price: 0 }, output: { price: 0 } } }
  }
];

const zenCatalog = catalogWith([
  'opencode/big-pickle',
  'opencode/deepseek-v4.1-flash-free',
  'opencode/paid-model',
  'opencode/embed-zero',
  'opencode/missing-price',
  'opencode/no-metadata',
  'openrouter/alpha/model:free',
  'ollama-cloud/llama'
]);

describe('OpenCodeZenAdapter metadata verification', () => {
  it('verifies zero-price chat models from metadata, including non-suffix Big Pickle', async () => {
    const fetchImpl = jsonResponse(zenFixture);
    const adapter = new OpenCodeZenAdapter({ catalog: zenCatalog, fetchImpl });

    const bigPickle = await adapter.verifyFreeStatus('opencode/big-pickle');
    const suffixFree = await adapter.verifyFreeStatus('opencode/deepseek-v4.1-flash-free');
    const paid = await adapter.verifyFreeStatus('opencode/paid-model');
    const embedding = await adapter.verifyFreeStatus('opencode/embed-zero');
    const missingPrice = await adapter.verifyFreeStatus('opencode/missing-price');
    const missingRecord = await adapter.verifyFreeStatus('opencode/no-metadata');
    const apiOnly = await adapter.verifyFreeStatus('opencode/jev-1.13-free');

    expect(bigPickle.status).toBe('ELIGIBLE');
    expect(bigPickle.method).toBe('api-verification');
    expect(bigPickle.evidence).toContain('zero input/output price');
    expect(suffixFree.status).toBe('ELIGIBLE');
    expect(paid.status).toBe('INELIGIBLE_PAID');
    expect(embedding.status).toBe('INELIGIBLE_UNKNOWN');
    expect(embedding.evidence).toContain('not a chat model');
    expect(missingPrice.status).toBe('INELIGIBLE_UNKNOWN');
    expect(missingRecord.status).toBe('INELIGIBLE_UNKNOWN');
    expect(apiOnly.status).toBe('ELIGIBLE');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('discovers only CLI-visible models and enriches capability metadata', async () => {
    const fetchImpl = jsonResponse({ data: zenFixture });
    const adapter = new OpenCodeZenAdapter({ catalog: zenCatalog, fetchImpl });

    const models = await adapter.discoverModels();
    const bigPickle = models.find(m => m.id === 'opencode/big-pickle');
    const paid = models.find(m => m.id === 'opencode/paid-model');
    const missing = models.find(m => m.id === 'opencode/no-metadata');

    expect(models).toHaveLength(6);
    expect(models.some(m => m.id === 'opencode/jev-1.13-free')).toBe(false);
    expect(models.some(m => m.id.startsWith('openrouter/'))).toBe(false);
    expect(bigPickle).toMatchObject({
      pricing: 'free',
      freeIndicator: 'verified-free',
      contextWindow: 200000,
      maxOutputTokens: 32000,
      supportsTools: true,
      supportsReasoning: true,
      inputModalities: ['text']
    });
    expect(paid?.pricing).toBe('paid');
    expect(missing).toMatchObject({ pricing: 'unknown', freeIndicator: 'none' });
    expect(missing?.contextWindow).toBeUndefined();
    expect(missing?.rawEvidence['metadataStatus']).toBe('ok');
  });

  it('caches metadata across verification calls and refreshes after TTL', async () => {
    let now = 1_000;
    const fetchImpl = jsonResponse(zenFixture);
    const adapter = new OpenCodeZenAdapter({
      catalog: zenCatalog,
      fetchImpl,
      metadataTtlMs: 100,
      now: () => now
    });

    await adapter.verifyFreeStatus('opencode/big-pickle');
    await adapter.verifyFreeStatus('opencode/paid-model');
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    now += 200;
    await adapter.verifyFreeStatus('opencode/big-pickle');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('fails closed to unknown when the metadata API is unavailable', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error('network down'));
    const adapter = new OpenCodeZenAdapter({ catalog: zenCatalog, fetchImpl });

    const freeSuffix = await adapter.verifyFreeStatus('opencode/deepseek-v4.1-flash-free');
    const second = await adapter.verifyFreeStatus('opencode/big-pickle');
    const models = await adapter.discoverModels();

    expect(freeSuffix.status).toBe('INELIGIBLE_UNKNOWN');
    expect(freeSuffix.evidence).toContain('metadata API unavailable');
    expect(second.status).toBe('INELIGIBLE_UNKNOWN');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(models.every(m => m.pricing === 'unknown')).toBe(true);
    expect(models.every(m => m.freeIndicator === 'none')).toBe(true);
  });

  it('fails closed on a non-OK HTTP metadata response', async () => {
    const fetchImpl = jsonResponse({}, { ok: false, status: 503 });
    const adapter = new OpenCodeZenAdapter({ catalog: zenCatalog, fetchImpl });

    const result = await adapter.verifyFreeStatus('opencode/big-pickle');

    expect(result.status).toBe('INELIGIBLE_UNKNOWN');
    expect(result.evidence).toContain('HTTP 503');
  });
});

const openRouterFixture = [
  {
    id: 'alpha/model:free',
    architecture: {
      modality: 'text->text',
      input_modalities: ['text'],
      output_modalities: ['text']
    },
    context_length: 131072,
    pricing: { prompt: '0', completion: '0' },
    supported_parameters: ['tools', 'reasoning', 'temperature'],
    top_provider: { max_completion_tokens: 8192 }
  },
  {
    id: 'paid/model:free',
    architecture: { modality: 'text->text' },
    context_length: 8192,
    pricing: { prompt: '0.0001', completion: '0' },
    supported_parameters: ['tools']
  },
  {
    id: 'zero/no-suffix',
    architecture: { modality: 'text->text' },
    context_length: 8192,
    pricing: { prompt: '0', completion: '0' },
    supported_parameters: ['tools']
  },
  {
    id: 'openrouter/free',
    architecture: { modality: 'text->text' },
    context_length: 8192,
    pricing: { prompt: '0', completion: '0' },
    supported_parameters: ['tools']
  },
  {
    id: 'audio/music:free',
    architecture: {
      modality: 'text->audio',
      input_modalities: ['text'],
      output_modalities: ['audio']
    },
    context_length: 44100,
    pricing: { prompt: '0', completion: '0' }
  },
  {
    id: 'missing/price:free',
    architecture: { modality: 'text->text' },
    context_length: 8192,
    pricing: {}
  },
  {
    id: 'extra/not-in-cli:free',
    architecture: { modality: 'text->text' },
    context_length: 8192,
    pricing: { prompt: '0', completion: '0' }
  }
];

const openRouterCatalog = catalogWith([
  'openrouter/alpha/model:free',
  'openrouter/paid/model:free',
  'openrouter/zero/no-suffix',
  'openrouter/openrouter/free',
  'openrouter/audio/music:free',
  'openrouter/missing/price:free',
  'openrouter/no-metadata:free',
  'opencode/big-pickle'
]);

describe('OpenRouterAdapter metadata verification', () => {
  it('verifies :free chat variants with zero metadata pricing', async () => {
    const fetchImpl = jsonResponse({ data: openRouterFixture });
    const adapter = new OpenRouterAdapter({ catalog: openRouterCatalog, fetchImpl });

    const eligible = await adapter.verifyFreeStatus('openrouter/alpha/model:free');
    const paid = await adapter.verifyFreeStatus('openrouter/paid/model:free');
    const noSuffix = await adapter.verifyFreeStatus('openrouter/zero/no-suffix');
    const dynamic = await adapter.verifyFreeStatus('openrouter/openrouter/free');
    const nonChat = await adapter.verifyFreeStatus('openrouter/audio/music:free');
    const missingPrice = await adapter.verifyFreeStatus('openrouter/missing/price:free');
    const missingRecord = await adapter.verifyFreeStatus('openrouter/no-metadata:free');

    expect(eligible.status).toBe('ELIGIBLE');
    expect(eligible.method).toBe('api-verification');
    expect(paid.status).toBe('INELIGIBLE_PAID');
    expect(noSuffix.status).toBe('INELIGIBLE_UNKNOWN');
    expect(noSuffix.evidence).toContain(':free');
    expect(dynamic.status).toBe('INELIGIBLE_UNKNOWN');
    expect(dynamic.evidence).toContain('Dynamic openrouter/free router');
    expect(nonChat.status).toBe('INELIGIBLE_UNKNOWN');
    expect(nonChat.evidence).toContain('not a text-to-text chat model');
    expect(missingPrice.status).toBe('INELIGIBLE_UNKNOWN');
    expect(missingRecord.status).toBe('INELIGIBLE_UNKNOWN');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('discovers only CLI-visible OpenRouter models with capability metadata', async () => {
    const fetchImpl = jsonResponse({ data: openRouterFixture });
    const adapter = new OpenRouterAdapter({ catalog: openRouterCatalog, fetchImpl });

    const models = await adapter.discoverModels();
    const eligible = models.find(m => m.id === 'openrouter/alpha/model:free');
    const dynamic = models.find(m => m.id === 'openrouter/openrouter/free');

    expect(models).toHaveLength(7);
    expect(models.some(m => m.id === 'openrouter/extra/not-in-cli:free')).toBe(false);
    expect(eligible).toMatchObject({
      pricing: 'free',
      freeIndicator: 'free-variant',
      contextWindow: 131072,
      maxOutputTokens: 8192,
      supportsTools: true,
      supportsReasoning: true,
      inputModalities: ['text']
    });
    expect(dynamic?.pricing).toBe('free');
    expect(dynamic?.freeIndicator).toBe('none');
  });

  it('fails closed to unknown when the metadata API is unavailable', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error('offline'));
    const adapter = new OpenRouterAdapter({ catalog: openRouterCatalog, fetchImpl });

    const result = await adapter.verifyFreeStatus('openrouter/alpha/model:free');
    const models = await adapter.discoverModels();

    expect(result.status).toBe('INELIGIBLE_UNKNOWN');
    expect(result.evidence).toContain('metadata API unavailable');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(models.every(m => m.freeIndicator === 'none')).toBe(true);
    expect(models.every(m => m.pricing === 'unknown')).toBe(true);
  });
});

describe('ModelRegistry capability metadata flow', () => {
  it('carries provider capability metadata into ranking dimensions and ordering', async () => {
    const metadata: ModelMetadata[] = [
      {
        id: 'mock/large-free',
        displayName: 'Large Free',
        provider: 'mock',
        providerModelId: 'large-free',
        contextWindow: 200_000,
        maxOutputTokens: 32_000,
        supportsTools: true,
        supportsReasoning: true,
        inputModalities: ['text'],
        pricing: 'free',
        freeIndicator: 'verified-free',
        discoveredAt: new Date().toISOString(),
        rawEvidence: {}
      },
      {
        id: 'mock/small-free',
        displayName: 'Small Free',
        provider: 'mock',
        providerModelId: 'small-free',
        contextWindow: 4_096,
        supportsTools: false,
        pricing: 'free',
        freeIndicator: 'verified-free',
        discoveredAt: new Date().toISOString(),
        rawEvidence: {}
      }
    ];

    const adapter: ProviderAdapter = {
      providerId: 'mock',
      providerName: 'Mock',
      discoverModels: async () => metadata,
      getModelMetadata: async id => metadata.find(m => m.id === id) ?? null,
      verifyFreeStatus: async modelId => ({
        modelId,
        provider: 'mock',
        status: 'ELIGIBLE',
        evidence: 'fixture metadata',
        verifiedAt: new Date().toISOString(),
        method: 'api-verification'
      })
    };

    const registry = new ModelRegistry();
    (registry as any).adapters.clear();
    registry.registerAdapter(adapter);

    const models = await registry.discoverAll();
    const large = models.find(m => m.id === 'mock/large-free');
    const small = models.find(m => m.id === 'mock/small-free');

    expect(large).toMatchObject({
      contextWindow: 200_000,
      maxOutputTokens: 32_000,
      supportsTools: true,
      supportsReasoning: true,
      inputModalities: ['text']
    });
    expect(small?.contextWindow).toBe(4_096);

    const largeDimensions = extractDimensions(large!);
    expect(largeDimensions.contextWindow).toBe(200_000);
    expect(largeDimensions.supportsTools).toBe(true);

    const ranked = new CapabilityRanker({ category: 'coding' }).rank(models);
    expect(ranked[0]?.model.id).toBe('mock/large-free');
    expect(ranked[0]!.score).toBeGreaterThan(ranked[1]!.score);
  });
});

describe('Provider scope beyond OpenCode Zen and OpenRouter', () => {
  it('ignores models from other providers during Zen and OpenRouter discovery', async () => {
    const zen = new OpenCodeZenAdapter({
      catalog: zenCatalog,
      fetchImpl: jsonResponse({ data: zenFixture })
    });
    const openrouter = new OpenRouterAdapter({
      catalog: zenCatalog,
      fetchImpl: jsonResponse({ data: [] })
    });

    const zenModels = await zen.discoverModels();
    const routerModels = await openrouter.discoverModels();

    expect(zenModels.some(m => m.provider !== 'opencode')).toBe(false);
    expect(routerModels.some(m => m.provider !== 'openrouter')).toBe(false);
    expect(zenModels.some(m => m.id === 'ollama-cloud/llama')).toBe(false);
    expect(routerModels.some(m => m.id === 'ollama-cloud/llama')).toBe(false);
  });

  it('never marks an unlisted third-party model eligible', async () => {
    const zen = new OpenCodeZenAdapter({
      catalog: zenCatalog,
      fetchImpl: jsonResponse({ data: zenFixture })
    });
    const openrouter = new OpenRouterAdapter({
      catalog: zenCatalog,
      fetchImpl: jsonResponse({ data: [] })
    });

    const zenResult = await zen.verifyFreeStatus('ollama-cloud/llama');
    const routerResult = await openrouter.verifyFreeStatus('ollama-cloud/llama');

    expect(zenResult.status).toBe('INELIGIBLE_UNKNOWN');
    expect(routerResult.status).toBe('INELIGIBLE_UNKNOWN');
  });

  it('supports registering a custom provider adapter alongside defaults', async () => {
    const registry = new ModelRegistry();
    expect(registry.getAdapterIds()).toEqual(['opencode', 'openrouter']);

    const metadata: ModelMetadata = {
      id: 'ollama-cloud/llama-free-fixture',
      displayName: 'Custom Fixture',
      provider: 'ollama-cloud',
      providerModelId: 'llama-free-fixture',
      pricing: 'free',
      freeIndicator: 'verified-free',
      discoveredAt: new Date().toISOString(),
      rawEvidence: {}
    };
    registry.registerAdapter({
      providerId: 'ollama-cloud',
      providerName: 'Ollama Cloud',
      discoverModels: async () => [metadata],
      getModelMetadata: async id => (id === metadata.id ? metadata : null),
      verifyFreeStatus: async modelId => ({
        modelId,
        provider: 'ollama-cloud',
        status: 'ELIGIBLE',
        evidence: 'fixture metadata verified zero price',
        verifiedAt: new Date().toISOString(),
        method: 'api-verification'
      })
    });

    expect(registry.getAdapterIds()).toContain('ollama-cloud');

    // Replace default adapters so this unit test makes no live CLI/network
    // calls; the custom adapter's verified model must be discovered/eligible.
    (registry as any).adapters.clear();
    registry.registerAdapter({
      providerId: 'ollama-cloud',
      providerName: 'Ollama Cloud',
      discoverModels: async () => [metadata],
      getModelMetadata: async id => (id === metadata.id ? metadata : null),
      verifyFreeStatus: async modelId => ({
        modelId,
        provider: 'ollama-cloud',
        status: 'ELIGIBLE',
        evidence: 'fixture metadata verified zero price',
        verifiedAt: new Date().toISOString(),
        method: 'api-verification'
      })
    });

    const models = await registry.discoverAll();
    expect(models.some(m => m.id === metadata.id)).toBe(true);
    expect(registry.getEligibleModels().some(m => m.id === metadata.id)).toBe(true);
  });
});
