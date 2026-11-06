import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGoalTracker } from '../src/orchestration/tracker.js';

let tempDir: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'autopilot-tracker-'));
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

function goalPath(goalId = 'goal_1'): string {
  return join(tempDir, '.opencode-autopilot', goalId, 'goals.json');
}

describe('createGoalTracker', () => {
  it('creates and persists a goal from the configured objective', () => {
    const tracker = createGoalTracker({
      directory: tempDir,
      goalId: 'goal_1',
      objective: 'Ship Phase 2',
      scope: { included: ['src/orchestration'], excluded: [] },
      constraints: { freeOnly: true },
      acceptanceCriteria: [{ id: 'crit_1', description: 'Tests pass' }]
    });

    expect(tracker.currentGoal.objective).toBe('Ship Phase 2');
    expect(tracker.currentGoal.acceptanceCriteria).toHaveLength(1);
    expect(existsSync(goalPath())).toBe(true);

    const reloaded = createGoalTracker({ directory: tempDir, goalId: 'goal_1' });
    expect(reloaded.currentGoal.objective).toBe('Ship Phase 2');
    expect(reloaded.currentGoal.constraints).toEqual({ freeOnly: true });
  });

  it('falls back to a default goal when no objective is provided', () => {
    const tracker = createGoalTracker({ directory: tempDir, goalId: 'goal_1' });
    expect(tracker.currentGoal.id).toBe('goal_1');
    expect(tracker.currentGoal.status).toBe('active');
    expect(tracker.currentGoal.tasks).toEqual([]);
  });
});

describe('recordTurn', () => {
  it('creates a task linked to the session and records evidence', () => {
    const tracker = createGoalTracker({ directory: tempDir, goalId: 'goal_1' });
    tracker.recordTurn({
      sessionId: 'ses_1',
      userText: 'Implement the tracker',
      assistantText: 'Done implementing the tracker'
    });

    const goal = tracker.currentGoal;
    expect(goal.tasks).toHaveLength(1);
    const task = goal.tasks[0];
    expect(task?.state).toBe('completed');
    expect(task?.links.sessionId).toBe('ses_1');
    expect(task?.evidence).toHaveLength(1);
    expect(task?.evidence[0]?.kind).toBe('note');
    expect(task?.evidence[0]?.status).toBe('success');
  });

  it('reuses the existing task for the same session', () => {
    const tracker = createGoalTracker({ directory: tempDir, goalId: 'goal_1' });
    tracker.recordTurn({ sessionId: 'ses_1', assistantText: 'first' });
    tracker.recordTurn({ sessionId: 'ses_1', assistantText: 'second' });

    expect(tracker.currentGoal.tasks).toHaveLength(1);
    expect(tracker.currentGoal.tasks[0]?.evidence).toHaveLength(2);
  });

  it('flags tool usage on the task links', () => {
    const tracker = createGoalTracker({ directory: tempDir, goalId: 'goal_1' });
    tracker.recordTurn({ sessionId: 'ses_1', assistantText: 'ran a tool', toolParts: true });
    expect(tracker.currentGoal.tasks[0]?.links.toolParts).toBe(true);
  });

  it('does nothing once the goal is no longer active', () => {
    const tracker = createGoalTracker({ directory: tempDir, goalId: 'goal_1' });
    tracker.recordTurn({ sessionId: 'ses_1', assistantText: 'one' });
    const before = tracker.currentGoal.tasks.length;

    tracker.currentGoal.status = 'cancelled';
    tracker.recordTurn({ sessionId: 'ses_2', assistantText: 'two' });
    expect(tracker.currentGoal.tasks).toHaveLength(before);
  });
});

describe('recordFallback', () => {
  it('creates a completed task that links source and forked sessions', () => {
    const tracker = createGoalTracker({ directory: tempDir, goalId: 'goal_1' });
    tracker.recordFallback({
      sourceSessionId: 'ses_source',
      forkedSessionId: 'ses_fork',
      forkedModelId: 'openrouter/model:free',
      failure: 'RATE_LIMITED'
    });

    const task = tracker.currentGoal.tasks[0];
    expect(task?.state).toBe('completed');
    expect(task?.links.sessionId).toBe('ses_source');
    expect(task?.links.forkedSessionId).toBe('ses_fork');
    expect(task?.links.forkedModelId).toBe('openrouter/model:free');
    expect(task?.links.failure).toBe('RATE_LIMITED');
  });

  it('updates an existing task for the same source session without duplicating it', () => {
    const tracker = createGoalTracker({ directory: tempDir, goalId: 'goal_1' });
    tracker.recordFallback({
      sourceSessionId: 'ses_source',
      forkedSessionId: 'ses_fork_1',
      forkedModelId: 'model-a:free',
      failure: 'RATE_LIMITED'
    });
    tracker.recordFallback({
      sourceSessionId: 'ses_source',
      forkedSessionId: 'ses_fork_2',
      forkedModelId: 'model-b:free',
      failure: 'OVERLOADED'
    });

    const tasks = tracker.currentGoal.tasks;
    expect(tasks).toHaveLength(1);
    expect(tasks[0]?.links.forkedSessionId).toBe('ses_fork_1');
  });
});

