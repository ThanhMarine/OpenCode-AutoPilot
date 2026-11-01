import { execSync } from 'node:child_process';
import type { ModelMetadata, ProviderAdapter, FreeVerificationResult } from '../types.js';

const OPENCODE_FREE_MODELS = new Set([
  'beam-free',
  'flint-40b-free',
  'deepseek-v4.1-flash-free',
  'glm-5.3-flash-free',
  'mimo-v2.6-flash-free',
  'nemotron-3.5-lightning-free',
  'nemotron-3.5-super-vl-free'
]);

const OPENCODE_PROVIDER_PREFIX = 'opencode/';

export class OpenCodeZenAdapter implements ProviderAdapter {
  readonly providerId = 'opencode';
  readonly providerName = 'OpenCode Zen';

  discoverModels(): Promise<ModelMetadata[]> {
    return new Promise((resolve) => {
      const output = execSync('opencode models', { encoding: 'utf-8', timeout: 30000 });
      const lines = output.trim().split('\n');
      const models: ModelMetadata[] = [];
      const discoveredAt = new Date().toISOString();

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith(OPENCODE_PROVIDER_PREFIX)) continue;

        const providerModelId = trimmed.slice(OPENCODE_PROVIDER_PREFIX.length);
        const isFree = providerModelId.endsWith('-free') || OPENCODE_FREE_MODELS.has(providerModelId);
        const freeIndicator = isFree ? 'free-suffix' : 'none';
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
        evidence: 'Model not found in OpenCode Zen catalog',
        verifiedAt: new Date().toISOString(),
        method: 'catalog-suffix'
      };
    }

    const isFree = metadata.pricing === 'free';
    return {
      modelId,
      provider: this.providerId,
      status: isFree ? 'ELIGIBLE' : 'INELIGIBLE_UNKNOWN',
      evidence: isFree
        ? `Model has -free suffix or is in verified allowlist: ${metadata.providerModelId}`
        : `No free indicator found for ${metadata.providerModelId}`,
      verifiedAt: new Date().toISOString(),
      method: isFree ? 'catalog-suffix' : 'catalog-suffix'
    };
  }

  private formatDisplayName(modelId: string): string {
    return modelId
      .replace(/-/g, ' ')
      .replace(/\b\w/g, c => c.toUpperCase());
  }
}