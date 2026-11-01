export type TaskCategory = 
  | 'coding' 
  | 'debugging' 
  | 'reasoning' 
  | 'tool-use' 
  | 'long-context' 
  | 'lightweight';

export type ThresholdKey = 'contextWindow' | 'supportsTools' | 'codingBenchmarks' | 'reliabilityScore';

export interface TaskCategoryConfig {
  name: TaskCategory;
  description: string;
  weight: Record<string, number>;
  minimumThreshold?: Partial<Record<ThresholdKey, number>>;
}

export const TASK_CATEGORIES: Record<TaskCategory, TaskCategoryConfig> = {
  coding: {
    name: 'coding',
    description: 'General software development, code generation, refactoring',
    weight: {
      contextWindow: 0.15,
      supportsTools: 0.25,
      codingBenchmarks: 0.40,
      reliabilityScore: 0.15,
      latencyP50: 0.05
    },
    minimumThreshold: {
      contextWindow: 4096,
      supportsTools: 1,
      codingBenchmarks: 0.5
    }
  },
  debugging: {
    name: 'debugging',
    description: 'Bug analysis, root cause identification, fix generation',
    weight: {
      contextWindow: 0.20,
      supportsTools: 0.20,
      codingBenchmarks: 0.25,
      reliabilityScore: 0.30,
      latencyP50: 0.05
    },
    minimumThreshold: {
      contextWindow: 8192,
      supportsTools: 1,
      reliabilityScore: 0.6
    }
  },
  reasoning: {
    name: 'reasoning',
    description: 'Complex planning, architectural decisions, multi-step logic',
    weight: {
      contextWindow: 0.25,
      supportsTools: 0.10,
      codingBenchmarks: 0.20,
      reliabilityScore: 0.25,
      latencyP50: 0.20
    },
    minimumThreshold: {
      contextWindow: 16384,
      reliabilityScore: 0.7
    }
  },
  'tool-use': {
    name: 'tool-use',
    description: 'Heavy tool calling, file operations, shell commands, API interactions',
    weight: {
      contextWindow: 0.10,
      supportsTools: 0.40,
      codingBenchmarks: 0.15,
      reliabilityScore: 0.25,
      latencyP50: 0.10
    },
    minimumThreshold: {
      supportsTools: 1,
      reliabilityScore: 0.5
    }
  },
  'long-context': {
    name: 'long-context',
    description: 'Large codebase analysis, documentation review, long conversations',
    weight: {
      contextWindow: 0.50,
      supportsTools: 0.10,
      codingBenchmarks: 0.10,
      reliabilityScore: 0.20,
      latencyP50: 0.10
    },
    minimumThreshold: {
      contextWindow: 32768
    }
  },
  lightweight: {
    name: 'lightweight',
    description: 'Quick edits, simple queries, low-latency tasks',
    weight: {
      contextWindow: 0.05,
      supportsTools: 0.15,
      codingBenchmarks: 0.10,
      reliabilityScore: 0.20,
      latencyP50: 0.50
    }
  }
};

export const DEFAULT_TASK_CATEGORY: TaskCategory = 'coding';

export function getTaskCategory(category: TaskCategory): TaskCategoryConfig {
  return TASK_CATEGORIES[category];
}

export function getAllTaskCategories(): TaskCategoryConfig[] {
  return Object.values(TASK_CATEGORIES);
}