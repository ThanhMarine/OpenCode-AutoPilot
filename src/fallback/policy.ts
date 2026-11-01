import type { NormalizedModel } from '../discovery/types.js';
import type { AvailabilityState } from '../availability/states.js';

export type FallbackAction = 'RETRY' | 'COOLDOWN' | 'FALLBACK' | 'PAUSE';

export interface FallbackDecision {
  action: FallbackAction;
  reason: string;
  selectedModel?: NormalizedModel;
  excludedModels: string[];
  retryAfterMs?: number;
  cooldownUntil?: string;
}

export interface FallbackPolicyConfig {
  maxRetriesBeforeCooldown: number;
  maxFallbackAttempts: number;
  cooldownMs: number;
  excludeCoolingDown: boolean;
  requireUserApprovalWhenEmpty: boolean;
}

const DEFAULT_CONFIG: FallbackPolicyConfig = {
  maxRetriesBeforeCooldown: 3,
  maxFallbackAttempts: 3,
  cooldownMs: 60000,
  excludeCoolingDown: true,
  requireUserApprovalWhenEmpty: true
};

export class FallbackPolicy {
  private config: FallbackPolicyConfig;

  constructor(config: Partial<FallbackPolicyConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  decide(
    failedModel: NormalizedModel,
    failedState: AvailabilityState,
    eligibleModels: NormalizedModel[],
    retryCount: number,
    fallbackAttempts: number
  ): FallbackDecision {
    const excludedModels = this.getExcludedModels(eligibleModels);

    if (this.isTransientFailure(failedState) && retryCount < this.config.maxRetriesBeforeCooldown) {
      return {
        action: 'RETRY',
        reason: `Transient failure (${failedState}), retry ${retryCount + 1}/${this.config.maxRetriesBeforeCooldown}`,
        excludedModels,
        retryAfterMs: this.getRetryDelay(failedState, retryCount)
      };
    }

    if (this.isTransientFailure(failedState) && retryCount >= this.config.maxRetriesBeforeCooldown) {
      if (failedState === 'RATE_LIMITED') {
        const alternatives = this.selectAlternatives(failedModel, eligibleModels, excludedModels);
        if (alternatives.length > 0 && fallbackAttempts < this.config.maxFallbackAttempts) {
          return {
            action: 'FALLBACK',
            reason: `Rate limited after ${retryCount} retries - switching to alternative`,
            selectedModel: alternatives[0],
            excludedModels
          };
        }
      }
      
      return {
        action: 'COOLDOWN',
        reason: `Max retries reached for ${failedState}, entering cooldown`,
        excludedModels,
        cooldownUntil: new Date(Date.now() + this.config.cooldownMs).toISOString()
      };
    }

    if (failedState === 'QUOTA_EXHAUSTED' || failedState === 'AUTH_ERROR') {
      const alternatives = this.selectAlternatives(failedModel, eligibleModels, excludedModels);
      
      if (alternatives.length > 0 && fallbackAttempts < this.config.maxFallbackAttempts) {
        return {
          action: 'FALLBACK',
          reason: `${failedState} - switching to alternative`,
          selectedModel: alternatives[0],
          excludedModels
        };
      }
    }

    if (failedState === 'PROVIDER_UNAVAILABLE' || failedState === 'MODEL_UNAVAILABLE') {
      const alternatives = this.selectAlternatives(failedModel, eligibleModels, excludedModels);
      
      if (alternatives.length > 0 && fallbackAttempts < this.config.maxFallbackAttempts) {
        return {
          action: 'FALLBACK',
          reason: `${failedState} - switching to alternative`,
          selectedModel: alternatives[0],
          excludedModels
        };
      }
    }

    if (failedState === 'RATE_LIMITED' && retryCount >= this.config.maxRetriesBeforeCooldown) {
      const alternatives = this.selectAlternatives(failedModel, eligibleModels, excludedModels);
      
      if (alternatives.length > 0 && fallbackAttempts < this.config.maxFallbackAttempts) {
        return {
          action: 'FALLBACK',
          reason: `Rate limited after ${retryCount} retries - switching to alternative`,
          selectedModel: alternatives[0],
          excludedModels
        };
      }
    }

    return {
      action: 'PAUSE',
      reason: this.getPauseReason(failedState, fallbackAttempts, eligibleModels.length),
      excludedModels
    };
  }

  private isTransientFailure(state: AvailabilityState): boolean {
    return ['RATE_LIMITED', 'PROVIDER_UNAVAILABLE', 'REQUEST_REJECTED', 'UNKNOWN'].includes(state);
  }

  private getRetryDelay(state: AvailabilityState, attempt: number): number {
    const baseDelays: Record<AvailabilityState, number> = {
      'RATE_LIMITED': 60000,
      'PROVIDER_UNAVAILABLE': 30000,
      'MODEL_UNAVAILABLE': 60000,
      'REQUEST_REJECTED': 10000,
      'UNKNOWN': 10000,
      'AVAILABLE': 0,
      'QUOTA_EXHAUSTED': 0,
      'AUTH_ERROR': 0,
      'COOLDOWN': 0
    };
    const base = baseDelays[state] ?? 10000;
    return base * Math.pow(2, attempt);
  }

  private getExcludedModels(_eligibleModels: NormalizedModel[]): string[] {
    return [];
  }

  private selectAlternatives(
    failedModel: NormalizedModel,
    eligibleModels: NormalizedModel[],
    excludedModels: string[]
  ): NormalizedModel[] {
    return eligibleModels
      .filter(m => m.id !== failedModel.id)
      .filter(m => !excludedModels.includes(m.id))
      .sort((a, b) => b.freeStatus.verifiedAt.localeCompare(a.freeStatus.verifiedAt));
  }

  private getPauseReason(
    failedState: AvailabilityState,
    fallbackAttempts: number,
    eligibleCount: number
  ): string {
    if (fallbackAttempts >= this.config.maxFallbackAttempts) {
      return `Max fallback attempts (${this.config.maxFallbackAttempts}) reached`;
    }
    if (eligibleCount === 0) {
      return 'No eligible free models available';
    }
    if (failedState === 'QUOTA_EXHAUSTED' || failedState === 'AUTH_ERROR') {
      return `Permanent failure (${failedState}) with no alternatives`;
    }
    return `Failure (${failedState}) with no recoverable path`;
  }
}

export const defaultFallbackPolicy = new FallbackPolicy();