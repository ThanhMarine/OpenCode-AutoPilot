import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { redactSensitiveText } from '../skills/redact.js';
import { decideApproval } from './goal.js';
import { GoalStore } from './store.js';
import type { ApprovalRequest } from './types.js';

/**
 * Human-only local approval CLI.
 *
 * This module is intentionally NOT wired into the OpenCode plugin or any
 * agent-callable tool: the agent can request approvals and read goal status,
 * but only a human running `npm run approvals -- ...` can decide them. The
 * command mutates the file-backed goal store through the same `decideApproval`
 * transition used by the API, so a decision can only be applied once.
 */

export type ApprovalDecision = 'approved' | 'rejected';

export interface ApprovalListOptions {
  /** Base directory that owns `.opencode-autopilot/`. Defaults to process.cwd(). */
  directory?: string;
  /** Include already-decided approvals. */
  all?: boolean;
  /** Restrict to one goal id (subdirectory name) when needed. */
  goalId?: string;
}

export interface ApprovalRecord {
  filePath: string;
  goalId: string;
  approval: ApprovalRequest;
}

export interface DecideApprovalOptions {
  approvalId: string;
  decision: ApprovalDecision;
  decidedBy: string;
  reason: string;
  directory?: string;
  goalId?: string;
}

export interface DecideApprovalResult {
  filePath: string;
  goalId: string;
  approval: ApprovalRequest;
}

export interface CliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export const APPROVALS_USAGE = `Usage: npm run approvals -- <command> [options]

Human-only approval decisions for high-impact AutoPilot requests.
The agent plugin never exposes this command as a tool.

Commands:
  list [--all] [--json] [--goal <id>]
      List pending approvals (or all with --all) from .opencode-autopilot.

  approve <approval-id> --by <name> --reason <text> [--json] [--goal <id>]
  reject  <approval-id> --by <name> --reason <text> [--json] [--goal <id>]
      Decide one pending approval. Requires the approval id, who decided it
      (--by) and a non-empty reason (--reason). Decisions are final.

Options:
  --dir <path>    Project directory (default: current working directory)
  --goal <id>     Only read/write .opencode-autopilot/<id>/goals.json
  --json          Print machine-readable JSON
  --help, -h      Show this help and exit
`;

function resolveBase(directory?: string): string {
  return resolve(directory ?? process.cwd());
}

/**
 * Finds goal stores under `<directory>/.opencode-autopilot`. Both the plugin
 * layout (`<goalId>/goals.json`) and the default `GoalStore` layout
 * (`goals.json` directly under `.opencode-autopilot`) are supported.
 */
export function findGoalStoreFiles(directory?: string, goalId?: string): string[] {
  const root = join(resolveBase(directory), '.opencode-autopilot');
  if (!existsSync(root)) return [];

  const candidates: string[] = [];
  if (goalId !== undefined) {
    candidates.push(join(root, goalId, 'goals.json'));
  } else {
    candidates.push(join(root, 'goals.json'));
    for (const entry of readdirSync(root)) {
      const path = join(root, entry);
      let isDir = false;
      try {
        isDir = statSync(path).isDirectory();
      } catch {
        isDir = false;
      }
      if (isDir) candidates.push(join(path, 'goals.json'));
    }
  }

  return candidates
    .filter(path => existsSync(path))
    .sort((a, b) => a.localeCompare(b));
}

function loadStoreFile(filePath: string): { store: GoalStore; approvals: ApprovalRequest[] } {
  const store = new GoalStore({ filePath });
  const result = store.load();
  if (!result.ok || !result.data) {
    throw new Error(`Cannot load ${filePath}: ${result.reason ?? 'unknown error'}`);
  }
  const approvals: ApprovalRequest[] = [];
  for (const goal of result.data.goals) {
    for (const approval of goal.approvals) {
      approvals.push(approval);
    }
  }
  return { store, approvals };
}

function labelForFile(filePath: string): string {
  // `<root>/.opencode-autopilot/<goalId>/goals.json` or `<root>/.opencode-autopilot/goals.json`
  const parts = filePath.split(/[\\/]/);
  const index = parts.lastIndexOf('.opencode-autopilot');
  if (index >= 0 && parts.length >= index + 3) {
    return parts[index + 1] ?? 'goals';
  }
  return 'goals';
}

