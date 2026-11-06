import type { SkillMetadata } from './types.js';
import type { SkillMatch } from './matcher.js';

/**
 * Compatibility checks are pure and information-honest:
 * - `satisfied` only when a capability list proves the requirement;
 * - `missing` only when a capability list proves it is absent;
 * - `unknown` when the caller supplied no information.
 *
 * Nothing is installed, resolved or executed.
 */

export type SkillCompatibilityStatus = 'compatible' | 'incompatible' | 'unknown';
export type CompatibilityCheckStatus = 'satisfied' | 'missing' | 'unknown';

export interface SkillModelCapabilities {
  supportsTools?: boolean;
  contextWindow?: number;
}

export interface SkillCompatibilityContext {
  model?: SkillModelCapabilities;
  /** MCP server names known to be configured. Omit when unknown. */
  availableMcpServers?: readonly string[];
  /** Executable names known to be available. Omit when unknown. */
  availableBinaries?: readonly string[];
}

export interface SkillCompatibilityCheck {
  kind: 'dependency' | 'model';
  requirement: string;
  status: CompatibilityCheckStatus;
  detail: string;
}

export interface SkillCompatibilityResult {
  skillId: string;
  status: SkillCompatibilityStatus;
  checks: SkillCompatibilityCheck[];
  /** Non-satisfied checks, for display. */
  reasons: string[];
}

export interface AssessedMatch {
  match: SkillMatch;
  compatibility: SkillCompatibilityResult;
}

function normalize(value: string): string {
  return value.trim().toLowerCase();
}

function lookup(
  available: readonly string[] | undefined,
  name: string
): boolean | undefined {
  if (available === undefined) return undefined;
  const target = normalize(name);
  return available.some(entry => normalize(entry) === target);
}

function dependencyCheck(
  name: string,
  available: readonly string[] | undefined,
  label: string
): SkillCompatibilityCheck {
  const present = lookup(available, name);
  if (present === undefined) {
    return {
      kind: 'dependency',
      requirement: name,
      status: 'unknown',
      detail: `${label} availability is unknown`
    };
  }
  if (present) {
    return {
      kind: 'dependency',
      requirement: name,
      status: 'satisfied',
      detail: `${label} is available`
    };
  }
  return {
    kind: 'dependency',
    requirement: name,
    status: 'missing',
    detail: `${label} is not available`
  };
}

export function checkSkillCompatibility(
  skill: SkillMetadata,
  context: SkillCompatibilityContext = {}
): SkillCompatibilityResult {
  const checks: SkillCompatibilityCheck[] = [];

  for (const dependency of skill.dependencies) {
    if (dependency.kind === 'mcp-server') {
      checks.push(
        dependencyCheck(
          dependency.name,
          context.availableMcpServers,
          `MCP server "${dependency.name}"`
        )
      );
    } else if (dependency.kind === 'binary') {
      checks.push(
        dependencyCheck(
          dependency.name,
          context.availableBinaries,
          `Binary "${dependency.name}"`
        )
      );
    } else {
      checks.push({
        kind: 'dependency',
        requirement: dependency.name,
        status: 'satisfied',
        detail: 'External reference is metadata only; it is never fetched or executed'
      });
    }
  }

  const needsTools = skill.dependencies.some(dependency => dependency.kind === 'mcp-server');
  if (needsTools && context.model) {
    if (context.model.supportsTools === undefined) {
      checks.push({
        kind: 'model',
        requirement: 'tool-calling',
        status: 'unknown',
        detail: 'Model tool-calling support is unknown'
      });
    } else if (context.model.supportsTools) {
      checks.push({
        kind: 'model',
        requirement: 'tool-calling',
        status: 'satisfied',
        detail: 'Model supports tool calling'
      });
    } else {
      checks.push({
        kind: 'model',
        requirement: 'tool-calling',
        status: 'missing',
        detail: 'Model does not support tool calling'
      });
    }
  }

  let status: SkillCompatibilityStatus = 'compatible';
  if (checks.some(check => check.status === 'missing')) {
    status = 'incompatible';
  } else if (checks.some(check => check.status === 'unknown')) {
    status = 'unknown';
  }

  return {
    skillId: skill.id,
    status,
    checks,
    reasons: checks
      .filter(check => check.status !== 'satisfied')
      .map(check => check.detail)
  };
}

/** Annotate recommendations with compatibility, preserving their order. */
export function assessMatches(
  matches: readonly SkillMatch[],
  context: SkillCompatibilityContext = {}
): AssessedMatch[] {
  return matches.map(match => ({
    match,
    compatibility: checkSkillCompatibility(match.skill, context)
  }));
}

/** Drop only provably incompatible skills; unknown stays visible. */
export function filterCompatibleMatches(
  matches: readonly SkillMatch[],
  context: SkillCompatibilityContext = {}
): AssessedMatch[] {
  return assessMatches(matches, context).filter(
    assessed => assessed.compatibility.status !== 'incompatible'
  );
}
