import { execSync } from 'node:child_process';
import type { ModelMetadata, ProviderAdapter, FreeVerificationResult } from '../types.js';

const OPENROUTER_PROVIDER_PREFIX = 'openrouter/';
const OPENROUTER_FREE_SUFFIX = ':free';

export class OpenRouterAdapter implements ProviderAdapter {
  readonly providerId = 'openrouter';
  readonly providerName = 'OpenRouter';

  discoverModels(): Promise<ModelMetadata[]> {
    return new Promise((resolve) => {
      const output = execSync('opencode models', { encoding: 'utf-8', timeout: 30000 });
      const lines = output.trim().split('\n');
      const models: ModelMetadata[] = [];
      const discoveredAt = new Date().toISOString();

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith(OPENROUTER_PROVIDER_PREFIX)) continue;

        const providerModelId = trimmed.slice(OPENROUTER_PROVIDER_PREFIX.length);
        const isFree = providerModelId.endsWith(OPENROUTER_FREE_SUFFIX);
        const freeIndicator = isFree ? 'free-variant' : 'none';
        const pricing = isFree ? 'free' : 'unknown';

        models.push({
          id: trimmed,
          displayName: this.formatDisplayName(providerModelId),
          provider: this.providerId,
          providerModelId,
          contextWindow: undefined,
          supportsTools: undefined,
          pricing,
          freeIndicator,
          discoveredAt,
          rawEvidence: { source: 'opencode models CLI', line: trimmed }
        });
      }

      resolve(models);
    });
  }

  async getModelMetadata(modelId: string): Promise<ModelMetadata | null> {
    const models = await this.discoverModels();
    return models.find(m => m.id === modelId) ?? null;
  }

  async verifyFreeStatus(modelId: string): Promise<FreeVerificationResult> {
    const metadata = await this.getModelMetadata(modelId);
    if (!metadata) {
      return {
        modelId,
        provider: this.providerId,
        status: 'INELIGIBLE_UNKNOWN',
        evidence: 'Model not found in OpenRouter catalog',
        verifiedAt: new Date().toISOString(),
        method: 'catalog-suffix'
      };
    }

    const isFree = metadata.providerModelId.endsWith(OPENROUTER_FREE_SUFFIX);
    return {
      modelId,
      provider: this.providerId,
      status: isFree ? 'ELIGIBLE' : 'INELIGIBLE_UNKNOWN',
      evidence: isFree
        ? `Model has :free suffix: ${metadata.providerModelId}`
        : `No :free suffix found for ${metadata.providerModelId}`,
      verifiedAt: new Date().toISOString(),
      method: 'catalog-suffix'
    };
  }

  private formatDisplayName(modelId: string): string {
    return modelId
      .replace(OPENROUTER_FREE_SUFFIX, '')
      .replace(/[-/]/g, ' ')
      .replace(/\b\w/g, c => c.toUpperCase());
  }
}