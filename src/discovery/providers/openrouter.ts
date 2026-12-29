import type { ModelMetadata, ProviderAdapter, FreeVerificationResult } from '../types.js';
import { sharedCatalogCache } from './cli-catalog.js';
import {
  RemoteJsonCache,
  parseFiniteNumber,
  recordList,
  type MetadataAdapterOptions
} from './remote-metadata.js';

const OPENROUTER_PROVIDER_PREFIX = 'openrouter/';
const OPENROUTER_FREE_SUFFIX = ':free';
const OPENROUTER_DYNAMIC_ROUTER = 'openrouter/free';
const OPENROUTER_METADATA_URL = 'https://openrouter.ai/api/v1/models';

interface OpenRouterModelRecord {
  id: string;
  name?: string;
  context_length?: unknown;
  architecture?: {
    modality?: unknown;
    input_modalities?: unknown;
    output_modalities?: unknown;
  };
  pricing?: {
    prompt?: unknown;
    completion?: unknown;
  };
  supported_parameters?: unknown;
  top_provider?: {
    context_length?: unknown;
    max_completion_tokens?: unknown;
  };
  reasoning?: unknown;
}

type PriceState = 'free' | 'paid' | 'unknown';

interface OpenRouterEvaluation {
  status: FreeVerificationResult['status'];
  pricing: PriceState;
  evidence: string;
  promptPrice: number | null;
  completionPrice: number | null;
}

export class OpenRouterAdapter implements ProviderAdapter {
  readonly providerId = 'openrouter';
  readonly providerName = 'OpenRouter';
  private readonly catalog: { getLines(): string[] | Promise<string[]> };
  private readonly metadata: RemoteJsonCache;

  constructor(options: MetadataAdapterOptions = {}) {
    this.catalog = options.catalog ?? sharedCatalogCache;
    this.metadata = new RemoteJsonCache({
      url: options.metadataUrl ?? OPENROUTER_METADATA_URL,
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      ...(options.metadataTtlMs !== undefined ? { ttlMs: options.metadataTtlMs } : {}),
      ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
      ...(options.now ? { now: options.now } : {})
    });
  }

  async discoverModels(): Promise<ModelMetadata[]> {
    const lines = await this.catalog.getLines();
    const metadata = await this.loadMetadata();
    const models: ModelMetadata[] = [];
    const discoveredAt = new Date().toISOString();

    for (const trimmed of lines) {
      if (!trimmed.startsWith(OPENROUTER_PROVIDER_PREFIX)) continue;

      const providerModelId = trimmed.slice(OPENROUTER_PROVIDER_PREFIX.length);
      const record = metadata.map?.get(providerModelId);
      const evaluation = record ? this.evaluate(record) : null;
      const isFree = evaluation?.status === 'ELIGIBLE';
      const freeIndicator = isFree ? 'free-variant' : 'none';
      const reasoning = this.supportsReasoning(record);

      models.push({
        id: trimmed,
        displayName: this.formatDisplayName(providerModelId),
        provider: this.providerId,
        providerModelId,
        contextWindow:
          this.readPositiveNumber(record?.context_length) ??
          this.readPositiveNumber(record?.top_provider?.context_length),
        maxOutputTokens: this.readPositiveNumber(record?.top_provider?.max_completion_tokens),
        supportsTools: this.supportsTools(record),
        supportsReasoning: reasoning,
        inputModalities: this.readStringArray(record?.architecture?.input_modalities),
        pricing: evaluation?.pricing ?? 'unknown',
        freeIndicator,
        discoveredAt,
        rawEvidence: {
          source: metadata.map
            ? 'opencode models CLI + OpenRouter metadata API'
            : 'opencode models CLI',
          line: trimmed,
          metadataUrl: this.metadata.source,
          metadataStatus: metadata.map ? 'ok' : 'unavailable',
          ...(record
            ? {
                metadata: {
                  modality: record.architecture?.modality,
                  promptPrice: evaluation?.promptPrice,
                  completionPrice: evaluation?.completionPrice,
                  tools: this.supportsTools(record),
                  reasoning,
                  context: record.context_length,
                  maxCompletionTokens: record.top_provider?.max_completion_tokens
                }
              }
            : {})
        }
      });
    }

    return models;
  }

  async getModelMetadata(modelId: string): Promise<ModelMetadata | null> {
    const models = await this.discoverModels();
    return models.find(m => m.id === modelId) ?? null;
  }

  async verifyFreeStatus(modelId: string): Promise<FreeVerificationResult> {
    const providerModelId = modelId.startsWith(OPENROUTER_PROVIDER_PREFIX)
      ? modelId.slice(OPENROUTER_PROVIDER_PREFIX.length)
      : modelId;
    const metadata = await this.loadMetadata();

    if (!metadata.map) {
      return {
        modelId,
        provider: this.providerId,
        status: 'INELIGIBLE_UNKNOWN',
        evidence: `OpenRouter metadata API unavailable (${metadata.error ?? 'unknown error'}); pricing cannot be verified`,
        verifiedAt: new Date().toISOString(),
        method: 'api-verification'
      };
    }

    const record = metadata.map.get(providerModelId);
    if (!record) {
      return {
        modelId,
        provider: this.providerId,
        status: 'INELIGIBLE_UNKNOWN',
        evidence: `Model ${providerModelId} not found in OpenRouter metadata API`,
        verifiedAt: new Date().toISOString(),
        method: 'api-verification'
      };
    }

    const evaluation = this.evaluate(record);
    return {
      modelId,
      provider: this.providerId,
      status: evaluation.status,
      evidence: evaluation.evidence,
      verifiedAt: new Date().toISOString(),
      method: 'api-verification'
    };
  }

