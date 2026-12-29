import type { NormalizedModel } from '../discovery/types.js';
import type { AvailabilityState } from '../availability/states.js';
import { freePolicy } from '../eligibility/free-policy.js';

export type FallbackAction = 'RETRY' | 'COOLDOWN' | 'FALLBACK' | 'PAUSE';

/**
 * Intent to rotate away from a verified-free model whose lease has expired
 * or that has become paid/unverifiable/removed. Carried from
 * `RuntimeStateStore.getRotationPending()` into the fallback decision so the
 * engine can switch proactively instead of retrying a model already known
 * to be ineligible.
 */
export interface RotationIntent {
  fromModel: string;
  toModel: string | null;
  reason: string;
  detectedAt: string;
}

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

  getMaxRetriesBeforeCooldown(): number {
    return this.config.maxRetriesBeforeCooldown;
  }

  decide(
    failedModel: NormalizedModel,
    failedState: AvailabilityState,
    eligibleModels: NormalizedModel[],
    retryCount: number,
    fallbackAttempts: number,
    rotationPending: RotationIntent | null = null
  ): FallbackDecision {
    const excludedModels = this.getExcludedModels(eligibleModels);

    // Proactive rotation: if the active model already has a pending rotation
    // intent (free lease expired / became paid / unverifiable / removed),
    // skip RETRY and switch immediately to the verified free replacement.
    // This avoids burning retries on a model already known to be ineligible.
    if (rotationPending && rotationPending.fromModel === failedModel.id) {
      if (rotationPending.toModel) {
        const replacement = eligibleModels.find(model => model.id === rotationPending.toModel);
        if (replacement) {
          return {
            action: 'FALLBACK',
            reason: `Rotation pending for ${failedModel.id} (${rotationPending.reason}); switching to verified free replacement ${replacement.id}`,
            selectedModel: replacement,
            excludedModels
          };
        }
      }
      return {
        action: 'PAUSE',
        reason: `Rotation pending for ${failedModel.id} (${rotationPending.reason}) but no verified free replacement available`,
        excludedModels
      };
    }

    if (this.isTransientFailure(failedState) && retryCount < this.config.maxRetriesBeforeCooldown) {
      return {
        action: 'RETRY',
        reason: `Transient failure (${failedState}), retry ${retryCount + 1}/${this.config.maxRetriesBeforeCooldown}`,
        excludedModels,
        retryAfterMs: this.getRetryDelay(failedState, retryCount)
      };
    }

    if (this.isTransientFailure(failedState) && retryCount >= this.config.maxRetriesBeforeCooldown) {
      const alternatives = this.selectAlternatives(failedModel, eligibleModels, excludedModels);
      if (alternatives.length > 0 && fallbackAttempts < this.config.maxFallbackAttempts) {
        return {
          action: 'FALLBACK',
          reason: `Max retries reached for ${failedState} - switching to alternative`,
          selectedModel: alternatives[0],
          excludedModels
        };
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
    // Preserve the caller's order: candidates arrive ranked by capability and
    // must already be filtered by FreePolicy (fresh, metadata-verified free).
    // Sorting by verifiedAt here would silently discard that ranking and could
    // prefer a different free model after the current one expires or changes.
    return eligibleModels
      .filter(m => m.id !== failedModel.id)
      .filter(m => !excludedModels.includes(m.id))
      .filter(m => freePolicy.evaluate(m).status === 'ELIGIBLE');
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