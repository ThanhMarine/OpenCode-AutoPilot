import { randomUUID } from 'node:crypto';
import { MAX_SKILL_ID_LENGTH, SKILL_ID_PATTERN } from './validate.js';
import { redactSensitiveText, containsSensitiveText } from './redact.js';

export { redactSensitiveText } from './redact.js';

/**
 * Usage tracking is history only. It never activates a skill, changes its
 * state, installs anything or contacts a provider.
 *
 * Events are in-memory and metadata-only. Free-form notes are untrusted and
 * are redacted for credential-shaped strings before they are stored.
 */

export type SkillUsageEventKind = 'activation' | 'usage' | 'outcome' | 'failure';

export type SkillOutcome = 'success' | 'partial' | 'failure';

export interface SkillUsageEvent {
  id: string;
  skillId: string;
  kind: SkillUsageEventKind;
  at: string;
  activationId?: string;
  taskId?: string;
  sessionId?: string;
  outcome?: SkillOutcome;
  errorCode?: string;
  durationMs?: number;
  note?: string;
}

export type SkillUsageErrorCode =
  | 'invalid-skill-id'
  | 'invalid-reference'
  | 'invalid-note'
  | 'note-too-long'
  | 'invalid-outcome'
  | 'invalid-duration'
  | 'invalid-error-code';

export interface SkillUsageError {
  code: SkillUsageErrorCode;
  message: string;
}

export type SkillUsageResult =
  | { ok: true; event: SkillUsageEvent }
  | { ok: false; error: SkillUsageError };

export interface SkillEventInput {
  skillId: string;
  activationId?: string;
  taskId?: string;
  sessionId?: string;
  note?: string;
}

export interface SkillUsageInput extends SkillEventInput {
  durationMs?: number;
}

export interface SkillOutcomeInput extends SkillEventInput {
  outcome: SkillOutcome;
}

export interface SkillFailureInput extends SkillEventInput {
  errorCode: string;
}

export interface SkillUsageQuery {
  skillId?: string;
  kind?: SkillUsageEventKind;
  /** Maximum events to return, in insertion order. 0 returns none. */
  limit?: number;
}

export interface SkillUsageSummary {
  skillId: string;
  activations: number;
  usages: number;
  successes: number;
  partials: number;
  failures: number;
  totalOutcomes: number;
  /** `successes / totalOutcomes`; null when there is no outcome yet. */
  successRate: number | null;
  /** ISO timestamp of the latest usage/outcome/failure event. */
  lastUsedAt?: string;
  lastOutcome?: SkillOutcome;
  lastErrorCode?: string;
  totalDurationMs: number;
  durationSamples: number;
  averageDurationMs: number | null;
}

export interface SkillUsageTrackerOptions {
  now?: () => string;
  idFactory?: () => string;
}

export interface SkillUsageRestoreResult {
  restored: number;
  rejected: number;
  /** First few rejection reasons; never includes credential values. */
  reasons?: string[];
}

export type PersistedSkillUsageEventResult =
  | { ok: true; event: SkillUsageEvent }
  | { ok: false; reason: string };

export const MAX_USAGE_NOTE_LENGTH = 500;
export const MAX_USAGE_REFERENCE_LENGTH = 120;
export const MAX_USAGE_ERROR_CODE_LENGTH = 80;

const OUTCOMES: ReadonlySet<string> = new Set<SkillOutcome>([
  'success',
  'partial',
  'failure'
]);
const EVENT_KINDS: ReadonlySet<string> = new Set<SkillUsageEventKind>([
  'activation',
  'usage',
  'outcome',
  'failure'
]);

function fail(code: SkillUsageErrorCode, message: string): SkillUsageResult {
  return { ok: false, error: { code, message } };
}

/**
 * Redact credential-shaped fragments from free-form text. Usage notes are
 * untrusted input and must never become a secret leak (Build_checklist §0.2).
 */

function normalizeReference(
  value: unknown
): { ok: true; value?: string } | { ok: false; error: SkillUsageError } {
  if (value === undefined) return { ok: true };
  if (typeof value !== 'string') {
    return {
      ok: false,
      error: { code: 'invalid-reference', message: 'Reference must be a string' }
    };
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) return { ok: true };
  if (trimmed.length > MAX_USAGE_REFERENCE_LENGTH) {
    return {
      ok: false,
      error: {
        code: 'invalid-reference',
        message: `Reference exceeds ${MAX_USAGE_REFERENCE_LENGTH} chars`
      }
    };
  }
  if (containsSensitiveText(trimmed)) {
    return {
      ok: false,
      error: {
        code: 'invalid-reference',
        message: 'Reference looks like a credential'
      }
    };
  }
  return { ok: true, value: trimmed };
}

