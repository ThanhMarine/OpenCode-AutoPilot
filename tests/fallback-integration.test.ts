/**
 * Integration tests for Build_checklist §4.3 — Fallback integration scenarios.
 *
 * These tests wire the real components together (FreePolicy + FallbackPolicy +
 * FallbackEngine + AvailabilityMonitor + SessionRecovery + CheckpointStore)
 * and simulate provider failure sequences. No real provider calls are made.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FallbackPolicy } from '../src/fallback/policy.js';
import { FallbackEngine } from '../src/fallback/engine.js';
import type { FallbackContext } from '../src/fallback/engine.js';
import { SessionRecovery } from '../src/fallback/recovery.js';
import { AvailabilityMonitor } from '../src/availability/monitor.js';
import { AvailabilityVerifier } from '../src/availability/verifier.js';
import { CheckpointStore } from '../src/state/checkpoint-store.js';
import type { NormalizedModel, FreeVerificationResult } from '../src/discovery/types.js';

let tempDir: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'autopilot-integration-'));
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

function freeModel(id: string, overrides: Partial<NormalizedModel> = {}): NormalizedModel {
  const provider = id.split('/')[0]!;
  const freeStatus: FreeVerificationResult = {
    modelId: id,
    provider,
    status: 'ELIGIBLE',
    evidence: 'explicit :free variant',
    verifiedAt: new Date().toISOString(),
    method: 'catalog-suffix'
  };
  return {
    id,
    provider,
    providerModelId: id.split('/')[1] ?? id,
    displayName: id,
    pricing: 'free',
    freeStatus,
    discoveredAt: new Date().toISOString(),
    rawEvidence: {},
    ...overrides
  };
}

function paidModel(id: string): NormalizedModel {
  const provider = id.split('/')[0]!;
  return freeModel(id, {
    pricing: 'paid',
    freeStatus: {
      modelId: id,
      provider,
      status: 'INELIGIBLE_PAID',
      evidence: 'explicit paid pricing',
      verifiedAt: new Date().toISOString(),
      method: 'api-verification'
    }
  });
}

function unknownPricingModel(id: string): NormalizedModel {
  const provider = id.split('/')[0]!;
  return freeModel(id, {
    pricing: 'unknown',
    freeStatus: {
      modelId: id,
      provider,
      status: 'INELIGIBLE_UNKNOWN',
      evidence: 'pricing not verifiable',
      verifiedAt: new Date().toISOString(),
      method: 'manual'
    }
  });
}

interface Harness {
  engine: FallbackEngine;
  monitor: AvailabilityMonitor;
  recovery: SessionRecovery;
  store: CheckpointStore;
}

function createHarness(candidates: NormalizedModel[], primary: NormalizedModel): Harness {
  const monitor = new AvailabilityMonitor({ maxRetries: 3 });
  const policy = new FallbackPolicy({ maxRetriesBeforeCooldown: 3, maxFallbackAttempts: 3, cooldownMs: 60000 });
  const verifier = new AvailabilityVerifier(monitor, { requireExplicitAuth: false });
  const recovery = new SessionRecovery();
  const store = new CheckpointStore({ filePath: join(tempDir, 'checkpoints.json') });
  const engine = new FallbackEngine(policy, monitor, verifier, recovery);
  engine.setCandidates(candidates);
  engine.initialize(createContext(primary));
  return { engine, monitor, recovery, store };
}

function createContext(primary: NormalizedModel, overrides: Partial<FallbackContext> = {}): FallbackContext {
  return {
    taskGoal: 'Implement feature X with tests',
    constraints: { freeOnly: true, noPaidModels: true },
    currentPlan: ['analyze', 'implement', 'test'],
    completedWork: ['analyze'],
    pendingWork: ['implement', 'test'],
    changedFiles: ['src/feature.ts'],
    testStatus: 'unknown',
    originalModel: primary,
    originalSessionId: 'session-primary',
    fallbackAttempts: 0,
    ...overrides
  };
}

/**
 * Simulates the OpenCode runtime loop: a request fails, AutoPilot decides,
 * and (on fallback) the session is re-issued against the selected model.
 */
