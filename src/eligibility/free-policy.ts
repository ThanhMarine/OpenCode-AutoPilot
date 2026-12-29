import type { NormalizedModel, FreeVerificationResult } from '../discovery/types.js';

export type EligibilityStatus = 'ELIGIBLE' | 'INELIGIBLE_PAID' | 'INELIGIBLE_UNKNOWN' | 'INELIGIBLE_DISABLED';

/** How long a metadata-backed free verification is considered current. */
export const DEFAULT_FREE_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;

export function resolveFreeVerificationTtlMs(ttlMs: number | undefined): number {
  if (ttlMs !== undefined && Number.isFinite(ttlMs) && ttlMs > 0) return ttlMs;
  return DEFAULT_FREE_VERIFICATION_TTL_MS;
}

export interface FreeLease {
  valid: boolean;
  verifiedAt: string;
  expiresAt: string | null;
  remainingMs: number | null;
  reason: string;
}

/**
 * Computes the validity window of a free verification result. Free status is
 * a time-bound claim: providers can remove free variants, change pricing or
 * rotate catalogs at any time, so an old verification is never treated as
 * proof that a model is still free.
 */
export function computeFreeLease(
  freeStatus: FreeVerificationResult,
  ttlMs: number = DEFAULT_FREE_VERIFICATION_TTL_MS,
  now: number = Date.now()
): FreeLease {
  const verifiedMs = Date.parse(freeStatus.verifiedAt);
  const effectiveTtl = resolveFreeVerificationTtlMs(ttlMs);

  if (!Number.isFinite(verifiedMs)) {
    return {
      valid: false,
      verifiedAt: freeStatus.verifiedAt,
      expiresAt: null,
      remainingMs: null,
      reason: 'verification timestamp is missing or invalid'
    };
  }

  const expiresMs = verifiedMs + effectiveTtl;
  const expiresAt = new Date(expiresMs).toISOString();
  const remainingMs = expiresMs - now;

  if (freeStatus.status !== 'ELIGIBLE') {
    return {
      valid: false,
      verifiedAt: freeStatus.verifiedAt,
      expiresAt,
      remainingMs,
      reason: `free status is ${freeStatus.status}`
    };
  }

  if (remainingMs <= 0) {
    return {
      valid: false,
      verifiedAt: freeStatus.verifiedAt,
      expiresAt,
      remainingMs,
      reason: `free verification expired at ${expiresAt}; re-verification required`
    };
  }

  return {
    valid: true,
    verifiedAt: freeStatus.verifiedAt,
    expiresAt,
    remainingMs,
    reason: `free verification valid until ${expiresAt}`
  };
}

export interface FreePolicyConfig {
  /** Maximum age of an ELIGIBLE verification before it must be re-checked. */
  verificationTtlMs?: number;
  /** Injectable clock for deterministic expiry tests. */
  now?: () => number;
}

export interface EligibilityResult {
  modelId: string;
  provider: string;
  status: EligibilityStatus;
  freeVerification: FreeVerificationResult;
  reason: string;
  evaluatedAt: string;
  verificationValidUntil?: string;
}

export class FreePolicy {
  private static readonly ELIGIBLE_STATUSES = ['ELIGIBLE'] as const;
  private static readonly INELIGIBLE_STATUSES = ['INELIGIBLE_PAID', 'INELIGIBLE_UNKNOWN', 'INELIGIBLE_DISABLED'] as const;

  private readonly verificationTtlMs: number;
  private readonly now: () => number;

  constructor(config: FreePolicyConfig = {}) {
    this.verificationTtlMs = resolveFreeVerificationTtlMs(config.verificationTtlMs);
    this.now = config.now ?? (() => Date.now());
  }

  evaluate(model: NormalizedModel): EligibilityResult {
    const freeStatus = model.freeStatus.status;
    const nowMs = this.now();
    const evaluatedAt = new Date(nowMs).toISOString();

    if (freeStatus === 'ELIGIBLE') {
      const lease = computeFreeLease(model.freeStatus, this.verificationTtlMs, nowMs);
      const validUntil = lease.expiresAt ? { verificationValidUntil: lease.expiresAt } : {};

      if (model.pricing !== 'free') {
        return {
          modelId: model.id,
          provider: model.provider,
          status: 'INELIGIBLE_UNKNOWN',
          freeVerification: model.freeStatus,
          reason: `Free eligibility could not be confirmed: pricing metadata is ${model.pricing}`,
          evaluatedAt,
          ...validUntil
        };
      }

      if (!lease.valid) {
        return {
          modelId: model.id,
          provider: model.provider,
          status: 'INELIGIBLE_UNKNOWN',
          freeVerification: model.freeStatus,
          reason: `Free verification is not current: ${lease.reason}`,
          evaluatedAt,
          ...validUntil
        };
      }

      return {
        modelId: model.id,
        provider: model.provider,
        status: 'ELIGIBLE',
        freeVerification: model.freeStatus,
        reason: `Free eligibility verified: ${model.freeStatus.evidence}`,
        evaluatedAt,
        ...validUntil
      };
    }

    if (freeStatus === 'INELIGIBLE_PAID') {
      return {
        modelId: model.id,
        provider: model.provider,
        status: 'INELIGIBLE_PAID',
        freeVerification: model.freeStatus,
        reason: 'Model is explicitly paid - never eligible for automatic selection',
        evaluatedAt
      };
    }

    if (freeStatus === 'INELIGIBLE_UNKNOWN') {
      return {
        modelId: model.id,
        provider: model.provider,
        status: 'INELIGIBLE_UNKNOWN',
        freeVerification: model.freeStatus,
        reason: 'Pricing unknown - ineligible for automatic selection per free-only policy',
        evaluatedAt
      };
    }

    return {
      modelId: model.id,
      provider: model.provider,
      status: 'INELIGIBLE_DISABLED',
      freeVerification: model.freeStatus,
      reason: 'Model disabled or verification failed',
      evaluatedAt
    };
  }

  filterEligible(models: NormalizedModel[]): NormalizedModel[] {
    return models.filter(m => this.evaluate(m).status === 'ELIGIBLE');
  }

  static isEligible(result: EligibilityResult): boolean {
    return result.status === 'ELIGIBLE';
  }

  static getIneligibilityReason(result: EligibilityResult): string {
    return result.reason;
  }
}

export const freePolicy = new FreePolicy();
