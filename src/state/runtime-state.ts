import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { AvailabilityStatus } from '../availability/states.js';
import type { PersistedRuntimeState, RotationPending, StateLoadResult } from './types.js';
import { STATE_FORMAT_VERSION } from './types.js';

export interface RuntimeStateConfig {
  filePath: string;
}

const DEFAULT_CONFIG: RuntimeStateConfig = {
  filePath: '.opencode-autopilot/runtime-state.json'
};

const KNOWN_STATES = new Set([
  'AVAILABLE',
  'RATE_LIMITED',
  'QUOTA_EXHAUSTED',
  'PROVIDER_UNAVAILABLE',
  'MODEL_UNAVAILABLE',
  'AUTH_ERROR',
  'REQUEST_REJECTED',
  'UNKNOWN',
  'COOLDOWN'
]);

function isValidStatus(value: unknown): value is AvailabilityStatus {
  if (value === null || typeof value !== 'object') return false;
  const s = value as Record<string, unknown>;
  return (
    typeof s['modelId'] === 'string' &&
    typeof s['provider'] === 'string' &&
    typeof s['state'] === 'string' &&
    KNOWN_STATES.has(s['state']) &&
    typeof s['changedAt'] === 'string' &&
    typeof s['reason'] === 'string'
  );
}

/**
 * Persists the mutable runtime state needed to resume after a restart:
 * active model/session, task goal, fallback attempts and availability statuses.
 * Contains no credentials by construction (IDs and status strings only).
 */
export class RuntimeStateStore {
  private config: RuntimeStateConfig;
  private state: PersistedRuntimeState;

  constructor(config: Partial<RuntimeStateConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.state = this.emptyState();
  }

  private emptyState(): PersistedRuntimeState {
    return {
      formatVersion: STATE_FORMAT_VERSION,
      savedAt: new Date().toISOString(),
      activeModelId: null,
      activeSessionId: null,
      taskGoal: null,
      fallbackAttempts: 0,
      statuses: [],
      autoContinuedSessions: [],
      rotationPending: null
    };
  }

  get filePath(): string {
    return this.config.filePath;
  }

  setActive(modelId: string | null, sessionId: string | null): void {
    this.state.activeModelId = modelId;
    this.state.activeSessionId = sessionId;
  }

  setTaskGoal(goal: string | null): void {
    this.state.taskGoal = goal;
  }

  setFallbackAttempts(attempts: number): void {
    this.state.fallbackAttempts = Math.max(0, Math.floor(attempts));
  }

  setStatuses(statuses: AvailabilityStatus[]): void {
    this.state.statuses = statuses.map(s => ({ ...s }));
  }

  hasAutoContinued(sessionId: string): boolean {
    return this.state.autoContinuedSessions.includes(sessionId);
  }

  markAutoContinued(sessionId: string): void {
    if (this.state.autoContinuedSessions.includes(sessionId)) return;
    this.state.autoContinuedSessions.push(sessionId);
    if (this.state.autoContinuedSessions.length > 100) {
      this.state.autoContinuedSessions.splice(
        0,
        this.state.autoContinuedSessions.length - 100
      );
    }
  }

  setRotationPending(pending: RotationPending | null): void {
    this.state.rotationPending = pending;
  }

  hasRotationPending(): boolean {
    return this.state.rotationPending !== null;
  }

  getRotationPending(): RotationPending | null {
    return this.state.rotationPending;
  }

  getState(): Readonly<PersistedRuntimeState> {
    return {
      ...this.state,
      statuses: [...this.state.statuses],
      autoContinuedSessions: [...this.state.autoContinuedSessions],
      rotationPending: this.state.rotationPending
    };
  }

  save(): void {
    this.state.savedAt = new Date().toISOString();
    this.writeAtomic(this.config.filePath, JSON.stringify(this.state, null, 2));
  }

