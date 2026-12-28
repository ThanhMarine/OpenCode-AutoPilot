import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AutoPilotPlugin } from '../src/plugin/index.js';
import {
  normalizeSessionModel,
  PluginFallbackOrchestrator
} from '../src/plugin/orchestrator.js';
import type { OrchestratorConfig } from '../src/plugin/orchestrator.js';
import type {
  PluginClientLike,
  PluginSessionMessage
} from '../src/plugin/types.js';
import { SessionRecovery } from '../src/fallback/recovery.js';
import { SdkSessionForker } from '../src/fallback/forker.js';
import { AvailabilityMonitor } from '../src/availability/monitor.js';
import { FallbackPolicy } from '../src/fallback/policy.js';
import { CheckpointStore } from '../src/state/checkpoint-store.js';
import { RuntimeStateStore } from '../src/state/runtime-state.js';
import type { NormalizedModel } from '../src/discovery/types.js';

let tempDir: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'autopilot-plugin-state-'));
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

function freeModel(id: string): NormalizedModel {
  const provider = id.split('/')[0]!;
  return {
    id,
    provider,
    providerModelId: id.slice(provider.length + 1),
    displayName: id,
    pricing: 'free',
    freeStatus: {
      modelId: id,
      provider,
      status: 'ELIGIBLE',
      evidence: 'metadata fixture',
      verifiedAt: new Date().toISOString(),
      method: 'api-verification'
    },
    discoveredAt: new Date().toISOString(),
    rawEvidence: {}
  };
}

function messagesWith(options: {
  assistantModel?: { providerID: string; modelID: string };
  parts?: PluginSessionMessage['parts'];
} = {}): PluginSessionMessage[] {
  const model = options.assistantModel ?? {
    providerID: 'openrouter',
    modelID: 'alpha:free'
  };
  return [
    { info: { role: 'user' }, parts: [{ type: 'text', text: 'Implement feature X' }] },
    {
      info: {
        role: 'assistant',
        model,
        providerID: model.providerID,
        modelID: model.modelID
      },
      parts: options.parts ?? [{ type: 'text', text: 'working' }]
    }
  ];
}

function rateLimitedEvent(sessionID = 'ses_src') {
  return {
    type: 'session.error',
    properties: {
      sessionID,
      error: {
        name: 'APIError',
        data: { statusCode: 429, message: 'Too many requests', isRetryable: true }
      }
    }
  };
}

interface Harness {
  orchestrator: PluginFallbackOrchestrator;
  client: PluginClientLike;
  fork: ReturnType<typeof vi.fn>;
  prompt: ReturnType<typeof vi.fn>;
  monitor: AvailabilityMonitor;
  store: CheckpointStore;
  runtimeState: RuntimeStateStore;
}

function makeHarness(options: {
  messages?: PluginSessionMessage[];
  candidates?: NormalizedModel[];
  config?: Partial<OrchestratorConfig>;
  forkResult?: { data?: { id?: string }; error?: unknown };
  runtimeState?: RuntimeStateStore;
} = {}): Harness {
  const fork = vi.fn().mockResolvedValue(options.forkResult ?? { data: { id: 'ses_forked' } });
  const messages = vi.fn().mockResolvedValue({ data: options.messages ?? messagesWith() });
  const prompt = vi.fn().mockResolvedValue({ data: {} });
  const client: PluginClientLike = {
    session: { fork, messages, prompt },
    tui: { showToast: vi.fn().mockResolvedValue({}) },
    app: { log: vi.fn().mockResolvedValue({}) }
  };

  const store = new CheckpointStore({ filePath: join(tempDir, 'checkpoints.json') });
  const monitor = new AvailabilityMonitor({ maxRetries: 3 });
  const policy = new FallbackPolicy({ maxFallbackAttempts: 3, cooldownMs: 60_000 });
  const recovery = new SessionRecovery({}, new SdkSessionForker(client));
  const runtimeState =
    options.runtimeState ??
    new RuntimeStateStore({ filePath: join(tempDir, 'runtime-state.json') });

  const orchestrator = new PluginFallbackOrchestrator({
    client,
    directory: tempDir,
    discoverCandidates: vi.fn().mockResolvedValue(options.candidates ?? [freeModel('opencode/alt-free')]),
    store,
    monitor,
    policy,
    recovery,
    notify: vi.fn().mockResolvedValue(undefined),
    log: vi.fn().mockResolvedValue(undefined),
    runtimeState,
    config: options.config
  });

  return { orchestrator, client, fork, prompt, monitor, store, runtimeState };
}

describe('normalizeSessionModel — metadata trust', () => {
  it('does not mark a suffix-only free model as eligible', () => {
    const model = normalizeSessionModel({
      providerID: 'openrouter',
      modelID: 'alpha/model:free'
    });

    expect(model.pricing).toBe('unknown');
    expect(model.freeStatus.status).toBe('INELIGIBLE_UNKNOWN');
    expect(model.freeStatus.evidence).toContain('not verified');
  });
});

