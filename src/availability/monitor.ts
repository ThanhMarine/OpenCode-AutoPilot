import type { AvailabilityState, AvailabilityStatus } from './states.js';
import { isValidTransition, getDefaultRetryDelay, isTransientState } from './states.js';

export interface MonitorConfig {
  maxRetries: number;
  defaultCooldownMs: number;
  maxCooldownMs: number;
}

const DEFAULT_CONFIG: MonitorConfig = {
  maxRetries: 3,
  defaultCooldownMs: 60000,
  maxCooldownMs: 3600000
};

export class AvailabilityMonitor {
  private statuses: Map<string, AvailabilityStatus> = new Map<string, AvailabilityStatus>();
  private retryCounts: Map<string, number> = new Map<string, number>();
  private config: MonitorConfig;

  constructor(config: Partial<MonitorConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  private getKey(modelId: string, provider: string): string {
    return `${provider}:${modelId}`;
  }

  getStatus(modelId: string, provider: string): AvailabilityStatus | undefined {
    return this.statuses.get(this.getKey(modelId, provider));
  }

  getAllStatuses(): AvailabilityStatus[] {
    return Array.from(this.statuses.values());
  }

  getAvailableModels(): AvailabilityStatus[] {
    return this.getAllStatuses().filter(s => s.state === 'AVAILABLE');
  }

  getUnavailableModels(): AvailabilityStatus[] {
    return this.getAllStatuses().filter(s => s.state !== 'AVAILABLE');
  }

  setStatus(status: AvailabilityStatus): void {
    const key = this.getKey(status.modelId, status.provider);
    const existing = this.statuses.get(key);
    
    if (existing && !isValidTransition(existing.state, status.state)) {
      console.warn(
        `Invalid state transition for ${key}: ${existing.state} -> ${status.state}. ` +
        `Keeping current state: ${existing.state}`
      );
      return;
    }

    // Reset retry count only when transitioning TO a transient state from a non-transient state
    if (existing && isTransientState(status.state) && !isTransientState(existing.state)) {
      this.retryCounts.set(key, 0);
    }
    
    this.statuses.set(key, status);
  }

  recordSuccess(modelId: string, provider: string): void {
    const key = this.getKey(modelId, provider);
    const existing = this.statuses.get(key);
    
    if (existing && existing.state !== 'AVAILABLE') {
      this.setStatus({
        ...existing,
        state: 'AVAILABLE',
        previousState: existing.state,
        changedAt: new Date().toISOString(),
        reason: 'Request succeeded',
        retryAfterMs: undefined,
        cooldownUntil: undefined
      });
    }
    this.retryCounts.delete(key);
  }

  recordFailure(
    modelId: string, 
    provider: string, 
    state: AvailabilityState, 
    reason: string,
    retryAfterMs?: number,
    errorDetails?: Record<string, unknown>
  ): void {
    const key = this.getKey(modelId, provider);
    const existing = this.statuses.get(key);
    const retryCount = this.retryCounts.get(key) ?? 0;
    const newRetryCount = retryCount + 1;
    
    this.retryCounts.set(key, newRetryCount);

    let nextState = state;
    let cooldownUntil: string | undefined;
    let finalRetryAfter = retryAfterMs;

    if (newRetryCount >= this.config.maxRetries) {
      nextState = 'COOLDOWN';
      const cooldownMs = Math.min(
        this.config.defaultCooldownMs * Math.pow(2, newRetryCount - this.config.maxRetries),
        this.config.maxCooldownMs
      );
      cooldownUntil = new Date(Date.now() + cooldownMs).toISOString();
      finalRetryAfter = cooldownMs;
    } else if (isTransientState(state)) {
      const delay = getDefaultRetryDelay(state, newRetryCount);
      if (delay > 0) {
        finalRetryAfter = delay;
      }
    }

    this.setStatus({
      modelId,
      provider,
      state: nextState,
      previousState: existing?.state,
      changedAt: new Date().toISOString(),
      reason,
      retryAfterMs: finalRetryAfter,
      cooldownUntil,
      errorDetails
    });
  }

  updateCooldowns(): void {
    const now = Date.now();
    
    for (const [key, status] of this.statuses.entries()) {
      if (status.state === 'COOLDOWN' && status.cooldownUntil) {
        const cooldownEnd = new Date(status.cooldownUntil).getTime();
        if (now >= cooldownEnd) {
          this.setStatus({
            ...status,
            state: 'AVAILABLE',
            previousState: 'COOLDOWN',
            changedAt: new Date().toISOString(),
            reason: 'Cooldown expired',
            retryAfterMs: undefined,
            cooldownUntil: undefined
          });
          this.retryCounts.delete(key);
        }
      }
    }
  }

  getRetryCount(modelId: string, provider: string): number {
    return this.retryCounts.get(this.getKey(modelId, provider)) ?? 0;
  }

  isInCooldown(modelId: string, provider: string): boolean {
    const status = this.getStatus(modelId, provider);
    if (!status || status.state !== 'COOLDOWN') return false;
    if (!status.cooldownUntil) return false;
    return new Date(status.cooldownUntil).getTime() > Date.now();
  }

  clear(modelId?: string, provider?: string): void {
    if (modelId && provider) {
      const key = this.getKey(modelId, provider);
      this.statuses.delete(key);
      this.retryCounts.delete(key);
    } else if (modelId) {
      for (const key of this.statuses.keys()) {
        if (key.startsWith(`${provider}:${modelId}`) || key.startsWith(`${modelId}:`)) {
          this.statuses.delete(key);
          this.retryCounts.delete(key);
        }
      }
    } else {
      this.statuses.clear();
      this.retryCounts.clear();
    }
  }

  getStats(): {
    total: number;
    available: number;
    byState: Record<AvailabilityState, number>;
    inCooldown: number;
  } {
    const byState: Record<AvailabilityState, number> = {
      'AVAILABLE': 0,
      'RATE_LIMITED': 0,
      'QUOTA_EXHAUSTED': 0,
      'PROVIDER_UNAVAILABLE': 0,
      'MODEL_UNAVAILABLE': 0,
      'AUTH_ERROR': 0,
      'REQUEST_REJECTED': 0,
      'UNKNOWN': 0,
      'COOLDOWN': 0
    };

    let inCooldown = 0;

    for (const status of this.statuses.values()) {
      byState[status.state]++;
      if (status.state === 'COOLDOWN') inCooldown++;
    }

    return {
      total: this.statuses.size,
      available: byState.AVAILABLE,
      byState,
      inCooldown
    };
  }
}

export const defaultMonitor = new AvailabilityMonitor();