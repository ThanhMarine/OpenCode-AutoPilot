import { execSync } from 'node:child_process';

export type CatalogFetcher = () => string[];

export interface CatalogCacheConfig {
  ttlMs: number;
  command: string;
  timeoutMs: number;
}

const DEFAULT_CONFIG: CatalogCacheConfig = {
  ttlMs: 60000,
  command: 'opencode models',
  timeoutMs: 60000
};

export function fetchCatalogLines(command = DEFAULT_CONFIG.command, timeoutMs = DEFAULT_CONFIG.timeoutMs): string[] {
  const output = execSync(command, { encoding: 'utf-8', timeout: timeoutMs });
  return output
    .trim()
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0);
}

/**
 * Caches `opencode models` output so provider adapters do not spawn the CLI
 * once per model during free-status verification.
 *
 * Live verification found that each verifyFreeStatus() call re-ran discovery
 * (≈200 CLI spawns), making discovery take minutes instead of seconds.
 */
export class CatalogCache {
  private readonly fetcher: CatalogFetcher;
  private readonly ttlMs: number;
  private cache: { lines: string[]; fetchedAt: number } | null = null;
  private fetchCount = 0;

  constructor(fetcher: CatalogFetcher = () => fetchCatalogLines(), ttlMs = DEFAULT_CONFIG.ttlMs) {
    this.fetcher = fetcher;
    this.ttlMs = ttlMs;
  }

  getLines(): string[] {
    if (this.cache && Date.now() - this.cache.fetchedAt < this.ttlMs) {
      return this.cache.lines;
    }
    const lines = this.fetcher();
    this.cache = { lines, fetchedAt: Date.now() };
    this.fetchCount++;
    return lines;
  }

  clear(): void {
    this.cache = null;
  }

  getFetchCount(): number {
    return this.fetchCount;
  }
}

export const sharedCatalogCache = new CatalogCache();
