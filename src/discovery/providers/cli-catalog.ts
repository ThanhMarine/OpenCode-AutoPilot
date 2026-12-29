import { exec } from 'node:child_process';

export type CatalogFetcher = () => string[] | Promise<string[]>;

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

/**
 * Runs the catalog command asynchronously so a slow CLI cannot block the
 * OpenCode plugin event loop. Errors are sanitized and timeouts are reported
 * explicitly; the command output is never echoed in the error.
 */
export function fetchCatalogLines(
  command = DEFAULT_CONFIG.command,
  timeoutMs = DEFAULT_CONFIG.timeoutMs
): Promise<string[]> {
  return new Promise((resolve, reject) => {
    exec(
      command,
      {
        encoding: 'utf-8',
        timeout: timeoutMs,
        windowsHide: true,
        maxBuffer: 4 * 1024 * 1024
      },
      (error, stdout) => {
        if (error) {
          const timedOut = error.killed === true || error.signal !== null;
          reject(
            new Error(
              timedOut
                ? `Catalog command timed out after ${timeoutMs}ms`
                : `Catalog command failed: ${firstLine(error.message)}`
            )
          );
          return;
        }
        resolve(parseCatalogOutput(stdout));
      }
    );
  });
}

function parseCatalogOutput(output: string): string[] {
  return output
    .trim()
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line.length > 0);
}

function firstLine(message: string): string {
  const line = message.split(/\r?\n/)[0] ?? '';
  return line.length > 200 ? `${line.slice(0, 197)}...` : line;
}

/**
 * Caches `opencode models` output so provider adapters do not spawn the CLI
 * once per model during free-status verification.
 *
 * Live verification found that each verifyFreeStatus() call re-ran discovery
 * (≈200 CLI spawns), making discovery take minutes instead of seconds.
 *
 * Concurrent callers share one in-flight fetch, and failures are never cached
 * as a successful empty catalog.
 */
export class CatalogCache {
  private readonly fetcher: CatalogFetcher;
  private readonly ttlMs: number;
  private cache: { lines: string[]; fetchedAt: number } | null = null;
  private inFlight: Promise<string[]> | null = null;
  private fetchCount = 0;

  constructor(fetcher: CatalogFetcher = () => fetchCatalogLines(), ttlMs = DEFAULT_CONFIG.ttlMs) {
    this.fetcher = fetcher;
    this.ttlMs = ttlMs;
  }

  async getLines(): Promise<string[]> {
    if (this.cache && Date.now() - this.cache.fetchedAt < this.ttlMs) {
      return this.cache.lines;
    }
    if (this.inFlight) return this.inFlight;

    const pending = Promise.resolve()
      .then(() => this.fetcher())
      .then(lines => {
        this.cache = { lines: [...lines], fetchedAt: Date.now() };
        this.fetchCount++;
        return this.cache.lines;
      });
    this.inFlight = pending;
    try {
      return await pending;
    } finally {
      if (this.inFlight === pending) {
        this.inFlight = null;
      }
    }
  }

  clear(): void {
    this.cache = null;
  }

  getFetchCount(): number {
    return this.fetchCount;
  }
}

export const sharedCatalogCache = new CatalogCache();
