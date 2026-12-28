import type { NormalizedModel } from '../discovery/types.js';
import type { ForkResult, SessionForker } from './forker.js';
import type { SessionModelSwitcher } from './model-switch.js';
import { SimulatedSessionForker } from './forker.js';

export interface RecoveryCheckpoint {
  timestamp: string;
  taskGoal: string;
  constraints: Record<string, unknown>;
  currentPlan: string[];
  completedWork: string[];
  pendingWork: string[];
  changedFiles: string[];
  testStatus: 'passing' | 'failing' | 'unknown';
  modelId: string;
  sessionId: string;
  fallbackAttempt: number;
  metadata: Record<string, unknown>;
}

export interface SessionRecoveryConfig {
  maxCheckpointHistory: number;
  checkpointPath: string;
}

const DEFAULT_CONFIG: SessionRecoveryConfig = {
  maxCheckpointHistory: 10,
  checkpointPath: '.opencode-autopilot/checkpoints'
};

export class SessionRecovery {
  private config: SessionRecoveryConfig;
  private checkpoints: RecoveryCheckpoint[] = [];
  private forker: SessionForker;
  private modelSwitcher: SessionModelSwitcher | null = null;
  private lastFork: ForkResult | null = null;

  constructor(config: Partial<SessionRecoveryConfig> = {}, forker: SessionForker = new SimulatedSessionForker()) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.forker = forker;
  }

  createCheckpoint(
    context: {
      taskGoal: string;
      constraints: Record<string, unknown>;
      currentPlan: string[];
      completedWork: string[];
      pendingWork: string[];
      changedFiles: string[];
      testStatus: 'passing' | 'failing' | 'unknown';
      fallbackAttempts: number;
    },
    model: NormalizedModel,
    sessionId: string
  ): RecoveryCheckpoint {
    const checkpoint: RecoveryCheckpoint = {
      timestamp: new Date().toISOString(),
      taskGoal: context.taskGoal,
      constraints: { ...context.constraints },
      currentPlan: [...context.currentPlan],
      completedWork: [...context.completedWork],
      pendingWork: [...context.pendingWork],
      changedFiles: [...context.changedFiles],
      testStatus: context.testStatus,
      modelId: model.id,
      sessionId,
      fallbackAttempt: context.fallbackAttempts,
      metadata: {}
    };

    this.checkpoints.push(checkpoint);
    if (this.checkpoints.length > this.config.maxCheckpointHistory) {
      this.checkpoints.shift();
    }

    return checkpoint;
  }

  async forkSession(
    originalSessionId: string,
    newModel: NormalizedModel,
    context: {
      taskGoal: string;
      constraints: Record<string, unknown>;
      currentPlan: string[];
      completedWork: string[];
      pendingWork: string[];
      changedFiles: string[];
      testStatus: 'passing' | 'failing' | 'unknown';
      fallbackAttempts: number;
    }
  ): Promise<ForkResult> {
    let result: ForkResult;
    if (this.modelSwitcher?.isVerified()) {
      try {
        result = await this.modelSwitcher.switchModel({
          sessionId: originalSessionId,
          targetModel: newModel
        });
      } catch {
        result = await this.forker.fork({
          sourceSessionId: originalSessionId,
          targetModel: newModel
        });
      }
    } else {
      result = await this.forker.fork({
        sourceSessionId: originalSessionId,
        targetModel: newModel
      });
    }

    this.lastFork = result;

    const latest = this.getLatestCheckpoint();
    if (latest) {
      latest.metadata = {
        ...latest.metadata,
        forkMode: result.mode,
        forkedSessionId: result.sessionId,
        fallbackGoal: context.taskGoal
      };
    }

    return result;
  }

  getLastFork(): ForkResult | null {
    return this.lastFork;
  }

  setForker(forker: SessionForker): void {
    this.forker = forker;
  }

  setModelSwitcher(switcher: SessionModelSwitcher | null): void {
    this.modelSwitcher = switcher;
  }

  getCheckpoints(): RecoveryCheckpoint[] {
    return [...this.checkpoints];
  }

  getLatestCheckpoint(): RecoveryCheckpoint | null {
    return this.checkpoints.length > 0 ? this.checkpoints[this.checkpoints.length - 1]! : null;
  }

  getCheckpointBySessionId(sessionId: string): RecoveryCheckpoint | null {
    return this.checkpoints.find(c => c.sessionId === sessionId) ?? null;
  }

  clearCheckpoints(): void {
    this.checkpoints = [];
  }

  exportCheckpoint(checkpoint: RecoveryCheckpoint): string {
    return JSON.stringify(checkpoint, null, 2);
  }

  importCheckpoint(json: string): RecoveryCheckpoint {
    const checkpoint = JSON.parse(json) as RecoveryCheckpoint;
    this.checkpoints.push(checkpoint);
    return checkpoint;
  }
}

export const defaultSessionRecovery = new SessionRecovery();