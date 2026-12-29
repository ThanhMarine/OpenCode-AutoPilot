export interface MetadataFetchResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

export type MetadataFetch = (
  url: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal }
) => Promise<MetadataFetchResponse>;

export interface RemoteJsonCacheConfig {
  url: string;
  ttlMs?: number;
  timeoutMs?: number;
  fetchImpl?: MetadataFetch;
  now?: () => number;
}

export interface RemoteJsonResult {
  ok: boolean;
  data?: unknown;
  error?: string;
  fetchedAt: string;
  source: string;
}

export interface CatalogLineSource {
  getLines(): string[] | Promise<string[]>;
}

export interface MetadataAdapterOptions {
  catalog?: CatalogLineSource;
  metadataUrl?: string;
  fetchImpl?: MetadataFetch;
  metadataTtlMs?: number;
  timeoutMs?: number;
  now?: () => number;
}

const DEFAULT_TTL_MS = 60_000;
const DEFAULT_TIMEOUT_MS = 5_000;

/**
 * Fetches and caches public provider model metadata. Failures are cached for
 * the same TTL so a failed request cannot trigger one HTTP call per model.
 */
export class RemoteJsonCache {
  private readonly url: string;
  private readonly ttlMs: number;
  private readonly timeoutMs: number;
  private readonly fetchImpl: MetadataFetch;
  private readonly now: () => number;
  private cache: { at: number; result: RemoteJsonResult } | null = null;
  private inFlight: Promise<RemoteJsonResult> | null = null;

  constructor(config: RemoteJsonCacheConfig) {
    this.url = config.url;
    this.ttlMs = config.ttlMs ?? DEFAULT_TTL_MS;
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.fetchImpl = config.fetchImpl ?? ((url, init) => fetch(url, init));
    this.now = config.now ?? (() => Date.now());
  }

  get source(): string {
    return this.url;
  }

  async get(): Promise<RemoteJsonResult> {
    if (this.cache && this.now() - this.cache.at < this.ttlMs) {
      return this.cache.result;
    }
    if (this.inFlight) return this.inFlight;

    this.inFlight = this.load().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  clear(): void {
    this.cache = null;
  }

  private async load(): Promise<RemoteJsonResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchImpl(this.url, {
        headers: { accept: 'application/json' },
        signal: controller.signal
      });
      if (!response.ok) {
        return this.store({
          ok: false,
          error: `HTTP ${response.status}`,
          fetchedAt: new Date(this.now()).toISOString(),
          source: this.url
        });
      }
      const data = await response.json();
      return this.store({
        ok: true,
        data,
        fetchedAt: new Date(this.now()).toISOString(),
        source: this.url
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return this.store({
        ok: false,
        error: detail,
        fetchedAt: new Date(this.now()).toISOString(),
        source: this.url
      });
    } finally {
      clearTimeout(timer);
    }
  }

  private store(result: RemoteJsonResult): RemoteJsonResult {
    this.cache = { at: this.now(), result };
    return result;
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function parseFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function recordList(data: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(data)) {
    return data.filter(isRecord);
  }
  if (isRecord(data) && Array.isArray(data['data'])) {
    return data['data'].filter(isRecord);
  }
  if (isRecord(data) && Array.isArray(data['models'])) {
    return data['models'].filter(isRecord);
  }
  return [];
}
