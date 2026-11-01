import { ModelRegistry } from './model-registry.js';
import type { NormalizedModel } from './types.js';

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

  getEligible(): NormalizedModel[] {
    return this.registry.getEligibleModels();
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

  getDiscoveryHistory() {
    return this.registry.getDiscoveryHistory();
  }

  async ensureFresh(maxAgeMs = 24 * 60 * 60 * 1000): Promise<NormalizedModel[]> {
    if (!this.lastDiscovery || Date.now() - this.lastDiscovery.getTime() > maxAgeMs) {
      return this.refresh();
    }
    return this.getAll();
  }
}

export const defaultCatalog = new ModelCatalog();