function normalizeBase(
  input: SkillEventInput
): { ok: true; base: Omit<SkillUsageEvent, 'id' | 'kind' | 'at' | 'outcome' | 'errorCode' | 'durationMs'> } | { ok: false; error: SkillUsageError } {
  if (input === null || typeof input !== 'object') {
    return {
      ok: false,
      error: { code: 'invalid-skill-id', message: 'Event input must be an object' }
    };
  }

  const rawId = input.skillId;
  if (typeof rawId !== 'string') {
    return {
      ok: false,
      error: { code: 'invalid-skill-id', message: 'Skill id must be a string' }
    };
  }
  const skillId = rawId.trim();
  if (skillId.length === 0 || skillId.length > MAX_SKILL_ID_LENGTH || !SKILL_ID_PATTERN.test(skillId)) {
    return {
      ok: false,
      error: {
        code: 'invalid-skill-id',
        message: `Skill id must be lowercase kebab-case (max ${MAX_SKILL_ID_LENGTH} chars)`
      }
    };
  }

  const activationId = normalizeReference(input.activationId);
  if (!activationId.ok) return activationId;
  const taskId = normalizeReference(input.taskId);
  if (!taskId.ok) return taskId;
  const sessionId = normalizeReference(input.sessionId);
  if (!sessionId.ok) return sessionId;

  let note: string | undefined;
  if (input.note !== undefined) {
    if (typeof input.note !== 'string') {
      return {
        ok: false,
        error: { code: 'invalid-note', message: 'Note must be a string' }
      };
    }
    const trimmed = input.note.trim();
    if (trimmed.length > MAX_USAGE_NOTE_LENGTH) {
      return {
        ok: false,
        error: {
          code: 'note-too-long',
          message: `Note exceeds ${MAX_USAGE_NOTE_LENGTH} chars`
        }
      };
    }
    const redacted = redactSensitiveText(trimmed);
    if (redacted.length > 0) note = redacted;
  }

  return {
    ok: true,
    base: {
      skillId,
      ...(activationId.value ? { activationId: activationId.value } : {}),
      ...(taskId.value ? { taskId: taskId.value } : {}),
      ...(sessionId.value ? { sessionId: sessionId.value } : {}),
      ...(note ? { note } : {})
    }
  };
}

/**
 * Validate and normalize one event loaded from disk. IDs and timestamps are
 * preserved (unlike live recording); notes are redacted again because the file
 * is untrusted input.
 */
export function normalizePersistedSkillUsageEvent(
  input: unknown
): PersistedSkillUsageEventResult {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, reason: 'Event must be an object' };
  }
  const record = input as Record<string, unknown>;

  const rawId = record['id'];
  if (
    typeof rawId !== 'string' ||
    rawId.trim().length === 0 ||
    rawId.trim().length > MAX_USAGE_REFERENCE_LENGTH
  ) {
    return { ok: false, reason: 'Event id is missing or invalid' };
  }
  if (containsSensitiveText(rawId)) {
    return { ok: false, reason: 'Event id looks like a credential' };
  }

  const rawAt = record['at'];
  if (typeof rawAt !== 'string' || Number.isNaN(Date.parse(rawAt))) {
    return { ok: false, reason: 'Event timestamp is missing or invalid' };
  }

  const rawKind = record['kind'];
  if (typeof rawKind !== 'string' || !EVENT_KINDS.has(rawKind)) {
    return { ok: false, reason: `Unknown event kind: ${String(rawKind)}` };
  }
  const kind = rawKind as SkillUsageEventKind;

  const base = normalizeBase(record as unknown as SkillEventInput);
  if (!base.ok) return { ok: false, reason: base.error.message };

  let outcome: SkillOutcome | undefined;
  if (record['outcome'] !== undefined) {
    const rawOutcome = record['outcome'];
    if (typeof rawOutcome !== 'string' || !OUTCOMES.has(rawOutcome)) {
      return { ok: false, reason: `Unknown outcome: ${String(rawOutcome)}` };
    }
    outcome = rawOutcome as SkillOutcome;
  }

  let errorCode: string | undefined;
  if (record['errorCode'] !== undefined) {
    const rawErrorCode = record['errorCode'];
    if (
      typeof rawErrorCode !== 'string' ||
      rawErrorCode.trim().length === 0 ||
      rawErrorCode.trim().length > MAX_USAGE_ERROR_CODE_LENGTH
    ) {
      return { ok: false, reason: 'Event errorCode is invalid' };
    }
    errorCode = rawErrorCode.trim();
  }

  let durationMs: number | undefined;
  if (record['durationMs'] !== undefined) {
    const rawDuration = record['durationMs'];
    if (
      typeof rawDuration !== 'number' ||
      !Number.isFinite(rawDuration) ||
      rawDuration < 0
    ) {
      return { ok: false, reason: 'Event durationMs is invalid' };
    }
    durationMs = rawDuration;
  }

  if (kind === 'activation') {
    if (outcome !== undefined || errorCode !== undefined || durationMs !== undefined) {
      return { ok: false, reason: 'Activation events cannot carry outcome/duration' };
    }
  } else if (kind === 'usage') {
    if (outcome !== undefined || errorCode !== undefined) {
      return { ok: false, reason: 'Usage events cannot carry outcome/errorCode' };
    }
  } else if (kind === 'outcome') {
    if (!outcome) return { ok: false, reason: 'Outcome events require an outcome' };
    if (errorCode !== undefined || durationMs !== undefined) {
      return { ok: false, reason: 'Outcome events cannot carry errorCode/duration' };
    }
  } else if (kind === 'failure') {
    if (outcome !== 'failure') {
      return { ok: false, reason: 'Failure events require outcome "failure"' };
    }
    if (!errorCode) return { ok: false, reason: 'Failure events require an errorCode' };
    if (durationMs !== undefined) {
      return { ok: false, reason: 'Failure events cannot carry durationMs' };
    }
  }

  return {
    ok: true,
    event: {
      id: rawId.trim(),
      kind,
      at: rawAt,
      ...base.base,
      ...(outcome ? { outcome } : {}),
      ...(errorCode ? { errorCode } : {}),
      ...(durationMs !== undefined ? { durationMs } : {})
    }
  };
}

