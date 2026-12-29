import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { scrubSecrets } from '../state/checkpoint-store.js';
import type { StateLoadResult } from '../state/types.js';
import type {
  AcceptanceCriterion,
  ApprovalRequest,
  ExecutionEvidence,
  GoalRecord,
  PersistedGoalFile,
  TaskLinks,
  TaskRecord
} from './types.js';

export const ORCHESTRATION_FORMAT_VERSION = 1;

export interface GoalStoreConfig {
  filePath: string;
  maxGoals: number;
}

const DEFAULT_CONFIG: GoalStoreConfig = {
  filePath: '.opencode-autopilot/goals.json',
  maxGoals: 50
};

const TASK_STATES = ['pending', 'in_progress', 'blocked', 'failed', 'completed', 'cancelled'] as const;
const GOAL_STATUSES = ['active', 'blocked', 'completed', 'cancelled'] as const;
const CRITERION_STATUSES = ['pending', 'passed', 'failed'] as const;
const EVIDENCE_KINDS = ['test', 'command', 'file', 'note'] as const;
const EVIDENCE_STATUSES = ['success', 'failure', 'unknown'] as const;
const APPROVAL_STATUSES = ['pending', 'approved', 'rejected'] as const;
const HIGH_IMPACT_KINDS = [
  'scope-change',
  'destructive-operation',
  'external-side-effect',
  'permission-expansion',
  'paid-model',
  'config-change'
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string');
}

function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value);
}

function isOptionalString(value: unknown): boolean {
  return value === undefined || typeof value === 'string';
}

function isTaskLinks(value: unknown): value is TaskLinks {
  if (!isRecord(value)) return false;
  if (!isOptionalString(value['modelId'])) return false;
  if (!isOptionalString(value['sessionId'])) return false;
  if (value['skillIds'] !== undefined && !isStringArray(value['skillIds'])) return false;
  const checkpoint = value['checkpoint'];
  if (checkpoint !== undefined) {
    if (!isRecord(checkpoint)) return false;
    if (typeof checkpoint['sessionId'] !== 'string') return false;
    if (typeof checkpoint['modelId'] !== 'string') return false;
    if (typeof checkpoint['timestamp'] !== 'string') return false;
  }
  return true;
}

function isExecutionEvidence(value: unknown): value is ExecutionEvidence {
  if (!isRecord(value)) return false;
  return (
    typeof value['timestamp'] === 'string' &&
    isOneOf(value['kind'], EVIDENCE_KINDS) &&
    typeof value['summary'] === 'string' &&
    isOneOf(value['status'], EVIDENCE_STATUSES) &&
    isOptionalString(value['reference'])
  );
}

function isTaskRecord(value: unknown): value is TaskRecord {
  if (!isRecord(value)) return false;
  return (
    typeof value['id'] === 'string' &&
    typeof value['title'] === 'string' &&
    isOneOf(value['state'], TASK_STATES) &&
    isOptionalString(value['blockedReason']) &&
    isOptionalString(value['failureReason']) &&
    isTaskLinks(value['links']) &&
    Array.isArray(value['evidence']) &&
    value['evidence'].every(isExecutionEvidence) &&
    typeof value['createdAt'] === 'string' &&
    typeof value['updatedAt'] === 'string'
  );
}

function isAcceptanceCriterion(value: unknown): value is AcceptanceCriterion {
  if (!isRecord(value)) return false;
  return (
    typeof value['id'] === 'string' &&
    typeof value['description'] === 'string' &&
    isOneOf(value['status'], CRITERION_STATUSES) &&
    isOptionalString(value['evidence']) &&
    isOptionalString(value['verifiedAt'])
  );
}

function isApprovalRequest(value: unknown): value is ApprovalRequest {
  if (!isRecord(value)) return false;
  return (
    typeof value['id'] === 'string' &&
    isOneOf(value['kind'], HIGH_IMPACT_KINDS) &&
    typeof value['summary'] === 'string' &&
    isOneOf(value['status'], APPROVAL_STATUSES) &&
    typeof value['requestedAt'] === 'string' &&
    isOptionalString(value['decidedAt']) &&
    isOptionalString(value['decidedBy']) &&
    isOptionalString(value['decisionReason']) &&
    isOptionalString(value['targetFingerprint'])
  );
}

export function isGoalRecord(value: unknown): value is GoalRecord {
  if (!isRecord(value)) return false;
  const scope = value['scope'];
  if (!isRecord(scope)) return false;
  if (!isStringArray(scope['included']) || !isStringArray(scope['excluded'])) return false;
  if (!isRecord(value['constraints'])) return false;

  return (
    typeof value['id'] === 'string' &&
    typeof value['objective'] === 'string' &&
    Array.isArray(value['acceptanceCriteria']) &&
    value['acceptanceCriteria'].every(isAcceptanceCriterion) &&
    Array.isArray(value['tasks']) &&
    value['tasks'].every(isTaskRecord) &&
    Array.isArray(value['approvals']) &&
    value['approvals'].every(isApprovalRequest) &&
    isOneOf(value['status'], GOAL_STATUSES) &&
    typeof value['createdAt'] === 'string' &&
    typeof value['updatedAt'] === 'string' &&
    isOptionalString(value['completedAt'])
  );
}