  private async loadMetadata(): Promise<{
    map: Map<string, OpenRouterModelRecord> | null;
    error?: string;
  }> {
    const result = await this.metadata.get();
    if (!result.ok) {
      return { map: null, ...(result.error ? { error: result.error } : {}) };
    }

    const map = new Map<string, OpenRouterModelRecord>();
    for (const raw of recordList(result.data)) {
      if (typeof raw['id'] !== 'string') continue;
      map.set(raw['id'], raw as unknown as OpenRouterModelRecord);
    }
    return { map };
  }

  private evaluate(record: OpenRouterModelRecord): OpenRouterEvaluation {
    const promptPrice = parseFiniteNumber(record.pricing?.prompt);
    const completionPrice = parseFiniteNumber(record.pricing?.completion);

    if (
      promptPrice === null ||
      completionPrice === null ||
      promptPrice < 0 ||
      completionPrice < 0
    ) {
      return {
        status: 'INELIGIBLE_UNKNOWN',
        pricing: 'unknown',
        evidence: `OpenRouter metadata API did not expose a finite prompt/completion price for ${record.id}`,
        promptPrice,
        completionPrice
      };
    }

    if (promptPrice > 0 || completionPrice > 0) {
      return {
        status: 'INELIGIBLE_PAID',
        pricing: 'paid',
        evidence: `OpenRouter metadata API reports paid pricing for ${record.id} (prompt=${promptPrice}, completion=${completionPrice})`,
        promptPrice,
        completionPrice
      };
    }

    if (record.id === OPENROUTER_DYNAMIC_ROUTER) {
      return {
        status: 'INELIGIBLE_UNKNOWN',
        pricing: 'free',
        evidence: 'Dynamic openrouter/free router is excluded from automatic fallback because its selected model varies per request',
        promptPrice,
        completionPrice
      };
    }

    if (!record.id.endsWith(OPENROUTER_FREE_SUFFIX)) {
      return {
        status: 'INELIGIBLE_UNKNOWN',
        pricing: 'free',
        evidence: `OpenRouter model ${record.id} reports zero price but lacks the explicit :free variant identity`,
        promptPrice,
        completionPrice
      };
    }

    if (!this.isTextChat(record)) {
      return {
        status: 'INELIGIBLE_UNKNOWN',
        pricing: 'free',
        evidence: `OpenRouter model ${record.id} is zero-price but is not a text-to-text chat model`,
        promptPrice,
        completionPrice
      };
    }

    return {
      status: 'ELIGIBLE',
      pricing: 'free',
      evidence: `OpenRouter metadata API reports zero prompt/completion price for :free variant ${record.id}`,
      promptPrice,
      completionPrice
    };
  }

  private isTextChat(record: OpenRouterModelRecord): boolean {
    const architecture = record.architecture;
    if (!architecture) return false;

    const inputs = this.readStringArray(architecture.input_modalities);
    const outputs = this.readStringArray(architecture.output_modalities);
    if (inputs !== undefined || outputs !== undefined) {
      return Boolean(inputs?.includes('text') && outputs?.includes('text'));
    }

    if (typeof architecture.modality === 'string') {
      const [input, output] = architecture.modality.split('->');
      const inputHasText = input?.split('+').includes('text') ?? false;
      const outputHasText = output?.split('+').includes('text') ?? false;
      return inputHasText && outputHasText;
    }

    return false;
  }

  private supportsTools(record: OpenRouterModelRecord | undefined): boolean | undefined {
    if (!record) return undefined;
    const params = this.readStringArray(record.supported_parameters);
    return params ? params.includes('tools') : undefined;
  }

  private supportsReasoning(record: OpenRouterModelRecord | undefined): boolean | undefined {
    if (!record) return undefined;
    const params = this.readStringArray(record.supported_parameters);
    if (params) return params.includes('reasoning');
    return record.reasoning !== undefined && record.reasoning !== null;
  }

  private readPositiveNumber(value: unknown): number | undefined {
    const parsed = parseFiniteNumber(value);
    return parsed !== null && parsed > 0 ? parsed : undefined;
  }

  private readStringArray(value: unknown): string[] | undefined {
    if (!Array.isArray(value)) return undefined;
    const strings = value.filter((item): item is string => typeof item === 'string');
    return strings.length > 0 ? strings : undefined;
  }

  private formatDisplayName(modelId: string): string {
    return modelId
      .replace(OPENROUTER_FREE_SUFFIX, '')
      .replace(/[-/]/g, ' ')
      .replace(/\b\w/g, c => c.toUpperCase());
  }
}