function compareSummaries(a: SkillUsageSummary, b: SkillUsageSummary): number {
  const aRate = a.successRate ?? 0;
  const bRate = b.successRate ?? 0;
  if (bRate !== aRate) return bRate - aRate;
  if (b.totalOutcomes !== a.totalOutcomes) return b.totalOutcomes - a.totalOutcomes;
  if (a.failures !== b.failures) return a.failures - b.failures;
  if (a.skillId < b.skillId) return -1;
  if (a.skillId > b.skillId) return 1;
  return 0;
}

function emptySummary(skillId: string): SkillUsageSummary {
  return {
    skillId,
    activations: 0,
    usages: 0,
    successes: 0,
    partials: 0,
    failures: 0,
    totalOutcomes: 0,
    successRate: null,
    totalDurationMs: 0,
    durationSamples: 0,
    averageDurationMs: null
  };
}

export class SkillUsageTracker {
  private entries: SkillUsageEvent[] = [];
  private readonly now: () => string;
  private readonly newId: () => string;

  constructor(options: SkillUsageTrackerOptions = {}) {
    this.now = options.now ?? (() => new Date().toISOString());
    this.newId = options.idFactory ?? (() => `use_${randomUUID()}`);
  }

  private append(
    kind: SkillUsageEventKind,
    input: SkillEventInput,
    extras: { outcome?: SkillOutcome; errorCode?: string; durationMs?: number } = {}
  ): SkillUsageResult {
    const normalized = normalizeBase(input);
    if (!normalized.ok) return normalized;

    const event: SkillUsageEvent = {
      id: this.newId(),
      kind,
      at: this.now(),
      ...normalized.base,
      ...(extras.outcome ? { outcome: extras.outcome } : {}),
      ...(extras.errorCode ? { errorCode: extras.errorCode } : {}),
      ...(extras.durationMs !== undefined ? { durationMs: extras.durationMs } : {})
    };

    this.entries.push(event);
    return { ok: true, event: { ...event } };
  }

  recordActivation(input: SkillEventInput): SkillUsageResult {
    return this.append('activation', input);
  }

  recordUsage(input: SkillUsageInput): SkillUsageResult {
    if (input !== null && typeof input === 'object' && input.durationMs !== undefined) {
      if (
        typeof input.durationMs !== 'number' ||
        !Number.isFinite(input.durationMs) ||
        input.durationMs < 0
      ) {
        return fail('invalid-duration', 'durationMs must be a non-negative number');
      }
    }
    return this.append('usage', input, {
      ...(input.durationMs !== undefined ? { durationMs: input.durationMs } : {})
    });
  }

  recordOutcome(input: SkillOutcomeInput): SkillUsageResult {
    if (input === null || typeof input !== 'object' || !OUTCOMES.has(input.outcome)) {
      return fail('invalid-outcome', 'Outcome must be success, partial or failure');
    }
    return this.append('outcome', input, { outcome: input.outcome });
  }

