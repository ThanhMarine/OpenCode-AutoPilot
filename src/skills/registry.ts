import type {
  SkillMetadata,
  SkillQuery,
  SkillRefreshResult,
  SkillRegistrationError,
  SkillRegistrationResult
} from './types.js';
import { validateSkillMetadata } from './validate.js';
import { VERIFIED_SKILLS_INVENTORY } from './inventory.js';

function compareById(a: SkillMetadata, b: SkillMetadata): number {
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}

/**
 * In-memory, deterministic registry of skill metadata.
 *
 * Registration validates untrusted input and rejects duplicate ids. `replaceAll`
 * is atomic: if any record in a refresh batch is invalid or duplicated, the
 * previous snapshot is preserved instead of being partially overwritten.
 */
export class SkillRegistry {
  private skills = new Map<string, SkillMetadata>();
  private rejected: SkillRegistrationError[] = [];

  constructor(seed: readonly unknown[] = []) {
    for (const entry of seed) {
      this.register(entry);
    }
  }

  register(input: unknown): SkillRegistrationResult {
    const validation = validateSkillMetadata(input);
    if (!validation.ok) {
      this.rejected.push(validation.error);
      return validation;
    }

    const skill = validation.skill;
    if (this.skills.has(skill.id)) {
      const error: SkillRegistrationError = {
        code: 'duplicate-id',
        message: `Skill id is already registered: ${skill.id}`,
        skillId: skill.id
      };
      this.rejected.push(error);
      return { ok: false, error };
    }

    this.skills.set(skill.id, skill);
    return { ok: true, skill };
  }

  /** Atomically replace the whole snapshot from a discovery/refresh pass. */
  replaceAll(inputs: readonly unknown[]): SkillRefreshResult {
    const next = new Map<string, SkillMetadata>();
    const rejected: SkillRegistrationError[] = [];

    for (const input of inputs) {
      const validation = validateSkillMetadata(input);
      if (!validation.ok) {
        rejected.push(validation.error);
        continue;
      }
      const skill = validation.skill;
      if (next.has(skill.id)) {
        rejected.push({
          code: 'duplicate-id',
          message: `Duplicate skill id in refresh batch: ${skill.id}`,
          skillId: skill.id
        });
        continue;
      }
      next.set(skill.id, skill);
    }

    if (rejected.length > 0) {
      this.rejected = rejected;
      return { ok: false, added: 0, updated: 0, rejected };
    }

    let added = 0;
    let updated = 0;
    for (const id of next.keys()) {
      if (this.skills.has(id)) updated += 1;
      else added += 1;
    }

    this.skills = next;
    this.rejected = [];
    return { ok: true, added, updated, rejected: [] };
  }

  get(id: string): SkillMetadata | undefined {
    return this.skills.get(id);
  }

  has(id: string): boolean {
    return this.skills.has(id);
  }

  remove(id: string): boolean {
    return this.skills.delete(id);
  }

  size(): number {
    return this.skills.size;
  }

  ids(): string[] {
    return Array.from(this.skills.keys()).sort();
  }

  list(query: SkillQuery = {}): SkillMetadata[] {
    const search = query.search?.trim().toLowerCase();

    return Array.from(this.skills.values())
      .filter(skill => {
        if (query.category && !skill.categories.includes(query.category)) return false;
        if (query.source && skill.source !== query.source) return false;
        if (search) {
          const haystack = `${skill.id} ${skill.name} ${skill.description}`.toLowerCase();
          if (!haystack.includes(search)) return false;
        }
        return true;
      })
      .sort(compareById);
  }

  /** Validation/duplicate errors from the most recent rejected operation. */
  errors(): SkillRegistrationError[] {
    return [...this.rejected];
  }

  clearErrors(): void {
    this.rejected = [];
  }
}

/** Registry seeded from the read-only inventory captured in Phase 1.2. */
export function createVerifiedSkillRegistry(): SkillRegistry {
  return new SkillRegistry(VERIFIED_SKILLS_INVENTORY);
}
