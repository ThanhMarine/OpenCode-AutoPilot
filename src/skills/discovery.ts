import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { TaskCategory } from '../ranking/task-categories.js';
import type { SkillMetadata, SkillRefreshResult, SkillSource } from './types.js';
import { validateSkillMetadata } from './validate.js';
import { VERIFIED_SKILLS_INVENTORY } from './inventory.js';
import type { SkillRegistry } from './registry.js';

/** Only this file is ever opened; every other file in a skill dir is ignored. */
export const SKILL_ENTRY_FILE = 'SKILL.md';
export const DEFAULT_MAX_SKILL_ENTRY_BYTES = 256 * 1024;

export interface SkillDiscoveryRoot {
  path: string;
  source: SkillSource;
}

export interface SkillDiscoveryOptions {
  roots: SkillDiscoveryRoot[];
  /** Optional category lookup by id; defaults to the verified inventory. */
  categoryHints?: ReadonlyMap<string, TaskCategory[]>;
  maxEntryBytes?: number;
  /** Injectable clock for deterministic tests. */
  now?: () => string;
}

export type SkillDiscoveryErrorCode =
  | 'missing-root'
  | 'root-unreadable'
  | 'missing-entry'
  | 'entry-unreadable'
  | 'entry-too-large'
  | 'invalid-metadata';

export interface SkillDiscoveryError {
  code: SkillDiscoveryErrorCode;
  path: string;
  message: string;
  skillId?: string;
}

export interface SkillDiscoveryRootReport {
  path: string;
  source: SkillSource;
  exists: boolean;
  skills: number;
}

export interface SkillDiscoveryResult {
  skills: SkillMetadata[];
  rootReports: SkillDiscoveryRootReport[];
  errors: SkillDiscoveryError[];
}

export interface SkillFrontmatter {
  name?: string;
  description?: string;
}

export interface SkillRefreshOutcome {
  discovery: SkillDiscoveryResult;
  refresh: SkillRefreshResult;
}

function compareById(a: SkillMetadata, b: SkillMetadata): number {
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}

function stripQuotes(value: string): string {  if (value.length >= 2) {
    const first = value[0];
    const last = value[value.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return value.slice(1, -1);
    }
  }
  return value;
}

/**
 * Minimal frontmatter reader for `name` and `description`. It deliberately
 * does not implement YAML anchors, tags or nested structures: SKILL.md bodies
 * are untrusted data and no value is ever evaluated.
 */
export function parseSkillFrontmatter(content: string): SkillFrontmatter {
  const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  if (lines[0]?.trim() !== '---') return {};

  let end = -1;
  for (let index = 1; index < lines.length; index++) {
    if (lines[index]?.trim() === '---') {
      end = index;
      break;
    }
  }
  if (end === -1) return {};

  const result: SkillFrontmatter = {};

  for (let index = 1; index < end; index++) {
    const line = lines[index] ?? '';
    const match = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (!match) continue;

    const key = match[1];
    if (key !== 'name' && key !== 'description') continue;
    const rawValue = (match[2] ?? '').trim();

    let value: string;
    if (/^[|>][+-]?$/.test(rawValue)) {
      const block: string[] = [];
      let cursor = index + 1;
      while (cursor < end) {
        const next = lines[cursor] ?? '';
        if (next.trim().length === 0) {
          block.push('');
          cursor++;
          continue;
        }
        if (!/^\s+/.test(next)) break;
        block.push(next.replace(/^\s+/, ''));
        cursor++;
      }
      value = rawValue.startsWith('|')
        ? block.join('\n')
        : block.join(' ').replace(/\s+/g, ' ');
      index = cursor - 1;
    } else {
      value = stripQuotes(rawValue);
    }

    const trimmed = value.trim();
    if (trimmed.length > 0) result[key] = trimmed;
  }

  return result;
}

/** Category hints derived from the verified inventory, keyed by skill id. */
export function inventoryCategoryHints(): Map<string, TaskCategory[]> {
  return new Map(VERIFIED_SKILLS_INVENTORY.map(skill => [skill.id, [...skill.categories]]));
}

