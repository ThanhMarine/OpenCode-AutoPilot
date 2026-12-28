export interface ModelMetadata {
  id: string;
  displayName: string;
  provider: string;
  providerModelId: string;
  contextWindow?: number;
  maxOutputTokens?: number;
  supportsTools?: boolean;
  supportsReasoning?: boolean;
  inputModalities?: string[];
  pricing?: 'free' | 'paid' | 'unknown';
  freeIndicator?: 'free-suffix' | 'free-variant' | 'verified-free' | 'none';
  discoveredAt: string;
  rawEvidence: Record<string, unknown>;
}

export interface ProviderAdapter {
  readonly providerId: string;
  readonly providerName: string;
  discoverModels(): Promise<ModelMetadata[]>;
  getModelMetadata(modelId: string): Promise<ModelMetadata | null>;
  verifyFreeStatus(modelId: string): Promise<FreeVerificationResult>;
}

export interface FreeVerificationResult {
  modelId: string;
  provider: string;
  status: 'ELIGIBLE' | 'INELIGIBLE_PAID' | 'INELIGIBLE_UNKNOWN' | 'INELIGIBLE_DISABLED';
  evidence: string;
  verifiedAt: string;
  method: 'catalog-suffix' | 'api-verification' | 'allowlist' | 'manual';
}

export interface NormalizedModel {
  id: string;
  provider: string;
  providerModelId: string;
  displayName: string;
  contextWindow?: number;
  maxOutputTokens?: number;
  supportsTools?: boolean;
  supportsReasoning?: boolean;
  inputModalities?: string[];
  pricing: 'free' | 'paid' | 'unknown';
  freeStatus: FreeVerificationResult;
  discoveredAt: string;
  rawEvidence: Record<string, unknown>;
}