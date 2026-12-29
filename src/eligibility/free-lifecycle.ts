import type { NormalizedModel, FreeVerificationResult } from '../discovery/types.js';
import {
  FreePolicy,
  computeFreeLease,
  resolveFreeVerificationTtlMs,
  type EligibilityStatus
} from './free-policy.js';

export type FreeCatalogTransition =
  | 'newly-free'
  | 'expired'
  | 'became-paid'
  | 'became-unverified'
  | 'removed';

export interface FreeCatalogChange {
  modelId: string;
  provider?: string;
  transition: FreeCatalogTransition;
  previousStatus: FreeVerificationResult['status'];
  currentStatus: FreeVerificationResult['status'] | 'REMOVED';
  reason: string;
}

export interface FreeCatalogObservation {
  observedAt: string;
  eligible: NormalizedModel[];
  changes: FreeCatalogChange[];
}

interface SnapshotEntry {
  status: FreeVerificationResult['status'];
  verifiedAt: string;
  eligible: boolean;
}

export interface FreeWatchOptions {
  ttlMs?: number;
  now?: () => number;
}

/**
 * Tracks free-model eligibility across catalog refreshes. A free model is a
 * lease, not a permanent fact: this watch reports when a previously eligible
 * model disappears, becomes paid, becomes unverifiable, or its verification
 * expires so the operator/plugin can move to the next verified free model.
 */
export class FreeModelWatch {
  private readonly policy: FreePolicy;
  private readonly now: () => number;
  private snapshot = new Map<string, SnapshotEntry>();
  private readonly everEligible = new Set<string>();

  constructor(options: FreeWatchOptions = {}) {
    this.policy = new FreePolicy({
      ...(options.ttlMs !== undefined ? { verificationTtlMs: options.ttlMs } : {}),
      ...(options.now ? { now: options.now } : {})
    });
    this.now = options.now ?? (() => Date.now());
  }

  observe(models: NormalizedModel[]): FreeCatalogObservation {
    const nowMs = this.now();
    const currentById = new Map(models.map(model => [model.id, model]));
    const eligible: NormalizedModel[] = [];
    const changes: FreeCatalogChange[] = [];

    for (const model of models) {
      if (this.policy.evaluate(model).status === 'ELIGIBLE') {
        eligible.push(model);
        this.everEligible.add(model.id);
      }
    }

    for (const [modelId, previous] of this.snapshot) {
      if (!previous.eligible) continue;
      const current = currentById.get(modelId);
      if (!current) {
        changes.push({
          modelId,
          transition: 'removed',
          previousStatus: previous.status,
          currentStatus: 'REMOVED',
          reason: `Model ${modelId} disappeared from the provider catalog`
        });
        continue;
      }

      const evaluation = this.policy.evaluate(current);
      if (evaluation.status === 'ELIGIBLE') continue;

      if (current.freeStatus.status === 'INELIGIBLE_PAID') {
        changes.push({
          modelId,
          provider: current.provider,
          transition: 'became-paid',
          previousStatus: previous.status,
          currentStatus: current.freeStatus.status,
          reason: `Model ${modelId} is now reported as paid`
        });
      } else if (current.freeStatus.status === 'ELIGIBLE') {
        changes.push({
          modelId,
          provider: current.provider,
          transition: 'expired',
          previousStatus: previous.status,
          currentStatus: current.freeStatus.status,
          reason: evaluation.reason
        });
      } else {
        changes.push({
          modelId,
          provider: current.provider,
          transition: 'became-unverified',
          previousStatus: previous.status,
          currentStatus: current.freeStatus.status,
          reason: evaluation.reason
        });
      }
    }

    for (const model of eligible) {
      const previous = this.snapshot.get(model.id);
      if (!previous?.eligible) {
        changes.push({
          modelId: model.id,
          provider: model.provider,
          transition: 'newly-free',
          previousStatus: previous?.status ?? 'INELIGIBLE_UNKNOWN',
          currentStatus: model.freeStatus.status,
          reason: `Model ${model.id} is now verified free`
        });
      }
    }

    const nextSnapshot = new Map<string, SnapshotEntry>();
    for (const model of models) {
      nextSnapshot.set(model.id, {
        status: model.freeStatus.status,
        verifiedAt: model.freeStatus.verifiedAt,
        eligible: this.policy.evaluate(model).status === 'ELIGIBLE'
      });
    }
    this.snapshot = nextSnapshot;

    return {
      observedAt: new Date(nowMs).toISOString(),
      eligible,
      changes
    };
  }

