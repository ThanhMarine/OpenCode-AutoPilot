import type { NormalizedModel } from '../discovery/types.js';
import type { AvailabilityState } from '../availability/states.js';
import type { AvailabilityMonitor, AvailabilityVerifier } from '../availability/index.js';
import type { FallbackDecision, FallbackAction, RotationIntent } from './policy.js';
import type { FallbackPolicy } from './policy.js';
import type { RecoveryCheckpoint } from './recovery.js';
import type { SessionRecovery } from './recovery.js';
import type { ForkMode } from './forker.js';
import { freePolicy } from '../eligibility/free-policy.js';

export interface FallbackContext {
  taskGoal: string;
  constraints: Record<string, unknown>;
  currentPlan: string[];
  completedWork: string[];
  pendingWork: string[];
  changedFiles: string[];
  testStatus: 'passing' | 'failing' | 'unknown';
  originalModel: NormalizedModel;
  originalSessionId: string;
  fallbackAttempts: number;
}

export interface FallbackResult {
  success: boolean;
  action: FallbackAction;
  newModel?: NormalizedModel;
  newSessionId?: string;
  forkMode?: ForkMode;
  checkpoint?: RecoveryCheckpoint;
  reason: string;
  error?: string;
  retryAfterMs?: number;
  cooldownUntil?: string;
}

export class FallbackEngine {
  private policy: FallbackPolicy;
  private monitor: AvailabilityMonitor;
  private verifier: AvailabilityVerifier;
  private recovery: SessionRecovery;
  private context: FallbackContext | null = null;
  private currentModel: NormalizedModel | null = null;
  private currentSessionId: string | null = null;
  private candidates: NormalizedModel[] = [];

  constructor(
    policy: FallbackPolicy,
    monitor: AvailabilityMonitor,
    verifier: AvailabilityVerifier,
    recovery: SessionRecovery
  ) {
    this.policy = policy;
    this.monitor = monitor;
    this.verifier = verifier;
    this.recovery = recovery;
  }

  initialize(context: FallbackContext): void {
    this.context = context;
    this.currentModel = context.originalModel;
    this.currentSessionId = context.originalSessionId;
  }

  setCandidates(models: NormalizedModel[]): void {
    this.candidates = [...models];
  }

  async handleFailure(
    failedState: AvailabilityState,
    retryCount: number,
    rotationPending: RotationIntent | null = null
  ): Promise<FallbackResult> {
    if (!this.context || !this.currentModel) {
      return { success: false, action: 'PAUSE', reason: 'No active context', error: 'Engine not initialized' };
    }

    const eligibleModels = this.getEligibleAlternatives(this.currentModel);
    const decision = this.policy.decide(
      this.currentModel,
      failedState,
      eligibleModels,
      retryCount,
      this.context.fallbackAttempts,
      rotationPending
    );

    switch (decision.action) {
      case 'RETRY':
        return this.handleRetry(decision, failedState);
      case 'COOLDOWN':
        return this.handleCooldown(decision, failedState);
      case 'FALLBACK':
        return await this.handleFallback(decision, failedState);
      case 'PAUSE':
        return this.handlePause(decision);
      default:
        return { success: false, action: 'PAUSE', reason: 'Unknown action', error: 'Invalid decision' };
    }
  }

  private handleRetry(decision: FallbackDecision, _failedState: AvailabilityState): FallbackResult {
    this.monitor.setStatus({
      modelId: this.currentModel!.id,
      provider: this.currentModel!.provider,
      state: decision.reason.includes('RATE_LIMITED') ? 'RATE_LIMITED' : 'UNKNOWN',
      changedAt: new Date().toISOString(),
      reason: decision.reason,
      retryAfterMs: decision.retryAfterMs
    });

    return {
      success: true,
      action: 'RETRY',
      reason: decision.reason,
      retryAfterMs: decision.retryAfterMs
    };
  }

  private handleCooldown(decision: FallbackDecision, _failedState: AvailabilityState): FallbackResult {
    this.monitor.setStatus({
      modelId: this.currentModel!.id,
      provider: this.currentModel!.provider,
      state: 'COOLDOWN',
      changedAt: new Date().toISOString(),
      reason: decision.reason,
      cooldownUntil: decision.cooldownUntil
    });

    return {
      success: true,
      action: 'COOLDOWN',
      reason: decision.reason,
      cooldownUntil: decision.cooldownUntil
    };
  }

  private async handleFallback(decision: FallbackDecision, failedState: AvailabilityState): Promise<FallbackResult> {
    if (!decision.selectedModel) {
      return { success: false, action: 'PAUSE', reason: 'No alternative model selected' };
    }

    const checkpoint = this.recovery.createCheckpoint(this.context!, this.currentModel!, this.currentSessionId!);

    let fork;
    try {
      fork = await this.recovery.forkSession(this.currentSessionId!, decision.selectedModel, this.context!);
    } catch (error) {
      return {
        success: false,
        action: 'PAUSE',
        checkpoint,
        reason: `Session fork failed: ${(error as Error).message}`,
        error: 'FORK_FAILED'
      };
    }

    this.monitor.setStatus({
      modelId: this.currentModel!.id,
      provider: this.currentModel!.provider,
      state: failedState,
      changedAt: new Date().toISOString(),
      reason: `Fallback to ${decision.selectedModel.displayName}`
    });

    this.currentModel = decision.selectedModel;
    this.currentSessionId = fork.sessionId;
    this.context!.fallbackAttempts++;
    this.context!.originalModel = decision.selectedModel;
    this.context!.originalSessionId = fork.sessionId;

    return {
      success: true,
      action: 'FALLBACK',
      newModel: decision.selectedModel,
      newSessionId: fork.sessionId,
      forkMode: fork.mode,
      checkpoint,
      reason: decision.reason
    };
  }

  private handlePause(decision: FallbackDecision): FallbackResult {
    const checkpoint = this.recovery.createCheckpoint(this.context!, this.currentModel!, this.currentSessionId!);
    
    return {
      success: false,
      action: 'PAUSE',
      checkpoint,
      reason: decision.reason
    };
  }

  /**
   * Candidate selection per Build_checklist §4.1:
   * - only verified free-eligible models (FreePolicy excludes paid/unknown pricing)
   * - never the model that just failed
   * - excludes models in cooldown or in a hard-unavailable state
   */
  private getEligibleAlternatives(currentModel: NormalizedModel): NormalizedModel[] {
    const excludedStates: AvailabilityState[] = ['COOLDOWN', 'QUOTA_EXHAUSTED', 'AUTH_ERROR', 'MODEL_UNAVAILABLE'];

    return this.candidates.filter(candidate => {
      if (candidate.id === currentModel.id) return false;
      if (freePolicy.evaluate(candidate).status !== 'ELIGIBLE') return false;

      const status = this.monitor.getStatus(candidate.id, candidate.provider);
      if (status && excludedStates.includes(status.state)) return false;
      if (this.monitor.isInCooldown(candidate.id, candidate.provider)) return false;

      return true;
    });
  }

  getCurrentModel(): NormalizedModel | null {
    return this.currentModel;
  }

  getCurrentSessionId(): string | null {
    return this.currentSessionId;
  }

  getContext(): FallbackContext | null {
    return this.context;
  }
}