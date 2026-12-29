import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildReplayApprovalInput,
  classifyReplayEffect,
  evaluateReplayPlan,
  fingerprintReplayPlan
} from '../src/fallback/replay-safety.js';
import type { ReplayPlan } from '../src/fallback/replay-safety.js';
import { decideApproval, requestApproval } from '../src/orchestration/goal.js';
import type { ApprovalRequest, GoalRecord } from '../src/orchestration/types.js';
import { createGoal } from '../src/orchestration/goal.js';
import { createGoalTracker } from '../src/orchestration/tracker.js';

let tempDir: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'autopilot-replay-'));
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

function plan(overrides: Partial<ReplayPlan> = {}): ReplayPlan {
  return {
    sessionId: 'ses_1',
    actions: [{ tool: 'read' }],
    ...overrides
  };
}

function approval(overrides: Partial<ApprovalRequest> = {}): ApprovalRequest {
  return {
    id: 'approval_1',
    kind: 'destructive-operation',
    summary: 'Confirm replay',
    status: 'approved',
    requestedAt: '2026-12-29T00:00:00.000Z',
    decidedAt: '2026-12-29T00:01:00.000Z',
    decidedBy: 'user',
    ...overrides
  };
}

describe('classifyReplayEffect', () => {
  it('classifies read-only and reversible tools without confirmation', () => {
    expect(classifyReplayEffect({ tool: 'read' })).toBe('read-only');
    expect(classifyReplayEffect({ tool: 'grep' })).toBe('read-only');
    expect(classifyReplayEffect({ tool: 'write' })).toBe('reversible');
    expect(classifyReplayEffect({ tool: 'edit' })).toBe('reversible');
  });

  it('classifies destructive, external and unclassified tools as high impact', () => {
    expect(classifyReplayEffect({ tool: 'delete_file' })).toBe('destructive');
    expect(classifyReplayEffect({ tool: 'send_email' })).toBe('external-side-effect');
    expect(classifyReplayEffect({ tool: 'webfetch' })).toBe('external-side-effect');
    expect(classifyReplayEffect({ tool: 'bash' })).toBe('unknown');
    expect(classifyReplayEffect({ tool: '' })).toBe('unknown');
  });

  it('honors an explicit effect override', () => {
    expect(classifyReplayEffect({ tool: 'bash', effect: 'read-only' })).toBe('read-only');
  });
});

describe('fingerprintReplayPlan', () => {
  it('is deterministic and order/session sensitive', () => {
    const first = plan({ actions: [{ tool: 'read' }, { tool: 'write' }] });
    const reordered = plan({ actions: [{ tool: 'write' }, { tool: 'read' }] });
    const otherSession = plan({ sessionId: 'ses_2', actions: [{ tool: 'read' }, { tool: 'write' }] });

    expect(fingerprintReplayPlan(first)).toBe(fingerprintReplayPlan(first));
    expect(fingerprintReplayPlan(first)).not.toBe(fingerprintReplayPlan(reordered));
    expect(fingerprintReplayPlan(first)).not.toBe(fingerprintReplayPlan(otherSession));
  });

  it('does not expose tool input or summary text in the fingerprint', () => {
    const fingerprint = fingerprintReplayPlan(plan());
    expect(fingerprint).toMatch(/^[a-f0-9]{32}$/);
    expect(fingerprint).not.toContain('read');
  });
});

