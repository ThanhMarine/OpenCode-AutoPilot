import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  executeApprovalsCli,
  findGoalStoreFiles,
  listApprovals
} from '../src/orchestration/approval-cli.js';
import { GoalStore } from '../src/orchestration/store.js';
import { createGoal, requestApproval } from '../src/orchestration/goal.js';
import type { GoalRecord } from '../src/orchestration/types.js';
import { AutoPilotPlugin } from '../src/plugin/index.js';
import type { PluginClientLike } from '../src/plugin/types.js';

let tempDir: string;

function goalFilePath(directory: string, goalId = 'default'): string {
  return join(directory, '.opencode-autopilot', goalId, 'goals.json');
}

function seedGoal(goalId = 'default', approvalId = 'appr_1'): string {
  const filePath = goalFilePath(tempDir, goalId);
  const store = new GoalStore({ filePath });
  let goal: GoalRecord = createGoal({
    id: goalId,
    objective: 'Verify approvals are human-only',
    acceptanceCriteria: [{ id: 'crit_1', description: 'approval decided' }]
  });
  goal = requestApproval(goal, {
    id: approvalId,
    kind: 'destructive-operation',
    summary: 'Delete temporary files',
    targetFingerprint: 'fingerprint-abc'
  });
  goal = requestApproval(goal, {
    id: `${approvalId}_other`,
    kind: 'config-change',
    summary: 'Change model config'
  });
  store.save(goal);
  return filePath;
}