async function simulateRequestLoop(
  harness: Harness,
  failuresPerModel: Map<string, 'RATE_LIMITED' | 'QUOTA_EXHAUSTED' | 'AUTH_ERROR' | 'PROVIDER_UNAVAILABLE' | 'UNKNOWN' | null>,
  maxIterations = 10
): Promise<{ finalModel: NormalizedModel | null; actions: string[]; paused: boolean }> {
  const actions: string[] = [];
  const retryCounts = new Map<string, number>();
  let paused = false;

  for (let i = 0; i < maxIterations; i++) {
    const model = harness.engine.getCurrentModel();
    if (!model) break;

    const failure = failuresPerModel.get(model.id) ?? null;
    if (failure === null) {
      // Primary (or fallback target) succeeds — no fallback occurs.
      actions.push(`SUCCESS:${model.id}`);
      break;
    }

    const retryCount = retryCounts.get(model.id) ?? 0;
    const result = await harness.engine.handleFailure(failure, retryCount);
    actions.push(`${failure}:${result.action}`);

    if (result.action === 'RETRY') {
      retryCounts.set(model.id, retryCount + 1);
      continue;
    }
    if (result.action === 'COOLDOWN') {
      // Caller must wait for the cooldown window — terminal for this run.
      break;
    }
    if (result.action === 'PAUSE') {
      paused = true;
      if (result.checkpoint) harness.store.save(result.checkpoint);
      break;
    }
    if (result.action === 'FALLBACK' && result.checkpoint) {
      harness.store.save(result.checkpoint);
    }
  }

  return { finalModel: harness.engine.getCurrentModel(), actions, paused };
}