describe('evaluateReplayPlan', () => {
  it('allows plans with only read-only or reversible actions', () => {
    const decision = evaluateReplayPlan(
      plan({ actions: [{ tool: 'read' }, { tool: 'edit' }, { tool: 'write' }] })
    );

    expect(decision.allowed).toBe(true);
    expect(decision.requiresConfirmation).toBe(false);
    expect(decision.blockedActions).toEqual([]);
    expect(decision.approvedApprovalId).toBeUndefined();
  });

  it('requires destructive-operation confirmation for destructive actions', () => {
    const decision = evaluateReplayPlan(plan({ actions: [{ tool: 'delete_file' }] }));

    expect(decision.allowed).toBe(false);
    expect(decision.requiresConfirmation).toBe(true);
    expect(decision.requiredKind).toBe('destructive-operation');
    expect(decision.blockedActions).toEqual([{ tool: 'delete_file', effect: 'destructive' }]);
    expect(decision.reason).toContain('explicit confirmation');
  });

  it('requires external-side-effect confirmation for externally visible actions', () => {
    const decision = evaluateReplayPlan(plan({ actions: [{ tool: 'send_email' }] }));

    expect(decision.allowed).toBe(false);
    expect(decision.requiresConfirmation).toBe(true);
    expect(decision.requiredKind).toBe('external-side-effect');
  });

  it('treats unclassified tools as destructive-operation (fail closed)', () => {
    const decision = evaluateReplayPlan(plan({ actions: [{ tool: 'bash' }] }));

    expect(decision.allowed).toBe(false);
    expect(decision.requiresConfirmation).toBe(true);
    expect(decision.requiredKind).toBe('destructive-operation');
    expect(decision.blockedActions[0]?.effect).toBe('unknown');
  });

  it('uses the stricter kind when destructive and external actions are mixed', () => {
    const decision = evaluateReplayPlan(
      plan({ actions: [{ tool: 'send_email' }, { tool: 'delete_file' }] })
    );

    expect(decision.requiredKind).toBe('destructive-operation');
    expect(decision.blockedActions).toHaveLength(2);
  });

  it('allows the plan when an approved approval matches kind and fingerprint', () => {
    const target = plan({ actions: [{ tool: 'delete_file' }] });
    const decision = evaluateReplayPlan(target, [
      approval({ targetFingerprint: fingerprintReplayPlan(target) })
    ]);

    expect(decision.allowed).toBe(true);
    expect(decision.requiresConfirmation).toBe(false);
    expect(decision.approvedApprovalId).toBe('approval_1');
  });

  it('does not accept pending, rejected, wrong-kind or wrong-fingerprint approvals', () => {
    const target = plan({ actions: [{ tool: 'delete_file' }] });
    const fingerprint = fingerprintReplayPlan(target);

    const pending = evaluateReplayPlan(target, [
      approval({ status: 'pending', targetFingerprint: fingerprint })
    ]);
    const rejected = evaluateReplayPlan(target, [
      approval({ status: 'rejected', targetFingerprint: fingerprint })
    ]);
    const wrongKind = evaluateReplayPlan(target, [
      approval({ kind: 'external-side-effect', targetFingerprint: fingerprint })
    ]);
    const wrongFingerprint = evaluateReplayPlan(target, [
      approval({ targetFingerprint: 'some-other-plan' })
    ]);
    const unbound = evaluateReplayPlan(target, [approval()]);

    for (const decision of [pending, rejected, wrongKind, wrongFingerprint, unbound]) {
      expect(decision.allowed).toBe(false);
      expect(decision.requiresConfirmation).toBe(true);
    }
  });
});

describe('buildReplayApprovalInput', () => {
  it('returns null for safe or already-confirmed plans', () => {
    const safe = plan();
    expect(buildReplayApprovalInput(safe, evaluateReplayPlan(safe))).toBeNull();

    const blocked = plan({ actions: [{ tool: 'delete_file' }] });
    const confirmed = evaluateReplayPlan(blocked, [
      approval({ targetFingerprint: fingerprintReplayPlan(blocked) })
    ]);
    expect(buildReplayApprovalInput(blocked, confirmed)).toBeNull();
  });

  it('builds a fingerprint-bound approval request with a clipped summary', () => {
    const blocked = plan({
      actions: [
        { tool: 'delete_file' },
        { tool: 'send_email' },
        { tool: `very_long_tool_${'x'.repeat(200)}` }
      ]
    });
    const decision = evaluateReplayPlan(blocked);
    const input = buildReplayApprovalInput(blocked, decision);

    expect(input).not.toBeNull();
    expect(input?.kind).toBe('destructive-operation');
    expect(input?.targetFingerprint).toBe(decision.fingerprint);
    expect(input?.summary).toContain(`replay of 3 destructive-operation actions`);
    expect(input?.summary).toContain(decision.fingerprint.slice(0, 12));
    expect(input?.summary.length).toBeLessThanOrEqual(260);
  });
});

describe('replay approvals in the goal model', () => {
  it('persists targetFingerprint through requestApproval and decideApproval', () => {
    let goal: GoalRecord = createGoal({ id: 'g1', objective: 'Replay safely' });
    goal = requestApproval(goal, {
      id: 'a_replay',
      kind: 'external-side-effect',
      summary: 'Confirm replay plan',
      targetFingerprint: 'fp_123'
    });
    expect(goal.approvals[0]?.targetFingerprint).toBe('fp_123');

    goal = decideApproval(goal, 'a_replay', 'approved', 'user', 'reviewed');
    expect(goal.approvals[0]?.status).toBe('approved');
    expect(goal.approvals[0]?.targetFingerprint).toBe('fp_123');
  });

  it('round-trips replay approvals through the file-backed GoalTracker', () => {
    const tracker = createGoalTracker({ directory: tempDir, goalId: 'goal_replay' });
    const created = tracker.requestApproval({
      kind: 'destructive-operation',
      summary: 'Confirm replay of delete_file',
      targetFingerprint: 'fp_replay'
    });
    expect(created.status).toBe('pending');

    const reloaded = createGoalTracker({ directory: tempDir, goalId: 'goal_replay' });
    expect(reloaded.currentGoal.approvals[0]?.targetFingerprint).toBe('fp_replay');

    const decided = reloaded.decideApproval(created.id, 'approved', 'user');
    expect(decided.status).toBe('approved');

    const reloadedAgain = createGoalTracker({ directory: tempDir, goalId: 'goal_replay' });
    expect(reloadedAgain.currentGoal.approvals[0]?.status).toBe('approved');
    expect(reloadedAgain.currentGoal.approvals[0]?.targetFingerprint).toBe('fp_replay');
  });
});
