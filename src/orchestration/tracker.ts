import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { GoalStore } from './store.js';
import {
  createGoal,
  completeGoal,
  buildProgressReport,
  requestApproval as requestGoalApproval,
  decideApproval as decideGoalApproval
} from './goal.js';
import type {
  GoalRecord,
  ExecutionEvidence,
  AcceptanceCriterion,
  TaskRecord,
  ApprovalRequest,
  CreateApprovalInput
} from './types.js';

/**
 * Lightweight Goal tracker that can be wired into the PluginFallbackOrchestrator.
 * All operations are optional – passing a `GoalStore` with `undefined` disables
 * tracking entirely (zero runtime impact).
 */
export interface GoalTrackerConfig {
  goalId?: string;
  /** Base directory that owns `.opencode-autopilot/`. Defaults to the process cwd. */
  directory?: string;
  objective?: string;
  scope?: { included: string[]; excluded: string[] };
  constraints?: Record<string, unknown>;
  acceptanceCriteria?: AcceptanceCriterion[];
}

export interface TurnContext {
  sessionId: string;
  userText?: string;
  assistantText?: string;
  toolParts?: boolean;
  evidence?: ExecutionEvidence;
}

export interface FallbackContext {
  sourceSessionId: string;
  forkedSessionId: string;
  forkedModelId: string;
  failure: string;
}

export interface RequestContext {
  sessionId: string;
  text?: string;
  messageId?: string;
}

export interface TurnCompletionContext {
  sessionId: string;
  assistantText?: string;
  toolParts?: boolean;
  evidence?: ExecutionEvidence;
}

export interface GoalTracker {
  store: GoalStore;
  currentGoal: GoalRecord;
  recordRequest: (ctx: RequestContext) => void;
  completeTurn: (ctx: TurnCompletionContext) => boolean;
  recordTurn: (ctx: TurnContext) => void;
  recordFallback: (ctx: FallbackContext) => void;
  recordFailure: (ctx: { sessionId: string; reason: string; type: 'blocked' | 'failed' }) => void;
  /** Compact one-line progress for toasts; null when there is no tracked work. */
  progressMessage: () => string | null;
  /** Compact warning line for pending approvals; null when none are pending. */
  pendingApprovalsMessage: () => string | null;
  /** Add a pending high-impact approval request to the current goal. */
  requestApproval: (input: CreateApprovalInput) => ApprovalRequest;
  /** Decide a pending approval and persist the decision. */
  decideApproval: (
    approvalId: string,
    decision: 'approved' | 'rejected',
    decidedBy: string,
    reason?: string
  ) => ApprovalRequest;
  completeGoal: (at?: string) => void;
}

