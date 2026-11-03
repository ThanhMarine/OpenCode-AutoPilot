import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  addCriterion,
  addTask,
  applyScopeChange,
  buildProgressReport,
  cancelGoal,
  completeGoal,
  completeTask,
  createGoal,
  decideApproval,
  evaluateCompletion,
  HIGH_IMPACT_KINDS,
  linkTask,
  recordEvidence,
  recommendNextAction,
  requestApproval,
  requiresApproval,
  setCriterionStatus,
  setTaskState
} from '../src/orchestration/goal.js';
import { GoalStore, isGoalRecord } from '../src/orchestration/store.js';
import type { GoalRecord } from '../src/orchestration/types.js';

const AT = '2026-11-02T08:00:00.000Z';

let tempDir: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'autopilot-orchestration-'));
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

function makeGoal(): GoalRecord {
  return createGoal(
    {
      id: 'goal_1',
      objective: 'Ship Phase 2 orchestration',
      scope: { included: ['src/orchestration'], excluded: ['provider auth'] },
      constraints: { freeOnly: true },
      acceptanceCriteria: [
        { id: 'crit_1', description: 'Tests pass' },
        { id: 'crit_2', description: 'Docs updated' }
      ]
    },
    AT
  );
}

describe('createGoal', () => {
  it('creates an active goal with normalized scope and pending criteria', () => {
    const goal = createGoal(
      {
        id: 'g1',
        objective: '  Build orchestration  ',
        scope: { included: [' src ', 'src', '', 'docs'] },
        constraints: { freeOnly: true },
        acceptanceCriteria: [{ id: 'c1', description: 'Tests pass' }]
      },
      AT
    );

    expect(goal.id).toBe('g1');
    expect(goal.objective).toBe('Build orchestration');
    expect(goal.scope.included).toEqual(['src', 'docs']);
    expect(goal.status).toBe('active');
    expect(goal.acceptanceCriteria[0]?.status).toBe('pending');
    expect(goal.createdAt).toBe(AT);
  });

  it('rejects an empty objective', () => {
    expect(() => createGoal({ objective: '   ' }, AT)).toThrow(/objective/);
  });

  it('rejects an empty acceptance criterion description', () => {
    expect(() =>
      createGoal({ objective: 'x', acceptanceCriteria: [{ description: '  ' }] }, AT)
    ).toThrow(/description/);
  });
});

