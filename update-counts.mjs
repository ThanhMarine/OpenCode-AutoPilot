import { readFileSync, writeFileSync } from 'node:fs';
const files = [
  'README.md',
  'CHANGELOG.md',
  'Build_checklist.md',
  'docs/ENVIRONMENT_AUDIT.md',
  'docs/RELEASE_NOTES_v0.1.0.md',
  'docs/RELEASE.md'
];
for (const f of files) {
  let c = readFileSync(f, 'utf8');
  c = c.replaceAll('547/547', '548/548')
    .replaceAll('547 tests', '548 tests')
    .replaceAll('+40 tests', '+41 tests');
  writeFileSync(f, c);
}
let c = readFileSync('docs/ENVIRONMENT_AUDIT.md', 'utf8');
c = c.replaceAll('`tests/model-switch.test.ts` (15)', '`tests/model-switch.test.ts` (16)');
writeFileSync('docs/ENVIRONMENT_AUDIT.md', c);
const patterns = ['548/548', '548 tests', '+41 tests', '(16)', '547', '547/547'];
for (const p of patterns) {
  const re = new RegExp(p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
  for (const f of [...files, 'docs/ENVIRONMENT_AUDIT.md']) {
    const content = readFileSync(f, 'utf8');
    for (const m of content.matchAll(re)) {
      console.log(`${f}:${content.slice(0, m.index).split('\n').length}: ${m[0]}`);
    }
  }
}
