import { describe, it, expect } from 'vitest';
import { CatalogCache } from '../src/discovery/providers/cli-catalog.js';

describe('CatalogCache', () => {
  it('fetches once and reuses within TTL', () => {
    let calls = 0;
    const cache = new CatalogCache(() => {
      calls++;
      return ['opencode/a-free', 'openrouter/b:free'];
    }, 60000);

    expect(cache.getLines()).toHaveLength(2);
    expect(cache.getLines()).toHaveLength(2);
    expect(cache.getLines()).toHaveLength(2);
    expect(calls).toBe(1);
    expect(cache.getFetchCount()).toBe(1);
  });

  it('refetches after TTL expires', async () => {
    let calls = 0;
    const cache = new CatalogCache(() => {
      calls++;
      return [`line-${calls}`];
    }, 5);

    expect(cache.getLines()).toEqual(['line-1']);
    await new Promise(resolve => setTimeout(resolve, 15));
    expect(cache.getLines()).toEqual(['line-2']);
    expect(calls).toBe(2);
  });

  it('clear forces refetch', () => {
    let calls = 0;
    const cache = new CatalogCache(() => {
      calls++;
      return ['x'];
    }, 60000);

    cache.getLines();
    cache.clear();
    cache.getLines();
    expect(calls).toBe(2);
  });

  it('shares one fetch across both provider adapters', () => {
    let calls = 0;
    const cache = new CatalogCache(() => {
      calls++;
      return ['opencode/beam-free', 'openrouter/x:free'];
    }, 60000);

    const zenLines = cache.getLines().filter(l => l.startsWith('opencode/'));
    const routerLines = cache.getLines().filter(l => l.startsWith('openrouter/'));

    expect(zenLines).toHaveLength(1);
    expect(routerLines).toHaveLength(1);
    expect(calls).toBe(1);
  });
});