describe('tasks and links', () => {
  it('adds a pending task', () => {
    const goal = addTask(makeGoal(), { id: 't1', title: 'Write types' }, AT);
    expect(goal.tasks).toHaveLength(1);
    expect(goal.tasks[0]?.state).toBe('pending');
    expect(goal.tasks[0]?.links).toEqual({});
  });

  it('rejects duplicate task ids', () => {
    const goal = addTask(makeGoal(), { id: 't1', title: 'One' }, AT);
    expect(() => addTask(goal, { id: 't1', title: 'Two' }, AT)).toThrow(/Duplicate task id/);
  });

  it('links model, session, checkpoint and unique Skills', () => {
    let goal = addTask(makeGoal(), { id: 't1', title: 'Implement' }, AT);
    goal = linkTask(
      goal,
      't1',
      {
        modelId: 'opencode/free-model',
        sessionId: 'ses_1',
        skillIds: ['tdd', 'tdd'],
        checkpoint: { sessionId: 'ses_1', modelId: 'opencode/free-model', timestamp: AT }
      },
      AT
    );
    goal = linkTask(goal, 't1', { skillIds: ['code-review'] }, AT);

    expect(goal.tasks[0]?.links.modelId).toBe('opencode/free-model');
    expect(goal.tasks[0]?.links.sessionId).toBe('ses_1');
    expect(goal.tasks[0]?.links.skillIds).toEqual(['tdd', 'code-review']);
    expect(goal.tasks[0]?.links.checkpoint?.timestamp).toBe(AT);
  });

  it('records execution evidence', () => {
    let goal = addTask(makeGoal(), { id: 't1', title: 'Implement' }, AT);
    goal = recordEvidence(
      goal,
      't1',
      { kind: 'test', summary: 'vitest run', status: 'success', reference: 'tests/orchestration.test.ts' },
      AT
    );

    expect(goal.tasks[0]?.evidence).toEqual([
      {
        timestamp: AT,
        kind: 'test',
        summary: 'vitest run',
        status: 'success',
        reference: 'tests/orchestration.test.ts'
      }
    ]);
  });

  it('completes a task and records evidence in one call', () => {
    let goal = addTask(makeGoal(), { id: 't1', title: 'Implement' }, AT);
    goal = completeTask(goal, 't1', { kind: 'test', summary: 'all green', status: 'success' }, AT);

    expect(goal.tasks[0]?.state).toBe('completed');
    expect(goal.tasks[0]?.evidence).toHaveLength(1);
  });

  it('rejects an invalid state transition', () => {
    let goal = addTask(makeGoal(), { id: 't1', title: 'Implement' }, AT);
    goal = completeTask(goal, 't1', undefined, AT);

    expect(() => setTaskState(goal, 't1', 'in_progress', {}, AT)).toThrow(/Invalid task transition/);
  });

  it('requires a reason when blocking or failing a task', () => {
    const goal = addTask(makeGoal(), { id: 't1', title: 'Implement' }, AT);

    expect(() => setTaskState(goal, 't1', 'blocked', {}, AT)).toThrow(/reason/);
    expect(() => setTaskState(goal, 't1', 'failed', {}, AT)).toThrow(/reason/);
  });

  it('keeps blocked and failed reasons distinct in the report', () => {
    let goal = addTask(makeGoal(), { id: 't1', title: 'Blocked work' }, AT);
    goal = addTask(goal, { id: 't2', title: 'Failed work' }, AT);
    goal = setTaskState(goal, 't1', 'blocked', { reason: 'waiting for approval' }, AT);
    goal = setTaskState(goal, 't2', 'failed', { reason: 'test failed' }, AT);

    const report = buildProgressReport(goal);
    expect(report.blockedWork).toEqual(['Blocked work: waiting for approval']);
    expect(report.failedWork).toEqual(['Failed work: test failed']);
    expect(report.counts.blocked).toBe(1);
    expect(report.counts.failed).toBe(1);
  });
});

