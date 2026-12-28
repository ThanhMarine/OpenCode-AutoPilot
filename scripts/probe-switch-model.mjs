/**
 * Opt-in live probe for v2 `session.switchModel`.
 *
 * Refuses to run unless AUTHORIZED_TEST=true is explicitly set. Uses metadata-
 * verified free models only, an isolated temporary workspace, minimal prompts
 * and deletes the created session in all paths. Records JSON evidence only;
 * the operator must review and store any result under docs/audits/ before the
 * switchModel adapter is enabled.
 *
 * Usage (PowerShell):
 *   npm run build
 *   $env:AUTHORIZED_TEST='true'; npm run probe:switch-model
 * Optional explicit models: SWITCH_PROBE_MODEL_A / SWITCH_PROBE_MODEL_B
 * (format provider/model-id, e.g. opencode/deepseek-v4.1-flash-free).
 */
import { randomInt } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

if (process.env['AUTHORIZED_TEST'] !== 'true') {
  console.error(
    'AUTHORIZED_TEST=true is required for the live switchModel probe (real provider calls).'
  );
  process.exit(1);
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const probeModule = join(root, 'dist', 'fallback', 'switch-model-probe.js');
const registryModule = join(root, 'dist', 'discovery', 'model-registry.js');
const redactModule = join(root, 'dist', 'skills', 'redact.js');
if (!existsSync(probeModule) || !existsSync(registryModule) || !existsSync(redactModule)) {
  console.error('Missing build output. Run `npm run build` first.');
  process.exit(1);
}

const { assertSwitchModelProbeAuthorized, runSwitchModelProbe } = await import(
  pathToFileURL(probeModule).href
);
const { ModelRegistry } = await import(pathToFileURL(registryModule).href);
const { redactSensitiveText } = await import(pathToFileURL(redactModule).href);
const { createOpencode } = await import('@opencode-ai/sdk');
const { createOpencodeClient: createV2Client } = await import('@opencode-ai/sdk/v2/client');

assertSwitchModelProbeAuthorized();

function parseModelRef(value) {
  const slash = value.indexOf('/');
  if (slash <= 0 || slash === value.length - 1) {
    throw new Error(`Invalid model reference "${value}"; expected provider/model-id`);
  }
  return { provider: value.slice(0, slash), providerModelId: value.slice(slash + 1) };
}

function getFreePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : null;
      server.close(error => {
        if (error) reject(error);
        else if (port === null) reject(new Error('Could not allocate a local port'));
        else resolvePort(port);
      });
    });
  });
}

async function chooseModels() {
  const envA = process.env['SWITCH_PROBE_MODEL_A'];
  const envB = process.env['SWITCH_PROBE_MODEL_B'];
  if (envA || envB) {
    if (!envA || !envB) {
      throw new Error('Set both SWITCH_PROBE_MODEL_A and SWITCH_PROBE_MODEL_B, or neither');
    }
    return { modelA: parseModelRef(envA), modelB: parseModelRef(envB) };
  }

  const registry = new ModelRegistry();
  const all = await registry.discoverAll();
  const chosen = [];
  const seen = new Set();
  for (const model of all) {
    if (model.freeStatus?.status !== 'ELIGIBLE') continue;
    if (!model.provider || !model.providerModelId) continue;
    const key = `${model.provider}/${model.providerModelId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    chosen.push({ provider: model.provider, providerModelId: model.providerModelId });
    if (chosen.length === 2) break;
  }
  if (chosen.length < 2) {
    throw new Error(`Need two metadata-verified free models for the probe, found ${chosen.length}`);
  }
  return { modelA: chosen[0], modelB: chosen[1] };
}

const workspace = mkdtempSync(join(tmpdir(), 'autopilot-switch-probe-'));
const originalCwd = process.cwd();
let server = null;
let evidence = null;
let exitCode = 1;

try {
  const models = await chooseModels();
  const port = await getFreePort();
  process.chdir(workspace);
  const opencode = await createOpencode({
    hostname: '127.0.0.1',
    port,
    timeout: 30_000
  });
  server = opencode.server;

  // The root SDK client is the v1 shape (same as the plugin input type) and has
  // no switchModel; the v2 client exposes `client.v2.session.switchModel`.
  const v2Client = createV2Client({ baseUrl: opencode.server.url, directory: workspace });

  evidence = await runSwitchModelProbe({
    client: opencode.client,
    switchClient: v2Client,
    modelA: models.modelA,
    modelB: models.modelB,
    number: String(randomInt(1000, 10000))
  });
  exitCode = evidence.verified ? 0 : 2;
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  evidence = { verified: false, error: redactSensitiveText(message).slice(0, 300) };
} finally {
  try {
    server?.close();
  } catch {
    // Cleanup already failed; the session delete result is recorded separately.
  }
  try {
    process.chdir(originalCwd);
  } catch {
    // Best-effort restore before removing the temp workspace.
  }
  let workspaceRemoved = false;
  try {
    rmSync(workspace, { recursive: true, force: true });
    workspaceRemoved = true;
  } catch {
    // Leave temp workspace for manual inspection if it cannot be removed.
  }
  console.log(JSON.stringify({ ...evidence, workspaceRemoved }, null, 2));
}
process.exitCode = exitCode;