export function listApprovals(options: ApprovalListOptions = {}): ApprovalRecord[] {
  const records: ApprovalRecord[] = [];
  const files = findGoalStoreFiles(options.directory, options.goalId);
  for (const filePath of files) {
    const loaded = loadStoreFile(filePath);
    const goalId = labelForFile(filePath);
    for (const approval of loaded.approvals) {
      if (!options.all && approval.status !== 'pending') continue;
      records.push({ filePath, goalId, approval });
    }
  }
  return records;
}

export function decideApprovalInStore(options: DecideApprovalOptions): DecideApprovalResult {
  const decidedBy = options.decidedBy.trim();
  const reason = options.reason.trim();
  const approvalId = options.approvalId.trim();
  if (!approvalId) throw new UsageError('Approval id is required');
  if (!decidedBy) throw new UsageError('--by is required (who is deciding)');
  if (!reason) throw new UsageError('--reason is required (why this decision was made)');

  const files = findGoalStoreFiles(options.directory, options.goalId);
  const matches: Array<{ filePath: string; goalId: string; goalIndex: number }> = [];

  for (const filePath of files) {
    const store = new GoalStore({ filePath });
    const result = store.load();
    if (!result.ok || !result.data) {
      throw new Error(`Cannot load ${filePath}: ${result.reason ?? 'unknown error'}`);
    }
    result.data.goals.forEach((goal, goalIndex) => {
      if (goal.approvals.some(approval => approval.id === approvalId)) {
        matches.push({ filePath, goalId: labelForFile(filePath), goalIndex });
      }
    });
  }

  if (matches.length === 0) {
    throw new Error(`Unknown approval: ${approvalId}`);
  }
  if (matches.length > 1) {
    const where = matches.map(match => `${match.goalId}:${match.goalIndex}`).join(', ');
    throw new Error(
      `Approval ${approvalId} exists in multiple goal stores (${where}); pass --goal <id> to disambiguate`
    );
  }

  const match = matches[0]!;
  const store = new GoalStore({ filePath: match.filePath });
  const loaded = store.load();
  if (!loaded.ok || !loaded.data) {
    throw new Error(`Cannot load ${match.filePath}: ${loaded.reason ?? 'unknown error'}`);
  }
  const goal = loaded.data.goals[match.goalIndex];
  if (!goal) {
    throw new Error(`Goal index ${match.goalIndex} no longer exists in ${match.filePath}`);
  }
  const approval = goal.approvals.find(item => item.id === approvalId);
  if (!approval) {
    throw new Error(`Unknown approval: ${approvalId}`);
  }
  if (approval.status !== 'pending') {
    throw new Error(`Approval ${approvalId} was already ${approval.status}`);
  }

  const updatedGoal = decideApproval(goal, approvalId, options.decision, decidedBy, reason);
  store.save(updatedGoal);
  const updatedApproval = updatedGoal.approvals.find(item => item.id === approvalId);
  if (!updatedApproval) {
    throw new Error(`Approval ${approvalId} missing after update`);
  }
  return {
    filePath: match.filePath,
    goalId: updatedGoal.id,
    approval: updatedApproval
  };
}

export class UsageError extends Error {}

export type ParsedApprovalCommand =
  | { command: 'help' }
  | { command: 'list'; directory?: string; goalId?: string; all: boolean; json: boolean }
  | {
      command: 'approve' | 'reject';
      directory?: string;
      goalId?: string;
      approvalId: string;
      decidedBy: string;
      reason: string;
      json: boolean;
    };

function takeValue(args: string[], index: number, flag: string): { value: string; next: number } {
  const value = args[index + 1];
  if (value === undefined || value.startsWith('--')) {
    throw new UsageError(`${flag} requires a value`);
  }
  return { value, next: index + 1 };
}

