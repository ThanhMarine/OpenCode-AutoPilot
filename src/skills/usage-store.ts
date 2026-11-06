import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync
} from 'node:fs';
import { dirname, join } from 'node:path';
import type { SkillUsageEvent } from './usage.js';
import { normalizePersistedSkillUsageEvent } from './usage.js';

/**
 * Atomic, versioned persistence for Skill usage history.
 *
 * The file is untrusted input on load: every event is re-validated and notes
 * are re-redacted. A corrupt, oversized or partially invalid file is rejected
 * as a whole instead of being silently truncated.
 */

export const SKILL_USAGE_FORMAT_VERSION = 1;
export const DEFAULT_MAX_PERSISTED_USAGE_EVENTS = 1000;

export interface PersistedSkillUsageFile {
  formatVersion: number;
  savedAt: string;
  events: SkillUsageEvent[];
}

export interface SkillUsageStoreConfig {
  filePath: string;
  maxEvents: number;
}

const DEFAULT_CONFIG: SkillUsageStoreConfig = {
  filePath: '.opencode-autopilot/skill-usage.json',
  maxEvents: DEFAULT_MAX_PERSISTED_USAGE_EVENTS
};

export type SkillUsageLoadResult =
  | { ok: true; data: PersistedSkillUsageFile }
  | { ok: false; data: null; reason: string };

export type SkillUsageSaveResult =
  | {
      ok: true;
      filePath: string;
      savedAt: string;
      saved: number;
      /** Oldest events dropped to respect maxEvents. */
      trimmed: number;
    }
  | { ok: false; reason: string };

function validateEvents(
  inputs: readonly unknown[]
): { ok: true; events: SkillUsageEvent[] } | { ok: false; reason: string } {
  const events: SkillUsageEvent[] = [];
  const ids = new Set<string>();

  for (const input of inputs) {
    const normalized = normalizePersistedSkillUsageEvent(input);
    if (!normalized.ok) {
      return { ok: false, reason: normalized.reason };
    }
    if (ids.has(normalized.event.id)) {
      return { ok: false, reason: `Duplicate event id: ${normalized.event.id}` };
    }
    ids.add(normalized.event.id);
    events.push(normalized.event);
  }

  return { ok: true, events };
}

export class SkillUsageStore {
  private readonly config: SkillUsageStoreConfig;

  constructor(config: Partial<SkillUsageStoreConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  get filePath(): string {
    return this.config.filePath;
  }

  get maxEvents(): number {
    return this.config.maxEvents;
  }

  load(): SkillUsageLoadResult {
    if (!existsSync(this.config.filePath)) {
      return {
        ok: true,
        data: {
          formatVersion: SKILL_USAGE_FORMAT_VERSION,
          savedAt: new Date().toISOString(),
          events: []
        }
      };
    }

    let raw: string;
    try {
      raw = readFileSync(this.config.filePath, 'utf8');
    } catch (error) {
      return {
        ok: false,
        data: null,
        reason: `Cannot read skill usage file: ${(error as Error).message}`
      };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      return {
        ok: false,
        data: null,
        reason: `Corrupt skill usage file (invalid JSON): ${(error as Error).message}`
      };
    }

    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        ok: false,
        data: null,
        reason: 'Corrupt skill usage file (not an object)'
      };
    }

    const file = parsed as Record<string, unknown>;
    if (file['formatVersion'] !== SKILL_USAGE_FORMAT_VERSION) {
      return {
        ok: false,
        data: null,
        reason: `Unsupported skill usage format version: ${String(
          file['formatVersion']
        )}`
      };
    }

    const list = file['events'];
    if (!Array.isArray(list)) {
      return {
        ok: false,
        data: null,
        reason: 'Corrupt skill usage file (events is not an array)'
      };
    }

    if (list.length > this.config.maxEvents) {
      return {
        ok: false,
        data: null,
        reason: `Skill usage file exceeds maxEvents (${list.length} > ${this.config.maxEvents})`
      };
    }

    const validated = validateEvents(list);
    if (!validated.ok) {
      return {
        ok: false,
        data: null,
        reason: `Corrupt skill usage file: ${validated.reason}`
      };
    }

    const savedAt = typeof file['savedAt'] === 'string' ? file['savedAt'] : '';
    return {
      ok: true,
      data: {
        formatVersion: SKILL_USAGE_FORMAT_VERSION,
        savedAt,
        events: validated.events
      }
    };
  }

  save(events: readonly SkillUsageEvent[]): SkillUsageSaveResult {
    if (!Array.isArray(events)) {
      return { ok: false, reason: 'Events must be an array' };
    }

    const validated = validateEvents(events);
    if (!validated.ok) {
      return { ok: false, reason: validated.reason };
    }

    const trimmed = Math.max(0, validated.events.length - this.config.maxEvents);
    const kept = trimmed > 0 ? validated.events.slice(trimmed) : validated.events;

    const savedAt = new Date().toISOString();
    const payload: PersistedSkillUsageFile = {
      formatVersion: SKILL_USAGE_FORMAT_VERSION,
      savedAt,
      events: kept
    };

    try {
      this.writeAtomic(this.config.filePath, JSON.stringify(payload, null, 2));
    } catch (error) {
      return {
        ok: false,
        reason: `Cannot write skill usage file: ${(error as Error).message}`
      };
    }

    return {
      ok: true,
      filePath: this.config.filePath,
      savedAt,
      saved: kept.length,
      trimmed
    };
  }

  private writeAtomic(filePath: string, content: string): void {
    const dir = dirname(filePath);
    mkdirSync(dir, { recursive: true });
    const tmpPath = join(
      dir,
      `.tmp-${Date.now()}-${Math.random().toString(36).slice(2)}.json`
    );
    try {
      writeFileSync(tmpPath, content, 'utf8');
      renameSync(tmpPath, filePath);
    } catch (error) {
      if (existsSync(tmpPath)) {
        try {
          unlinkSync(tmpPath);
        } catch {
          // best-effort cleanup; the original error is reported below
        }
      }
      throw error;
    }
  }
}