describe('acceptance criteria and completion gate', () => {
  it('cannot complete a goal without acceptance criteria', () => {
    const goal = createGoal({ id: 'g', objective: 'x' }, AT);
    const evaluation = evaluateCompletion(goal);
    expect(evaluation.canComplete).toBe(false);
    expect(evaluation.blockers).toContain('Goal has no acceptance criteria');
  });

  it('cannot complete while a criterion is pending or failed', () => {
    let goal = makeGoal();
    goal = setCriterionStatus(goal, 'crit_1', 'passed', 'tests green', AT);
    goal = setCriterionStatus(goal, 'crit_2', 'failed', 'docs missing', AT);

    const evaluation = evaluateCompletion(goal);
    expect(evaluation.canComplete).toBe(false);
    expect(evaluation.blockers.some(blocker => blocker.includes('Docs updated'))).toBe(true);
  });

  it('cannot complete while a task is unfinished', () => {
    let goal = makeGoal();
    goal = setCriterionStatus(goal, 'crit_1', 'passed', undefined, AT);
    goal = setCriterionStatus(goal, 'crit_2', 'passed', undefined, AT);
    goal = addTask(goal, { id: 't1', title: 'Ongoing' }, AT);
    goal = setTaskState(goal, 't1', 'in_progress', {}, AT);

    const evaluation = evaluateCompletion(goal);
    expect(evaluation.canComplete).toBe(false);
    expect(evaluation.blockers).toContain('Task not finished: Ongoing (in_progress)');
  });

  it('cannot complete while an approval is pending', () => {
    let goal = makeGoal();
    goal = setCriterionStatus(goal, 'crit_1', 'passed', undefined, AT);
    goal = setCriterionStatus(goal, 'crit_2', 'passed', undefined, AT);
    goal = requestApproval(goal, { id: 'a1', kind: 'external-side-effect', summary: 'Deploy' }, AT);

    expect(evaluateCompletion(goal).blockers).toContain('Approval pending: Deploy');
  });

  it('completes when criteria pass and no unfinished work remains', () => {
    let goal = makeGoal();
    goal = setCriterionStatus(goal, 'crit_1', 'passed', undefined, AT);
    goal = setCriterionStatus(goal, 'crit_2', 'passed', undefined, AT);
    goal = addTask(goal, { id: 't1', title: 'Done' }, AT);
    goal = completeTask(goal, 't1', undefined, AT);

    const result = completeGoal(goal, AT);
    expect(result.ok).toBe(true);
    expect(result.goal?.status).toBe('completed');
    expect(result.goal?.completedAt).toBe(AT);
  });

  it('refuses completion and returns blockers', () => {
    const goal = makeGoal();
    const result = completeGoal(goal, AT);

    expect(result.ok).toBe(false);
    expect(result.blockers?.length).toBeGreaterThan(0);
    expect(result.goal).toBeUndefined();
  });

  it('treats cancelled tasks as non-blocking', () => {
    let goal = makeGoal();
    goal = setCriterionStatus(goal, 'crit_1', 'passed', undefined, AT);
    goal = setCriterionStatus(goal, 'crit_2', 'passed', undefined, AT);
    goal = addTask(goal, { id: 't1', title: 'Dropped' }, AT);
    goal = setTaskState(goal, 't1', 'cancelled', {}, AT);

    expect(evaluateCompletion(goal).canComplete).toBe(true);
  });

  it('does not complete a cancelled goal', () => {
    const goal = cancelGoal(makeGoal(), AT);
    const evaluation = evaluateCompletion(goal);
    expect(evaluation.canComplete).toBe(false);
    expect(evaluation.blockers).toContain('Goal is cancelled');
  });
});

describe('approvals and scope changes', () => {
  it('requires approval for every high-impact operation kind', () => {
    for (const kind of HIGH_IMPACT_KINDS) {
      expect(requiresApproval(kind)).toBe(true);
    }
  });

  it('records an approval request as pending', () => {
    const goal = requestApproval(
      makeGoal(),
      { id: 'a1', kind: 'scope-change', summary: 'Add docs to scope' },
      AT
    );
    expect(goal.approvals[0]?.status).toBe('pending');
    expect(goal.approvals[0]?.requestedAt).toBe(AT);
  });

  it('approves and rejects requests only once', () => {
    let goal = requestApproval(makeGoal(), { id: 'a1', kind: 'scope-change', summary: 'Scope' }, AT);
    goal = decideApproval(goal, 'a1', 'approved', 'user', 'ok', AT);

    expect(goal.approvals[0]?.status).toBe('approved');
    expect(goal.approvals[0]?.decidedBy).toBe('user');
    expect(() => decideApproval(goal, 'a1', 'rejected', 'user', undefined, AT)).toThrow(/already approved/);
  });

  it('applies a scope change only after approval', () => {
    let goal = requestApproval(
      makeGoal(),
      { id: 'a1', kind: 'scope-change', summary: 'Add docs' },
      AT
    );

    expect(() => applyScopeChange(goal, 'a1', { include: ['docs'] }, AT)).toThrow(/approved/);

    goal = decideApproval(goal, 'a1', 'approved', 'user', undefined, AT);
    goal = applyScopeChange(goal, 'a1', { include: ['docs', 'src'], exclude: ['legacy'] }, AT);

    expect(goal.scope.included).toEqual(['src/orchestration', 'docs', 'src']);
    expect(goal.scope.excluded).toEqual(['provider auth', 'legacy']);
  });

  it('rejects applying a non-scope approval to the scope', () => {
    let goal = requestApproval(
      makeGoal(),
      { id: 'a1', kind: 'destructive-operation', summary: 'Delete files' },
      AT
    );
    goal = decideApproval(goal, 'a1', 'approved', 'user', undefined, AT);

    expect(() => applyScopeChange(goal, 'a1', { include: ['docs'] }, AT)).toThrow(/not a scope-change/);
  });
});

