import type { ModelMetadata, ProviderAdapter, NormalizedModel } from './types.js';
import { OpenCodeZenAdapter } from './providers/opencode-zen.js';
import { OpenRouterAdapter } from './providers/openrouter.js';

export class ModelRegistry {
  private adapters: Map<string, ProviderAdapter> = new Map<string, ProviderAdapter>();
  private models: Map<string, NormalizedModel> = new Map<string, NormalizedModel>();
  private discoveryHistory: Array<{
    timestamp: string;
    provider: string;
    modelCount: number;
    models: string[];
  }> = [];

  constructor() {
    this.registerAdapter(new OpenCodeZenAdapter());
    this.registerAdapter(new OpenRouterAdapter());
  }

  registerAdapter(adapter: ProviderAdapter): void {
    this.adapters.set(adapter.providerId, adapter);
  }

  async discoverAll(): Promise<NormalizedModel[]> {
    const allModels: NormalizedModel[] = [];

    for (const adapter of this.adapters.values()) {
      try {
        const rawModels = await adapter.discoverModels();
        const normalized = await this.normalizeModels(adapter, rawModels);
        allModels.push(...normalized);

        this.discoveryHistory.push({
          timestamp: new Date().toISOString(),
          provider: adapter.providerId,
          modelCount: rawModels.length,
          models: rawModels.map(m => m.id)
        });
      } catch (error) {
        console.error(`Failed to discover models from ${adapter.providerId}:`, error);
      }
    }

    this.deduplicateAndStore(allModels);
    return Array.from(this.models.values());
  }

  private async normalizeModels(adapter: ProviderAdapter, rawModels: ModelMetadata[]): Promise<NormalizedModel[]> {
    const normalized: NormalizedModel[] = [];

    for (const raw of rawModels) {
      const freeStatus = await adapter.verifyFreeStatus(raw.id);
      normalized.push({
        id: raw.id,
        provider: raw.provider,
        providerModelId: raw.providerModelId,
        displayName: raw.displayName,
        contextWindow: raw.contextWindow,
        maxOutputTokens: raw.maxOutputTokens,
        supportsTools: raw.supportsTools,
        supportsReasoning: raw.supportsReasoning,
        inputModalities: raw.inputModalities,
        pricing: raw.pricing ?? 'unknown',
        freeStatus,
        discoveredAt: raw.discoveredAt,
        rawEvidence: raw.rawEvidence
      });
    }

    return normalized;
  }

  private deduplicateAndStore(models: NormalizedModel[]): void {
    const seen = new Map<string, NormalizedModel>();

    for (const model of models) {
      const existing = seen.get(model.id);
      if (!existing) {
        seen.set(model.id, model);
      } else {
        const newer = model.discoveredAt > existing.discoveredAt ? model : existing;
        seen.set(model.id, newer);
      }
    }

    this.models.clear();
    for (const [id, model] of seen) {
      this.models.set(id, model);
    }
  }

  getModel(id: string): NormalizedModel | undefined {
    return this.models.get(id);
  }

  getAllModels(): NormalizedModel[] {
    return Array.from(this.models.values());
  }

  getEligibleModels(): NormalizedModel[] {
    return Array.from(this.models.values()).filter(m => m.freeStatus.status === 'ELIGIBLE');
  }

  getModelsByProvider(provider: string): NormalizedModel[] {
    return Array.from(this.models.values()).filter(m => m.provider === provider);
  }

  getDiscoveryHistory() {
    return [...this.discoveryHistory];
  }

  clear(): void {
    this.models.clear();
    this.discoveryHistory = [];
  }
}