export function parseApprovalArgs(argv: string[]): ParsedApprovalCommand {
  if (argv.length === 0) return { command: 'help' };
  if (argv[0] === '--help' || argv[0] === '-h' || argv[0] === 'help') {
    return { command: 'help' };
  }

  const command = argv[0];
  if (command !== 'list' && command !== 'approve' && command !== 'reject') {
    throw new UsageError(`Unknown command: ${command}`);
  }

  let directory: string | undefined;
  let goalId: string | undefined;
  let json = false;
  let all = false;
  let approvalId: string | undefined;
  let decidedBy: string | undefined;
  let reason: string | undefined;

  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--help' || arg === '-h') return { command: 'help' };
    if (arg === '--json') {
      json = true;
    } else if (arg === '--all') {
      if (command !== 'list') throw new UsageError('--all is only valid for list');
      all = true;
    } else if (arg === '--dir') {
      const taken = takeValue(argv, i, '--dir');
      directory = taken.value;
      i = taken.next;
    } else if (arg === '--goal') {
      const taken = takeValue(argv, i, '--goal');
      goalId = taken.value;
      i = taken.next;
    } else if (arg === '--by') {
      if (command === 'list') throw new UsageError('--by is only valid for approve/reject');
      const taken = takeValue(argv, i, '--by');
      decidedBy = taken.value;
      i = taken.next;
    } else if (arg === '--reason') {
      if (command === 'list') throw new UsageError('--reason is only valid for approve/reject');
      const taken = takeValue(argv, i, '--reason');
      reason = taken.value;
      i = taken.next;
    } else if (arg.startsWith('--')) {
      throw new UsageError(`Unknown option: ${arg}`);
    } else if (approvalId === undefined) {
      if (command === 'list') throw new UsageError(`Unexpected argument: ${arg}`);
      approvalId = arg;
    } else {
      throw new UsageError(`Unexpected argument: ${arg}`);
    }
  }

  if (command === 'list') {
    const result: ParsedApprovalCommand = { command: 'list', all, json };
    if (directory !== undefined) result.directory = directory;
    if (goalId !== undefined) result.goalId = goalId;
    return result;
  }

  if (approvalId === undefined || approvalId.trim().length === 0) {
    throw new UsageError(`Missing approval id for ${command}`);
  }
  if (decidedBy === undefined || decidedBy.trim().length === 0) {
    throw new UsageError('--by <name> is required');
  }
  if (reason === undefined || reason.trim().length === 0) {
    throw new UsageError('--reason <text> is required');
  }

  const result: ParsedApprovalCommand = {
    command: command === 'approve' ? 'approve' : 'reject',
    approvalId: approvalId.trim(),
    decidedBy: decidedBy.trim(),
    reason: reason.trim(),
    json
  };
  if (directory !== undefined) result.directory = directory;
  if (goalId !== undefined) result.goalId = goalId;
  return result;
}

function formatList(records: ApprovalRecord[], all: boolean, json: boolean): string {
  if (json) {
    return JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        filter: all ? 'all' : 'pending',
        approvals: records.map(record => record.approval)
      },
      null,
      2
    );
  }
  if (records.length === 0) {
    return all ? 'No approvals recorded.' : 'No pending approvals.';
  }
  const lines = records.map(record => {
    const approval = record.approval;
    const fingerprint = approval.targetFingerprint
      ? ` | fingerprint=${approval.targetFingerprint}`
      : '';
    return `${approval.status.toUpperCase()} | ${approval.id} | ${approval.kind} | ${approval.summary}${fingerprint}`;
  });
  return lines.join('\n');
}

function formatDecision(result: DecideApprovalResult, json: boolean): string {
  if (json) {
    return JSON.stringify(
      {
        decision: result.approval.status,
        approval: result.approval,
        goalId: result.goalId
      },
      null,
      2
    );
  }
  const verb = result.approval.status === 'approved' ? 'Approved' : 'Rejected';
  return `${verb} ${result.approval.id} (${result.approval.kind}) by ${result.approval.decidedBy ?? 'unknown'}`;
}

/** Executes one CLI invocation and returns output/exit code without touching process state. */
export function executeApprovalsCli(argv: string[], defaultDirectory?: string): CliResult {
  try {
    const parsed = parseApprovalArgs(argv);
    if (parsed.command === 'help') {
      return { exitCode: 0, stdout: APPROVALS_USAGE, stderr: '' };
    }

    const directory = parsed.directory ?? defaultDirectory;
    const baseOptions = {
      ...(directory !== undefined ? { directory } : {}),
      ...(parsed.goalId !== undefined ? { goalId: parsed.goalId } : {})
    };

    if (parsed.command === 'list') {
      const records = listApprovals({ ...baseOptions, all: parsed.all });
      return { exitCode: 0, stdout: formatList(records, parsed.all, parsed.json), stderr: '' };
    }

    const result = decideApprovalInStore({
      ...baseOptions,
      approvalId: parsed.approvalId,
      decision: parsed.command === 'approve' ? 'approved' : 'rejected',
      decidedBy: parsed.decidedBy,
      reason: parsed.reason
    });
    return { exitCode: 0, stdout: formatDecision(result, parsed.json), stderr: '' };
  } catch (error) {
    const message = redactSensitiveText(error instanceof Error ? error.message : String(error));
    if (error instanceof UsageError) {
      return { exitCode: 2, stdout: '', stderr: `${message}\n\nRun with --help for usage.` };
    }
    return { exitCode: 1, stdout: '', stderr: `approvals failed: ${message}` };
  }
}