describe('recordRequest and completeTurn', () => {
  it('creates an in-progress task from a user message', () => {
    const tracker = createGoalTracker({ directory: tempDir, goalId: 'goal_1' });
    tracker.recordRequest({
      sessionId: 'ses_1',
      text: 'Add the goal tracker',
      messageId: 'msg_user_1'
    });

    const task = tracker.currentGoal.tasks[0];
    expect(task?.state).toBe('in_progress');
    expect(task?.title).toBe('Add the goal tracker');
    expect(task?.links.sessionId).toBe('ses_1');
    expect(task?.links.messageId).toBe('msg_user_1');
  });

  it('ignores a repeated user message id', () => {
    const tracker = createGoalTracker({ directory: tempDir, goalId: 'goal_1' });
    tracker.recordRequest({ sessionId: 'ses_1', text: 'one', messageId: 'msg_1' });
    tracker.recordRequest({ sessionId: 'ses_1', text: 'one', messageId: 'msg_1' });

    expect(tracker.currentGoal.tasks).toHaveLength(1);
  });

  it('completes an in-progress task on session idle and records evidence', () => {
    const tracker = createGoalTracker({ directory: tempDir, goalId: 'goal_1' });
    tracker.recordRequest({ sessionId: 'ses_1', text: 'work', messageId: 'msg_1' });
    tracker.completeTurn({ sessionId: 'ses_1', assistantText: 'finished the work' });

    const task = tracker.currentGoal.tasks[0];
    expect(task?.state).toBe('completed');
    expect(task?.evidence).toHaveLength(1);
    expect(task?.evidence[0]?.summary).toBe('finished the work');
  });

  it('records that the completed turn used tool parts', () => {
    const tracker = createGoalTracker({ directory: tempDir, goalId: 'goal_1' });
    tracker.recordRequest({ sessionId: 'ses_1', text: 'work', messageId: 'msg_1' });
    tracker.completeTurn({ sessionId: 'ses_1', toolParts: true });

    expect(tracker.currentGoal.tasks[0]?.links.toolParts).toBe(true);
  });

  it('does not complete blocked tasks on session idle', () => {
    const tracker = createGoalTracker({ directory: tempDir, goalId: 'goal_1' });
    tracker.recordRequest({ sessionId: 'ses_1', text: 'work', messageId: 'msg_1' });
    tracker.recordFailure({ sessionId: 'ses_1', reason: 'no free model', type: 'blocked' });
    tracker.completeTurn({ sessionId: 'ses_1', assistantText: 'should not apply' });

    const task = tracker.currentGoal.tasks[0];
    expect(task?.state).toBe('blocked');
    expect(task?.evidence).toHaveLength(0);
  });

  it('returns true only when a task was actually completed', () => {
    const tracker = createGoalTracker({ directory: tempDir, goalId: 'goal_1' });
    expect(tracker.completeTurn({ sessionId: 'ses_missing' })).toBe(false);

    tracker.recordRequest({ sessionId: 'ses_1', text: 'work', messageId: 'msg_1' });
    expect(tracker.completeTurn({ sessionId: 'ses_1' })).toBe(true);
    expect(tracker.completeTurn({ sessionId: 'ses_1' })).toBe(false);
  });
});

describe('progressMessage', () => {
  it('returns null when there is no tracked work', () => {
    const tracker = createGoalTracker({ directory: tempDir, goalId: 'goal_1' });
    expect(tracker.progressMessage()).toBeNull();
  });

  it('summarizes completed work and the next action', () => {
    const tracker = createGoalTracker({ directory: tempDir, goalId: 'goal_1' });
    tracker.recordRequest({ sessionId: 'ses_1', text: 'do it', messageId: 'msg_1' });
    tracker.completeTurn({ sessionId: 'ses_1' });

    const message = tracker.progressMessage();
    expect(message).toContain('1/1 tasks completed');
    expect(message).toContain('Next:');
  });

  it('flags blocked and failed work', () => {
    const tracker = createGoalTracker({ directory: tempDir, goalId: 'goal_1' });
    tracker.recordRequest({ sessionId: 'ses_1', text: 'a', messageId: 'msg_a' });
    tracker.recordRequest({ sessionId: 'ses_2', text: 'b', messageId: 'msg_b' });
    tracker.recordFailure({ sessionId: 'ses_1', reason: 'no free model', type: 'blocked' });
    tracker.recordFailure({ sessionId: 'ses_2', reason: 'tool crashed', type: 'failed' });

    const message = tracker.progressMessage();
    expect(message).toContain('0/2 tasks completed');
    expect(message).toContain('1 blocked');
    expect(message).toContain('1 failed');
  });
});

