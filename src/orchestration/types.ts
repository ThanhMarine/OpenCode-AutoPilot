/**
 * Phase 2 domain types: persistent goals, tasks, acceptance criteria,
 * execution evidence and approval requests.
 *
 * The goal record is deliberately provider-agnostic. It links to models,
 * Skills, sessions and fallback checkpoints by id/reference so orchestration
 * never needs to import provider internals.
 */

export type TaskState =
  | 'pending'
  | 'in_progress'
  | 'blocked'
  | 'failed'
  | 'completed'
  | 'cancelled';

export type GoalStatus = 'active' | 'blocked' | 'completed' | 'cancelled';

export type CriterionStatus = 'pending' | 'passed' | 'failed';

export type EvidenceKind = 'test' | 'command' | 'file' | 'note';

export type EvidenceStatus = 'success' | 'failure' | 'unknown';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected';

/**
 * Operations that can change scope or produce externally visible effects.
 * Every kind requires explicit approval before it is applied.
 */
export type HighImpactKind =
  | 'scope-change'
  | 'destructive-operation'
  | 'external-side-effect'
  | 'permission-expansion'
  | 'paid-model'
  | 'config-change';

export interface AcceptanceCriterion {
  id: string;
  description: string;
  status: CriterionStatus;
  evidence?: string;
  verifiedAt?: string;
}

export interface ExecutionEvidence {
  timestamp: string;
  kind: EvidenceKind;
  summary: string;
  status: EvidenceStatus;
  reference?: string;
}

/** Reference to a Phase 1 `RecoveryCheckpoint` without copying its payload. */
export interface CheckpointRef {
  sessionId: string;
  modelId: string;
  timestamp: string;
}

export interface TaskLinks {
  modelId?: string;
  skillIds?: string[];
  sessionId?: string;
  checkpoint?: CheckpointRef;
  toolParts?: boolean;
  forkedSessionId?: string;
  forkedModelId?: string;
  failure?: string;
  messageId?: string;
}

export interface TaskRecord {
  id: string;
  title: string;
  state: TaskState;
  blockedReason?: string;
  failureReason?: string;
  links: TaskLinks;
  evidence: ExecutionEvidence[];
  createdAt: string;
  updatedAt: string;
}

export interface GoalScope {
  included: string[];
  excluded: string[];
}

export interface ApprovalRequest {
  id: string;
  kind: HighImpactKind;
  summary: string;
  status: ApprovalStatus;
  requestedAt: string;
  decidedAt?: string;
  decidedBy?: string;
  decisionReason?: string;
  /**
   * Optional deterministic fingerprint binding the approval to one exact
   * operation (for example a replay plan). Optional so existing goal files
   * remain valid.
   */
  targetFingerprint?: string;
}

export interface GoalRecord {
  id: string;
  objective: string;
  scope: GoalScope;
  constraints: Record<string, unknown>;
  acceptanceCriteria: AcceptanceCriterion[];
  tasks: TaskRecord[];
  approvals: ApprovalRequest[];
  status: GoalStatus;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface CreateGoalInput {
  id?: string;
  objective: string;
  scope?: Partial<GoalScope>;
  constraints?: Record<string, unknown>;
  acceptanceCriteria?: Array<{ id?: string; description: string }>;
}

export interface AddTaskInput {
  id?: string;
  title: string;
  links?: TaskLinks;
}

export interface CreateCriterionInput {
  id?: string;
  description: string;
}

export interface CreateEvidenceInput {
  kind: EvidenceKind;
  summary: string;
  status?: EvidenceStatus;
  reference?: string;
}

export interface CreateApprovalInput {
  id?: string;
  kind: HighImpactKind;
  summary: string;
  targetFingerprint?: string;
}

export interface ScopeChange {
  include?: string[];
  exclude?: string[];
}

export interface CompletionEvaluation {
  canComplete: boolean;
  blockers: string[];
}

export interface GoalOperationResult {
  ok: boolean;
  goal?: GoalRecord;
  reason?: string;
  blockers?: string[];
}

export interface TaskCounts {
  pending: number;
  in_progress: number;
  blocked: number;
  failed: number;
  completed: number;
  cancelled: number;
}

export interface ProgressReport {
  goalId: string;
  objective: string;
  status: GoalStatus;
  counts: TaskCounts;
  acceptance: {
    total: number;
    passed: number;
    failed: number;
    pending: number;
  };
  completedWork: string[];
  pendingWork: string[];
  blockedWork: string[];
  failedWork: string[];
  pendingApprovals: number;
  nextAction: string;
  summary: string;
}

export interface PersistedGoalFile {
  formatVersion: number;
  savedAt: string;
  goals: GoalRecord[];
}
