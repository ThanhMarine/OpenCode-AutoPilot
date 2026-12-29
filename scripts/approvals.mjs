/**
 * Human-only local approval CLI. See `npm run approvals -- --help`.
 *
 * This script is intentionally not imported by the OpenCode plugin and is not
 * exposed to the agent as a tool. Run `npm run build` first.
 */
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);

// Help must work without build output or any filesystem store.
if (args.includes('--help') || args.includes('-h') || args.includes('help')) {
  const dist = join(root, 'dist', 'orchestration', 'approval-cli.js');
  if (existsSync(dist)) {
    const mod = await import(pathToFileURL(dist).href);
    console.log(mod.APPROVALS_USAGE);
  } else {
    console.log('Usage: npm run approvals -- <list|approve|reject> [options]\n\nRun `npm run build` first for full command help.');
  }
  process.exit(0);
}

const distPath = join(root, 'dist', 'orchestration', 'approval-cli.js');
if (!existsSync(distPath)) {
  console.error('Missing build output. Run `npm run build` first.');
  process.exit(1);
}

const { executeApprovalsCli } = await import(pathToFileURL(distPath).href);
const result = executeApprovalsCli(args);
if (result.stdout) process.stdout.write(`${result.stdout}\n`);
if (result.stderr) process.stderr.write(`${result.stderr}\n`);
process.exit(result.exitCode);
