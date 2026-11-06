import type { TaskCategory } from '../ranking/task-categories.js';
import type { SkillMetadata } from './types.js';
import type { SkillRegistry } from './registry.js';

/**
 * Recommendation only. Matching never activates a skill; activation is a
 * separate, approval-gated step that is not implemented yet.
 */

export interface SkillMatchRequest {
  /** Natural-language task intent; untrusted. */
  intent: string;
  /** Optional ranking category used as a strong signal. */
  category?: TaskCategory;
  /** Maximum recommendations; defaults to 5, 0 returns none. */
  limit?: number;
  /** Minimum score; defaults to 1. */
  minScore?: number;
}

export interface SkillMatch {
  skill: SkillMetadata;
  score: number;
  /** Stemmed intent terms that matched this skill. */
  matchedTerms: string[];
  /** Human-readable explanation of the score. */
  reasons: string[];
}

const DEFAULT_LIMIT = 5;
const DEFAULT_MIN_SCORE = 1;

const CATEGORY_WEIGHT = 6;
const ID_TERM_WEIGHT = 3;
const NAME_TERM_WEIGHT = 2;
const DESCRIPTION_TERM_WEIGHT = 1;

const STOPWORDS: ReadonlySet<string> = new Set([
  'a',
  'an',
  'and',
  'are',
  'as',
  'at',
  'be',
  'by',
  'do',
  'for',
  'from',
  'how',
  'i',
  'in',
  'into',
  'is',
  'it',
  'me',
  'my',
  'of',
  'on',
  'or',
  'our',
  'please',
  'the',
  'this',
  'to',
  'use',
  'using',
  'we',
  'with',
  'you'
]);

/** Lightweight, deterministic stemming (no NLP dependency). */
export function stemTerm(term: string): string {
  let value = term.toLowerCase();
  if (value.length > 4 && value.endsWith('ies')) {
    value = `${value.slice(0, -3)}y`;
  } else if (value.length > 4 && value.endsWith('es')) {
    value = value.slice(0, -2);
  } else if (value.length > 3 && value.endsWith('s')) {
    value = value.slice(0, -1);
  }

  if (value.length > 5 && value.endsWith('ing')) {
    value = value.slice(0, -3);
    if (/([a-z])\1$/.test(value)) value = value.slice(0, -1);
  } else if (value.length > 4 && value.endsWith('ed')) {
    value = value.slice(0, -2);
    if (/([a-z])\1$/.test(value)) value = value.slice(0, -1);
  }

  return value;
}

export function tokenizeIntent(intent: string): string[] {
  const tokens = intent
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(token => token.length >= 3 && !STOPWORDS.has(token))
    .map(stemTerm)
    .filter(token => token.length >= 2 && !STOPWORDS.has(token));

  return Array.from(new Set(tokens));
}

function tokenizeText(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(token => token.length >= 3)
      .map(stemTerm)
      .filter(token => token.length >= 2)
  );
}

function scoreSkill(
  skill: SkillMetadata,
  intentTerms: readonly string[],
  category?: TaskCategory
): SkillMatch {
  const idTerms = tokenizeText(skill.id);
  const nameTerms = tokenizeText(skill.name);
  const descriptionTerms = tokenizeText(skill.description);

  let score = 0;
  const matchedTerms: string[] = [];
  const reasons: string[] = [];

  if (category && skill.categories.includes(category)) {
    score += CATEGORY_WEIGHT;
    reasons.push(`category match (${category})`);
  }

  for (const term of intentTerms) {
    let matched = false;
    let structured = false;
    if (idTerms.has(term)) {
      score += ID_TERM_WEIGHT;
      reasons.push(`id term: ${term}`);
      matched = true;
      structured = true;
    }
    if (nameTerms.has(term)) {
      score += NAME_TERM_WEIGHT;
      reasons.push(`name term: ${term}`);
      matched = true;
      structured = true;
    }
    // Description prose is a weaker signal and must not double-count a term
    // already found in the id/name.
    if (!structured && descriptionTerms.has(term)) {
      score += DESCRIPTION_TERM_WEIGHT;
      reasons.push(`description term: ${term}`);
      matched = true;
    }
    if (matched) matchedTerms.push(term);
  }

  // Prefer focused skills: matching one of three id/name tokens is stronger
  // than matching one of fifteen prose tokens.
  if (matchedTerms.length > 0) {
    const vocabulary = new Set([...idTerms, ...nameTerms, ...descriptionTerms]);
    const focus = matchedTerms.length / Math.max(1, vocabulary.size);
    const bonus = Math.min(2, Math.floor(focus * 8));
    if (bonus > 0) {
      score += bonus;
      reasons.push(`focus: ${matchedTerms.length}/${vocabulary.size} terms`);
    }
  }

  return { skill, score, matchedTerms, reasons };
}

function compareMatches(a: SkillMatch, b: SkillMatch): number {
  if (b.score !== a.score) return b.score - a.score;
  if (a.skill.id < b.skill.id) return -1;
  if (a.skill.id > b.skill.id) return 1;
  return 0;
}

/**
 * Rank registered skills for a task intent. Pure and deterministic: ties break
 * by skill id. Returns an empty array when there is nothing to match on.
 */
export function matchSkills(registry: SkillRegistry, request: SkillMatchRequest): SkillMatch[] {
  const limit = request.limit ?? DEFAULT_LIMIT;
  if (limit <= 0) return [];

  const minScore = request.minScore ?? DEFAULT_MIN_SCORE;
  const intentTerms = tokenizeIntent(request.intent);
  if (intentTerms.length === 0 && !request.category) return [];

  return registry
    .list()
    .map(skill => scoreSkill(skill, intentTerms, request.category))
    .filter(match => match.score >= minScore)
    .sort(compareMatches)
    .slice(0, limit);
}

/** Alias that makes the recommendation-only contract explicit. */
export const recommendSkills = matchSkills;
