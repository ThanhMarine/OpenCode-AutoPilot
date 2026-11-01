import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { RecoveryCheckpoint } from '../fallback/recovery.js';
import type { PersistedCheckpointFile, StateLoadResult } from './types.js';
import { STATE_FORMAT_VERSION } from './types.js';

const SECRET_KEY_PATTERN = /(api[-_]?key|token|secret|password|authorization|credential|bearer)/i;

export interface CheckpointStoreConfig {
  filePath: string;
  maxCheckpoints: number;
}

const DEFAULT_CONFIG: CheckpointStoreConfig = {
  filePath: '.opencode-autopilot/checkpoints.json',
  maxCheckpoints: 50
};

/**
 * Strips any key that looks credential-bearing from nested objects before
 * persisting. Checkpoints must never contain secrets (Build_checklist §0.2).
 */
export function scrubSecrets(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(scrubSecrets);
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY_PATTERN.test(key)) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = scrubSecrets(val);
      }
    }
    return out;
  }
  return value;
}

export function isCheckpoint(value: unknown): value is RecoveryCheckpoint {
  if (value === null || typeof value !== 'object') return false;
  const c = value as Record<string, unknown>;
  return (
    typeof c['timestamp'] === 'string' &&
    typeof c['taskGoal'] === 'string' &&
    typeof c['modelId'] === 'string' &&
    typeof c['sessionId'] === 'string' &&
    typeof c['fallbackAttempt'] === 'number' &&
    Array.isArray(c['currentPlan']) &&
    Array.isArray(c['completedWork']) &&
    Array.isArray(c['pendingWork']) &&
    Array.isArray(c['changedFiles']) &&
    typeof c['testStatus'] === 'string'
  );
}

export class CheckpointStore {
  private config: CheckpointStoreConfig;
  private cache: RecoveryCheckpoint[] = [];

  constructor(config: Partial<CheckpointStoreConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  get filePath(): string {
    return this.config.filePath;
  }

  save(checkpoint: RecoveryCheckpoint): void {
    const scrubbed = scrubSecrets(checkpoint) as RecoveryCheckpoint;
    this.cache.push(scrubbed);
    if (this.cache.length > this.config.maxCheckpoints) {
      this.cache.splice(0, this.cache.length - this.config.maxCheckpoints);
    }
    this.flush();
  }

  load(): StateLoadResult<PersistedCheckpointFile> {
    if (!existsSync(this.config.filePath)) {
      this.cache = [];
      return { ok: true, data: { formatVersion: STATE_FORMAT_VERSION, savedAt: new Date().toISOString(), checkpoints: [] } };
    }

    let raw: string;
    try {
      raw = readFileSync(this.config.filePath, 'utf8');
    } catch (err) {
      return { ok: false, data: null, reason: `Cannot read checkpoint file: ${(err as Error).message}` };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      return { ok: false, data: null, reason: `Corrupt checkpoint file (invalid JSON): ${(err as Error).message}` };
    }

    if (parsed === null || typeof parsed !== 'object') {
      return { ok: false, data: null, reason: 'Corrupt checkpoint file (not an object)' };
    }

    const file = parsed as Record<string, unknown>;
    if (file['formatVersion'] !== STATE_FORMAT_VERSION) {
      return {
        ok: false,
        data: null,
        reason: `Unsupported checkpoint format version: ${String(file['formatVersion'])}`
      };
    }

    const list = file['checkpoints'];
    if (!Array.isArray(list)) {
      return { ok: false, data: null, reason: 'Corrupt checkpoint file (checkpoints is not an array)' };
    }

    const valid = list.filter(isCheckpoint);
    if (valid.length !== list.length) {
      return {
        ok: false,
        data: null,
        reason: `Corrupt checkpoint file (${list.length - valid.length} invalid entries)`
      };
    }

    this.cache = [...valid];
    return { ok: true, data: { formatVersion: STATE_FORMAT_VERSION, savedAt: String(file['savedAt'] ?? ''), checkpoints: valid } };
  }

  getAll(): RecoveryCheckpoint[] {
    if (this.cache.length === 0 && existsSync(this.config.filePath)) {
      this.load();
    }
    return [...this.cache];
  }

  getLatest(): RecoveryCheckpoint | null {
    const all = this.getAll();
    return all.length > 0 ? all[all.length - 1]! : null;
  }

  clear(): void {
    this.cache = [];
    if (existsSync(this.config.filePath)) {
      unlinkSync(this.config.filePath);
    }
  }

  private flush(): void {
    const payload: PersistedCheckpointFile = {
      formatVersion: STATE_FORMAT_VERSION,
      savedAt: new Date().toISOString(),
      checkpoints: this.cache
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