  recordFailure(input: SkillFailureInput): SkillUsageResult {
    const errorCode = input?.errorCode;
    if (
      typeof errorCode !== 'string' ||
      errorCode.trim().length === 0 ||
      errorCode.trim().length > MAX_USAGE_ERROR_CODE_LENGTH
    ) {
      return fail(
        'invalid-error-code',
        `errorCode must be 1-${MAX_USAGE_ERROR_CODE_LENGTH} chars`
      );
    }
    return this.append('failure', input, {
      outcome: 'failure',
      errorCode: errorCode.trim()
    });
  }

  /**
   * Restore previously persisted events. Invalid entries are skipped and
   * reported; duplicate ids are rejected so a file cannot double-count usage.
   */
  restore(inputs: readonly unknown[]): SkillUsageRestoreResult {
    let restored = 0;
    let rejected = 0;
    const reasons: string[] = [];
    const ids = new Set(this.entries.map(event => event.id));

    for (const input of inputs) {
      const normalized = normalizePersistedSkillUsageEvent(input);
      if (!normalized.ok) {
        rejected += 1;
        if (reasons.length < 5) reasons.push(normalized.reason);
        continue;
      }
      if (ids.has(normalized.event.id)) {
        rejected += 1;
        if (reasons.length < 5) {
          reasons.push(`Duplicate event id: ${normalized.event.id}`);
        }
        continue;
      }
      ids.add(normalized.event.id);
      this.entries.push(normalized.event);
      restored += 1;
    }

    return {
      restored,
      rejected,
      ...(reasons.length > 0 ? { reasons } : {})
    };
  }

  clear(): void {
    this.entries = [];
  }

  /** Events in insertion order (chronological for injected clocks). */
  events(query: SkillUsageQuery = {}): SkillUsageEvent[] {
    const limit = query.limit;
    if (limit !== undefined && limit <= 0) return [];

    if (query.kind !== undefined && !EVENT_KINDS.has(query.kind)) return [];

    const filtered = this.entries.filter(event => {
      if (query.skillId && event.skillId !== query.skillId) return false;
      if (query.kind && event.kind !== query.kind) return false;
      return true;
    });

    const sliced = limit === undefined ? filtered : filtered.slice(0, limit);
    return sliced.map(event => ({ ...event }));
  }

  /** Aggregates for a valid skill id; unknown skills return a zero summary. */
  summary(skillId: string): SkillUsageSummary | undefined {
    if (typeof skillId !== 'string') return undefined;
    const id = skillId.trim();
    if (id.length === 0 || id.length > MAX_SKILL_ID_LENGTH || !SKILL_ID_PATTERN.test(id)) {
      return undefined;
    }

    const summary = emptySummary(id);
    for (const event of this.entries) {
      if (event.skillId !== id) continue;

      if (event.kind === 'activation') {
        summary.activations += 1;
      } else if (event.kind === 'usage') {
        summary.usages += 1;
        if (event.durationMs !== undefined) {
          summary.totalDurationMs += event.durationMs;
          summary.durationSamples += 1;
        }
        summary.lastUsedAt = event.at;
      } else {
        summary.totalOutcomes += 1;
        summary.lastUsedAt = event.at;
        if (event.outcome === 'success') summary.successes += 1;
        else if (event.outcome === 'partial') summary.partials += 1;
        else summary.failures += 1;

        if (event.outcome) summary.lastOutcome = event.outcome;
        if (event.kind === 'failure' && event.errorCode) {
          summary.lastErrorCode = event.errorCode;
        }
      }
    }

    if (summary.totalOutcomes > 0) {
      summary.successRate = summary.successes / summary.totalOutcomes;
    }
    if (summary.durationSamples > 0) {
      summary.averageDurationMs = summary.totalDurationMs / summary.durationSamples;
    }
    return summary;
  }

  /** Summaries for skills with at least one event, sorted by skill id. */
  summaries(): SkillUsageSummary[] {
    const ids = Array.from(new Set(this.entries.map(event => event.skillId))).sort();
    return ids
      .map(id => this.summary(id))
      .filter((summary): summary is SkillUsageSummary => summary !== undefined);
  }

  /**
   * Skills with outcomes ordered by success rate, then sample size, then id.
   * Skills without an outcome are excluded rather than assumed reliable.
   */
  rankByReliability(limit?: number): SkillUsageSummary[] {
    if (limit !== undefined && limit <= 0) return [];
    const ranked = this.summaries()
      .filter(summary => summary.totalOutcomes > 0)
      .sort(compareSummaries);
    return limit === undefined ? ranked : ranked.slice(0, limit);
  }

  size(): number {
    return this.entries.length;
  }
}
