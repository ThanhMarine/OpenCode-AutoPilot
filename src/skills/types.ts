/**
 * Phase 3 domain types for the Skill Manager.
 *
 * Skills are described by *metadata only*. Nothing in this module executes,
 * imports or evaluates a skill's contents; SKILL.md is treated as data.
 */

import type { TaskCategory } from '../ranking/task-categories.js';

/** Where a skill was found. */
export type SkillSource = 'global' | 'project' | 'plugin' | 'inventory';

/** Whether the host runtime currently recognizes the skill. */
export type SkillRuntimeState = 'recognized' | 'unavailable' | 'unknown';

/** External requirements documented by a skill (never resolved here). */
export type SkillDependencyKind = 'mcp-server' | 'external-reference' | 'binary';

export interface SkillDependency {
  kind: SkillDependencyKind;
  name: string;
  note?: string;
}

export interface SkillMetadata {
  /** Lowercase kebab-case identifier; also the directory name. */
  id: string;
  /** Human-readable name from the SKILL.md frontmatter. */
  name: string;
  /** Frontmatter description; short, untrusted prose. */
  description: string;
  /** AutoPilot task categories this skill best matches (may be empty). */
  categories: TaskCategory[];
  source: SkillSource;
  runtimeState: SkillRuntimeState;
  dependencies: SkillDependency[];
  /** Path to the SKILL.md entry file, when discovered from disk. */
  entryFile?: string;
  /** Size of the entry file in bytes, when discovered from disk. */
  sizeBytes?: number;
  /** ISO timestamp of the discovery that produced this record. */
  discoveredAt: string;
}

export type SkillRegistrationErrorCode =
  | 'invalid-shape'
  | 'missing-id'
  | 'invalid-id'
  | 'missing-name'
  | 'invalid-name'
  | 'missing-description'
  | 'description-too-long'
  | 'secret-detected'
  | 'unknown-category'
  | 'invalid-dependency'
  | 'unknown-source'
  | 'unknown-runtime-state'
  | 'duplicate-id';

export interface SkillRegistrationError {
  code: SkillRegistrationErrorCode;
  message: string;
  skillId?: string;
}

export type SkillValidationResult =
  | { ok: true; skill: SkillMetadata }
  | { ok: false; error: SkillRegistrationError };

export type SkillRegistrationResult =
  | { ok: true; skill: SkillMetadata }
  | { ok: false; error: SkillRegistrationError };

export type SkillRefreshResult =
  | { ok: true; added: number; updated: number; rejected: [] }
  | { ok: false; added: 0; updated: 0; rejected: SkillRegistrationError[] };

export interface SkillQuery {
  category?: TaskCategory;
  source?: SkillSource;
  /** Case-insensitive substring over id, name and description. */
  search?: string;
}