describe('progress report and next action', () => {
  it('summarizes distinct task states and acceptance progress', () => {
    let goal = makeGoal();
    goal = addTask(goal, { id: 't1', title: 'Done' }, AT);
    goal = addTask(goal, { id: 't2', title: 'Pending' }, AT);
    goal = addTask(goal, { id: 't3', title: 'Blocked' }, AT);
    goal = addTask(goal, { id: 't4', title: 'Failed' }, AT);
    goal = completeTask(goal, 't1', undefined, AT);
    goal = setTaskState(goal, 't3', 'blocked', { reason: 'approval' }, AT);
    goal = setTaskState(goal, 't4', 'failed', { reason: 'test' }, AT);
    goal = setCriterionStatus(goal, 'crit_1', 'passed', undefined, AT);

    const report = buildProgressReport(goal);
    expect(report.counts).toEqual({
      pending: 1,
      in_progress: 0,
      blocked: 1,
      failed: 1,
      completed: 1,
      cancelled: 0
    });
    expect(report.acceptance).toEqual({ total: 2, passed: 1, failed: 0, pending: 1 });
    expect(report.summary).toContain('1/4 tasks completed');
    expect(report.summary).toContain('1/2 acceptance criteria passed');
  });

  it('prioritizes approvals, then failed criteria, then blocked work', () => {
    let goal = makeGoal();
    goal = addTask(goal, { id: 't1', title: 'Blocked' }, AT);
    goal = setTaskState(goal, 't1', 'blocked', { reason: 'waiting' }, AT);
    expect(recommendNextAction(goal)).toContain('Unblock task');

    goal = setCriterionStatus(goal, 'crit_1', 'failed', undefined, AT);
    expect(recommendNextAction(goal)).toContain('failed acceptance criterion');

    goal = requestApproval(goal, { id: 'a1', kind: 'config-change', summary: 'Edit config' }, AT);
    expect(recommendNextAction(goal)).toContain('Resolve pending approval');
  });

  it('recommends starting pending work and then completing the goal', () => {
    let goal = makeGoal();
    goal = addTask(goal, { id: 't1', title: 'Implement' }, AT);
    expect(recommendNextAction(goal)).toBe('Start task: Implement');

    goal = completeTask(goal, 't1', undefined, AT);
    goal = setCriterionStatus(goal, 'crit_1', 'passed', undefined, AT);
    goal = setCriterionStatus(goal, 'crit_2', 'passed', undefined, AT);
    expect(recommendNextAction(goal)).toBe('Mark the goal complete.');
  });

  it('returns no further action for completed and cancelled goals', () => {
    expect(recommendNextAction({ ...makeGoal(), status: 'completed' })).toContain('goal is complete');
    expect(recommendNextAction(cancelGoal(makeGoal(), AT))).toContain('goal is cancelled');
  });
});

