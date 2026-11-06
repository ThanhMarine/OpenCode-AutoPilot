import { randomUUID } from 'node:crypto';
import type { SkillCompatibilityStatus } from './compatibility.js';
import type { SkillRuntimeState } from './types.js';

/**
 * Activation is deliberately separate from recommendation:
 * - `recommend()` only records a recommendation;
 * - `requestActivation()` is an explicit transition;
 * - high-impact actions stay `pending-approval` until a human decides;
 * - `activate()` only accepts an approved record.
 *
 * This module does not install, download, execute or modify skills.
 */

export type SkillActivationAction =
  | 'activate'
  | 'install'
  | 'update'
  | 'permission-expansion'
  | 'external-execution';

export type SkillActivationStatus =
  | 'recommended'
  | 'pending-approval'
  | 'approved'
  | 'rejected'
  | 'active'
  | 'disabled';

export type ApprovalDecision = 'approved' | 'rejected';

const APPROVAL_REQUIRED_ACTIONS: ReadonlySet<SkillActivationAction> = new Set([
  'install',
  'update',
  'permission-expansion',
  'external-execution'
]);

export function actionRequiresApproval(action: SkillActivationAction): boolean {
  return APPROVAL_REQUIRED_ACTIONS.has(action);
}

export interface SkillActivationEvaluationInput {
  action: SkillActivationAction;
  compatibility?: SkillCompatibilityStatus;
  runtimeState?: SkillRuntimeState;
  approvalStatus?: ApprovalDecision | 'pending' | 'none';
}

export interface SkillActivationEvaluation {
  allowed: boolean;
  requiresApproval: boolean;
  reason: string;
}

/** Pure gate used before an activation attempt. Never mutates anything. */
export function evaluateSkillActivation(
  input: SkillActivationEvaluationInput
): SkillActivationEvaluation {
  const requiresApproval = actionRequiresApproval(input.action);

  if (input.compatibility === 'incompatible') {
    return {
      allowed: false,
      requiresApproval,
      reason: 'Skill is incompatible with the current model/tools.'
    };
  }

  if (input.action === 'activate' && input.runtimeState === 'unavailable') {
    return {
      allowed: false,
      requiresApproval,
      reason: 'Skill is unavailable in the runtime.'
    };
  }

  if (requiresApproval && input.approvalStatus !== 'approved') {
    return {
      allowed: false,
      requiresApproval,
      reason: `Action "${input.action}" requires explicit approval (status: ${
        input.approvalStatus ?? 'none'
      }).`
    };
  }

  return {
    allowed: true,
    requiresApproval,
    reason: requiresApproval
      ? 'Approved high-impact action.'
      : 'Activation of an installed skill does not require approval.'
  };
}

export interface SkillActivationRecord {
  id: string;
  skillId: string;
  action: SkillActivationAction;
  status: SkillActivationStatus;
  reason?: string;
  requestedAt: string;
  updatedAt: string;
  decidedAt?: string;
  decidedBy?: string;
  decisionNote?: string;
  activatedAt?: string;
  disabledAt?: string;
  rolledBackAt?: string;
}

export type SkillActivationErrorCode =
  | 'not-found'
  | 'invalid-transition'
  | 'approval-required'
  | 'rejected'
  | 'incompatible'
  | 'unavailable'
  | 'already-active'
  | 'not-active';

export interface SkillActivationError {
  code: SkillActivationErrorCode;
  message: string;
}

export type SkillActivationResult =
  | { ok: true; record: SkillActivationRecord }
  | { ok: false; error: SkillActivationError };

export interface RecommendSkillInput {
  skillId: string;
  reason?: string;
}

export interface RequestActivationInput {
  skillId: string;
  action: SkillActivationAction;
  reason?: string;
  /** Transition an existing recommendation instead of creating a new record. */
  fromRecommendationId?: string;
  compatibility?: SkillCompatibilityStatus;
  runtimeState?: SkillRuntimeState;
}

export interface DecideActivationInput {
  decidedBy?: string;
  note?: string;
}

export interface SkillActivationManagerOptions {
  now?: () => string;
  idFactory?: () => string;
}

function fail(code: SkillActivationErrorCode, message: string): SkillActivationResult {
  return { ok: false, error: { code, message } };
}

export class SkillActivationManager {
  private records = new Map<string, SkillActivationRecord>();
  private readonly now: () => string;
  private readonly newId: () => string;

  constructor(options: SkillActivationManagerOptions = {}) {
    this.now = options.now ?? (() => new Date().toISOString());
    this.newId = options.idFactory ?? (() => `act_${randomUUID()}`);
  }

  recommend(input: RecommendSkillInput): SkillActivationResult {
    const at = this.now();
    const record: SkillActivationRecord = {
      id: this.newId(),
      skillId: input.skillId,
      action: 'activate',
      status: 'recommended',
      ...(input.reason ? { reason: input.reason } : {}),
      requestedAt: at,
      updatedAt: at
    };
    this.records.set(record.id, record);
    return { ok: true, record: { ...record } };
  }

