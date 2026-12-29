import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];

function read(relPath) {
  return readFileSync(resolve(root, relPath), 'utf8');
}

function fail(message) {
  failures.push(message);
}

// 1. Project plugin shim must resolve to the real built entry point.
const shimPath = '.opencode/plugin/autopilot.mjs';
const shimSource = read(shimPath);
const shimImport = shimSource.match(/\bfrom\s+['"]([^'"]+)['"]/);
if (!shimImport || !shimImport[1].startsWith('.')) {
  fail(`${shimPath}: expected a relative import of the built plugin entry`);
} else {
  const target = resolve(root, '.opencode/plugin', shimImport[1]);
  const relTarget = relative(root, target).replace(/\\/g, '/');
  if (relTarget !== 'dist/plugin/index.js') {
    fail(`${shimPath}: import resolves to ${relTarget}, expected dist/plugin/index.js`);
  }
  if (!existsSync(resolve(root, 'src/plugin/index.ts'))) {
    fail('src/plugin/index.ts is missing');
  }
  if (!existsSync(target)) {
    fail(`${shimPath}: resolved entry ${relTarget} does not exist (run npm run build first)`);
  }
}

// 2. Current status docs must agree on the test/suite counts and match the test tree.
const suiteFiles = readdirSync(resolve(root, 'tests')).filter(file => file.endsWith('.test.ts'));
const expectedSuites = suiteFiles.length;
const reportedCounts = [];

function collectCounts(file, pattern, label, mapMatch) {
  const content = read(file);
  const matches = [...content.matchAll(pattern)];
  if (matches.length === 0) {
    fail(`${file}: missing ${label}`);
    return;
  }
  for (const match of matches) {
    const parsed = mapMatch(match);
    reportedCounts.push({ file, label, ...parsed });
  }
}

const passedSuites = match => ({
  passed: Number(match[1]),
  total: Number(match[1]),
  suites: Number(match[2])
});
const passedTotalSuites = match => ({
  passed: Number(match[1]),
  total: Number(match[2]),
  suites: Number(match[3])
});

collectCounts('README.md', /\*\*(\d+) tests across (\d+) suites\*\*/g, 'project status test count', passedSuites);
collectCounts('README.md', /\((\d+) tests \/ (\d+) suites\)/g, 'phase table test count', passedSuites);
collectCounts('docs/RELEASE.md', /\*\*(\d+)\/(\d+) across (\d+) suites\*\*/g, 'release gate test count', passedTotalSuites);
collectCounts(
  'Build_checklist.md',
  /(\d+)\/(\d+) across (\d+) suites \(VERIFIED 2026-12-29\)/g,
  'code-quality test count',
  passedTotalSuites
);
collectCounts(
  'Build_checklist.md',
  /\| Phase 1 hardening \|[^\n]*?`npm run verify`: (\d+)\/(\d+) tests, (\d+) suites/g,
  'phase table test count',
  passedTotalSuites
);
collectCounts(
  'Build_checklist.md',
  /Approved Phase 1 hardening completed 2026-12-28[^\n]*?\*\*(\d+)\/(\d+) tests across (\d+) suites\*\*/g,
  'status summary test count',
  passedTotalSuites
);
collectCounts(
  'docs/ENVIRONMENT_AUDIT.md',
  /\*\*(\d+)\/(\d+) tests across (\d+) suites\*\* passed/g,
  'implementation verification count',
  passedTotalSuites
);
collectCounts(
  'docs/RELEASE_NOTES_v0.1.0.md',
  /Current post-hardening verify[^\n]*?(\d+)\/(\d+) across (\d+) suites/g,
  'post-hardening verify count',
  passedTotalSuites
);
collectCounts(
  'docs/RELEASE_NOTES_v0.1.0.md',
  /Current post-hardening result[^\n]*?\*\*(\d+)\/(\d+) tests across (\d+) suites\*\*/g,
  'post-hardening test count',
  passedTotalSuites
);
collectCounts(
  'CHANGELOG.md',
  /## 2026-12-28 - Phase 1 hardening[\s\S]*?\*\*(\d+)\/(\d+) tests across (\d+) suites\*\*/g,
  'hardening verification count',
  passedTotalSuites
);
collectCounts(
  'docs/RELEASE_NOTES_v0.2.0.md',
  /\*\*(\d+)\/(\d+) tests across (\d+) suites\*\*/g,
  'v0.2.0 release notes test count',
  passedTotalSuites
);
collectCounts(
  'docs/RELEASE_NOTES_v0.2.0.md',
  /\*\*(\d+)\/(\d+) tests\n\s+across (\d+) suites\*\*/g,
  'v0.2.0 verification test count',
  passedTotalSuites
);

const first = reportedCounts[0];
for (const entry of reportedCounts) {
  if (entry.passed !== entry.total) {
    fail(`${entry.file}: ${entry.label} reports ${entry.passed}/${entry.total}, expected equal passed/total`);
  }
  if (entry.suites !== expectedSuites) {
    fail(`${entry.file}: ${entry.label} reports ${entry.suites} suites, tests/ has ${expectedSuites} *.test.ts files`);
  }
  if (first && (entry.passed !== first.passed || entry.total !== first.total)) {
    fail(
      `${entry.file}: ${entry.label} reports ${entry.passed}/${entry.total}, conflicts with ${first.file} (${first.passed}/${first.total})`
    );
  }
}

// 3. Active docs must not resurrect stale shim paths or pre-hardening counts.
const activeDocs = [
  'README.md',
  'Build_checklist.md',
  'docs/ARCHITECTURE.md',
  'docs/FALLBACK_POLICY.md',
  'docs/MODEL_CATALOG.md',
  'docs/PLUGIN_INSTALL.md',
  'docs/RELEASE.md',
  'docs/SESSION_RECOVERY.md',
  'docs/ORCHESTRATION.md',
  'docs/RELEASE_NOTES_v0.2.0.md'
];
for (const file of activeDocs) {
  const content = read(file);
  if (content.includes('.opencode/plugin/autopilot.js')) {
    fail(`${file}: references stale shim path .opencode/plugin/autopilot.js (use .mjs)`);
  }
  if (/\b(?:487|497|507)\b/.test(content)) {
    fail(`${file}: contains a pre-hardening test count (487/497/507)`);
  }
}

// 4. Metadata rules and unverified switchModel caveat must stay documented.
const catalog = read('docs/MODEL_CATALOG.md');
for (const endpoint of [
  'https://opencode.ai/inference/v1/models',
  'https://openrouter.ai/api/v1/models'
]) {
  if (!catalog.includes(endpoint)) {
    fail(`docs/MODEL_CATALOG.md: missing metadata source ${endpoint}`);
  }
}
const architecture = read('docs/ARCHITECTURE.md');
if (!/switchModel/.test(architecture) || !/UNKNOWN/.test(architecture)) {
  fail('docs/ARCHITECTURE.md: must keep the v2 switchModel runtime caveat marked UNKNOWN');
}
const audit = read('docs/ENVIRONMENT_AUDIT.md');
if (!audit.includes('Phase 1 hardening implementation follow-up')) {
  fail('docs/ENVIRONMENT_AUDIT.md: missing Phase 1 hardening implementation follow-up section');
}

if (failures.length > 0) {
  console.error('Documentation consistency check failed:');
  for (const failure of failures) {
    console.error(`  - ${failure}`);
  }
  process.exit(1);
}

const counts = first ? ` (${first.passed}/${first.total} tests, ${expectedSuites} suites)` : '';
console.log(`Documentation consistency check passed${counts}.`);