describe('GoalStore', () => {
  function store(): GoalStore {
    return new GoalStore({ filePath: join(tempDir, 'goals.json') });
  }

  it('round-trips a goal through disk', () => {
    const goalStore = store();
    const goal = makeGoal();
    goalStore.save(goal);

    const reloaded = store();
    const result = reloaded.load();

    expect(result.ok).toBe(true);
    expect(result.data?.goals).toHaveLength(1);
    expect(reloaded.get('goal_1')?.objective).toBe('Ship Phase 2 orchestration');
  });

  it('updates an existing goal instead of duplicating it', () => {
    const goalStore = store();
    let goal = makeGoal();
    goalStore.save(goal);
    goal = addTask(goal, { id: 't1', title: 'Implement' }, AT);
    goalStore.save(goal);

    expect(goalStore.getAll()).toHaveLength(1);
    expect(goalStore.get('goal_1')?.tasks).toHaveLength(1);
  });

  it('does not drop goals already on disk when saving from a fresh store', () => {
    store().save(makeGoal());

    const fresh = store();
    const second = createGoal(
      { id: 'goal_2', objective: 'Second goal', acceptanceCriteria: [{ description: 'Done' }] },
      AT
    );
    fresh.save(second);

    expect(store().getAll()).toHaveLength(2);
  });

  it('refuses to overwrite a corrupt goal file', () => {
    const path = join(tempDir, 'goals.json');
    writeFileSync(path, '{not json', 'utf8');

    expect(() => new GoalStore({ filePath: path }).save(makeGoal())).toThrow(/invalid JSON/);
    expect(readFileSync(path, 'utf8')).toBe('{not json');
  });

  it('rejects an invalid goal record', () => {
    const goalStore = store();
    expect(() => goalStore.save({ id: 'broken' } as never)).toThrow(/invalid goal record/);
  });

  it('rejects an unsupported format version', () => {
    const path = join(tempDir, 'goals.json');
    writeFileSync(path, JSON.stringify({ formatVersion: 99, savedAt: AT, goals: [] }), 'utf8');
    const result = new GoalStore({ filePath: path }).load();

    expect(result.ok).toBe(false);
    expect(result.reason).toContain('Unsupported goal format version');
  });

  it('reports corrupt JSON instead of throwing', () => {
    const path = join(tempDir, 'goals.json');
    writeFileSync(path, '{not json', 'utf8');
    const result = new GoalStore({ filePath: path }).load();

    expect(result.ok).toBe(false);
    expect(result.reason).toContain('invalid JSON');
  });

  it('rejects duplicate goal ids in the file', () => {
    const path = join(tempDir, 'goals.json');
    const goal = makeGoal();
    writeFileSync(
      path,
      JSON.stringify({ formatVersion: 1, savedAt: AT, goals: [goal, goal] }),
      'utf8'
    );
    const result = new GoalStore({ filePath: path }).load();

    expect(result.ok).toBe(false);
    expect(result.reason).toContain('duplicate goal id');
  });

  it('scrubs credential-like keys before persisting', () => {
    const goalStore = store();
    const goal = createGoal(
      {
        id: 'g_secret',
        objective: 'Check scrubbing',
        constraints: { apiKey: 'sk-live-secret', note: 'keep me' },
        acceptanceCriteria: [{ id: 'c1', description: 'No secret' }]
      },
      AT
    );
    goalStore.save(goal);

    const raw = readFileSync(join(tempDir, 'goals.json'), 'utf8');
    expect(raw).not.toContain('sk-live-secret');
    expect(raw).toContain('[REDACTED]');
    expect(raw).toContain('keep me');
    expect(goalStore.get('g_secret')?.constraints['note']).toBe('keep me');
  });

  it('validates persisted goals', () => {
    expect(isGoalRecord(makeGoal())).toBe(true);
    expect(isGoalRecord({ ...makeGoal(), status: 'nonsense' })).toBe(false);
    expect(isGoalRecord({ ...makeGoal(), tasks: [{ id: 'x' }] })).toBe(false);
  });

  it('deletes and clears goals', () => {
    const goalStore = store();
    goalStore.save(makeGoal());
    expect(goalStore.delete('goal_1')).toBe(true);
    expect(goalStore.delete('goal_1')).toBe(false);
    expect(goalStore.getAll()).toHaveLength(0);

    goalStore.save(makeGoal());
    goalStore.clear();
    expect(goalStore.getAll()).toHaveLength(0);
  });

  it('refuses to exceed capacity instead of silently dropping goals', () => {
    const goalStore = new GoalStore({ filePath: join(tempDir, 'goals.json'), maxGoals: 1 });
    goalStore.save(makeGoal());

    const second = createGoal(
      { id: 'goal_2', objective: 'Another goal', acceptanceCriteria: [{ description: 'Done' }] },
      AT
    );
    expect(() => goalStore.save(second)).toThrow(/capacity/);
  });
});
