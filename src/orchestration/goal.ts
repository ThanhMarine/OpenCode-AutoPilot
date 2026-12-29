import { randomUUID } from 'node:crypto';
import type {
  AcceptanceCriterion,
  AddTaskInput,
  ApprovalRequest,
  CompletionEvaluation,
  CreateApprovalInput,
  CreateCriterionInput,
  CreateEvidenceInput,
  CreateGoalInput,
  ExecutionEvidence,
  GoalOperationResult,
  GoalRecord,
  HighImpactKind,
  ProgressReport,
  ScopeChange,
  TaskCounts,
  TaskLinks,
  TaskRecord,
  TaskState
} from './types.js';

const TASK_TRANSITIONS: Record<TaskState, readonly TaskState[]> = {
  pending: ['in_progress', 'blocked', 'failed', 'completed', 'cancelled'],
  in_progress: ['completed', 'blocked', 'failed', 'cancelled'],
  blocked: ['pending', 'in_progress', 'failed', 'cancelled'],
  failed: ['pending', 'in_progress', 'cancelled'],
  completed: [],
  cancelled: []
};

const UNFINISHED_STATES: readonly TaskState[] = ['pending', 'in_progress', 'blocked', 'failed'];

export const HIGH_IMPACT_KINDS: readonly HighImpactKind[] = [
  'scope-change',
  'destructive-operation',
  'external-side-effect',
  'permission-expansion',
  'paid-model',
  'config-change'
];

function requireText(value: string, field: string): string {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new Error(`${field} must be a non-empty string`);
  }
  return trimmed;
}

function resolveId(value: string | undefined, prefix: string): string {
  const trimmed = value?.trim();
  if (trimmed !== undefined && trimmed.length > 0) return trimmed;
  return `${prefix}_${randomUUID()}`;
}

