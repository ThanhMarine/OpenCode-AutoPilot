import type { ModelMetadata, ProviderAdapter, FreeVerificationResult } from '../types.js';
import { sharedCatalogCache } from './cli-catalog.js';
import {
  RemoteJsonCache,
  parseFiniteNumber,
  recordList,
  type MetadataAdapterOptions
} from './remote-metadata.js';

const OPENCODE_PROVIDER_PREFIX = 'opencode/';
const OPENCODE_METADATA_URL = 'https://opencode.ai/inference/v1/models';

interface ZenModelRecord {
  id: string;
  name?: string;
  type?: string;
  capabilities?: {
    tools?: { supported?: boolean };
    reasoning?: { supported?: boolean };
  };
  limit?: {
    context?: unknown;
    output?: unknown;
  };
  modalities?: {
    input?: unknown;
    output?: unknown;
  };
  cost?: {
    text?: {
      input?: { price?: unknown };
      output?: { price?: unknown };
    };
  };
}

type PriceState = 'free' | 'paid' | 'unknown';

interface ZenEvaluation {
  status: FreeVerificationResult['status'];
  pricing: PriceState;
  evidence: string;
  inputPrice: number | null;
  outputPrice: number | null;
}

export class OpenCodeZenAdapter implements ProviderAdapter {
  readonly providerId = 'opencode';
  readonly providerName = 'OpenCode Zen';
  private readonly catalog: { getLines(): string[] | Promise<string[]> };
  private readonly metadata: RemoteJsonCache;

  constructor(options: MetadataAdapterOptions = {}) {
    this.catalog = options.catalog ?? sharedCatalogCache;
    this.metadata = new RemoteJsonCache({
      url: options.metadataUrl ?? OPENCODE_METADATA_URL,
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
      if (!trimmed.startsWith(OPENCODE_PROVIDER_PREFIX)) continue;

      const providerModelId = trimmed.slice(OPENCODE_PROVIDER_PREFIX.length);
      const record = metadata.map?.get(providerModelId);
      const evaluation = record ? this.evaluate(record) : null;
      const isFree = evaluation?.status === 'ELIGIBLE';
      const freeIndicator = isFree
        ? providerModelId.endsWith('-free')
          ? 'free-suffix'
          : 'verified-free'
        : 'none';

      models.push({
        id: trimmed,
        displayName: this.formatDisplayName(providerModelId),
        provider: this.providerId,
        providerModelId,
        contextWindow: this.readPositiveNumber(record?.limit?.context),
        maxOutputTokens: this.readPositiveNumber(record?.limit?.output),
        supportsTools: this.readBoolean(record?.capabilities?.tools?.supported),
        supportsReasoning: this.readBoolean(record?.capabilities?.reasoning?.supported),
        inputModalities: this.readStringArray(record?.modalities?.input),
        pricing: evaluation?.pricing ?? 'unknown',
        freeIndicator,
        discoveredAt,
        rawEvidence: {
          source: metadata.map
            ? 'opencode models CLI + Zen metadata API'
            : 'opencode models CLI',
          line: trimmed,
          metadataUrl: this.metadata.source,
          metadataStatus: metadata.map ? 'ok' : 'unavailable',
          ...(record
            ? {
                metadata: {
                  type: record.type,
                  inputPrice: evaluation?.inputPrice,
                  outputPrice: evaluation?.outputPrice,
                  tools: record.capabilities?.tools?.supported,
                  reasoning: record.capabilities?.reasoning?.supported,
                  context: record.limit?.context,
                  output: record.limit?.output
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
    const providerModelId = modelId.startsWith(OPENCODE_PROVIDER_PREFIX)
      ? modelId.slice(OPENCODE_PROVIDER_PREFIX.length)
      : modelId;
    const metadata = await this.loadMetadata();

    if (!metadata.map) {
      return {
        modelId,
        provider: this.providerId,
        status: 'INELIGIBLE_UNKNOWN',
        evidence: `Zen metadata API unavailable (${metadata.error ?? 'unknown error'}); pricing cannot be verified`,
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
        evidence: `Model ${providerModelId} not found in Zen metadata API`,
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
    map: Map<string, ZenModelRecord> | null;
    error?: string;
  }> {
    const result = await this.metadata.get();
    if (!result.ok) {
      return { map: null, ...(result.error ? { error: result.error } : {}) };
    }

    const map = new Map<string, ZenModelRecord>();
    for (const raw of recordList(result.data)) {
      if (typeof raw['id'] !== 'string') continue;
      map.set(raw['id'], raw as unknown as ZenModelRecord);
    }
    return { map };
  }

  private evaluate(record: ZenModelRecord): ZenEvaluation {
    const inputPrice = parseFiniteNumber(record.cost?.text?.input?.price);
    const outputPrice = parseFiniteNumber(record.cost?.text?.output?.price);

    if (
      inputPrice === null ||
      outputPrice === null ||
      inputPrice < 0 ||
      outputPrice < 0
    ) {
      return {
        status: 'INELIGIBLE_UNKNOWN',
        pricing: 'unknown',
        evidence: `Zen metadata API did not expose a finite input/output price for ${record.id}`,
        inputPrice,
        outputPrice
      };
    }

    if (inputPrice > 0 || outputPrice > 0) {
      return {
        status: 'INELIGIBLE_PAID',
        pricing: 'paid',
        evidence: `Zen metadata API reports paid pricing for ${record.id} (input=${inputPrice}, output=${outputPrice})`,
        inputPrice,
        outputPrice
      };
    }

    if (record.type !== 'chat') {
      return {
        status: 'INELIGIBLE_UNKNOWN',
        pricing: 'free',
        evidence: `Zen model ${record.id} has zero price but type ${record.type ?? 'unknown'} is not a chat model`,
        inputPrice,
        outputPrice
      };
    }

    const suffixNote = record.id.endsWith('-free') ? ' and an explicit -free ID' : '';
    return {
      status: 'ELIGIBLE',
      pricing: 'free',
      evidence: `Zen metadata API reports zero input/output price${suffixNote} for ${record.id}`,
      inputPrice,
      outputPrice
    };
  }

  private readPositiveNumber(value: unknown): number | undefined {
    const parsed = parseFiniteNumber(value);
    return parsed !== null && parsed > 0 ? parsed : undefined;
  }

  private readBoolean(value: unknown): boolean | undefined {
    return typeof value === 'boolean' ? value : undefined;
  }

  private readStringArray(value: unknown): string[] | undefined {
    if (!Array.isArray(value)) return undefined;
    const strings = value.filter((item): item is string => typeof item === 'string');
    return strings.length > 0 ? strings : undefined;
  }

  private formatDisplayName(modelId: string): string {
    return modelId
      .replace(/-/g, ' ')
      .replace(/\b\w/g, c => c.toUpperCase());
  }
}