function readGoal(filePath: string): GoalRecord {
  const raw = JSON.parse(readFileSync(filePath, 'utf8')) as { goals: GoalRecord[] };
  return raw.goals[0]!;
}

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'autopilot-approvals-'));
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe('approval CLI list', () => {
  it('lists only pending approvals by default', () => {
    seedGoal();
    const records = listApprovals({ directory: tempDir });
    expect(records.map(record => record.approval.id)).toEqual(['appr_1', 'appr_1_other']);
    expect(records.every(record => record.approval.status === 'pending')).toBe(true);

    const result = executeApprovalsCli(['list', '--dir', tempDir]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('PENDING | appr_1 | destructive-operation');
    expect(result.stdout).toContain('fingerprint=fingerprint-abc');
  });

  it('outputs machine-readable JSON and includes decided entries with --all', () => {
    const filePath = seedGoal();
    const decide = executeApprovalsCli([
      'approve',
      'appr_1',
      '--by',
      'human',
      '--reason',
      'reviewed plan',
      '--dir',
      tempDir,
      '--json'
    ]);
    expect(decide.exitCode).toBe(0);
    const decided = JSON.parse(decide.stdout) as { decision: string; approval: { id: string } };
    expect(decided.decision).toBe('approved');
    expect(decided.approval.id).toBe('appr_1');

    const pending = executeApprovalsCli(['list', '--dir', tempDir, '--json']);
    const pendingPayload = JSON.parse(pending.stdout) as {
      filter: string;
      approvals: Array<{ id: string }>;
    };
    expect(pendingPayload.filter).toBe('pending');
    expect(pendingPayload.approvals.map(a => a.id)).toEqual(['appr_1_other']);

    const all = executeApprovalsCli(['list', '--all', '--dir', tempDir, '--json']);
    const allPayload = JSON.parse(all.stdout) as {
      filter: string;
      approvals: Array<{ id: string; status: string; decidedBy?: string }>;
    };
    expect(allPayload.filter).toBe('all');
    expect(allPayload.approvals).toHaveLength(2);
    expect(allPayload.approvals.find(a => a.id === 'appr_1')?.status).toBe('approved');
    expect(allPayload.approvals.find(a => a.id === 'appr_1')?.decidedBy).toBe('human');

    // Store file remains valid after mutation.
    expect(readGoal(filePath).approvals[0]?.status).toBe('approved');
  });

  it('supports the default GoalStore layout in .opencode-autopilot/goals.json', () => {
    const filePath = join(tempDir, '.opencode-autopilot', 'goals.json');
    const store = new GoalStore({ filePath });
    const goal = requestApproval(
      createGoal({ id: 'root_goal', objective: 'Root layout', acceptanceCriteria: [] }),
      { id: 'appr_root', kind: 'paid-model', summary: 'Use paid model' }
    );
    store.save(goal);

    expect(findGoalStoreFiles(tempDir)).toEqual([filePath]);
    const records = listApprovals({ directory: tempDir });
    expect(records.map(record => record.approval.id)).toEqual(['appr_root']);
  });

  it('reports a corrupt goal file instead of treating it as empty', () => {
    const filePath = goalFilePath(tempDir);
    mkdirSync(join(tempDir, '.opencode-autopilot', 'default'), { recursive: true });
    writeFileSync(filePath, '{ not json', 'utf8');

    const result = executeApprovalsCli(['list', '--dir', tempDir]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('Corrupt goal file');
    expect(readFileSync(filePath, 'utf8')).toBe('{ not json');
  });
});

describe('approval CLI decisions', () => {
  it('approves a pending request and persists decidedBy, reason and timestamp', () => {
    const filePath = seedGoal();
    const result = executeApprovalsCli([
      'approve',
      'appr_1',
      '--by',
      'alice',
      '--reason',
      'I reviewed the exact target',
      '--dir',
      tempDir
    ]);

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('Approved appr_1');
    const approval = readGoal(filePath).approvals.find(a => a.id === 'appr_1');
    expect(approval).toEqual(
      expect.objectContaining({
        status: 'approved',
        decidedBy: 'alice',
        decisionReason: 'I reviewed the exact target',
        targetFingerprint: 'fingerprint-abc'
      })
    );
    expect(typeof approval?.decidedAt).toBe('string');
  });

  it('rejects a pending request', () => {
    const filePath = seedGoal();
    const result = executeApprovalsCli([
      'reject',
      'appr_1',
      '--by',
      'bob',
      '--reason',
      'not safe',
      '--dir',
      tempDir
    ]);

    expect(result.exitCode).toBe(0);
    const approval = readGoal(filePath).approvals.find(a => a.id === 'appr_1');
    expect(approval?.status).toBe('rejected');
    expect(approval?.decidedBy).toBe('bob');
    expect(approval?.decisionReason).toBe('not safe');
  });

  it('refuses an unknown approval id', () => {
    seedGoal();
    const result = executeApprovalsCli([
      'approve',
      'missing',
      '--by',
      'alice',
      '--reason',
      'ok',
      '--dir',
      tempDir
    ]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('Unknown approval: missing');
  });

  it('refuses to decide an approval that is no longer pending', () => {
    seedGoal();
    const first = executeApprovalsCli([
      'approve',
      'appr_1',
      '--by',
      'alice',
      '--reason',
      'ok',
      '--dir',
      tempDir
    ]);
    expect(first.exitCode).toBe(0);

    const second = executeApprovalsCli([
      'reject',
      'appr_1',
      '--by',
      'bob',
      '--reason',
      'changed my mind',
      '--dir',
      tempDir
    ]);
    expect(second.exitCode).toBe(1);
    expect(second.stderr).toContain('already approved');
  });

  it('requires id, --by and --reason without modifying the store', () => {
    const filePath = seedGoal();
    const before = readFileSync(filePath, 'utf8');

    expect(executeApprovalsCli(['approve', '--by', 'alice', '--reason', 'ok', '--dir', tempDir]).exitCode).toBe(2);
    expect(executeApprovalsCli(['approve', 'appr_1', '--reason', 'ok', '--dir', tempDir]).exitCode).toBe(2);
    expect(executeApprovalsCli(['approve', 'appr_1', '--by', 'alice', '--dir', tempDir]).exitCode).toBe(2);
    expect(executeApprovalsCli(['approve', 'appr_1', '--by', '  ', '--reason', 'ok', '--dir', tempDir]).exitCode).toBe(2);
    expect(executeApprovalsCli(['approve', 'appr_1', '--by', 'alice', '--reason', '  ', '--dir', tempDir]).exitCode).toBe(2);

    expect(readFileSync(filePath, 'utf8')).toBe(before);
  });

  it('rejects ambiguous approval ids across goal stores unless --goal selects one', () => {
    const firstPath = seedGoal('alpha', 'appr_dup');
    seedGoal('beta', 'appr_dup');

    const ambiguous = executeApprovalsCli([
      'approve',
      'appr_dup',
      '--by',
      'alice',
      '--reason',
      'ok',
      '--dir',
      tempDir
    ]);
    expect(ambiguous.exitCode).toBe(1);
    expect(ambiguous.stderr).toContain('multiple goal stores');
    expect(readGoal(firstPath).approvals[0]?.status).toBe('pending');

    const selected = executeApprovalsCli([
      'approve',
      'appr_dup',
      '--by',
      'alice',
      '--reason',
      'ok',
      '--dir',
      tempDir,
      '--goal',
      'alpha'
    ]);
    expect(selected.exitCode).toBe(0);
    expect(readGoal(firstPath).approvals[0]?.status).toBe('approved');
    expect(readGoal(goalFilePath(tempDir, 'beta')).approvals[0]?.status).toBe('pending');
  });

  it('reports unknown commands and options as usage errors', () => {
    expect(executeApprovalsCli(['bogus']).exitCode).toBe(2);
    expect(executeApprovalsCli(['list', '--bogus']).exitCode).toBe(2);
    expect(executeApprovalsCli(['list', '--by', 'alice']).exitCode).toBe(2);
    expect(executeApprovalsCli([]).exitCode).toBe(0);
    expect(executeApprovalsCli(['--help']).stdout).toContain('Human-only approval decisions');
  });
});

describe('approval CLI script and agent boundary', () => {
  it('prints help without build output or network', () => {
    const script = resolve(process.cwd(), 'scripts', 'approvals.mjs');
    const result = spawnSync(process.execPath, [script, '--help'], { encoding: 'utf8' });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('approvals');
  });

  it('does not expose any approval-deciding tool to the agent plugin', async () => {
    const client: PluginClientLike = {
      session: {
        fork: vi.fn().mockResolvedValue({ data: { id: 'ses_forked' } }),
        messages: vi.fn().mockResolvedValue({ data: [] }),
        prompt: vi.fn().mockResolvedValue({ data: {} })
      },
      tui: { showToast: vi.fn().mockResolvedValue({}) },
      app: { log: vi.fn().mockResolvedValue({}) }
    };

    const hooks = await AutoPilotPlugin({ client, directory: tempDir }, {});
    const toolNames = Object.keys(hooks.tool ?? {});
    expect(toolNames).toEqual(['autopilot_goal_status']);
  });
});
