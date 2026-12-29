import { ModelRegistry } from './model-registry.js';
import type { NormalizedModel } from './types.js';
import { freePolicy } from '../eligibility/free-policy.js';

export class ModelCatalog {
  private registry: ModelRegistry;
  private lastDiscovery: Date | null = null;

  constructor(registry?: ModelRegistry) {
    this.registry = registry ?? new ModelRegistry();
  }

  async refresh(): Promise<NormalizedModel[]> {
    const models = await this.registry.discoverAll();
    this.lastDiscovery = new Date();
    return models;
  }

  getAll(): NormalizedModel[] {
    return this.registry.getAllModels();
  }

  /**
   * Returns only currently verified free models: status must be ELIGIBLE and
   * the verification timestamp must still be inside the free-policy TTL.
   */
  getEligible(): NormalizedModel[] {
    return freePolicy.filterEligible(this.registry.getAllModels());
  }

  getByProvider(provider: string): NormalizedModel[] {
    return this.registry.getModelsByProvider(provider);
  }

  getById(id: string): NormalizedModel | undefined {
    return this.registry.getModel(id);
  }

  getLastDiscoveryTime(): Date | null {
    return this.lastDiscovery;
  }

  isStale(maxAgeMs = 24 * 60 * 60 * 1000): boolean {
    if (!this.lastDiscovery) return true;
    return Date.now() - this.lastDiscovery.getTime() > maxAgeMs;
  }

  getDiscoveryHistory() {
    return this.registry.getDiscoveryHistory();
  }

  async ensureFresh(maxAgeMs = 24 * 60 * 60 * 1000): Promise<NormalizedModel[]> {
    if (this.isStale(maxAgeMs)) {
      return this.refresh();
    }
    return this.getAll();
  }
}

export const defaultCatalog = new ModelCatalog();
