import { existsSync, statSync, readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import type { SkillMetadata } from './types.js';
import type { SkillDiscoveryOptions, SkillRefreshOutcome, SkillDiscoveryResult } from './discovery.js';
import { discoverAndRefresh } from './discovery.js';
import { SkillRegistry } from './registry.js';

export interface SkillCatalogOptions {
  registry?: SkillRegistry;
  discoveryOptions?: SkillDiscoveryOptions;
  /** Injectable clock for deterministic tests. */
  now?: () => Date;
}

/**
 * Cache + freshness layer over skill discovery.
 *
 * Discovery itself is stateless and re-reads disk every call. This catalog
 * remembers the last snapshot, its timestamp and a content signature (per-skill
 * entry mtimes) so callers can cheaply ask whether a refresh is needed instead
 * of re-scanning on every request.
 *
 * There is no OS-level file watcher: watchers are unreliable across platforms
 * and would keep handles open. Freshness is decided by max-age and by comparing
 * the current on-disk signature with the one captured at the last refresh.
 */
export class SkillCatalog {
  private registry: SkillRegistry;
  private discoveryOptions: SkillDiscoveryOptions;
  private now: () => Date;
  private lastRefresh: Date | null = null;
  private lastDiscovery: SkillDiscoveryResult | null = null;
  private lastSignature: string | null = null;

  constructor(options: SkillCatalogOptions = {}) {
    this.registry = options.registry ?? new SkillRegistry();
    this.discoveryOptions = options.discoveryOptions ?? { roots: [] };
    this.now = options.now ?? (() => new Date());
  }

  get registryInstance(): SkillRegistry {
    return this.registry;
  }

  getLastRefreshTime(): Date | null {
    return this.lastRefresh ? new Date(this.lastRefresh.getTime()) : null;
  }

  getLastDiscovery(): SkillDiscoveryResult | null {
    return this.lastDiscovery;
  }

  /**
   * Cheap, synchronous signature of the current on-disk state for the configured
   * roots. Returns '' for missing/unreadable roots so a newly created root is
   * detected as a change.
   */
  computeSignature(roots?: SkillDiscoveryOptions['roots']): string {
    const effectiveRoots = roots ?? this.discoveryOptions.roots ?? [];
    const parts: string[] = [];

    for (const root of effectiveRoots) {
      const rootPath = resolve(root.path);
      if (!existsSync(rootPath)) {
        parts.push(`${rootPath}:missing`);
        continue;
      }
      let entries: string[] = [];
      try {
        entries = readdirSync(rootPath, { withFileTypes: true })
          .filter(entry => entry.isDirectory())
          .map(entry => entry.name)
          .sort();
      } catch {
        parts.push(`${rootPath}:unreadable`);
        continue;
      }

      const skillParts: string[] = [];
      for (const name of entries) {
        const entryPath = join(rootPath, name, 'SKILL.md');
        let mtime = 0;
        let size = 0;
        try {
          const stat = statSync(entryPath);
          mtime = Math.trunc(stat.mtimeMs);
          size = stat.size;
        } catch {
          mtime = -1;
        }
        skillParts.push(`${name}:${mtime}:${size}`);
      }
      parts.push(`${rootPath}:${skillParts.join(',')}`);
    }

    return parts.join('|');
  }

  refresh(options?: { discoveryOptions?: SkillDiscoveryOptions }): SkillRefreshOutcome {
    const discoveryOptions = options?.discoveryOptions ?? this.discoveryOptions;
    this.discoveryOptions = discoveryOptions;
    const outcome = discoverAndRefresh(this.registry, discoveryOptions);
    this.lastDiscovery = outcome.discovery;
    this.lastRefresh = this.now();
    this.lastSignature = this.computeSignature(discoveryOptions.roots);
    return outcome;
  }

  isStale(maxAgeMs = 5 * 60 * 1000, roots?: SkillDiscoveryOptions['roots']): boolean {
    if (!this.lastRefresh) return true;
    if (Date.now() - this.lastRefresh.getTime() > maxAgeMs) return true;

    const effectiveRoots = roots ?? this.discoveryOptions.roots;
    const current = this.computeSignature(effectiveRoots);
    if (this.lastSignature === null) return true;
    return current !== this.lastSignature;
  }

  ensureFresh(
    maxAgeMs = 5 * 60 * 1000,
    options?: { discoveryOptions?: SkillDiscoveryOptions }
  ): SkillRefreshOutcome | null {
    const discoveryOptions = options?.discoveryOptions ?? this.discoveryOptions;
    if (this.isStale(maxAgeMs, discoveryOptions.roots)) {
      return this.refresh({ discoveryOptions });
    }
    return null;
  }

  list(query?: Parameters<SkillRegistry['list']>[0]): SkillMetadata[] {
    return this.registry.list(query);
  }

  get(id: string): SkillMetadata | undefined {
    return this.registry.get(id);
  }

  size(): number {
    return this.registry.size();
  }
}