import type { NormalizedModel } from '../discovery/types.js';
import type { TaskCategory } from './task-categories.js';
import type { ModelDimensions } from './dimensions.js';
import { 
  extractDimensions, 
  computeScore, 
  meetsThresholds, 
  compareDimensions 
} from './dimensions.js';

export interface RankedModel {
  model: NormalizedModel;
  dimensions: ModelDimensions;
  score: number;
  meetsThreshold: boolean;
  thresholdFailures: string[];
}

export interface RankingConfig {
  category: TaskCategory;
  minimumThreshold?: boolean;
}

export class CapabilityRanker {
  private config: RankingConfig;

  constructor(config: Partial<RankingConfig> = {}) {
    this.config = {
      category: config.category ?? 'coding',
      minimumThreshold: config.minimumThreshold ?? false
    };
  }

  setCategory(category: TaskCategory): void {
    this.config.category = category;
  }

  setMinimumThreshold(enabled: boolean): void {
    this.config.minimumThreshold = enabled;
  }

  rank(models: NormalizedModel[]): RankedModel[] {
    const ranked = models.map(model => {
      const dimensions = extractDimensions(model);
      const score = computeScore(dimensions, this.config.category);
      const { meets, failures } = meetsThresholds(dimensions, this.config.category);

      return {
        model,
        dimensions,
        score,
        meetsThreshold: meets,
        thresholdFailures: failures
      };
    });

    ranked.sort((a, b) => compareDimensions(a.dimensions, b.dimensions, this.config.category));

    if (this.config.minimumThreshold) {
      return ranked.filter(r => r.meetsThreshold);
    }

    return ranked;
  }

  getTop(models: NormalizedModel[], count = 1): RankedModel[] {
    return this.rank(models).slice(0, count);
  }

  getBest(models: NormalizedModel[]): RankedModel | null {
    const ranked = this.rank(models);
    return ranked[0] ?? null;
  }

  explainRanking(ranked: RankedModel): string {
    const { model, dimensions, score, meetsThreshold, thresholdFailures } = ranked;
    const category = this.config.category;

    let explanation = `Model: ${model.displayName} (${model.id})\n`;
    explanation += `Category: ${category}\n`;
    explanation += `Score: ${score.toFixed(3)}\n`;
    explanation += `Meets threshold: ${meetsThreshold ? 'Yes' : 'No'}\n\n`;
    explanation += 'Dimensions:\n';
    explanation += `  Context Window: ${dimensions.contextWindow}\n`;
    explanation += `  Supports Tools: ${dimensions.supportsTools ? 'Yes' : 'No'}\n`;
    explanation += `  Coding Benchmarks: ${dimensions.codingBenchmarks ?? 'N/A'}\n`;
    explanation += `  Reliability Score: ${dimensions.reliabilityScore.toFixed(2)}\n`;
    explanation += `  Latency P50: ${dimensions.latencyP50 ?? 'N/A'}ms\n`;

    if (!meetsThreshold) {
      explanation += '\nThreshold failures:\n';
      for (const failure of thresholdFailures) {
        explanation += `  - ${failure}\n`;
      }
    }

    return explanation;
  }
}

export const defaultRanker = new CapabilityRanker();