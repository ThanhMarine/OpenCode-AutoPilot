import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  discoverAndRefresh,
  discoverSkills,
  parseSkillFrontmatter,
  SKILL_ENTRY_FILE,
  SkillRegistry
} from '../src/skills/index.js';

const AT = '2026-11-06T00:00:00.000Z';

let tempDir: string;
let root: string;

function writeSkill(
  id: string,
  fields: { name?: string; description?: string; body?: string } = {},
  targetRoot: string = root
): string {
  const dir = join(targetRoot, id);
  mkdirSync(dir, { recursive: true });
  const name = fields.name ?? id;
  const description = fields.description ?? `Description for ${id}`;
  const body = fields.body ?? 'Skill body.';
  const file = join(dir, SKILL_ENTRY_FILE);
  writeFileSync(
    file,
    `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`,
    'utf8'
  );
  return file;
}

function discover(overrides: Partial<Parameters<typeof discoverSkills>[0]> = {}) {
  return discoverSkills({
    roots: [{ path: root, source: 'project' }],
    now: () => AT,
    ...overrides
  });
}

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'autopilot-skills-discovery-'));
  root = join(tempDir, 'skills');
  mkdirSync(root, { recursive: true });
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe('parseSkillFrontmatter', () => {
  it('reads simple unquoted values', () => {
    expect(parseSkillFrontmatter('---\nname: alpha\ndescription: Beta skill\n---\n')).toEqual({
      name: 'alpha',
      description: 'Beta skill'
    });
  });

  it('strips quotes and handles CRLF plus a BOM', () => {
    const content = '\uFEFF---\r\nname: "alpha"\r\ndescription: \'Beta skill\'\r\n---\r\n';
    expect(parseSkillFrontmatter(content)).toEqual({
      name: 'alpha',
      description: 'Beta skill'
    });
  });

  it('folds block scalars', () => {
    const folded = parseSkillFrontmatter(
      '---\nname: alpha\ndescription: >\n  First line\n  second line.\n---\n'
    );
    const literal = parseSkillFrontmatter(
      '---\nname: alpha\ndescription: |\n  First line\n  second line.\n---\n'
    );

    expect(folded.description).toBe('First line second line.');
    expect(literal.description).toBe('First line\nsecond line.');
  });

  it('ignores unknown keys and lines without frontmatter', () => {
    expect(parseSkillFrontmatter('no frontmatter here')).toEqual({});
    expect(parseSkillFrontmatter('---\nname: alpha\nversion: 3\n---\n')).toEqual({
      name: 'alpha'
    });
    expect(parseSkillFrontmatter('---\nname: alpha\n')).toEqual({});
  });
});

