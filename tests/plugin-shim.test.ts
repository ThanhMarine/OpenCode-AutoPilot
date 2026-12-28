import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const shimPath = resolve(repoRoot, '.opencode', 'plugin', 'autopilot.mjs');
const builtEntry = resolve(repoRoot, 'dist', 'plugin', 'index.js');

describe('OpenCode plugin shim', () => {
  it('imports the built plugin entry relative to the project shim location', () => {
    const source = readFileSync(shimPath, 'utf8');
    const match = /from\s+['"]([^'"]+)['"]/.exec(source);

    expect(match?.[1]).toBe('../../dist/plugin/index.js');
    expect(resolve(dirname(shimPath), match![1]!)).toBe(builtEntry);
  });

  it('loads the built plugin factory through the shim', async () => {
    // `npm run verify` builds before running tests. Allow a bare `npm test`
    // on a clean checkout to check the path wiring without requiring dist/.
    if (!existsSync(builtEntry)) {
      expect(resolve(dirname(shimPath), '../../dist/plugin/index.js')).toBe(builtEntry);
      return;
    }

    const mod = await import(`${pathToFileURL(shimPath).href}?t=${Date.now()}`);
    expect(typeof mod.default).toBe('function');
  });
});
