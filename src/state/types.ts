import type { RecoveryCheckpoint } from '../fallback/recovery.js';
import type { AvailabilityStatus } from '../availability/states.js';

export const STATE_FORMAT_VERSION = 1;

export interface PersistedCheckpointFile {
  formatVersion: number;
  savedAt: string;
  checkpoints: RecoveryCheckpoint[];
}

export interface RotationPending {
  /** Model that is no longer a verified free model. */
  fromModel: string;
  /** Verified free replacement in ranked order, or null if none available. */
  toModel: string | null;
  reason: string;
  /** ISO timestamp when the rotation was detected. */
  detectedAt: string;
}

export interface PersistedRuntimeState {
  formatVersion: number;
  savedAt: string;
  activeModelId: string | null;
  activeSessionId: string | null;
  taskGoal: string | null;
  fallbackAttempts: number;
  statuses: AvailabilityStatus[];
  /** Forked session ids that already received an automatic resume prompt. */
  autoContinuedSessions: string[];
  /** Durable intent to rotate to a verified free replacement before the next failure. */
  rotationPending: RotationPending | null;
}

export interface StateLoadResult<T> {
  ok: boolean;
  data: T | null;
  reason?: string;
}