  requestActivation(input: RequestActivationInput): SkillActivationResult {
    if (input.compatibility === 'incompatible') {
      return fail('incompatible', 'Skill is incompatible with the current model/tools.');
    }
    if (input.action === 'activate' && input.runtimeState === 'unavailable') {
      return fail('unavailable', 'Skill is unavailable in the runtime.');
    }

    let record: SkillActivationRecord | undefined;
    if (input.fromRecommendationId) {
      const existing = this.records.get(input.fromRecommendationId);
      if (!existing) {
        return fail('not-found', `Recommendation not found: ${input.fromRecommendationId}`);
      }
      if (existing.status !== 'recommended') {
        return fail(
          'invalid-transition',
          `Only a recommendation can be requested; current status is ${existing.status}.`
        );
      }
      if (existing.skillId !== input.skillId) {
        return fail('invalid-transition', 'Recommendation belongs to a different skill.');
      }
      record = existing;
    }

    const at = this.now();
    const status: SkillActivationStatus = actionRequiresApproval(input.action)
      ? 'pending-approval'
      : 'approved';

    if (record) {
      record.action = input.action;
      record.status = status;
      record.updatedAt = at;
      if (input.reason) record.reason = input.reason;
    } else {
      record = {
        id: this.newId(),
        skillId: input.skillId,
        action: input.action,
        status,
        ...(input.reason ? { reason: input.reason } : {}),
        requestedAt: at,
        updatedAt: at
      };
      this.records.set(record.id, record);
    }

    return { ok: true, record: { ...record } };
  }

  decide(
    id: string,
    decision: ApprovalDecision,
    input: DecideActivationInput = {}
  ): SkillActivationResult {
    const record = this.records.get(id);
    if (!record) return fail('not-found', `Activation record not found: ${id}`);
    if (record.status !== 'pending-approval') {
      return fail(
        'invalid-transition',
        `Only a pending approval can be decided; current status is ${record.status}.`
      );
    }

    const at = this.now();
    record.status = decision;
    record.updatedAt = at;
    record.decidedAt = at;
    if (input.decidedBy) record.decidedBy = input.decidedBy;
    if (input.note) record.decisionNote = input.note;
    return { ok: true, record: { ...record } };
  }

  activate(id: string): SkillActivationResult {
    const record = this.records.get(id);
    if (!record) return fail('not-found', `Activation record not found: ${id}`);

    if (record.status === 'recommended') {
      return fail(
        'invalid-transition',
        'A recommendation cannot be activated directly; request activation first.'
      );
    }
    if (record.status === 'pending-approval') {
      return fail('approval-required', 'Activation is waiting for an approval decision.');
    }
    if (record.status === 'rejected') {
      return fail('rejected', 'Activation was rejected.');
    }
    if (record.status === 'active') {
      return fail('already-active', 'Skill is already active.');
    }
    if (record.status !== 'approved') {
      return fail(
        'invalid-transition',
        `Cannot activate from status ${record.status}.`
      );
    }

    const at = this.now();
    record.status = 'active';
    record.updatedAt = at;
    record.activatedAt = at;
    return { ok: true, record: { ...record } };
  }

  disable(id: string): SkillActivationResult {
    const record = this.records.get(id);
    if (!record) return fail('not-found', `Activation record not found: ${id}`);
    if (record.status !== 'active') {
      return fail('not-active', 'Only an active skill can be disabled.');
    }

    const at = this.now();
    record.status = 'disabled';
    record.updatedAt = at;
    record.disabledAt = at;
    return { ok: true, record: { ...record } };
  }

  /**
   * Undo a disable: restore the record to `active`. This is a state rollback
   * only — AutoPilot never installs skill content, so there is no file version
   * to restore here.
   */
  rollback(id: string): SkillActivationResult {
    const record = this.records.get(id);
    if (!record) return fail('not-found', `Activation record not found: ${id}`);
    if (record.status !== 'disabled') {
      return fail(
        'invalid-transition',
        'Only a disabled skill can be rolled back; enable/disable is the only reversible transition.'
      );
    }

    const at = this.now();
    record.status = 'active';
    record.updatedAt = at;
    record.rolledBackAt = at;
    delete record.disabledAt;
    return { ok: true, record: { ...record } };
  }

  get(id: string): SkillActivationRecord | undefined {
    const record = this.records.get(id);
    return record ? { ...record } : undefined;
  }

  list(): SkillActivationRecord[] {
    return Array.from(this.records.values())
      .map(record => ({ ...record }))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  bySkill(skillId: string): SkillActivationRecord[] {
    return this.list().filter(record => record.skillId === skillId);
  }
}
