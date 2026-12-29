/**
 * Lists verified free models from the built-in OpenCode Zen and OpenRouter
 * adapters. Discovery uses live provider metadata; run `npm run build` first.
 *
 * Usage:
 *   node scripts/list-free-models.mjs [--json] [--all] [--ttl-hours N]
 *   node scripts/list-free-models.mjs --help
 */
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const USAGE = `Usage: npm run list-free -- [options]

Lists verified free models only (paid/unknown/expired models are excluded).

Options:
  --json           Print the full JSON report
  --all            Include ineligible/expired models with their status
  --ttl-hours N    Verification validity window in hours (default: 24)
  --expiring [H]   Show only eligible models whose verification expires within H
                   hours (default: 6). Helps operators rotate before expiry.
  --help, -h       Show this help and exit without network access
`;

function fail(message, code = 1) {
  console.error(message);
  process.exit(code);
}

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  console.log(USAGE);
  process.exit(0);
}

let json = false;
let includeIneligible = false;
let ttlHours = 24;
let expiring = false;
let expiringHours = 6;
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === '--json') {
    json = true;
  } else if (arg === '--all') {
    includeIneligible = true;
  } else if (arg === '--ttl-hours') {
    const raw = args[++i];
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      fail('Invalid --ttl-hours value: expected a positive number.', 2);
    }
    ttlHours = parsed;
  } else if (arg === '--expiring') {
    expiring = true;
    const next = args[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      const parsed = Number(next);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        fail('Invalid --expiring value: expected a positive number of hours.', 2);
      }
      expiringHours = parsed;
      i++;
    }
  } else {
    fail(`Unknown option: ${arg}\n\n${USAGE}`, 2);
  }
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const distEntry = join(root, 'dist', 'discovery', 'model-registry.js');
const listModule = join(root, 'dist', 'eligibility', 'free-list.js');
const redactModule = join(root, 'dist', 'skills', 'redact.js');
if (!existsSync(distEntry) || !existsSync(listModule) || !existsSync(redactModule)) {
  fail('Missing build output. Run `npm run build` first.');
}

const { ModelRegistry } = await import(pathToFileURL(distEntry).href);
const { buildFreeListReport, formatFreeListReport } = await import(pathToFileURL(listModule).href);
const { redactSensitiveText } = await import(pathToFileURL(redactModule).href);

try {
  const registry = new ModelRegistry();
  const models = await registry.discoverAll({ strict: true });
  const report = buildFreeListReport(models, {
    includeIneligible,
    ttlMs: ttlHours * 60 * 60 * 1000
  });

  let filtered = report.entries;
  if (expiring) {
    const expiringMs = expiringHours * 60 * 60 * 1000;
    filtered = report.entries.filter(
      entry =>
        entry.eligible &&
        entry.remainingMs !== null &&
        entry.remainingMs > 0 &&
        entry.remainingMs <= expiringMs
    );
  }

  const outputReport = {
    ...report,
    entries: filtered,
    eligibleCount: filtered.filter(entry => entry.eligible).length,
    expiring: expiring ? { withinHours: expiringHours, count: filtered.length } : undefined
  };

  if (json) {
    console.log(JSON.stringify(outputReport, null, 2));
  } else {
    if (expiring) {
      console.log(
        `Expiring within ${expiringHours}h: ${filtered.length} verified free model(s) need rotation before their verification lease ends.`
      );
      console.log('');
    }
    console.log(formatFreeListReport(outputReport));
  }
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  fail(`list-free failed: ${redactSensitiveText(message)}`);
}