describe('plugin runtime state persistence', () => {
  it('persists active session/model, task goal, attempts and statuses', async () => {
    const harness = makeHarness();

    harness.orchestrator.rememberModel('ses_src', {
      providerID: 'openrouter',
      modelID: 'alpha:free'
    });
    harness.orchestrator.recordRequest('ses_src', 'Implement feature X', 'msg_1');
    const outcome = await harness.orchestrator.handleSessionError(rateLimitedEvent());

    expect(outcome.action).toBe('FALLBACK');
    const state = harness.runtimeState.getState();
    expect(state.activeModelId).toBe('opencode/alt-free');
    expect(state.activeSessionId).toBe('ses_forked');
    expect(state.taskGoal).toBe('Implement feature X');
    expect(state.fallbackAttempts).toBe(1);
    expect(state.statuses.some(status => status.modelId === 'openrouter/alpha:free')).toBe(true);
    expect(state.autoContinuedSessions).toEqual([]);
  });

  it('restores known model, attempts and availability statuses after restart', async () => {
    const first = makeHarness();
    const paused = await first.orchestrator.handleSessionError(rateLimitedEvent());
    expect(paused.action).toBe('FALLBACK');

    const reloaded = new RuntimeStateStore({ filePath: first.runtimeState.filePath });
    expect(reloaded.load().ok).toBe(true);

    const second = makeHarness({
      runtimeState: reloaded,
      candidates: [freeModel('opencode/alt-free'), freeModel('opencode/alt-two-free')],
      messages: [{ info: { role: 'user' }, parts: [{ type: 'text', text: 'continue' }] }]
    });

    // Statuses were re-seeded into the fresh monitor.
    expect(second.monitor.getStatus('openrouter/alpha:free', 'openrouter')?.state).toBe(
      'RATE_LIMITED'
    );

    // Known model and attempts for the active forked session were restored.
    const outcome = await second.orchestrator.handleSessionError(
      rateLimitedEvent('ses_forked')
    );

    expect(outcome.action).toBe('FALLBACK');
    const saved = second.store.load();
    expect(saved.ok).toBe(true);
    expect(saved.data?.checkpoints[0]?.fallbackAttempt).toBe(1);
  });

  it('does not send a duplicate auto-continue after restart', async () => {
    const first = makeHarness({ config: { autoContinue: true } });
    const firstOutcome = await first.orchestrator.handleSessionError(rateLimitedEvent());
    expect(firstOutcome.continued).toBe(true);
    expect(first.prompt).toHaveBeenCalledTimes(1);
    expect(first.runtimeState.getState().autoContinuedSessions).toContain('ses_forked');

    const reloaded = new RuntimeStateStore({ filePath: first.runtimeState.filePath });
    expect(reloaded.load().ok).toBe(true);

    const second = makeHarness({
      runtimeState: reloaded,
      config: { autoContinue: true },
      forkResult: { data: { id: 'ses_forked' } }
    });
    const secondOutcome = await second.orchestrator.handleSessionError(
      rateLimitedEvent('ses_src_2')
    );

    expect(secondOutcome.action).toBe('FALLBACK');
    expect(secondOutcome.continued).toBe(false);
    expect(second.prompt).not.toHaveBeenCalled();
  });
});

describe('checkpoint context extraction', () => {
  it('carries message-derived work, changed files and explicit test status only', async () => {
    const harness = makeHarness({
      messages: messagesWith({
        parts: [
          { type: 'text', text: 'Updated parser and added regression test.' },
          {
            type: 'tool',
            tool: 'read',
            state: { input: { filePath: 'README.md' } }
          },
          {
            type: 'tool',
            tool: 'edit',
            state: { input: { filePath: 'src/parser.ts' } }
          },
          {
            type: 'tool',
            tool: 'bash',
            state: { metadata: { testStatus: 'passing' } }
          }
        ]
      })
    });

    await harness.orchestrator.handleSessionError(rateLimitedEvent());

    const saved = harness.store.load();
    expect(saved.ok).toBe(true);
    const checkpoint = saved.data?.checkpoints[0];
    expect(checkpoint?.completedWork).toContain('Updated parser and added regression test.');
    expect(checkpoint?.changedFiles).toEqual(['src/parser.ts']);
    expect(checkpoint?.testStatus).toBe('passing');
  });
});

describe('plugin runtime state load failure', () => {
  it('warns and continues with fresh state when runtime-state.json is corrupt', async () => {
    const dir = join(tempDir, '.opencode-autopilot');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'runtime-state.json'), '{broken', 'utf8');

    const appLog = vi.fn().mockResolvedValue({});
    const client: PluginClientLike = {
      session: {
        fork: vi.fn(),
        messages: vi.fn(),
        prompt: vi.fn()
      },
      tui: { showToast: vi.fn().mockResolvedValue({}) },
      app: { log: appLog }
    };

    const hooks = await AutoPilotPlugin({
      client,
      directory: tempDir
    }, { trackGoals: false });

    expect(typeof hooks.event).toBe('function');
    expect(appLog).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({
          level: 'warn',
          message: 'Runtime state load failed; starting with fresh state'
        })
      })
    );
  });
});
