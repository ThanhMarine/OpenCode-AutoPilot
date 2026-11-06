import { TASK_CATEGORIES } from '../ranking/task-categories.js';
import type { TaskCategory } from '../ranking/task-categories.js';
import { containsSensitiveText } from './redact.js';
import type {
  SkillDependency,
  SkillDependencyKind,
  SkillRegistrationError,
  SkillRuntimeState,
  SkillSource,
  SkillValidationResult
} from './types.js';

export const SKILL_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const MAX_SKILL_ID_LENGTH = 64;
export const MAX_SKILL_NAME_LENGTH = 120;
export const MAX_SKILL_DESCRIPTION_LENGTH = 2000;

const SOURCES: ReadonlySet<string> = new Set<SkillSource>([
  'global',
  'project',
  'plugin',
  'inventory'
]);
const RUNTIME_STATES: ReadonlySet<string> = new Set<SkillRuntimeState>([
  'recognized',
  'unavailable',
  'unknown'
]);
const DEPENDENCY_KINDS: ReadonlySet<string> = new Set<SkillDependencyKind>([
  'mcp-server',
  'external-reference',
  'binary'
]);
const CATEGORIES: ReadonlySet<string> = new Set(Object.keys(TASK_CATEGORIES));

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function fail(
  code: SkillRegistrationError['code'],
  message: string,
  skillId?: string
): SkillValidationResult {
  return {
    ok: false,
    error: skillId ? { code, message, skillId } : { code, message }
  };
}

function readOptionalString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseCategories(value: unknown, id: string): { ok: true; categories: TaskCategory[] } | { ok: false; error: SkillRegistrationError } {
  if (value === undefined) return { ok: true, categories: [] };
  if (!Array.isArray(value)) {
    return {
      ok: false,
      error: { code: 'unknown-category', message: 'Skill categories must be an array', skillId: id }
    };
  }

  const categories: TaskCategory[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string' || !CATEGORIES.has(entry)) {
      return {
        ok: false,
        error: {
          code: 'unknown-category',
          message: `Unknown skill category: ${String(entry)}`,
          skillId: id
        }
      };
    }
    const category = entry as TaskCategory;
    if (!categories.includes(category)) categories.push(category);
  }
  return { ok: true, categories };
}

function parseDependencies(value: unknown, id: string): { ok: true; dependencies: SkillDependency[] } | { ok: false; error: SkillRegistrationError } {
  if (value === undefined) return { ok: true, dependencies: [] };
  if (!Array.isArray(value)) {
    return {
      ok: false,
      error: {
        code: 'invalid-dependency',
        message: 'Skill dependencies must be an array',
        skillId: id
      }
    };
  }

  const dependencies: SkillDependency[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) {
      return {
        ok: false,
        error: { code: 'invalid-dependency', message: 'Dependency must be an object', skillId: id }
      };
    }
    const kind = entry['kind'];
    const name = readOptionalString(entry['name']);
    if (typeof kind !== 'string' || !DEPENDENCY_KINDS.has(kind) || !name) {
      return {
        ok: false,
        error: {
          code: 'invalid-dependency',
          message: 'Dependency needs a known kind and a name',
          skillId: id
        }
      };
    }
    const note = readOptionalString(entry['note']);
    dependencies.push({
      kind: kind as SkillDependencyKind,
      name,
      ...(note ? { note } : {})
    });
  }
  return { ok: true, dependencies };
}

/**
 * Validate and normalize untrusted skill metadata. Never interprets prose,
 * evaluates code or follows references; strings are trimmed and length-capped.
 */
export function validateSkillMetadata(input: unknown): SkillValidationResult {
  if (!isRecord(input)) {
    return fail('invalid-shape', 'Skill metadata must be an object');
  }

  const rawId = input['id'];
  if (typeof rawId !== 'string' || rawId.trim().length === 0) {
    return fail('missing-id', 'Skill id is required');
  }
  const id = rawId.trim();
  if (id.length > MAX_SKILL_ID_LENGTH || !SKILL_ID_PATTERN.test(id)) {
    return fail(
      'invalid-id',
      `Skill id must be lowercase kebab-case (max ${MAX_SKILL_ID_LENGTH} chars): ${id}`,
      id
    );
  }

  const name = readOptionalString(input['name']);
  if (!name) return fail('missing-name', 'Skill name is required', id);
  if (name.length > MAX_SKILL_NAME_LENGTH) {
    return fail('invalid-name', `Skill name exceeds ${MAX_SKILL_NAME_LENGTH} chars`, id);
  }
  if (containsSensitiveText(name)) {
    return fail('secret-detected', 'Skill name looks like it contains a credential', id);
  }

  const description = readOptionalString(input['description']);
  if (!description) return fail('missing-description', 'Skill description is required', id);
  if (description.length > MAX_SKILL_DESCRIPTION_LENGTH) {
    return fail(
      'description-too-long',
      `Skill description exceeds ${MAX_SKILL_DESCRIPTION_LENGTH} chars`,
      id
    );
  }
  if (containsSensitiveText(description)) {
    return fail(
      'secret-detected',
      'Skill description looks like it contains a credential',
      id
    );
  }

  const categories = parseCategories(input['categories'], id);
  if (!categories.ok) return categories;

  const dependencies = parseDependencies(input['dependencies'], id);
  if (!dependencies.ok) return dependencies;

  const source = input['source'] ?? 'inventory';
  if (typeof source !== 'string' || !SOURCES.has(source)) {
    return fail('unknown-source', `Unknown skill source: ${String(source)}`, id);
  }

  const runtimeState = input['runtimeState'] ?? 'unknown';
  if (typeof runtimeState !== 'string' || !RUNTIME_STATES.has(runtimeState)) {
    return fail('unknown-runtime-state', `Unknown runtime state: ${String(runtimeState)}`, id);
  }

  const entryFile = readOptionalString(input['entryFile']);
  const rawSize = input['sizeBytes'];
  if (rawSize !== undefined && (typeof rawSize !== 'number' || !Number.isFinite(rawSize) || rawSize < 0)) {
    return fail('invalid-shape', 'sizeBytes must be a non-negative number', id);
  }

  const discoveredAt =
    readOptionalString(input['discoveredAt']) ?? new Date().toISOString();

  return {
    ok: true,
    skill: {
      id,
      name,
      description,
      categories: categories.categories,
      source: source as SkillSource,
      runtimeState: runtimeState as SkillRuntimeState,
      dependencies: dependencies.dependencies,
      ...(entryFile ? { entryFile } : {}),
      ...(typeof rawSize === 'number' ? { sizeBytes: rawSize } : {}),
      discoveredAt
    }
  };
}