  load(): StateLoadResult<PersistedRuntimeState> {
    if (!existsSync(this.config.filePath)) {
      this.state = this.emptyState();
      return { ok: true, data: this.getState() };
    }

    let raw: string;
    try {
      raw = readFileSync(this.config.filePath, 'utf8');
    } catch (err) {
      return { ok: false, data: null, reason: `Cannot read runtime state file: ${(err as Error).message}` };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      return { ok: false, data: null, reason: `Corrupt runtime state (invalid JSON): ${(err as Error).message}` };
    }

    if (parsed === null || typeof parsed !== 'object') {
      return { ok: false, data: null, reason: 'Corrupt runtime state (not an object)' };
    }

    const file = parsed as Record<string, unknown>;
    if (file['formatVersion'] !== STATE_FORMAT_VERSION) {
      return { ok: false, data: null, reason: `Unsupported runtime state version: ${String(file['formatVersion'])}` };
    }

    const statuses = file['statuses'];
    if (!Array.isArray(statuses) || !statuses.every(isValidStatus)) {
      return { ok: false, data: null, reason: 'Corrupt runtime state (invalid statuses)' };
    }

    const activeModelId = file['activeModelId'];
    const activeSessionId = file['activeSessionId'];
    const taskGoal = file['taskGoal'];
    const fallbackAttempts = file['fallbackAttempts'];
    const rawAutoContinued = file['autoContinuedSessions'];
    const rawRotationPending = file['rotationPending'];

    if (
      (activeModelId !== null && typeof activeModelId !== 'string') ||
      (activeSessionId !== null && typeof activeSessionId !== 'string') ||
      (taskGoal !== null && typeof taskGoal !== 'string') ||
      typeof fallbackAttempts !== 'number'
    ) {
      return { ok: false, data: null, reason: 'Corrupt runtime state (invalid fields)' };
    }

    if (
      rawAutoContinued !== undefined &&
      (!Array.isArray(rawAutoContinued) ||
        !rawAutoContinued.every((value): value is string => typeof value === 'string'))
    ) {
      return { ok: false, data: null, reason: 'Corrupt runtime state (invalid autoContinuedSessions)' };
    }

    let rotationPending: RotationPending | null = null;
    if (rawRotationPending !== undefined && rawRotationPending !== null) {
      const rp = rawRotationPending as Record<string, unknown>;
      const fromModel = rp['fromModel'];
      const toModel = rp['toModel'];
      const reason = rp['reason'];
      const detectedAt = rp['detectedAt'];
      if (
        typeof fromModel !== 'string' ||
        typeof reason !== 'string' ||
        typeof detectedAt !== 'string' ||
        (toModel !== null && typeof toModel !== 'string')
      ) {
        return { ok: false, data: null, reason: 'Corrupt runtime state (invalid rotationPending)' };
      }
      rotationPending = {
        fromModel,
        toModel,
        reason,
        detectedAt
      };
    }

    this.state = {
      formatVersion: STATE_FORMAT_VERSION,
      savedAt: String(file['savedAt'] ?? ''),
      activeModelId,
      activeSessionId,
      taskGoal,
      fallbackAttempts,
      statuses: statuses,
      autoContinuedSessions: rawAutoContinued ? [...rawAutoContinued] : [],
      rotationPending
    };

    return { ok: true, data: this.getState() };
  }

  reset(): void {
    this.state = this.emptyState();
    if (existsSync(this.config.filePath)) {
      unlinkSync(this.config.filePath);
    }
  }

  private writeAtomic(filePath: string, content: string): void {
    const dir = dirname(filePath);
    mkdirSync(dir, { recursive: true });
    const tmpPath = join(dir, `.tmp-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
    try {
      writeFileSync(tmpPath, content, 'utf8');
      renameSync(tmpPath, filePath);
    } catch (err) {
      if (existsSync(tmpPath)) {
        try {
          unlinkSync(tmpPath);
        } catch {
          // best-effort cleanup; original error is reported below
        }
      }
      throw err;
    }
  }
}
