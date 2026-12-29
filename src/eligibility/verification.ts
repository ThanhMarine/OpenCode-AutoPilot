import type { FreeVerificationResult, ProviderAdapter } from '../discovery/types.js';
import { redactSensitiveText } from '../skills/redact.js';

export interface VerificationConfig {
  recheckIntervalMs: number;
  allowStaleCache: boolean;
}

const DEFAULT_CONFIG: VerificationConfig = {
  recheckIntervalMs: 24 * 60 * 60 * 1000,
  allowStaleCache: true
};

export class FreeVerificationService {
  private adapters: Map<string, ProviderAdapter> = new Map<string, ProviderAdapter>();
  private cache: Map<string, { result: FreeVerificationResult; timestamp: number }> = new Map<string, { result: FreeVerificationResult; timestamp: number }>();
  private config: VerificationConfig;

  constructor(config: Partial<VerificationConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  registerAdapter(adapter: ProviderAdapter): void {
    this.adapters.set(adapter.providerId, adapter);
  }

  async verify(modelId: string, providerId: string): Promise<FreeVerificationResult> {
    const cacheKey = `${providerId}:${modelId}`;
    const cached = this.cache.get(cacheKey);

    if (cached && this.config.allowStaleCache) {
      const age = Date.now() - cached.timestamp;
      if (age < this.config.recheckIntervalMs) {
        return cached.result;
      }
    }

    const adapter = this.adapters.get(providerId);
    if (!adapter) {
      return {
        modelId,
        provider: providerId,
        status: 'INELIGIBLE_UNKNOWN',
        evidence: `No adapter registered for provider ${providerId}`,
        verifiedAt: new Date().toISOString(),
        method: 'catalog-suffix'
      };
    }

    let result: FreeVerificationResult;
    try {
      result = await adapter.verifyFreeStatus(modelId);
    } catch (error) {
      const detail = redactSensitiveText(
        error instanceof Error ? error.message : String(error)
      );
      // Fail closed: drop any previous cached verdict so a later call cannot
      // resurrect a stale ELIGIBLE result after a failed re-verification.
      this.cache.delete(cacheKey);
      return {
        modelId,
        provider: providerId,
        status: 'INELIGIBLE_UNKNOWN',
        evidence: `Free verification failed for ${providerId}: ${detail}`,
        verifiedAt: new Date().toISOString(),
        method: 'api-verification'
      };
    }
    this.cache.set(cacheKey, { result, timestamp: Date.now() });
    return result;
  }

  async reverifyAll(modelIds: Array<{ modelId: string; providerId: string }>): Promise<FreeVerificationResult[]> {
    const results: FreeVerificationResult[] = [];
    for (const { modelId, providerId } of modelIds) {
      const cacheKey = `${providerId}:${modelId}`;
      this.cache.delete(cacheKey);
      results.push(await this.verify(modelId, providerId));
    }
    return results;
  }

  clearCache(): void {
    this.cache.clear();
  }

  getCacheStats(): { size: number; entries: Array<{ key: string; age: number; status: string }> } {
    const now = Date.now();
    return {
      size: this.cache.size,
      entries: Array.from(this.cache.entries()).map(([key, value]) => ({
        key,
        age: now - value.timestamp,
        status: value.result.status
      }))
    };
  }
}

export const freeVerificationService = new FreeVerificationService();