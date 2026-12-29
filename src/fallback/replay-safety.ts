import { createHash } from 'node:crypto';
import type { ApprovalRequest, CreateApprovalInput } from '../orchestration/types.js';

/**
 * Replay safety gate.
 *
 * AutoPilot performs no tool replay by default. This gate is the single
 * fail-closed check any future or opt-in continuation path must pass before
 * re-issuing work: read-only and reversible actions may proceed, while
 * destructive, externally visible or unclassified actions require an explicit
 * approval bound to the exact plan (fingerprint) via the goal approval model.
 */

export type ReplayEffect =
  | 'read-only'
  | 'reversible'
  | 'destructive'
  | 'external-side-effect'
  | 'unknown';

export type ReplayApprovalKind = 'destructive-operation' | 'external-side-effect';

export interface ReplayAction {
  /** Tool or operation identifier, e.g. `read`, `write`, `bash`, `send_email`. */
  tool: string;
  /** Optional explicit classification. When omitted the tool name is classified. */
  effect?: ReplayEffect;
  /** Optional short description; never include secrets. */
  summary?: string;
}

export interface ReplayPlan {
  /** Session whose interrupted turn would be continued/replayed. */
  sessionId: string;
  actions: ReplayAction[];
}

export interface ReplayBlockedAction {
  tool: string;
  effect: ReplayEffect;
}

export interface ReplayDecision {
  allowed: boolean;
  requiresConfirmation: boolean;
  /** Deterministic identity of this exact plan (session + ordered actions). */
  fingerprint: string;
  requiredKind?: ReplayApprovalKind;
  /** Set only when an approved request matched this exact plan. */
  approvedApprovalId?: string;
  reason: string;
  blockedActions: ReplayBlockedAction[];
}

const DESTRUCTIVE_PATTERN =
  /(delete|remove|rmdir|rm(?![a-z])|drop|truncate|destroy|wipe|purge|reset|revert|kill|terminate|force|clean|overwrite)/i;
const EXTERNAL_PATTERN =
  /(send|post|publish|email|mail|webhook|deploy|upload|release|comment|notify|message|push|curl|wget|webfetch|websearch|http|browser|network|install|purchase|pay)/i;
const READ_ONLY_PATTERN =
  /^(read|view|list|ls|grep|glob|search|find|stat|cat|head|tail|autopilot_goal_status|git[ _-]?(status|diff|log|show))/i;
const REVERSIBLE_PATTERN = /(write|edit|patch|multiedit|create|todowrite|todo_write)/i;

const VALID_EFFECTS: readonly ReplayEffect[] = [
  'read-only',
  'reversible',
  'destructive',
  'external-side-effect',
  'unknown'
];

function normalizeTool(tool: string | undefined): string {
  const trimmed = tool?.trim();
  return trimmed && trimmed.length > 0 ? trimmed.slice(0, 120) : 'unknown-tool';
}

/** Classify a single replay action. Unknown/unrecognized tools are `unknown`. */
export function classifyReplayEffect(action: ReplayAction): ReplayEffect {
  if (action.effect && VALID_EFFECTS.includes(action.effect)) return action.effect;
  const tool = normalizeTool(action.tool);
  if (DESTRUCTIVE_PATTERN.test(tool)) return 'destructive';
  if (EXTERNAL_PATTERN.test(tool)) return 'external-side-effect';
  if (READ_ONLY_PATTERN.test(tool)) return 'read-only';
  if (REVERSIBLE_PATTERN.test(tool)) return 'reversible';
  return 'unknown';
}

/**
 * Deterministic fingerprint of the exact replay plan. Order matters because
 * replaying `[rm, write]` is not the same as `[write, rm]`.
 */
export function fingerprintReplayPlan(plan: ReplayPlan): string {
  const actions = plan.actions.map(action => ({
    tool: normalizeTool(action.tool).toLowerCase(),
    effect: classifyReplayEffect(action),
    summary: action.summary?.trim() ?? ''
  }));
  const payload = JSON.stringify({ sessionId: plan.sessionId, actions });
  return createHash('sha256').update(payload).digest('hex').slice(0, 32);
}

function isHighImpactEffect(effect: ReplayEffect): boolean {
  return effect === 'destructive' || effect === 'external-side-effect' || effect === 'unknown';
}

function requiredApprovalKind(actions: ReplayBlockedAction[]): ReplayApprovalKind {
  // Destructive and unclassified actions are the stricter case; an approval of
  // that kind covers the whole plan. Pure external plans use the external kind.
  return actions.some(action => action.effect !== 'external-side-effect')
    ? 'destructive-operation'
    : 'external-side-effect';
}

/**
 * Evaluate whether a replay plan may proceed. Fails closed: any destructive,
 * externally visible or unclassified action needs an `approved` approval whose
 * kind matches and whose `targetFingerprint` equals this exact plan.
 */
export function evaluateReplayPlan(
  plan: ReplayPlan,
  approvals: readonly ApprovalRequest[] = []
): ReplayDecision {
  const fingerprint = fingerprintReplayPlan(plan);
  const actions = plan.actions.map(action => ({
    tool: normalizeTool(action.tool),
    effect: classifyReplayEffect(action)
  }));
  const blockedActions = actions.filter(action => isHighImpactEffect(action.effect));

  if (blockedActions.length === 0) {
    return {
      allowed: true,
      requiresConfirmation: false,
      fingerprint,
      reason: 'Replay contains only read-only or reversible actions; no high-impact confirmation required.',
      blockedActions: []
    };
  }

  const kind = requiredApprovalKind(blockedActions);
  const approval = approvals.find(
    candidate =>
      candidate.status === 'approved' &&
      candidate.kind === kind &&
      candidate.targetFingerprint === fingerprint
  );

  if (approval) {
    return {
      allowed: true,
      requiresConfirmation: false,
      fingerprint,
      requiredKind: kind,
      approvedApprovalId: approval.id,
      reason: `Replay plan confirmed by approved ${kind} request ${approval.id}.`,
      blockedActions
    };
  }

  const summary = blockedActions
    .map(action => `${action.tool} (${action.effect})`)
    .slice(0, 3)
    .join(', ');
  const suffix = blockedActions.length > 3 ? `, +${blockedActions.length - 3} more` : '';
  return {
    allowed: false,
    requiresConfirmation: true,
    fingerprint,
    requiredKind: kind,
    reason: `Replay requires explicit confirmation: ${blockedActions.length} destructive or externally visible action(s): ${summary}${suffix}`,
    blockedActions
  };
}

/**
 * Build the goal approval request for a blocked replay plan, or null when the
 * plan is safe or already confirmed.
 */
export function buildReplayApprovalInput(
  plan: ReplayPlan,
  decision: ReplayDecision
): CreateApprovalInput | null {
  if (!decision.requiresConfirmation || !decision.requiredKind) return null;
  const tools = [...new Set(decision.blockedActions.map(action => action.tool))].slice(0, 5);
  const toolList = tools.join(', ').slice(0, 160);
  const count = decision.blockedActions.length;
  const noun = count === 1 ? 'action' : 'actions';
  return {
    kind: decision.requiredKind,
    summary: `Confirm replay of ${count} ${decision.requiredKind} ${noun}: ${toolList} (${decision.fingerprint.slice(0, 12)})`,
    targetFingerprint: decision.fingerprint
  };
}
