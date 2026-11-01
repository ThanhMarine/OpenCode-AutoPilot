import type { RecoveryCheckpoint } from '../fallback/recovery.js';
import type { AvailabilityStatus } from '../availability/states.js';

export const STATE_FORMAT_VERSION = 1;

export interface PersistedCheckpointFile {
  formatVersion: number;
  savedAt: string;
  checkpoints: RecoveryCheckpoint[];
}

export interface PersistedRuntimeState {
  formatVersion: number;
  savedAt: string;
  activeModelId: string | null;
  activeSessionId: string | null;
  taskGoal: string | null;
  fallbackAttempts: number;
  statuses: AvailabilityStatus[];
}

export interface StateLoadResult<T> {
  ok: boolean;
  data: T | null;
  reason?: string;
}
