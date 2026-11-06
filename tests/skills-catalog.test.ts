import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  SkillCatalog,
  SkillRegistry,
  discoverAndRefresh,
  SKILL_ENTRY_FILE
} from '../src/skills/index.js';

const AT = '2026-11-06T00:00:00.000Z';

let tempDir: string;
let root: string;

function writeSkill(id: string, targetRoot: string = root): string {
  const dir = join(targetRoot, id);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, SKILL_ENTRY_FILE);
  writeFileSync(file, `---\nname: ${id}\ndescription: Description for ${id}\n---\n\nBody.\n`, 'utf8');
  return file;
}

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'autopilot-skills-catalog-'));
  root = join(tempDir, 'skills');
  mkdirSync(root, { recursive: true });
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe('SkillCatalog', () => {
  it('starts empty and reports no last refresh', () => {
    const catalog = new SkillCatalog({
      discoveryOptions: { roots: [{ path: root, source: 'project' }], now: () => AT }
    });

    expect(catalog.size()).toBe(0);
    expect(catalog.getLastRefreshTime()).toBeNull();
    expect(catalog.isStale()).toBe(true);
  });

  it('refreshes and caches the snapshot', () => {
    writeSkill('alpha');
    writeSkill('beta');

    const catalog = new SkillCatalog({
      discoveryOptions: { roots: [{ path: root, source: 'project' }], now: () => AT }
    });

    const outcome = catalog.refresh();

    expect(outcome.refresh).toEqual({ ok: true, added: 2, updated: 0, rejected: [] });
    expect(catalog.size()).toBe(2);
    expect(catalog.get('alpha')?.name).toBe('alpha');
    expect(catalog.getLastRefreshTime()).not.toBeNull();
    expect(catalog.isStale(60_000)).toBe(false);
  });

  it('ensureFresh returns null when the cache is still fresh', () => {
    writeSkill('alpha');

    const catalog = new SkillCatalog({
      discoveryOptions: { roots: [{ path: root, source: 'project' }], now: () => AT }
    });
    catalog.refresh();

    const result = catalog.ensureFresh(60_000);

    expect(result).toBeNull();
    expect(catalog.size()).toBe(1);
  });

  it('ensureFresh refreshes when max age is exceeded', () => {
    writeSkill('alpha');

    let now = new Date('2026-11-06T00:00:00.000Z');
    const catalog = new SkillCatalog({
      now: () => now,
      discoveryOptions: { roots: [{ path: root, source: 'project' }], now: () => AT }
    });
    catalog.refresh();

    now = new Date('2026-11-06T00:10:00.000Z');
    const result = catalog.ensureFresh(60_000);

    expect(result).not.toBeNull();
    expect(catalog.getLastRefreshTime()?.getTime()).toBe(now.getTime());
  });

  it('detects a changed on-disk signature even within max age', () => {
    writeSkill('alpha');

    const catalog = new SkillCatalog({
      discoveryOptions: { roots: [{ path: root, source: 'project' }], now: () => AT }
    });
    catalog.refresh();

    // Add a new skill after refresh; the root directory mtime changes.
    writeSkill('beta');

    expect(catalog.isStale(60_000)).toBe(true);
    const result = catalog.ensureFresh(60_000);
    expect(result).not.toBeNull();
    expect(catalog.size()).toBe(2);
  });

  it('detects an edited SKILL.md via its mtime', () => {
    const file = writeSkill('alpha');

    const catalog = new SkillCatalog({
      discoveryOptions: { roots: [{ path: root, source: 'project' }], now: () => AT }
    });
    catalog.refresh();

    // Rewrite the file with a new mtime.
    writeFileSync(file, `---\nname: alpha-renamed\ndescription: changed\n---\n\nBody.\n`, 'utf8');
    const future = new Date(Date.now() + 1000);
    utimesSync(file, future, future);

    expect(catalog.isStale(60_000)).toBe(true);
    catalog.ensureFresh(60_000);
    expect(catalog.get('alpha')?.name).toBe('alpha-renamed');
  });

  it('reflects skills removed from disk on refresh', () => {
    writeSkill('alpha');
    writeSkill('beta');

    const catalog = new SkillCatalog({
      discoveryOptions: { roots: [{ path: root, source: 'project' }], now: () => AT }
    });
    catalog.refresh();
    expect(catalog.size()).toBe(2);

    rmSync(join(root, 'beta'), { recursive: true, force: true });
    catalog.ensureFresh(60_000);

    expect(catalog.size()).toBe(1);
    expect(catalog.get('beta')).toBeUndefined();
  });
});