// ---------------------------------------------------------------------------
// §4.3 scenario 1: Primary model succeeds — no fallback occurs
// ---------------------------------------------------------------------------
describe('§4.3 #1: primary model succeeds', () => {
  it('does not fall back when the primary model serves the request', async () => {
    const primary = freeModel('openrouter/alpha-free');
    const alt = freeModel('openrouter/beta-free');
    const harness = createHarness([primary, alt], primary);

    const { finalModel, actions, paused } = await simulateRequestLoop(
      harness,
      new Map([[primary.id, null]])
    );

    expect(actions).toEqual(['SUCCESS:openrouter/alpha-free']);
    expect(finalModel?.id).toBe(primary.id);
    expect(paused).toBe(false);
    expect(harness.recovery.getCheckpoints()).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// §4.3 scenario 2: Primary rate-limited — fallback only according to policy
// ---------------------------------------------------------------------------
describe('§4.3 #2: primary model rate-limited', () => {
  it('retries first, then falls back only after max retries', async () => {
    const primary = freeModel('openrouter/alpha-free');
    const alt = freeModel('openrouter/beta-free');
    const harness = createHarness([primary, alt], primary);

    const { actions, finalModel } = await simulateRequestLoop(
      harness,
      new Map([[primary.id, 'RATE_LIMITED']])
    );

    // Policy: RETRY x3 (with backoff), then FALLBACK — never an instant switch.
    expect(actions).toEqual([
      'RATE_LIMITED:RETRY',
      'RATE_LIMITED:RETRY',
      'RATE_LIMITED:RETRY',
      'RATE_LIMITED:FALLBACK',
      'SUCCESS:openrouter/beta-free'
    ]);
    expect(finalModel?.id).toBe('openrouter/beta-free');
  });

  it('records retry-after delays for the caller', async () => {
    const primary = freeModel('openrouter/alpha-free');
    const harness = createHarness([primary, freeModel('openrouter/beta-free')], primary);

    const result = await harness.engine.handleFailure('RATE_LIMITED', 0);

    expect(result.action).toBe('RETRY');
    expect(result.retryAfterMs).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// §4.3 scenario 3: Quota exhausted — fallback uses another verified free model
// ---------------------------------------------------------------------------
describe('§4.3 #3: primary quota exhausted', () => {
  it('falls back to another verified free model', async () => {
    const primary = freeModel('openrouter/alpha-free');
    const alt = freeModel('opencode/gamma-free');
    const harness = createHarness([primary, alt], primary);

    const { finalModel, actions } = await simulateRequestLoop(
      harness,
      new Map([[primary.id, 'QUOTA_EXHAUSTED']])
    );

    expect(actions).toEqual(['QUOTA_EXHAUSTED:FALLBACK', 'SUCCESS:opencode/gamma-free']);
    expect(finalModel?.id).toBe('opencode/gamma-free');
  });

  it('excludes previously quota-exhausted models from later fallbacks', async () => {
    const primary = freeModel('openrouter/alpha-free');
    const exhausted = freeModel('opencode/gamma-free');
    const healthy = freeModel('openrouter/beta-free');
    const harness = createHarness([primary, exhausted, healthy], primary);

    // Mark gamma as quota exhausted via the monitor (as the engine would).
    harness.monitor.recordFailure(exhausted.id, exhausted.provider, 'QUOTA_EXHAUSTED', 'quota');

    const { finalModel } = await simulateRequestLoop(
      harness,
      new Map([
        [primary.id, 'QUOTA_EXHAUSTED'],
        [exhausted.id, 'QUOTA_EXHAUSTED']
      ])
    );

    // gamma was skipped because the monitor knows it is exhausted.
    expect(finalModel?.id).toBe('openrouter/beta-free');
  });
});

// ---------------------------------------------------------------------------
// §4.3 scenario 4: All free candidates unavailable — task pauses safely
// ---------------------------------------------------------------------------
describe('§4.3 #4: all free candidates unavailable', () => {
  it('pauses with a checkpoint when no eligible model remains', async () => {
    const primary = freeModel('openrouter/alpha-free');
    const harness = createHarness([primary], primary);

    const { paused, actions } = await simulateRequestLoop(
      harness,
      new Map([[primary.id, 'QUOTA_EXHAUSTED']])
    );

    expect(paused).toBe(true);
    expect(actions).toEqual(['QUOTA_EXHAUSTED:PAUSE']);

    // A checkpoint was produced and persisted for user recovery.
    const persisted = harness.store.load();
    expect(persisted.ok).toBe(true);
    expect(persisted.data?.checkpoints).toHaveLength(1);
    expect(persisted.data?.checkpoints[0]?.taskGoal).toBe('Implement feature X with tests');
    expect(persisted.data?.checkpoints[0]?.testStatus).toBe('unknown');
  });

  it('pauses after max fallback attempts are exhausted', async () => {
    const primary = freeModel('openrouter/alpha-free');
    const alt = freeModel('openrouter/beta-free');
    const harness = createHarness([primary, alt], primary);

    // maxFallbackAttempts=3 but we only have 1 alternative: after it also
    // fails quota, no candidates remain -> PAUSE.
    const { paused } = await simulateRequestLoop(
      harness,
      new Map([
        [primary.id, 'QUOTA_EXHAUSTED'],
        [alt.id, 'QUOTA_EXHAUSTED']
      ])
    );

    expect(paused).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// §4.3 scenario 5: Paid model present in catalog — fallback still refuses it
// ---------------------------------------------------------------------------
describe('§4.3 #5: paid model never selected', () => {
  it('refuses paid models even when they are the only alternative', async () => {
    const primary = freeModel('openrouter/alpha-free');
    const paid = paidModel('openrouter/paid-premium');
    const harness = createHarness([primary, paid], primary);

    const { paused, finalModel } = await simulateRequestLoop(
      harness,
      new Map([[primary.id, 'QUOTA_EXHAUSTED']])
    );

    expect(paused).toBe(true);
    expect(finalModel?.id).toBe(primary.id);
  });

  it('refuses unknown-pricing models', async () => {
    const primary = freeModel('openrouter/alpha-free');
    const unknown = unknownPricingModel('openrouter/mystery-model');
    const harness = createHarness([primary, unknown], primary);

    const { paused } = await simulateRequestLoop(
      harness,
      new Map([[primary.id, 'QUOTA_EXHAUSTED']])
    );

    expect(paused).toBe(true);
  });

  it('prefers a free model when both free and paid alternatives exist', async () => {
    const primary = freeModel('openrouter/alpha-free');
    const paid = paidModel('openrouter/paid-premium');
    const free = freeModel('opencode/gamma-free');
    const harness = createHarness([primary, paid, free], primary);

    const { finalModel } = await simulateRequestLoop(
      harness,
      new Map([[primary.id, 'QUOTA_EXHAUSTED']])
    );

    expect(finalModel?.id).toBe('opencode/gamma-free');
  });
});

// ---------------------------------------------------------------------------
// §4.3 scenario 6: Unknown provider error — bounded safe behavior
// ---------------------------------------------------------------------------
describe('§4.3 #6: unknown provider error', () => {
  it('bounds retries and does not loop uncontrollably', async () => {
    const primary = freeModel('openrouter/alpha-free');
    const harness = createHarness([primary, freeModel('openrouter/beta-free')], primary);

    const { actions, paused } = await simulateRequestLoop(
      harness,
      new Map([[primary.id, 'UNKNOWN']]),
      50 // generous cap; bounded behavior must not need it
    );

    // Bounded: 3 retries, then either a terminal decision or a successful
    // switch to the free alternative (which is the desired recovery path).
    expect(actions.length).toBeLessThanOrEqual(6);
    const terminal = actions[actions.length - 1]!;
    expect(terminal.startsWith('SUCCESS:') || /:(COOLDOWN|FALLBACK|PAUSE)$/.test(terminal)).toBe(true);
    // Never infinite: the loop terminated on its own with a bounded retry count.
    expect(actions.filter(a => a.endsWith(':RETRY')).length).toBeLessThanOrEqual(6);
  });

  it('eventually pauses or falls back for persistent UNKNOWN errors', async () => {
    const primary = freeModel('openrouter/alpha-free');
    const alt = freeModel('openrouter/beta-free');
    const harness = createHarness([primary, alt], primary);

    const { actions } = await simulateRequestLoop(
      harness,
      new Map([
        [primary.id, 'UNKNOWN'],
        [alt.id, 'UNKNOWN']
      ])
    );

    // Both models exhausted their bounded retries; terminal decision reached.
    expect(actions.filter(a => a.endsWith(':RETRY')).length).toBeLessThanOrEqual(6);
    expect(actions[actions.length - 1]).not.toMatch(/:RETRY$/);
  });
});

// ---------------------------------------------------------------------------
// §4.3 scenario 7: Context preserved across model change
// ---------------------------------------------------------------------------
describe('§4.3 #7: context preserved across model change', () => {
  it('checkpoint retains goal, constraints, plan, work state, files and test status', async () => {
    const primary = freeModel('openrouter/alpha-free');
    const harness = createHarness([primary, freeModel('opencode/gamma-free')], primary);

    const result = await harness.engine.handleFailure('QUOTA_EXHAUSTED', 0);

    expect(result.action).toBe('FALLBACK');
    const cp = result.checkpoint!;
    expect(cp.taskGoal).toBe('Implement feature X with tests');
    expect(cp.constraints).toEqual({ freeOnly: true, noPaidModels: true });
    expect(cp.currentPlan).toEqual(['analyze', 'implement', 'test']);
    expect(cp.completedWork).toEqual(['analyze']);
    expect(cp.pendingWork).toEqual(['implement', 'test']);
    expect(cp.changedFiles).toEqual(['src/feature.ts']);
    expect(cp.testStatus).toBe('unknown');
    expect(cp.modelId).toBe(primary.id);
    expect(cp.sessionId).toBe('session-primary');
  });

  it('new session is issued and context continues on the fallback model', async () => {
    const primary = freeModel('openrouter/alpha-free');
    const alt = freeModel('opencode/gamma-free');
    const harness = createHarness([primary, alt], primary);

    const result = await harness.engine.handleFailure('QUOTA_EXHAUSTED', 0);

    expect(result.newModel?.id).toBe('opencode/gamma-free');
    expect(result.newSessionId).toBeDefined();
    expect(result.newSessionId).not.toBe('session-primary');
    expect(harness.engine.getCurrentSessionId()).toBe(result.newSessionId);
    // Task context carried over unchanged.
    expect(harness.engine.getContext()?.taskGoal).toBe('Implement feature X with tests');
    expect(harness.engine.getContext()?.fallbackAttempts).toBe(1);
  });

  it('checkpoint survives a reload (restart) from disk', async () => {
    const primary = freeModel('openrouter/alpha-free');
    const harness = createHarness([primary, freeModel('opencode/gamma-free')], primary);

    const result = await harness.engine.handleFailure('QUOTA_EXHAUSTED', 0);
    harness.store.save(result.checkpoint!);

    const reloaded = new CheckpointStore({ filePath: join(tempDir, 'checkpoints.json') });
    const loaded = reloaded.load();

    expect(loaded.ok).toBe(true);
    expect(loaded.data?.checkpoints[0]?.taskGoal).toBe('Implement feature X with tests');
  });
});

// ---------------------------------------------------------------------------
// §4.3 scenario 8: No tool action unintentionally repeated
// ---------------------------------------------------------------------------
describe('§4.3 #8: no duplicate operations after recovery', () => {
  it('tracks completed work once — resumed context does not re-list it as pending', async () => {
    const primary = freeModel('openrouter/alpha-free');
    const harness = createHarness([primary, freeModel('opencode/gamma-free')], primary);

    const result = await harness.engine.handleFailure('QUOTA_EXHAUSTED', 0);
    const cp = result.checkpoint!;

    // Completed work stays completed; pending work is not duplicated.
    expect(cp.completedWork).toEqual(['analyze']);
    expect(cp.pendingWork).toEqual(['implement', 'test']);
    const overlap = cp.completedWork.filter(w => cp.pendingWork.includes(w));
    expect(overlap).toEqual([]);
  });

  it('repeated failures on the same session never exceed the fallback cap', async () => {
    const primary = freeModel('openrouter/alpha-free');
    const harness = createHarness([primary, freeModel('opencode/gamma-free')], primary);

    await harness.engine.handleFailure('QUOTA_EXHAUSTED', 0);
    // Second hard failure: only 1 alternative existed; now zero remain.
    const second = await harness.engine.handleFailure('QUOTA_EXHAUSTED', 0);

    expect(second.action).toBe('PAUSE');
    // The bounded cap was not exceeded (attempts stayed <= max).
    expect(harness.engine.getContext()!.fallbackAttempts).toBeLessThanOrEqual(3);
  });

  it('each fallback produces exactly one checkpoint (no duplicate checkpoints)', async () => {
    const primary = freeModel('openrouter/alpha-free');
    const harness = createHarness(
      [primary, freeModel('opencode/gamma-free'), freeModel('openrouter/beta-free')],
      primary
    );

    await harness.engine.handleFailure('QUOTA_EXHAUSTED', 0);
    await harness.engine.handleFailure('QUOTA_EXHAUSTED', 0);

    const checkpoints = harness.recovery.getCheckpoints();
    expect(checkpoints).toHaveLength(2);
    expect(new Set(checkpoints.map(c => c.sessionId)).size).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// §4.3 scenario 9: Logs and persisted state contain no credentials
// ---------------------------------------------------------------------------
describe('§4.3 #9: no credentials in logs or state', () => {
  it('persisted checkpoints contain no credential values', async () => {
    const primary = freeModel('openrouter/alpha-free');
    const harness = createHarness([primary, freeModel('opencode/gamma-free')], primary);

    // Malicious/leaky context data must be scrubbed at rest.
    const ctx = harness.engine.getContext()!;
    ctx.constraints = { ...ctx.constraints, apiKey: 'sk-super-secret', Authorization: 'Bearer leak' };

    const result = await harness.engine.handleFailure('QUOTA_EXHAUSTED', 0);
    harness.store.save(result.checkpoint!);

    const raw = readFileSync(join(tempDir, 'checkpoints.json'), 'utf8');
    expect(raw).not.toContain('sk-super-secret');
    expect(raw).not.toContain('Bearer leak');
    expect(raw).toContain('[REDACTED]');
  });

  it('console output during the fallback loop contains no credential values', async () => {
    const logs: string[] = [];
    const origLog = console.log;
    const origWarn = console.warn;
    console.log = (...args: unknown[]) => { logs.push(args.map(String).join(' ')); };
    console.warn = (...args: unknown[]) => { logs.push(args.map(String).join(' ')); };

    try {
      const primary = freeModel('openrouter/alpha-free');
      const harness = createHarness([primary, freeModel('opencode/gamma-free')], primary);
      const ctx = harness.engine.getContext()!;
      ctx.constraints = { ...ctx.constraints, apiKey: 'sk-log-secret' };

      await simulateRequestLoop(
        harness,
        new Map([
          [primary.id, 'QUOTA_EXHAUSTED'],
          ['opencode/gamma-free', 'RATE_LIMITED']
        ])
      );
    } finally {
      console.log = origLog;
      console.warn = origWarn;
    }

    const joined = logs.join('\n');
    expect(joined).not.toContain('sk-log-secret');
  });
});