  /** True when this watch has seen the model verified free at least once. */
  wasEverEligible(modelId: string): boolean {
    return this.everEligible.has(modelId);
  }

  reset(): void {
    this.snapshot.clear();
    this.everEligible.clear();
  }
}

export type FreeModelState = 'ELIGIBLE' | 'EXPIRED' | 'PAID' | 'UNVERIFIED' | 'REMOVED';

export interface FreeModelAssessment {
  modelId: string;
  state: FreeModelState;
  eligible: boolean;
  status: EligibilityStatus | 'REMOVED';
  reason: string;
  verifiedAt?: string;
  expiresAt?: string;
  replacement?: NormalizedModel;
}

export interface AssessOptions {
  ttlMs?: number;
  now?: number | (() => number);
}

export function selectVerifiedReplacement(
  models: NormalizedModel[],
  options: AssessOptions & { excludeModelId?: string } = {}
): NormalizedModel | undefined {
  const nowFn = toNowFunction(options.now);
  const policy = new FreePolicy({
    ...(options.ttlMs !== undefined ? { verificationTtlMs: options.ttlMs } : {}),
    now: nowFn
  });
  return models.find(
    model => model.id !== options.excludeModelId && policy.evaluate(model).status === 'ELIGIBLE'
  );
}

/**
 * Assess whether a currently selected model is still a verified free model and
 * select the first verified free alternative in ranked order when it is not.
 * The input order is preserved so capability ranking stays authoritative.
 */
export function assessFreeModel(
  models: NormalizedModel[],
  modelId: string,
  options: AssessOptions = {}
): FreeModelAssessment {
  const nowFn = toNowFunction(options.now);
  const nowMs = nowFn();
  const ttlMs = resolveFreeVerificationTtlMs(options.ttlMs);
  const policy = new FreePolicy({ verificationTtlMs: ttlMs, now: () => nowMs });
  const replacement = selectVerifiedReplacement(models, {
    ttlMs,
    now: () => nowMs,
    excludeModelId: modelId
  });
  const replacementField = replacement ? { replacement } : {};
  const found = models.find(model => model.id === modelId);

  if (!found) {
    return {
      modelId,
      state: 'REMOVED',
      eligible: false,
      status: 'REMOVED',
      reason: `Model ${modelId} is no longer present in the current provider catalog`,
      ...replacementField
    };
  }

  const evaluation = policy.evaluate(found);
  const lease = computeFreeLease(found.freeStatus, ttlMs, nowMs);
  const base = {
    modelId,
    eligible: evaluation.status === 'ELIGIBLE',
    status: evaluation.status,
    verifiedAt: found.freeStatus.verifiedAt,
    ...(lease.expiresAt ? { expiresAt: lease.expiresAt } : {}),
    ...replacementField
  };

  if (evaluation.status === 'ELIGIBLE') {
    return { ...base, state: 'ELIGIBLE', reason: lease.reason };
  }
  if (found.freeStatus.status === 'ELIGIBLE') {
    return { ...base, state: 'EXPIRED', reason: lease.reason };
  }
  if (evaluation.status === 'INELIGIBLE_PAID') {
    return { ...base, state: 'PAID', reason: evaluation.reason };
  }
  return { ...base, state: 'UNVERIFIED', reason: evaluation.reason };
}

function toNowFunction(now?: number | (() => number)): () => number {
  if (typeof now === 'function') return now;
  if (typeof now === 'number') return () => now;
  return () => Date.now();
}
