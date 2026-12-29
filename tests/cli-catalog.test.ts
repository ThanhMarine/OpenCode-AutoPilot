import { describe, it, expect } from 'vitest';
import { CatalogCache, fetchCatalogLines } from '../src/discovery/providers/cli-catalog.js';

describe('CatalogCache', () => {
  it('fetches once and reuses within TTL', async () => {
    let calls = 0;
    const cache = new CatalogCache(() => {
      calls++;
      return ['opencode/a-free', 'openrouter/b:free'];
    }, 60000);

    expect(await cache.getLines()).toHaveLength(2);
    expect(await cache.getLines()).toHaveLength(2);
    expect(await cache.getLines()).toHaveLength(2);
    expect(calls).toBe(1);
    expect(cache.getFetchCount()).toBe(1);
  });

  it('refetches after TTL expires', async () => {
    let calls = 0;
    const cache = new CatalogCache(() => {
      calls++;
      return [`line-${calls}`];
    }, 5);

    expect(await cache.getLines()).toEqual(['line-1']);
    await new Promise(resolve => setTimeout(resolve, 15));
    expect(await cache.getLines()).toEqual(['line-2']);
    expect(calls).toBe(2);
  });

  it('clear forces refetch', async () => {
    let calls = 0;
    const cache = new CatalogCache(() => {
      calls++;
      return ['x'];
    }, 60000);

    await cache.getLines();
    cache.clear();
    await cache.getLines();
    expect(calls).toBe(2);
  });

  it('shares one fetch across both provider adapters', async () => {
    let calls = 0;
    const cache = new CatalogCache(() => {
      calls++;
      return ['opencode/beam-free', 'openrouter/x:free'];
    }, 60000);

    const zenLines = (await cache.getLines()).filter(l => l.startsWith('opencode/'));
    const routerLines = (await cache.getLines()).filter(l => l.startsWith('openrouter/'));

    expect(zenLines).toHaveLength(1);
    expect(routerLines).toHaveLength(1);
    expect(calls).toBe(1);
  });

  it('deduplicates concurrent fetches', async () => {
    let calls = 0;
    const cache = new CatalogCache(async () => {
      calls++;
      await new Promise(resolve => setTimeout(resolve, 10));
      return ['opencode/a-free'];
    }, 60000);

    const results = await Promise.all([cache.getLines(), cache.getLines(), cache.getLines()]);

    expect(results).toHaveLength(3);
    expect(calls).toBe(1);
    expect(cache.getFetchCount()).toBe(1);
  });

  it('does not cache a failed fetch', async () => {
    let calls = 0;
    const cache = new CatalogCache(() => {
      calls++;
      if (calls === 1) throw new Error('catalog unavailable');
      return ['opencode/recovered-free'];
    }, 60000);

    await expect(cache.getLines()).rejects.toThrow('catalog unavailable');
    expect(cache.getFetchCount()).toBe(0);

    expect(await cache.getLines()).toEqual(['opencode/recovered-free']);
    expect(cache.getFetchCount()).toBe(1);
  });

  it('times out a slow catalog command instead of blocking', async () => {
    const command = `"${process.execPath}" -e "setTimeout(() => {}, 3000)"`;

    await expect(fetchCatalogLines(command, 80)).rejects.toThrow(/timed out after 80ms/);
  });

  it('parses catalog lines and rejects on command failure', async () => {
    const okCommand = `"${process.execPath}" -e "console.log('opencode/a-free'); console.log('openrouter/b:free')"`;
    expect(await fetchCatalogLines(okCommand, 5000)).toEqual([
      'opencode/a-free',
      'openrouter/b:free'
    ]);

    const failCommand = `"${process.execPath}" -e "throw new Error('boom')"`;
    await expect(fetchCatalogLines(failCommand, 5000)).rejects.toThrow(/Catalog command failed/);
  });
});
