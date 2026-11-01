import type { NormalizedModel, FreeVerificationResult } from '../discovery/types.js';

export type EligibilityStatus = 'ELIGIBLE' | 'INELIGIBLE_PAID' | 'INELIGIBLE_UNKNOWN' | 'INELIGIBLE_DISABLED';

export interface EligibilityResult {
  modelId: string;
  provider: string;
  status: EligibilityStatus;
  freeVerification: FreeVerificationResult;
  reason: string;
  evaluatedAt: string;
}

export class FreePolicy {
  private static readonly ELIGIBLE_STATUSES = ['ELIGIBLE'] as const;
  private static readonly INELIGIBLE_STATUSES = ['INELIGIBLE_PAID', 'INELIGIBLE_UNKNOWN', 'INELIGIBLE_DISABLED'] as const;

  evaluate(model: NormalizedModel): EligibilityResult {
    const freeStatus = model.freeStatus.status;

    if (freeStatus === 'ELIGIBLE') {
      return {
        modelId: model.id,
        provider: model.provider,
        status: 'ELIGIBLE',
        freeVerification: model.freeStatus,
        reason: `Free eligibility verified: ${model.freeStatus.evidence}`,
        evaluatedAt: new Date().toISOString()
      };
    }

    if (freeStatus === 'INELIGIBLE_PAID') {
      return {
        modelId: model.id,
        provider: model.provider,
        status: 'INELIGIBLE_PAID',
        freeVerification: model.freeStatus,
        reason: 'Model is explicitly paid - never eligible for automatic selection',
        evaluatedAt: new Date().toISOString()
      };
    }

    if (freeStatus === 'INELIGIBLE_UNKNOWN') {
      return {
        modelId: model.id,
        provider: model.provider,
        status: 'INELIGIBLE_UNKNOWN',
        freeVerification: model.freeStatus,
        reason: 'Pricing unknown - ineligible for automatic selection per free-only policy',
        evaluatedAt: new Date().toISOString()
      };
    }

    return {
      modelId: model.id,
      provider: model.provider,
      status: 'INELIGIBLE_DISABLED',
      freeVerification: model.freeStatus,
      reason: 'Model disabled or verification failed',
      evaluatedAt: new Date().toISOString()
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