export class GoalStore {
  private readonly config: GoalStoreConfig;
  private cache: GoalRecord[] = [];
  private loaded = false;

  constructor(config: Partial<GoalStoreConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  get filePath(): string {
    return this.config.filePath;
  }

  save(goal: GoalRecord): void {
    if (!isGoalRecord(goal)) {
      throw new Error('Refusing to persist an invalid goal record');
    }
    this.ensureLoaded();
    const scrubbed = scrubSecrets(goal) as GoalRecord;
    const index = this.cache.findIndex(existing => existing.id === scrubbed.id);
    if (index >= 0) {
      this.cache[index] = scrubbed;
    } else {
      if (this.cache.length >= this.config.maxGoals) {
        throw new Error(`Goal store capacity reached (${this.config.maxGoals})`);
      }
      this.cache.push(scrubbed);
    }
    this.flush();
  }

  load(): StateLoadResult<PersistedGoalFile> {
    if (!existsSync(this.config.filePath)) {
      this.cache = [];
      this.loaded = true;
      return {
        ok: true,
        data: {
          formatVersion: ORCHESTRATION_FORMAT_VERSION,
          savedAt: new Date().toISOString(),
          goals: []
        }
      };
    }

    let raw: string;
    try {
      raw = readFileSync(this.config.filePath, 'utf8');
    } catch (error) {
      this.loaded = false;
      return { ok: false, data: null, reason: `Cannot read goal file: ${(error as Error).message}` };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      this.loaded = false;
      return { ok: false, data: null, reason: `Corrupt goal file (invalid JSON): ${(error as Error).message}` };
    }

    if (!isRecord(parsed)) {
      this.loaded = false;
      return { ok: false, data: null, reason: 'Corrupt goal file (not an object)' };
    }
    if (parsed['formatVersion'] !== ORCHESTRATION_FORMAT_VERSION) {
      this.loaded = false;
      return {
        ok: false,
        data: null,
        reason: `Unsupported goal format version: ${String(parsed['formatVersion'])}`
      };
    }

    const list = parsed['goals'];
    if (!Array.isArray(list)) {
      this.loaded = false;
      return { ok: false, data: null, reason: 'Corrupt goal file (goals is not an array)' };
    }

    const valid = list.filter(isGoalRecord);
    if (valid.length !== list.length) {
      this.loaded = false;
      return {
        ok: false,
        data: null,
        reason: `Corrupt goal file (${list.length - valid.length} invalid entries)`
      };
    }

    const ids = new Set<string>();
    for (const goal of valid) {
      if (ids.has(goal.id)) {
        this.loaded = false;
        return { ok: false, data: null, reason: `Corrupt goal file (duplicate goal id: ${goal.id})` };
      }
      ids.add(goal.id);
    }

    this.cache = [...valid];
    this.loaded = true;
    return {
      ok: true,
      data: {
        formatVersion: ORCHESTRATION_FORMAT_VERSION,
        savedAt: String(parsed['savedAt'] ?? ''),
        goals: valid
      }
    };
  }

  getAll(): GoalRecord[] {
    this.ensureLoaded();
    return [...this.cache];
  }

  get(goalId: string): GoalRecord | null {
    return this.getAll().find(goal => goal.id === goalId) ?? null;
  }

  delete(goalId: string): boolean {
    this.ensureLoaded();
    const before = this.cache.length;
    this.cache = this.cache.filter(goal => goal.id !== goalId);
    const removed = this.cache.length !== before;
    if (removed) this.flush();
    return removed;
  }

  clear(): void {
    this.cache = [];
    this.loaded = true;
    if (existsSync(this.config.filePath)) {
      unlinkSync(this.config.filePath);
    }
  }

  /**
   * Hydrates the in-memory cache before any mutation. Without this, saving a
   * goal from a fresh process would flush only the new goal and silently drop
   * goals already on disk. Corrupt files are never overwritten.
   */
  private ensureLoaded(): void {
    if (this.loaded) return;
    if (!existsSync(this.config.filePath)) {
      this.cache = [];
      this.loaded = true;
      return;
    }
    const result = this.load();
    if (!result.ok) {
      throw new Error(result.reason ?? 'Cannot load existing goal file');
    }
  }

  private flush(): void {
    const payload: PersistedGoalFile = {
      formatVersion: ORCHESTRATION_FORMAT_VERSION,
      savedAt: new Date().toISOString(),
      goals: this.cache
    };
    this.writeAtomic(this.config.filePath, JSON.stringify(payload, null, 2));
  }

  private writeAtomic(filePath: string, content: string): void {
    const dir = dirname(filePath);
    mkdirSync(dir, { recursive: true });
    const tmpPath = join(dir, `.tmp-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
    try {
      writeFileSync(tmpPath, content, 'utf8');
      renameSync(tmpPath, filePath);
    } catch (error) {
      if (existsSync(tmpPath)) {
        try {
          unlinkSync(tmpPath);
        } catch {
          // Best-effort cleanup; the original error is rethrown.
        }
      }
      throw error;
    }
  }
}