function uniqueList(values: string[] | undefined): string[] {
  if (!values) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const trimmed = value.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

function cloneGoal(goal: GoalRecord): GoalRecord {
  return structuredClone(goal);
}

function findTask(goal: GoalRecord, taskId: string): { index: number; task: TaskRecord } {
  const index = goal.tasks.findIndex(task => task.id === taskId);
  if (index < 0) {
    throw new Error(`Unknown task: ${taskId}`);
  }
  const task = goal.tasks[index];
  if (!task) throw new Error(`Unknown task: ${taskId}`);
  return { index, task };
}

function findCriterion(goal: GoalRecord, criterionId: string): { index: number; criterion: AcceptanceCriterion } {
  const index = goal.acceptanceCriteria.findIndex(criterion => criterion.id === criterionId);
  if (index < 0) {
    throw new Error(`Unknown acceptance criterion: ${criterionId}`);
  }
  const criterion = goal.acceptanceCriteria[index];
  if (!criterion) throw new Error(`Unknown acceptance criterion: ${criterionId}`);
  return { index, criterion };
}

function findApproval(goal: GoalRecord, approvalId: string): { index: number; approval: ApprovalRequest } {
  const index = goal.approvals.findIndex(approval => approval.id === approvalId);
  if (index < 0) {
    throw new Error(`Unknown approval: ${approvalId}`);
  }
  const approval = goal.approvals[index];
  if (!approval) throw new Error(`Unknown approval: ${approvalId}`);
  return { index, approval };
}

function toEvidence(input: CreateEvidenceInput, at: string): ExecutionEvidence {
  const summary = requireText(input.summary, 'evidence.summary');
  const evidence: ExecutionEvidence = {
    timestamp: at,
    kind: input.kind,
    summary,
    status: input.status ?? 'unknown'
  };
  if (input.reference !== undefined) {
    evidence.reference = input.reference;
  }
  return evidence;
}

export function createGoal(input: CreateGoalInput, at: string = new Date().toISOString()): GoalRecord {
  const objective = requireText(input.objective, 'goal.objective');
  const criteria = (input.acceptanceCriteria ?? []).map((criterion, index) => {
    const description = requireText(criterion.description, `acceptanceCriteria[${index}].description`);
    return {
      id: resolveId(criterion.id, 'crit'),
      description,
      status: 'pending' as const
    };
  });

  return {
    id: resolveId(input.id, 'goal'),
    objective,
    scope: {
      included: uniqueList(input.scope?.included),
      excluded: uniqueList(input.scope?.excluded)
    },
    constraints: { ...(input.constraints ?? {}) },
    acceptanceCriteria: criteria,
    tasks: [],
    approvals: [],
    status: 'active',
    createdAt: at,
    updatedAt: at
  };
}

export function addTask(goal: GoalRecord, input: AddTaskInput, at: string = new Date().toISOString()): GoalRecord {
  const next = cloneGoal(goal);
  const title = requireText(input.title, 'task.title');
  const id = resolveId(input.id, 'task');
  if (next.tasks.some(task => task.id === id)) {
    throw new Error(`Duplicate task id: ${id}`);
  }

  next.tasks.push({
    id,
    title,
    state: 'pending',
    links: normalizeLinks(input.links),
    evidence: [],
    createdAt: at,
    updatedAt: at
  });
  next.updatedAt = at;
  return next;
}

function normalizeLinks(links: TaskLinks | undefined): TaskLinks {
  if (!links) return {};
  const normalized: TaskLinks = {};
  if (links.modelId !== undefined) normalized.modelId = links.modelId;
  if (links.sessionId !== undefined) normalized.sessionId = links.sessionId;
  if (links.checkpoint !== undefined) normalized.checkpoint = { ...links.checkpoint };
  if (links.skillIds !== undefined) normalized.skillIds = uniqueList(links.skillIds);
  return normalized;
}

export function linkTask(
  goal: GoalRecord,
  taskId: string,
  links: TaskLinks,
  at: string = new Date().toISOString()
): GoalRecord {
  const next = cloneGoal(goal);
  const { index, task } = findTask(next, taskId);
  const merged: TaskLinks = { ...task.links };

  if (links.modelId !== undefined) merged.modelId = links.modelId;
  if (links.sessionId !== undefined) merged.sessionId = links.sessionId;
  if (links.checkpoint !== undefined) merged.checkpoint = { ...links.checkpoint };
  if (links.skillIds !== undefined) {
    merged.skillIds = uniqueList([...(task.links.skillIds ?? []), ...links.skillIds]);
  }

  next.tasks[index] = { ...task, links: merged, updatedAt: at };
  next.updatedAt = at;
  return next;
}

export function recordEvidence(
  goal: GoalRecord,
  taskId: string,
  input: CreateEvidenceInput,
  at: string = new Date().toISOString()
): GoalRecord {
  const next = cloneGoal(goal);
  const { index, task } = findTask(next, taskId);
  next.tasks[index] = {
    ...task,
    evidence: [...task.evidence, toEvidence(input, at)],
    updatedAt: at
  };
  next.updatedAt = at;
  return next;
}

export function setTaskState(
  goal: GoalRecord,
  taskId: string,
  state: TaskState,
  options: { reason?: string } = {},
  at: string = new Date().toISOString()
): GoalRecord {
  const next = cloneGoal(goal);
  const { index, task } = findTask(next, taskId);
  if (task.state === state) return next;

  if (!TASK_TRANSITIONS[task.state].includes(state)) {
    throw new Error(`Invalid task transition: ${task.state} -> ${state}`);
  }

  const reason = options.reason?.trim();
  if ((state === 'blocked' || state === 'failed') && !reason) {
    throw new Error(`A reason is required when a task becomes ${state}`);
  }

  const updated: TaskRecord = {
    id: task.id,
    title: task.title,
    state,
    links: task.links,
    evidence: [...task.evidence],
    createdAt: task.createdAt,
    updatedAt: at
  };
  if (state === 'blocked' && reason) updated.blockedReason = reason;
  if (state === 'failed' && reason) updated.failureReason = reason;

  next.tasks[index] = updated;
  next.updatedAt = at;
  return next;
}

export function completeTask(
  goal: GoalRecord,
  taskId: string,
  evidence?: CreateEvidenceInput,
  at: string = new Date().toISOString()
): GoalRecord {
  const completed = setTaskState(goal, taskId, 'completed', {}, at);
  return evidence ? recordEvidence(completed, taskId, evidence, at) : completed;
}

export function addCriterion(
  goal: GoalRecord,
  input: CreateCriterionInput,
  at: string = new Date().toISOString()
): GoalRecord {
  const next = cloneGoal(goal);
  const description = requireText(input.description, 'criterion.description');
  const id = resolveId(input.id, 'crit');
  if (next.acceptanceCriteria.some(criterion => criterion.id === id)) {
    throw new Error(`Duplicate acceptance criterion id: ${id}`);
  }

  next.acceptanceCriteria.push({ id, description, status: 'pending' });
  next.updatedAt = at;
  return next;
}

export function setCriterionStatus(
  goal: GoalRecord,
  criterionId: string,
  status: 'pending' | 'passed' | 'failed',
  evidence?: string,
  at: string = new Date().toISOString()
): GoalRecord {
  const next = cloneGoal(goal);
  const { index, criterion } = findCriterion(next, criterionId);
  const updated: AcceptanceCriterion = { ...criterion, status };
  if (evidence !== undefined) updated.evidence = evidence;
  if (status === 'pending') {
    delete updated.verifiedAt;
  } else {
    updated.verifiedAt = at;
  }

  next.acceptanceCriteria[index] = updated;
  next.updatedAt = at;
  return next;
}

export function requestApproval(
  goal: GoalRecord,
  input: CreateApprovalInput,
  at: string = new Date().toISOString()
): GoalRecord {
  const next = cloneGoal(goal);
  const summary = requireText(input.summary, 'approval.summary');
  const id = resolveId(input.id, 'approval');
  if (next.approvals.some(approval => approval.id === id)) {
    throw new Error(`Duplicate approval id: ${id}`);
  }

  const approval: ApprovalRequest = {
    id,
    kind: input.kind,
    summary,
    status: 'pending',
    requestedAt: at
  };
  const fingerprint = input.targetFingerprint?.trim();
  if (fingerprint) approval.targetFingerprint = fingerprint;
  next.approvals.push(approval);
  next.updatedAt = at;
  return next;
}

export function decideApproval(
  goal: GoalRecord,
  approvalId: string,
  decision: 'approved' | 'rejected',
  decidedBy: string,
  reason?: string,
  at: string = new Date().toISOString()
): GoalRecord {
  const next = cloneGoal(goal);
  const { index, approval } = findApproval(next, approvalId);
  if (approval.status !== 'pending') {
    throw new Error(`Approval ${approvalId} was already ${approval.status}`);
  }

  const updated: ApprovalRequest = {
    ...approval,
    status: decision,
    decidedAt: at,
    decidedBy: requireText(decidedBy, 'approval.decidedBy')
  };
  if (reason !== undefined) updated.decisionReason = reason;

  next.approvals[index] = updated;
  next.updatedAt = at;
  return next;
}

/**
 * Applies a scope change only after an explicit `scope-change` approval.
 * Unapproved changes cannot mutate the goal scope.
 */
export function applyScopeChange(
  goal: GoalRecord,
  approvalId: string,
  change: ScopeChange,
  at: string = new Date().toISOString()
): GoalRecord {
  const next = cloneGoal(goal);
  const { approval } = findApproval(next, approvalId);
  if (approval.kind !== 'scope-change') {
    throw new Error(`Approval ${approvalId} is not a scope-change approval`);
  }
  if (approval.status !== 'approved') {
    throw new Error(`Scope change requires an approved request (current: ${approval.status})`);
  }

  const include = uniqueList(change.include);
  const exclude = uniqueList(change.exclude);
  if (include.length === 0 && exclude.length === 0) {
    throw new Error('Scope change must include or exclude at least one item');
  }

  next.scope = {
    included: uniqueList([...next.scope.included, ...include]),
    excluded: uniqueList([...next.scope.excluded, ...exclude])
  };
  next.updatedAt = at;
  return next;
}

export function requiresApproval(kind: HighImpactKind): boolean {
  return HIGH_IMPACT_KINDS.includes(kind);
}

export function evaluateCompletion(goal: GoalRecord): CompletionEvaluation {
  if (goal.status === 'completed') {
    return { canComplete: true, blockers: [] };
  }

  const blockers: string[] = [];
  if (goal.status === 'cancelled') {
    blockers.push('Goal is cancelled');
  }
  if (goal.acceptanceCriteria.length === 0) {
    blockers.push('Goal has no acceptance criteria');
  }
  for (const criterion of goal.acceptanceCriteria) {
    if (criterion.status !== 'passed') {
      blockers.push(`Acceptance criterion not passed: ${criterion.description}`);
    }
  }
  for (const task of goal.tasks) {
    if (UNFINISHED_STATES.includes(task.state)) {
      blockers.push(`Task not finished: ${task.title} (${task.state})`);
    }
  }
  for (const approval of goal.approvals) {
    if (approval.status === 'pending') {
      blockers.push(`Approval pending: ${approval.summary}`);
    }
  }

  return { canComplete: blockers.length === 0, blockers };
}

export function completeGoal(
  goal: GoalRecord,
  at: string = new Date().toISOString()
): GoalOperationResult {
  const evaluation = evaluateCompletion(goal);
  if (!evaluation.canComplete) {
    return {
      ok: false,
      reason: 'Goal cannot be completed while acceptance criteria or work remain unresolved',
      blockers: evaluation.blockers
    };
  }

  const next = cloneGoal(goal);
  next.status = 'completed';
  next.completedAt = at;
  next.updatedAt = at;
  return { ok: true, goal: next };
}

export function cancelGoal(
  goal: GoalRecord,
  at: string = new Date().toISOString()
): GoalRecord {
  const next = cloneGoal(goal);
  next.status = 'cancelled';
  next.updatedAt = at;
  return next;
}

export function recommendNextAction(goal: GoalRecord): string {
  if (goal.status === 'completed') return 'No action: goal is complete.';
  if (goal.status === 'cancelled') return 'No action: goal is cancelled.';

  const pendingApproval = goal.approvals.find(approval => approval.status === 'pending');
  if (pendingApproval) {
    return `Resolve pending approval: ${pendingApproval.summary}`;
  }

  const failedCriterion = goal.acceptanceCriteria.find(criterion => criterion.status === 'failed');
  if (failedCriterion) {
    return `Address failed acceptance criterion: ${failedCriterion.description}`;
  }

  const blockedTask = goal.tasks.find(task => task.state === 'blocked');
  if (blockedTask) {
    const reason = blockedTask.blockedReason ? ` (${blockedTask.blockedReason})` : '';
    return `Unblock task: ${blockedTask.title}${reason}`;
  }

  const failedTask = goal.tasks.find(task => task.state === 'failed');
  if (failedTask) {
    const reason = failedTask.failureReason ? ` (${failedTask.failureReason})` : '';
    return `Retry or fix failed task: ${failedTask.title}${reason}`;
  }

  const activeTask = goal.tasks.find(task => task.state === 'in_progress');
  if (activeTask) {
    return `Finish task: ${activeTask.title}`;
  }

  const pendingTask = goal.tasks.find(task => task.state === 'pending');
  if (pendingTask) {
    return `Start task: ${pendingTask.title}`;
  }

  const pendingCriterion = goal.acceptanceCriteria.find(criterion => criterion.status === 'pending');
  if (pendingCriterion) {
    return `Verify acceptance criterion: ${pendingCriterion.description}`;
  }

  if (evaluateCompletion(goal).canComplete) {
    return 'Mark the goal complete.';
  }

  return 'Review the goal state and define the next task.';
}

export function buildProgressReport(goal: GoalRecord): ProgressReport {
  const counts: TaskCounts = {
    pending: 0,
    in_progress: 0,
    blocked: 0,
    failed: 0,
    completed: 0,
    cancelled: 0
  };
  for (const task of goal.tasks) {
    counts[task.state] += 1;
  }

  const acceptance = {
    total: goal.acceptanceCriteria.length,
    passed: goal.acceptanceCriteria.filter(criterion => criterion.status === 'passed').length,
    failed: goal.acceptanceCriteria.filter(criterion => criterion.status === 'failed').length,
    pending: goal.acceptanceCriteria.filter(criterion => criterion.status === 'pending').length
  };

  const nextAction = recommendNextAction(goal);
  const summary =
    `Goal "${goal.objective}": ` +
    `${counts.completed}/${goal.tasks.length} tasks completed, ` +
    `${counts.blocked} blocked, ${counts.failed} failed, ${counts.pending} pending; ` +
    `${acceptance.passed}/${acceptance.total} acceptance criteria passed. ` +
    `Next: ${nextAction}`;

  return {
    goalId: goal.id,
    objective: goal.objective,
    status: goal.status,
    counts,
    acceptance,
    completedWork: goal.tasks.filter(task => task.state === 'completed').map(task => task.title),
    pendingWork: goal.tasks
      .filter(task => task.state === 'pending' || task.state === 'in_progress')
      .map(task => task.title),
    blockedWork: goal.tasks
      .filter(task => task.state === 'blocked')
      .map(task => (task.blockedReason ? `${task.title}: ${task.blockedReason}` : task.title)),
    failedWork: goal.tasks
      .filter(task => task.state === 'failed')
      .map(task => (task.failureReason ? `${task.title}: ${task.failureReason}` : task.title)),
    pendingApprovals: goal.approvals.filter(approval => approval.status === 'pending').length,
    nextAction,
    summary
  };
}
