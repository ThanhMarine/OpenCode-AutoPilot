import type { ModelMetadata, ProviderAdapter, NormalizedModel } from './types.js';
import { OpenCodeZenAdapter } from './providers/opencode-zen.js';
import { OpenRouterAdapter } from './providers/openrouter.js';
import { freePolicy } from '../eligibility/free-policy.js';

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

  getAdapterIds(): string[] {
    return Array.from(this.adapters.keys());
  }

  /**
   * Discover and normalize models from every registered adapter.
   *
   * Default behavior tolerates a failing provider (returns the models from the
   * remaining providers). With `strict: true`, failure of every provider throws
   * a sanitized error so CLI/operator surfaces can exit non-zero instead of
   * presenting an empty catalog as "no free models".
   */
  async discoverAll(options: { strict?: boolean } = {}): Promise<NormalizedModel[]> {
    const allModels: NormalizedModel[] = [];
    const failures: string[] = [];
    let succeeded = 0;

    for (const adapter of this.adapters.values()) {
      try {
        const rawModels = await adapter.discoverModels();
        const normalized = await this.normalizeModels(adapter, rawModels);
        allModels.push(...normalized);
        succeeded++;

        this.discoveryHistory.push({
          timestamp: new Date().toISOString(),
          provider: adapter.providerId,
          modelCount: rawModels.length,
          models: rawModels.map(m => m.id)
        });
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        failures.push(`${adapter.providerId}: ${detail}`);
        if (!options.strict) {
          console.error(`Failed to discover models from ${adapter.providerId}:`, error);
        }
      }
    }

    if (options.strict && this.adapters.size > 0 && succeeded === 0) {
      throw new Error(`Model discovery failed for all providers (${failures.join('; ')})`);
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

  /**
   * Returns only currently verified free models. Delegates to FreePolicy so a
   * stale verification lease or pricing mismatch is never treated as eligible.
   */
  getEligibleModels(): NormalizedModel[] {
    return freePolicy.filterEligible(Array.from(this.models.values()));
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