/**
 * Enumerate `<root>/<id>/SKILL.md` metadata without executing anything.
 *
 * - only immediate child directories are considered; symlinks are skipped;
 * - only `SKILL.md` is read, byte-capped (default 256 KiB);
 * - records go through the same validator used by the registry;
 * - missing/unreadable roots and entries are reported, never thrown.
 */
export function discoverSkills(options: SkillDiscoveryOptions): SkillDiscoveryResult {
  const maxEntryBytes = options.maxEntryBytes ?? DEFAULT_MAX_SKILL_ENTRY_BYTES;
  const categoryHints = options.categoryHints ?? inventoryCategoryHints();
  const now = options.now ?? (() => new Date().toISOString());

  const skills: SkillMetadata[] = [];
  const errors: SkillDiscoveryError[] = [];
  const rootReports: SkillDiscoveryRootReport[] = [];

  for (const root of options.roots) {
    const rootPath = resolve(root.path);

    if (!existsSync(rootPath)) {
      errors.push({
        code: 'missing-root',
        path: rootPath,
        message: 'Skill root does not exist'
      });
      rootReports.push({ path: rootPath, source: root.source, exists: false, skills: 0 });
      continue;
    }

    let entries;
    try {
      entries = readdirSync(rootPath, { withFileTypes: true });
    } catch (error) {
      errors.push({
        code: 'root-unreadable',
        path: rootPath,
        message: (error as Error).message
      });
      rootReports.push({ path: rootPath, source: root.source, exists: true, skills: 0 });
      continue;
    }

    let discovered = 0;
    const ordered = [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of ordered) {
      if (!entry.isDirectory()) continue;

      const skillId = entry.name;
      const entryPath = join(rootPath, skillId, SKILL_ENTRY_FILE);

      if (!existsSync(entryPath)) {
        errors.push({
          code: 'missing-entry',
          path: entryPath,
          message: `${SKILL_ENTRY_FILE} is missing`,
          skillId
        });
        continue;
      }

      let size: number;
      try {
        const stat = statSync(entryPath);
        if (!stat.isFile()) {
          errors.push({
            code: 'entry-unreadable',
            path: entryPath,
            message: `${SKILL_ENTRY_FILE} is not a regular file`,
            skillId
          });
          continue;
        }
        size = stat.size;
      } catch (error) {
        errors.push({
          code: 'entry-unreadable',
          path: entryPath,
          message: (error as Error).message,
          skillId
        });
        continue;
      }

      if (size > maxEntryBytes) {
        errors.push({
          code: 'entry-too-large',
          path: entryPath,
          message: `${SKILL_ENTRY_FILE} exceeds ${maxEntryBytes} bytes`,
          skillId
        });
        continue;
      }

      let content: string;
      try {
        content = readFileSync(entryPath, 'utf8');
      } catch (error) {
        errors.push({
          code: 'entry-unreadable',
          path: entryPath,
          message: (error as Error).message,
          skillId
        });
        continue;
      }

      const frontmatter = parseSkillFrontmatter(content);
      const validation = validateSkillMetadata({
        id: skillId,
        name: frontmatter.name ?? '',
        description: frontmatter.description ?? '',
        categories: categoryHints.get(skillId) ?? [],
        source: root.source,
        runtimeState: 'unknown',
        dependencies: [],
        entryFile: entryPath,
        sizeBytes: size,
        discoveredAt: now()
      });

      if (!validation.ok) {
        errors.push({
          code: 'invalid-metadata',
          path: entryPath,
          message: validation.error.message,
          skillId
        });
        continue;
      }

      skills.push(validation.skill);
      discovered += 1;
    }

    rootReports.push({ path: rootPath, source: root.source, exists: true, skills: discovered });
  }

  return { skills: skills.sort(compareById), rootReports, errors };
}

/**
 * Discover then atomically refresh a registry. Invalid directories are reported
 * but valid skills still refresh the snapshot; duplicate ids make the refresh
 * fail and keep the previous snapshot.
 */
export function discoverAndRefresh(
  registry: SkillRegistry,
  options: SkillDiscoveryOptions
): SkillRefreshOutcome {
  const discovery = discoverSkills(options);
  const refresh = registry.replaceAll(discovery.skills);
  return { discovery, refresh };
}