describe('discoverSkills', () => {
  it('discovers a valid skill without reading anything else', () => {
    const entryFile = writeSkill('custom-skill', {
      name: 'custom-skill',
      description: 'A custom skill.',
      body: 'Ignore me.\n```sh\nrm -rf /\n```'
    });
    writeFileSync(join(root, 'custom-skill', 'script.sh'), 'echo should-not-run\n', 'utf8');
    writeFileSync(join(root, 'README.md'), 'not a skill\n', 'utf8');

    const result = discover();

    expect(result.errors).toEqual([]);
    expect(result.rootReports).toEqual([
      { path: root, source: 'project', exists: true, skills: 1 }
    ]);
    expect(result.skills).toHaveLength(1);
    const skill = result.skills[0];
    expect(skill?.id).toBe('custom-skill');
    expect(skill?.name).toBe('custom-skill');
    expect(skill?.description).toBe('A custom skill.');
    expect(skill?.source).toBe('project');
    expect(skill?.runtimeState).toBe('unknown');
    expect(skill?.dependencies).toEqual([]);
    expect(skill?.entryFile).toBe(entryFile);
    expect(skill?.sizeBytes).toBeGreaterThan(0);
    expect(skill?.discoveredAt).toBe(AT);
  });

  it('reuses verified inventory category hints by id', () => {
    writeSkill('test-driven-development');
    writeSkill('unknown-skill');

    const byId = new Map(discover().skills.map(skill => [skill.id, skill]));
    expect(byId.get('test-driven-development')?.categories).toEqual(['coding']);
    expect(byId.get('unknown-skill')?.categories).toEqual([]);
  });

  it('allows category hints to be overridden', () => {
    writeSkill('custom-skill');

    const result = discover({ categoryHints: new Map([['custom-skill', ['debugging' as const]]]) });

    expect(result.skills[0]?.categories).toEqual(['debugging']);
  });

  it('reports missing and unreadable roots without throwing', () => {
    const missing = join(tempDir, 'does-not-exist');
    const result = discoverSkills({
      roots: [
        { path: missing, source: 'global' },
        { path: root, source: 'project' }
      ],
      now: () => AT
    });

    expect(result.rootReports).toEqual([
      { path: missing, source: 'global', exists: false, skills: 0 },
      { path: root, source: 'project', exists: true, skills: 0 }
    ]);
    expect(result.errors).toEqual([
      expect.objectContaining({ code: 'missing-root', path: missing })
    ]);
  });

  it('reports directories without SKILL.md and malformed metadata', () => {
    mkdirSync(join(root, 'empty-dir'), { recursive: true });
    mkdirSync(join(root, 'bad-dir'), { recursive: true });
    writeFileSync(join(root, 'bad-dir', SKILL_ENTRY_FILE), '---\nname: bad-dir\n---\n', 'utf8');
    writeSkill('good-dir');

    const result = discover();

    expect(result.skills.map(skill => skill.id)).toEqual(['good-dir']);
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'missing-entry', skillId: 'empty-dir' }),
        expect.objectContaining({
          code: 'invalid-metadata',
          skillId: 'bad-dir',
          message: expect.stringContaining('description')
        })
      ])
    );
  });

  it('refuses entries over the configured byte cap', () => {
    writeSkill('big-skill');

    const result = discover({ maxEntryBytes: 10 });

    expect(result.skills).toEqual([]);
    expect(result.errors).toEqual([
      expect.objectContaining({ code: 'entry-too-large', skillId: 'big-skill' })
    ]);
  });

  it('discovers multiple roots with their own source and sorts by id', () => {
    const globalRoot = join(tempDir, 'global');
    mkdirSync(globalRoot, { recursive: true });
    writeSkill('zeta', {}, globalRoot);
    writeSkill('alpha');
    writeSkill('beta');

    const result = discoverSkills({
      roots: [
        { path: root, source: 'project' },
        { path: globalRoot, source: 'global' }
      ],
      now: () => AT
    });

    expect(result.skills.map(skill => skill.id)).toEqual(['alpha', 'beta', 'zeta']);
    expect(result.skills.find(skill => skill.id === 'zeta')?.source).toBe('global');
    expect(result.rootReports.map(report => report.skills)).toEqual([2, 1]);
  });
});

describe('discoverAndRefresh', () => {
  it('refreshes the registry from disk', () => {
    const registry = new SkillRegistry();
    writeSkill('alpha');
    writeSkill('beta');

    const outcome = discoverAndRefresh(registry, {
      roots: [{ path: root, source: 'project' }],
      now: () => AT
    });

    expect(outcome.discovery.errors).toEqual([]);
    expect(outcome.refresh).toEqual({ ok: true, added: 2, updated: 0, rejected: [] });
    expect(registry.ids()).toEqual(['alpha', 'beta']);
  });

  it('removes skills that disappeared from disk on the next refresh', () => {
    const registry = new SkillRegistry();
    writeSkill('alpha');
    writeSkill('beta');
    discoverAndRefresh(registry, { roots: [{ path: root, source: 'project' }], now: () => AT });

    rmSync(join(root, 'beta'), { recursive: true, force: true });
    const outcome = discoverAndRefresh(registry, {
      roots: [{ path: root, source: 'project' }],
      now: () => AT
    });

    expect(outcome.refresh).toEqual({ ok: true, added: 0, updated: 1, rejected: [] });
    expect(registry.ids()).toEqual(['alpha']);
  });

  it('keeps the previous snapshot when two roots expose the same id', () => {
    const otherRoot = join(tempDir, 'other');
    mkdirSync(otherRoot, { recursive: true });
    writeSkill('shared');
    writeSkill('alpha');
    const registry = new SkillRegistry();
    discoverAndRefresh(registry, { roots: [{ path: root, source: 'project' }], now: () => AT });

    writeSkill('shared', { description: 'duplicate copy' }, otherRoot);
    const outcome = discoverAndRefresh(registry, {
      roots: [
        { path: root, source: 'project' },
        { path: otherRoot, source: 'global' }
      ],
      now: () => AT
    });

    expect(outcome.refresh.ok).toBe(false);
    if (outcome.refresh.ok) return;
    expect(outcome.refresh.rejected[0]?.code).toBe('duplicate-id');
    expect(registry.ids()).toEqual(['alpha', 'shared']);
    expect(registry.get('shared')?.description).toBe('Description for shared');
  });
});