describe('pendingApprovalsMessage', () => {
  it('returns null when no approval is pending', () => {
    const tracker = createGoalTracker({ directory: tempDir, goalId: 'goal_1' });
    expect(tracker.pendingApprovalsMessage()).toBeNull();
  });

  it('ignores decided approvals', () => {
    const tracker = createGoalTracker({ directory: tempDir, goalId: 'goal_1' });
    tracker.currentGoal.approvals.push(
      { id: 'a1', kind: 'config-change', summary: 'Edit config', status: 'approved', requestedAt: '2026-11-06T00:00:00.000Z' },
      { id: 'a2', kind: 'scope-change', summary: 'Add docs', status: 'rejected', requestedAt: '2026-11-06T00:00:00.000Z' }
    );

    expect(tracker.pendingApprovalsMessage()).toBeNull();
  });

  it('summarizes a single pending approval', () => {
    const tracker = createGoalTracker({ directory: tempDir, goalId: 'goal_1' });
    tracker.currentGoal.approvals.push({
      id: 'a1',
      kind: 'destructive-operation',
      summary: 'Delete temp files',
      status: 'pending',
      requestedAt: '2026-11-06T00:00:00.000Z'
    });

    expect(tracker.pendingApprovalsMessage()).toBe('1 pending approval: Delete temp files');
  });

  it('caps the list at three entries with an overflow count', () => {
    const tracker = createGoalTracker({ directory: tempDir, goalId: 'goal_1' });
    for (let index = 1; index <= 5; index++) {
      tracker.currentGoal.approvals.push({
        id: `a${index}`,
        kind: 'config-change',
        summary: `Change ${index}`,
        status: 'pending',
        requestedAt: '2026-11-06T00:00:00.000Z'
      });
    }

    const message = tracker.pendingApprovalsMessage();
    expect(message).toContain('5 pending approvals: Change 1; Change 2; Change 3 (+2 more)');
  });
});

describe('recordFailure', () => {
  it('marks the session task as blocked with a reason', () => {
    const tracker = createGoalTracker({ directory: tempDir, goalId: 'goal_1' });
    tracker.recordTurn({ sessionId: 'ses_1', assistantText: 'work' });
    tracker.recordFailure({ sessionId: 'ses_1', reason: 'all free models cooling down', type: 'blocked' });

    const task = tracker.currentGoal.tasks[0];
    expect(task?.state).toBe('blocked');
    expect(task?.blockedReason).toBe('all free models cooling down');
  });

  it('marks the session task as failed with a reason', () => {
    const tracker = createGoalTracker({ directory: tempDir, goalId: 'goal_1' });
    tracker.recordTurn({ sessionId: 'ses_1', assistantText: 'work' });
    tracker.recordFailure({ sessionId: 'ses_1', reason: 'tool crashed', type: 'failed' });

    const task = tracker.currentGoal.tasks[0];
    expect(task?.state).toBe('failed');
    expect(task?.failureReason).toBe('tool crashed');
  });

  it('is a no-op when no task matches the session', () => {
    const tracker = createGoalTracker({ directory: tempDir, goalId: 'goal_1' });
    tracker.recordFailure({ sessionId: 'ses_missing', reason: 'x', type: 'blocked' });
    expect(tracker.currentGoal.tasks).toEqual([]);
  });
});

describe('completeGoal', () => {
  it('refuses to complete a goal that still has blockers', () => {
    const tracker = createGoalTracker({ directory: tempDir, goalId: 'goal_1' });
    tracker.recordTurn({ sessionId: 'ses_1', assistantText: 'work' });
    tracker.completeGoal();

    expect(tracker.currentGoal.status).toBe('active');
  });
});

describe('persistence', () => {
  it('round-trips recorded turns through a fresh tracker instance', () => {
    const first = createGoalTracker({ directory: tempDir, goalId: 'goal_1' });
    first.recordTurn({ sessionId: 'ses_1', userText: 'do it', assistantText: 'did it' });

    const second = createGoalTracker({ directory: tempDir, goalId: 'goal_1' });
    expect(second.currentGoal.tasks).toHaveLength(1);
    expect(second.currentGoal.tasks[0]?.links.sessionId).toBe('ses_1');
    expect(second.currentGoal.tasks[0]?.evidence).toHaveLength(1);
  });
});