/** Create a goal tracker bound to a file-backed store. */
export function createGoalTracker(config: GoalTrackerConfig = {}): GoalTracker {
  const baseDir = config.directory ?? process.cwd();
  const filePath = join(baseDir, '.opencode-autopilot', config.goalId ?? 'goal_1', 'goals.json');
  const store = new GoalStore({ filePath });

  // Load existing goal or create a new one
  let currentGoal: GoalRecord;
  const loadResult = store.load();
  if (loadResult.ok && loadResult.data && loadResult.data.goals.length > 0) {
    const loaded = loadResult.data.goals[0];
    if (loaded) currentGoal = loaded;
    else {
      // Fallback to creating a new goal if loaded is undefined
      currentGoal = createGoal(
        { id: config.goalId ?? 'goal_1', objective: config.objective ?? 'AutoPilot task', acceptanceCriteria: [] },
        new Date().toISOString()
      );
      store.save(currentGoal);
    }
  } else if (config.objective) {
    currentGoal = createGoal(
      {
        id: config.goalId ?? 'goal_1',
        objective: config.objective,
        scope: config.scope ?? { included: [], excluded: [] },
        constraints: config.constraints ?? {},
        acceptanceCriteria: config.acceptanceCriteria ?? [],
      },
      new Date().toISOString()
    );
    store.save(currentGoal);
  } else {
    currentGoal = createGoal(
      { id: config.goalId ?? 'goal_1', objective: 'AutoPilot task', acceptanceCriteria: [] },
      new Date().toISOString()
    );
    store.save(currentGoal);
  }

  function recordRequest(ctx: RequestContext): void {
    if (!currentGoal || currentGoal.status !== 'active') return;
    const now = new Date().toISOString();

    if (ctx.messageId && currentGoal.tasks.some((t: TaskRecord) => t.links.messageId === ctx.messageId)) {
      return;
    }

    const title = ctx.text?.trim();
    const links: TaskRecord['links'] = { sessionId: ctx.sessionId };
    if (ctx.messageId) links.messageId = ctx.messageId;

    currentGoal.tasks.push({
      id: `task_${randomUUID()}`,
      title: title && title.length > 0 ? title.slice(0, 120) : 'User request',
      state: 'in_progress',
      links,
      evidence: [],
      createdAt: now,
      updatedAt: now
    });

    currentGoal.updatedAt = now;
    store.save(currentGoal);
  }

  function completeTurn(ctx: TurnCompletionContext): boolean {
    if (!currentGoal || currentGoal.status !== 'active') return false;
    const now = new Date().toISOString();
    let changed = false;

    for (const task of currentGoal.tasks) {
      if (task.links.sessionId !== ctx.sessionId || task.state !== 'in_progress') continue;
      task.state = 'completed';
      task.updatedAt = now;
      if (ctx.toolParts) task.links = { ...task.links, toolParts: true };
      if (ctx.assistantText) {
        task.evidence = [
          ...task.evidence,
          ctx.evidence ?? {
            timestamp: now,
            kind: 'note',
            summary: ctx.assistantText.slice(0, 200),
            status: 'success'
          }
        ];
      }
      changed = true;
    }

    if (changed) {
      currentGoal.updatedAt = now;
      store.save(currentGoal);
    }
    return changed;
  }

  function progressMessage(): string | null {
    if (!currentGoal || currentGoal.tasks.length === 0) return null;
    const report = buildProgressReport(currentGoal);
    const parts = [
      `${report.counts.completed}/${currentGoal.tasks.length} tasks completed`
    ];
    if (report.counts.blocked > 0) parts.push(`${report.counts.blocked} blocked`);
    if (report.counts.failed > 0) parts.push(`${report.counts.failed} failed`);

    const next = report.nextAction.trim();
    const nextShort = next.length > 100 ? `${next.slice(0, 97)}...` : next;
    return `${parts.join(', ')}. Next: ${nextShort}`;
  }

  function pendingApprovalsMessage(): string | null {
    if (!currentGoal) return null;
    const pending = currentGoal.approvals.filter(approval => approval.status === 'pending');
    if (pending.length === 0) return null;

    const shown = pending.slice(0, 3).map(approval => {
      const summary = approval.summary.trim();
      return summary.length > 80 ? `${summary.slice(0, 77)}...` : summary;
    });
    const extra = pending.length > shown.length ? ` (+${pending.length - shown.length} more)` : '';
    const noun = pending.length === 1 ? 'approval' : 'approvals';
    return `${pending.length} pending ${noun}: ${shown.join('; ')}${extra}`;
  }

  function recordTurn(ctx: TurnContext): void {
    if (!currentGoal || currentGoal.status !== 'active') return;
    const now = new Date().toISOString();

    // find or create task for this session
    let task = currentGoal.tasks.find((t: TaskRecord) => t.links?.sessionId === ctx.sessionId);
    if (!task) {
      task = {
        id: `task_${randomUUID()}`,
        title: ctx.userText ? `Responded to: "${ctx.userText.slice(0, 80)}"` : 'Assistant turn',
        state: 'pending',
        links: { sessionId: ctx.sessionId },
        evidence: [],
        createdAt: now,
        updatedAt: now
      };
      currentGoal.tasks.push(task);
    }

    // mark task completed with evidence
    const updatedTask: TaskRecord = { ...task, state: 'completed', updatedAt: now };
    if (ctx.toolParts) updatedTask.links = { ...updatedTask.links, toolParts: true };
    if (ctx.assistantText) {
      const ev: ExecutionEvidence = ctx.evidence ?? {
        timestamp: now,
        kind: 'note',
        summary: ctx.assistantText.slice(0, 200),
        status: 'success'
      };
      updatedTask.evidence = [...updatedTask.evidence, ev];
    }

    const idx = currentGoal.tasks.findIndex((t: TaskRecord) => t.id === task.id);
    if (idx >= 0) currentGoal.tasks[idx] = updatedTask;
    else currentGoal.tasks.push(updatedTask);

    currentGoal.updatedAt = now;
    store.save(currentGoal);
  }

  function recordFallback(ctx: FallbackContext): void {
    if (!currentGoal || currentGoal.status !== 'active') return;

    let task = currentGoal.tasks.find((t: TaskRecord) => t.links?.sessionId === ctx.sourceSessionId);
    if (!task) {
      task = {
        id: `task_${randomUUID()}`,
        title: `Fallback from ${ctx.sourceSessionId}`,
        state: 'completed',
        links: { sessionId: ctx.sourceSessionId, modelId: ctx.forkedModelId, forkedSessionId: ctx.forkedSessionId, forkedModelId: ctx.forkedModelId, failure: ctx.failure },
        evidence: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      currentGoal.tasks.push(task);
    } else {
      task = { ...task, links: { ...task.links }, updatedAt: new Date().toISOString() };
    }

    // Add custom properties to links
    if (task.links) {
      if (!task.links.forkedSessionId) task.links.forkedSessionId = ctx.forkedSessionId;
      if (!task.links.forkedModelId) task.links.forkedModelId = ctx.forkedModelId;
      if (!task.links.failure) task.links.failure = ctx.failure;
    }

    const idx = currentGoal.tasks.findIndex((t: TaskRecord) => t.id === task.id);
    if (idx >= 0) currentGoal.tasks[idx] = task;
    else currentGoal.tasks.push(task);

    currentGoal.updatedAt = new Date().toISOString();
    store.save(currentGoal);
  }

  function recordFailure(ctx: { sessionId: string; reason: string; type: 'blocked' | 'failed' }): void {
    if (!currentGoal || currentGoal.status !== 'active') return;

    const task = currentGoal.tasks.find((t: TaskRecord) => t.links?.sessionId === ctx.sessionId);
    if (!task) return;

    const updatedTask: TaskRecord = { ...task };
    updatedTask.state = ctx.type;
    if (ctx.type === 'blocked') {
      updatedTask.blockedReason = ctx.reason;
    } else {
      updatedTask.failureReason = ctx.reason;
    }
    updatedTask.updatedAt = new Date().toISOString();

    const idx = currentGoal.tasks.findIndex((t: TaskRecord) => t.id === task.id);
    if (idx >= 0) currentGoal.tasks[idx] = updatedTask;
    currentGoal.updatedAt = new Date().toISOString();
    store.save(currentGoal);
  }

  function requestApproval(input: CreateApprovalInput): ApprovalRequest {
    const next = requestGoalApproval(currentGoal, input);
    const approval = next.approvals[next.approvals.length - 1];
    if (!approval) throw new Error('Failed to create approval request');
    currentGoal = next;
    store.save(currentGoal);
    return approval;
  }

  function decideApproval(
    approvalId: string,
    decision: 'approved' | 'rejected',
    decidedBy: string,
    reason?: string
  ): ApprovalRequest {
    currentGoal = decideGoalApproval(currentGoal, approvalId, decision, decidedBy, reason);
    store.save(currentGoal);
    const approval = currentGoal.approvals.find(item => item.id === approvalId);
    if (!approval) throw new Error(`Unknown approval: ${approvalId}`);
    return approval;
  }

  function completeGoalFn(at: string = new Date().toISOString()): void {
    if (!currentGoal) return;
    const result = completeGoal(currentGoal, at);
    if (result.ok && result.goal) {
      currentGoal = result.goal;
      store.save(currentGoal);
    }
  }

  return {
    store,
    get currentGoal() {
      return currentGoal;
    },
    recordRequest,
    completeTurn,
    recordTurn,
    recordFallback,
    recordFailure,
    progressMessage,
    pendingApprovalsMessage,
    requestApproval,
    decideApproval,
    completeGoal: completeGoalFn
  };
}