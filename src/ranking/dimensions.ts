import type { NormalizedModel } from '../discovery/types.js';
import type { TaskCategory } from './task-categories.js';
import { getTaskCategory } from './task-categories.js';

export interface ModelDimensions {
  contextWindow: number;
  supportsTools: boolean;
  codingBenchmarks: number | null;
  reliabilityScore: number;
  latencyP50: number | null;
  lastUpdated: string;
}

export interface DimensionEvidence {
  contextWindow?: { value: number; source: string; verifiedAt: string };
  supportsTools?: { value: boolean; source: string; verifiedAt: string };
  codingBenchmarks?: { value: number; source: string; verifiedAt: string };
  reliabilityScore?: { value: number; source: string; verifiedAt: string };
  latencyP50?: { value: number; source: string; verifiedAt: string };
}

export const DEFAULT_DIMENSIONS: ModelDimensions = {
  contextWindow: 4096,
  supportsTools: false,
  codingBenchmarks: null,
  reliabilityScore: 0.5,
  latencyP50: null,
  lastUpdated: new Date().toISOString()
};

export const DIMENSION_RANGES = {
  contextWindow: { min: 1024, max: 200000 },
  supportsTools: { min: 0, max: 1 },
  codingBenchmarks: { min: 0, max: 1 },
  reliabilityScore: { min: 0, max: 1 },
  latencyP50: { min: 10, max: 10000 }
} as const;

export function normalizeDimension(
  value: number,
  dimension: keyof typeof DIMENSION_RANGES
): number {
  const { min, max } = DIMENSION_RANGES[dimension];
  const clamped = Math.max(min, Math.min(max, value));
  return (clamped - min) / (max - min);
}

export function extractDimensions(model: NormalizedModel): ModelDimensions {
  return {
    contextWindow: model.contextWindow ?? DEFAULT_DIMENSIONS.contextWindow,
    supportsTools: model.supportsTools ?? DEFAULT_DIMENSIONS.supportsTools,
    codingBenchmarks: null,
    reliabilityScore: DEFAULT_DIMENSIONS.reliabilityScore,
    latencyP50: null,
    lastUpdated: new Date().toISOString()
  };
}

export function computeScore(
  dimensions: ModelDimensions,
  category: TaskCategory
): number {
  const weights = getTaskCategory(category).weight;
  
  const normalized = {
    contextWindow: normalizeDimension(dimensions.contextWindow, 'contextWindow'),
    supportsTools: dimensions.supportsTools ? 1 : 0,
    codingBenchmarks: dimensions.codingBenchmarks ?? 0,
    reliabilityScore: dimensions.reliabilityScore,
    latencyP50: dimensions.latencyP50 
      ? 1 - normalizeDimension(dimensions.latencyP50, 'latencyP50')
      : 0.5
  };

  let score = 0;
  for (const [dim, weight] of Object.entries(weights)) {
    score += normalized[dim as keyof typeof normalized] * weight;
  }

  return Math.round(score * 1000) / 1000;
}

export function meetsThresholds(
  dimensions: ModelDimensions,
  category: TaskCategory
): { meets: boolean; failures: string[] } {
  const thresholds = getTaskCategory(category).minimumThreshold ?? {};
  const failures: string[] = [];

  if (thresholds.contextWindow && dimensions.contextWindow < thresholds.contextWindow) {
    failures.push(`contextWindow: ${dimensions.contextWindow} < ${thresholds.contextWindow}`);
  }
  if (thresholds.supportsTools && !dimensions.supportsTools) {
    failures.push('supportsTools: false');
  }
  if (thresholds.codingBenchmarks && (dimensions.codingBenchmarks ?? 0) < thresholds.codingBenchmarks) {
    failures.push(`codingBenchmarks: ${dimensions.codingBenchmarks} < ${thresholds.codingBenchmarks}`);
  }
  if (thresholds.reliabilityScore && dimensions.reliabilityScore < thresholds.reliabilityScore) {
    failures.push(`reliabilityScore: ${dimensions.reliabilityScore} < ${thresholds.reliabilityScore}`);
  }

  return { meets: failures.length === 0, failures };
}

export function compareDimensions(
  a: ModelDimensions,
  b: ModelDimensions,
  category: TaskCategory
): number {
  const scoreA = computeScore(a, category);
  const scoreB = computeScore(b, category);

  if (scoreA !== scoreB) return scoreB - scoreA;

  if (a.contextWindow !== b.contextWindow) return b.contextWindow - a.contextWindow;
  if (a.supportsTools !== b.supportsTools) return b.supportsTools ? 1 : -1;
  if (a.reliabilityScore !== b.reliabilityScore) return b.reliabilityScore - a.reliabilityScore;
  if (a.latencyP50 !== null && b.latencyP50 !== null) return a.latencyP50 - b.latencyP50;
  if (a.latencyP50 !== null) return -1;
  if (b.latencyP50 !== null) return 1;

  return 0;
}