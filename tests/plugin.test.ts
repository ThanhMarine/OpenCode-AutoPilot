import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PluginFallbackOrchestrator } from '../src/plugin/orchestrator.js';
import type { OrchestratorConfig } from '../src/plugin/orchestrator.js';
import type { PluginClientLike, PluginSessionMessage } from '../src/plugin/types.js';
import { SessionRecovery } from '../src/fallback/recovery.js';
import { SdkSessionForker } from '../src/fallback/forker.js';
import { AvailabilityMonitor } from '../src/availability/monitor.js';
import { FallbackPolicy } from '../src/fallback/policy.js';
import { CheckpointStore } from '../src/state/checkpoint-store.js';
import { createGoalTracker } from '../src/orchestration/tracker.js';
import type { GoalTracker } from '../src/orchestration/tracker.js';
import type { NormalizedModel } from '../src/discovery/types.js';

let tempDir: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'autopilot-plugin-'));
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

function freeModel(id: string): NormalizedModel {
  const provider = id.split('/')[0]!;
  return {
    id,
    provider,
    providerModelId: id.split('/')[1] ?? id,
    displayName: id,
    pricing: 'free',
    freeStatus: {
      modelId: id,
      provider,
      status: 'ELIGIBLE',
      evidence: 'test free model',
      verifiedAt: new Date().toISOString(),
      method: 'catalog-suffix'
    },
    discoveredAt: new Date().toISOString(),
    rawEvidence: {}
  };
}

function messagesWith(options: {
  assistantModel?: { providerID: string; modelID: string };
  toolParts?: boolean;
} = {}): PluginSessionMessage[] {
  const model = options.assistantModel ?? { providerID: 'openrouter', modelID: 'alpha:free' };
  const assistantParts: PluginSessionMessage['parts'] = [{ type: 'text', text: 'working' }];
  if (options.toolParts) assistantParts.push({ type: 'tool' });

  return [
    { info: { role: 'user' }, parts: [{ type: 'text', text: 'Implement feature X' }] },
    {
      info: { role: 'assistant', model, providerID: model.providerID, modelID: model.modelID },
      parts: assistantParts
    }
  ];
}

function messagesWithTool(tool: string): PluginSessionMessage[] {
  const model = { providerID: 'openrouter', modelID: 'alpha:free' };
  return [
    { info: { role: 'user' }, parts: [{ type: 'text', text: 'clean build' }] },
    {
      info: { role: 'assistant', model, providerID: model.providerID, modelID: model.modelID },
      parts: [
        { type: 'text', text: 'working' },
        {
          type: 'tool',
          tool,
          state: { status: 'completed', input: { path: 'build' } }
        }
      ]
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
  showToast: ReturnType<typeof vi.fn>;
  log: ReturnType<typeof vi.fn>;
  store: CheckpointStore;
  discover: ReturnType<typeof vi.fn>;
  goalTracker?: GoalTracker;
}

function makeHarness(options: {
  messages?: PluginSessionMessage[];
  candidates?: NormalizedModel[];
  config?: Partial<OrchestratorConfig>;
  forkResult?: { data?: { id?: string }; error?: unknown };
  goalTracker?: GoalTracker;
} = {}): Harness {
  const fork = vi.fn().mockResolvedValue(options.forkResult ?? { data: { id: 'ses_forked' } });
  const messages = vi.fn().mockResolvedValue({ data: options.messages ?? messagesWith() });
  const prompt = vi.fn().mockResolvedValue({ data: {} });
  const showToast = vi.fn().mockResolvedValue({});
  const log = vi.fn().mockResolvedValue({});

  const client: PluginClientLike = {
    session: { fork, messages, prompt },
    tui: { showToast },
    app: { log }
  };

  const store = new CheckpointStore({ filePath: join(tempDir, 'checkpoints.json') });
  const monitor = new AvailabilityMonitor({ maxRetries: 3 });
  const policy = new FallbackPolicy({ maxFallbackAttempts: 3, cooldownMs: 60_000 });
  const recovery = new SessionRecovery({}, new SdkSessionForker(client));
  const discover = vi.fn().mockResolvedValue(options.candidates ?? [freeModel('opencode/alt-free')]);

  const orchestrator = new PluginFallbackOrchestrator({
    client,
    directory: tempDir,
    discoverCandidates: discover,
    store,
    monitor,
    policy,
    recovery,
    notify: showToast,
    log,
    ...(options.goalTracker ? { goalTracker: options.goalTracker } : {}),
    config: options.config
  });

  return { orchestrator, client, fork, prompt, messages, showToast, log, store, discover, goalTracker: options.goalTracker };
}

describe('PluginFallbackOrchestrator — fallback path', () => {
  it('forks the failed session onto a free model and persists a checkpoint', async () => {
    const harness = makeHarness();

    const outcome = await harness.orchestrator.handleSessionError(rateLimitedEvent());

    expect(outcome.action).toBe('FALLBACK');
    expect(outcome.newSessionId).toBe('ses_forked');
    expect(outcome.newModelId).toBe('opencode/alt-free');
    expect(outcome.forkMode).toBe('sdk');
    expect(harness.fork).toHaveBeenCalledWith({ path: { id: 'ses_src' } });

    const saved = harness.store.load();
    expect(saved.ok).toBe(true);
    expect(saved.data?.checkpoints[0]?.taskGoal).toBe('Implement feature X');
    expect(saved.data?.checkpoints[0]?.metadata?.['forkMode']).toBe('sdk');
    expect(saved.data?.checkpoints[0]?.metadata?.['forkedSessionId']).toBe('ses_forked');

    expect(harness.showToast).toHaveBeenCalledWith(
      expect.stringContaining('ses_forked'),
      'success',
      'AutoPilot fallback'
    );
  });

  it('does not re-issue the request by default', async () => {
    const harness = makeHarness();

    await harness.orchestrator.handleSessionError(rateLimitedEvent());

    expect(harness.prompt).not.toHaveBeenCalled();
  });

  it('uses the model remembered from chat.params when messages lack it', async () => {
    const harness = makeHarness({ messages: [{ info: { role: 'user' }, parts: [{ type: 'text', text: 'hi' }] }] });
    harness.orchestrator.rememberModel('ses_src', {
      providerID: 'opencode',
      modelID: 'deepseek-v4.1-flash-free'
    });

    const outcome = await harness.orchestrator.handleSessionError(rateLimitedEvent());

    expect(outcome.action).toBe('FALLBACK');
    expect(harness.fork).toHaveBeenCalledTimes(1);
  });
});

describe('PluginFallbackOrchestrator — safety guards', () => {
  it('ignores user-aborted requests', async () => {
    const harness = makeHarness();

    const outcome = await harness.orchestrator.handleSessionError({
      type: 'session.error',
      properties: { sessionID: 'ses_src', error: { name: 'MessageAbortedError', data: { message: 'aborted' } } }
    });

    expect(outcome.action).toBe('IGNORED');
    expect(harness.fork).not.toHaveBeenCalled();
  });

  it('deduplicates repeated errors for the same session', async () => {
    const harness = makeHarness();

    const first = await harness.orchestrator.handleSessionError(rateLimitedEvent());
    const second = await harness.orchestrator.handleSessionError(rateLimitedEvent());

    expect(first.action).toBe('FALLBACK');
    expect(second.action).toBe('IGNORED');
    expect(harness.fork).toHaveBeenCalledTimes(1);
  });

  function quotaExhaustedEvent(sessionID = 'ses_src') {
    return {
      type: 'session.error',
      properties: {
        sessionID,
        error: {
          name: 'APIError',
          data: { statusCode: 402, message: 'Quota exhausted for this model', isRetryable: false }
        }
      }
    };
  }

  function authErrorEvent(sessionID = 'ses_src') {
    return {
      type: 'session.error',
      properties: {
        sessionID,
        error: {
          name: 'ProviderAuthError',
          data: { message: 'Invalid API key', isRetryable: false }
        }
      }
    };
  }

  it('handles mid-flight provider quota exhaustion by falling back to a free model', async () => {
    const harness = makeHarness();

    const outcome = await harness.orchestrator.handleSessionError(quotaExhaustedEvent());

    expect(outcome.action).toBe('FALLBACK');
    expect(outcome.newSessionId).toBe('ses_forked');
    expect(harness.fork).toHaveBeenCalledTimes(1);
  });

  it('handles mid-flight provider auth error by falling back to a free model', async () => {
    const harness = makeHarness();

    const outcome = await harness.orchestrator.handleSessionError(authErrorEvent());

    expect(outcome.action).toBe('FALLBACK');
    expect(outcome.newSessionId).toBe('ses_forked');
    expect(harness.fork).toHaveBeenCalledTimes(1);
  });

  it('pauses with checkpoint when mid-flight error occurs and no replacement is available', async () => {
    const harness = makeHarness({ candidates: [] });

    const outcome = await harness.orchestrator.handleSessionError(quotaExhaustedEvent());

    expect(outcome.action).toBe('PAUSE');
    expect(outcome.reason).toContain('No eligible free models');
    expect(harness.fork).not.toHaveBeenCalled();
    const saved = harness.store.load();
    expect(saved.ok).toBe(true);
    expect(saved.data?.checkpoints).toHaveLength(1);
  });

  it('pauses with a checkpoint when discovery yields no candidates', async () => {
    const harness = makeHarness({ candidates: [] });

    const outcome = await harness.orchestrator.handleSessionError(rateLimitedEvent());

    expect(outcome.action).toBe('COOLDOWN');
    expect(harness.fork).not.toHaveBeenCalled();
    const saved = harness.store.load();
    expect(saved.ok).toBe(true);
    expect(saved.data?.checkpoints).toHaveLength(1);
    expect(harness.showToast).toHaveBeenCalledWith(
      expect.stringContaining('cooling down'),
      'warning',
      'AutoPilot'
    );
  });

  it('pauses safely when the failed model cannot be determined', async () => {
    const harness = makeHarness({
      messages: [{ info: { role: 'user' }, parts: [{ type: 'text', text: 'hi' }] }]
    });

    const outcome = await harness.orchestrator.handleSessionError(rateLimitedEvent());

    expect(outcome.action).toBe('PAUSE');
    expect(harness.fork).not.toHaveBeenCalled();
    expect(harness.showToast).toHaveBeenCalled();
  });

  it('survives a fork failure and reports the error', async () => {
    const harness = makeHarness({ forkResult: { error: { message: 'server down' } } });

    const outcome = await harness.orchestrator.handleSessionError(rateLimitedEvent());

    expect(outcome.action).toBe('PAUSE');
    const saved = harness.store.load();
    expect(saved.ok).toBe(true);
    expect(saved.data?.checkpoints).toHaveLength(1);
  });
});

describe('PluginFallbackOrchestrator — mid-flight provider failure during running tool call', () => {
  function providerUnavailableEvent(sessionID = 'ses_src') {
    return {
      type: 'session.error',
      properties: {
        sessionID,
        error: {
          name: 'APIError',
          data: { statusCode: 503, message: 'Provider unavailable mid-flight', isRetryable: false }
        }
      }
    };
  }

  it('falls back to a free model and persists a checkpoint when a provider error occurs during a running tool call', async () => {
    const harness = makeHarness({
      messages: messagesWithTool('bash'),
      config: { autoContinue: true }
    });

    const outcome = await harness.orchestrator.handleSessionError(providerUnavailableEvent());

    expect(outcome.action).toBe('FALLBACK');
    expect(outcome.newSessionId).toBe('ses_forked');
    expect(outcome.newModelId).toBe('opencode/alt-free');
    expect(outcome.continued).toBe(false);
    expect(harness.fork).toHaveBeenCalledTimes(1);
    expect(harness.prompt).not.toHaveBeenCalled();

    const saved = harness.store.load();
    expect(saved.ok).toBe(true);
    expect(saved.data?.checkpoints).toHaveLength(1);
    expect(saved.data?.checkpoints[0]?.taskGoal).toBe('clean build');
    expect(saved.data?.checkpoints[0]?.metadata?.['forkMode']).toBe('sdk');
    expect(saved.data?.checkpoints[0]?.metadata?.['forkedSessionId']).toBe('ses_forked');
  });
});

describe('PluginFallbackOrchestrator — opt-in auto-continue', () => {
  it('continues in the forked session when enabled and no tools ran', async () => {
    const harness = makeHarness({ config: { autoContinue: true } });

    const outcome = await harness.orchestrator.handleSessionError(rateLimitedEvent());

    expect(outcome.action).toBe('FALLBACK');
    expect(outcome.continued).toBe(true);
    expect(harness.prompt).toHaveBeenCalledWith(
      expect.objectContaining({
        path: { id: 'ses_forked' },
        body: expect.objectContaining({
          model: { providerID: 'opencode', modelID: 'alt-free' }
        })
      })
    );
  });

  it('refuses auto-continue when the failed turn already executed tools', async () => {
    const harness = makeHarness({
      messages: messagesWith({ toolParts: true }),
      config: { autoContinue: true }
    });

    const outcome = await harness.orchestrator.handleSessionError(rateLimitedEvent());

    expect(outcome.action).toBe('FALLBACK');
    expect(outcome.continued).toBe(false);
    expect(harness.prompt).not.toHaveBeenCalled();
  });

  it('refuses auto-continue for destructive tools and records a pending confirmation', async () => {
    const goalTracker = createGoalTracker({ directory: tempDir, goalId: 'goal_replay' });
    const harness = makeHarness({
      goalTracker,
      messages: messagesWithTool('delete_file'),
      config: { autoContinue: true }
    });

    const outcome = await harness.orchestrator.handleSessionError(rateLimitedEvent());

    expect(outcome.action).toBe('FALLBACK');
    expect(outcome.continued).toBe(false);
    expect(harness.prompt).not.toHaveBeenCalled();
    const pending = goalTracker.currentGoal.approvals.filter(item => item.status === 'pending');
    expect(pending).toHaveLength(1);
    expect(pending[0]?.kind).toBe('destructive-operation');
    expect(pending[0]?.targetFingerprint).toMatch(/^[a-f0-9]{32}$/);
    expect(harness.showToast).toHaveBeenCalledWith(
      expect.stringContaining('Confirmation required before replaying 1'),
      'warning',
      'AutoPilot approval'
    );
  });

  it('does not duplicate the pending confirmation on repeated failures', async () => {
    const goalTracker = createGoalTracker({ directory: tempDir, goalId: 'goal_replay' });
    const harness = makeHarness({
      goalTracker,
      messages: messagesWithTool('send_email'),
      config: { autoContinue: true, dedupeWindowMs: 0 }
    });

    await harness.orchestrator.handleSessionError(rateLimitedEvent());
    await harness.orchestrator.handleSessionError(rateLimitedEvent());

    const pending = goalTracker.currentGoal.approvals.filter(item => item.status === 'pending');
    expect(pending).toHaveLength(1);
    expect(pending[0]?.kind).toBe('external-side-effect');
    expect(harness.prompt).not.toHaveBeenCalled();
  });

  it('continues after an approval bound to the exact replay plan is granted', async () => {
    const goalTracker = createGoalTracker({ directory: tempDir, goalId: 'goal_replay' });
    const harness = makeHarness({
      goalTracker,
      messages: messagesWithTool('delete_file'),
      config: { autoContinue: true, dedupeWindowMs: 0 }
    });

    const first = await harness.orchestrator.handleSessionError(rateLimitedEvent());
    expect(first.continued).toBe(false);
    const pending = goalTracker.currentGoal.approvals[0];
    expect(pending?.status).toBe('pending');
    goalTracker.decideApproval(pending!.id, 'approved', 'user');

    const second = await harness.orchestrator.handleSessionError(rateLimitedEvent());

    expect(second.action).toBe('FALLBACK');
    expect(second.continued).toBe(true);
    expect(harness.prompt).toHaveBeenCalledTimes(1);
  });

  it('does not unblock auto-continue with an approval for a different plan', async () => {
    const goalTracker = createGoalTracker({ directory: tempDir, goalId: 'goal_replay' });
    const wrong = goalTracker.requestApproval({
      kind: 'destructive-operation',
      summary: 'Some other destructive plan',
      targetFingerprint: 'different-plan'
    });
    goalTracker.decideApproval(wrong.id, 'approved', 'user');
    const harness = makeHarness({
      goalTracker,
      messages: messagesWithTool('delete_file'),
      config: { autoContinue: true, dedupeWindowMs: 0 }
    });

    const outcome = await harness.orchestrator.handleSessionError(rateLimitedEvent());

    expect(outcome.continued).toBe(false);
    expect(harness.prompt).not.toHaveBeenCalled();
    expect(
      goalTracker.currentGoal.approvals.some(
        item => item.status === 'pending' && item.targetFingerprint !== 'different-plan'
      )
    ).toBe(true);
  });

  it('records no approval for a read-only tool turn (conservative tool-parts guard still applies)', async () => {
    const goalTracker = createGoalTracker({ directory: tempDir, goalId: 'goal_replay' });
    const harness = makeHarness({
      goalTracker,
      messages: messagesWithTool('read'),
      config: { autoContinue: true }
    });

    const outcome = await harness.orchestrator.handleSessionError(rateLimitedEvent());

    expect(outcome.continued).toBe(false);
    expect(harness.prompt).not.toHaveBeenCalled();
    expect(goalTracker.currentGoal.approvals).toHaveLength(0);
  });
});

describe('PluginFallbackOrchestrator — goal tracking', () => {
  it('records a fallback against the tracked goal', async () => {
    const goalTracker = createGoalTracker({ directory: tempDir, goalId: 'goal_test' });
    const harness = makeHarness({ goalTracker });

    const outcome = await harness.orchestrator.handleSessionError(rateLimitedEvent());

    expect(outcome.action).toBe('FALLBACK');
    const task = goalTracker.currentGoal.tasks[0];
    expect(task?.links.sessionId).toBe('ses_src');
    expect(task?.links.forkedSessionId).toBe('ses_forked');
    expect(task?.links.forkedModelId).toBe('opencode/alt-free');
  });

  it('marks the tracked task blocked when no free alternative remains', async () => {
    const goalTracker = createGoalTracker({ directory: tempDir, goalId: 'goal_test' });
    const harness = makeHarness({ goalTracker, candidates: [] });
    harness.orchestrator.recordTurn('ses_src', 'do the work', 'partial result');

    const outcome = await harness.orchestrator.handleSessionError(rateLimitedEvent());

    expect(outcome.action).toBe('COOLDOWN');
    const task = goalTracker.currentGoal.tasks[0];
    expect(task?.state).toBe('blocked');
    expect(task?.blockedReason).toContain('cooling down');
  });

  it('does not touch goal state when goal tracking is not configured', async () => {
    const harness = makeHarness();

    const outcome = await harness.orchestrator.handleSessionError(rateLimitedEvent());

    expect(outcome.action).toBe('FALLBACK');
    expect(harness.goalTracker).toBeUndefined();
  });

  it('completes a turn and exposes the progress summary', () => {
    const goalTracker = createGoalTracker({ directory: tempDir, goalId: 'goal_test' });
    const harness = makeHarness({ goalTracker });

    harness.orchestrator.recordRequest('ses_1', 'fix the build', 'msg_1');
    expect(harness.orchestrator.completeTurn('ses_1')).toBe(true);
    expect(harness.orchestrator.completeTurn('ses_1')).toBe(false);
    expect(harness.orchestrator.progressMessage()).toContain('1/1 tasks completed');
  });

  it('completes a turn from the session, attaching assistant evidence', async () => {
    const goalTracker = createGoalTracker({ directory: tempDir, goalId: 'goal_test' });
    const harness = makeHarness({
      goalTracker,
      messages: [
        { info: { role: 'user' }, parts: [{ type: 'text', text: 'fix the build' }] },
        {
          info: { role: 'assistant' },
          parts: [{ type: 'text', text: 'Tests pass now' }, { type: 'tool' }]
        }
      ]
    });

    harness.orchestrator.recordRequest('ses_1', 'fix the build', 'msg_1');
    expect(await harness.orchestrator.completeTurnFromSession('ses_1')).toBe(true);

    const task = goalTracker.currentGoal.tasks[0];
    expect(task?.state).toBe('completed');
    expect(task?.evidence[0]?.summary).toBe('Tests pass now');
    expect(task?.links.toolParts).toBe(true);
    expect(harness.messages).toHaveBeenCalledWith({
      path: { id: 'ses_1' },
      query: { directory: tempDir }
    });
  });

  it('collects evidence across multi-step assistant messages in the current turn', async () => {
    const goalTracker = createGoalTracker({ directory: tempDir, goalId: 'goal_test' });
    const harness = makeHarness({
      goalTracker,
      messages: [
        { info: { role: 'user' }, parts: [{ type: 'text', text: 'fix the build' }] },
        { info: { role: 'assistant' }, parts: [{ type: 'text', text: 'Looking at the failing test' }] },
        { info: { role: 'assistant' }, parts: [{ type: 'tool' }] },
        { info: { role: 'assistant' }, parts: [{ type: 'tool' }] }
      ]
    });

    harness.orchestrator.recordRequest('ses_1', 'fix the build', 'msg_1');
    expect(await harness.orchestrator.completeTurnFromSession('ses_1')).toBe(true);

    const task = goalTracker.currentGoal.tasks[0];
    expect(task?.evidence[0]?.summary).toBe('Looking at the failing test');
    expect(task?.links.toolParts).toBe(true);
  });

  it('ignores assistant text from an earlier turn when computing evidence', async () => {
    const goalTracker = createGoalTracker({ directory: tempDir, goalId: 'goal_test' });
    const harness = makeHarness({
      goalTracker,
      messages: [
        { info: { role: 'user' }, parts: [{ type: 'text', text: 'first request' }] },
        { info: { role: 'assistant' }, parts: [{ type: 'text', text: 'older answer' }] },
        { info: { role: 'user' }, parts: [{ type: 'text', text: 'second request' }] },
        { info: { role: 'assistant' }, parts: [{ type: 'text', text: 'newer answer' }] }
      ]
    });

    harness.orchestrator.recordRequest('ses_1', 'second request', 'msg_2');
    expect(await harness.orchestrator.completeTurnFromSession('ses_1')).toBe(true);

    expect(goalTracker.currentGoal.tasks[0]?.evidence[0]?.summary).toBe('newer answer');
  });

  it('skips the message fetch when no task is in progress', async () => {
    const goalTracker = createGoalTracker({ directory: tempDir, goalId: 'goal_test' });
    const harness = makeHarness({ goalTracker });

    expect(await harness.orchestrator.completeTurnFromSession('ses_missing')).toBe(false);
    expect(harness.messages).not.toHaveBeenCalled();
  });

  it('still completes the turn when the message fetch fails', async () => {
    const goalTracker = createGoalTracker({ directory: tempDir, goalId: 'goal_test' });
    const harness = makeHarness({ goalTracker });
    harness.messages.mockRejectedValueOnce(new Error('fetch failed'));

    harness.orchestrator.recordRequest('ses_1', 'fix the build', 'msg_1');
    expect(await harness.orchestrator.completeTurnFromSession('ses_1')).toBe(true);

    const task = goalTracker.currentGoal.tasks[0];
    expect(task?.state).toBe('completed');
    expect(task?.evidence).toHaveLength(0);
  });

  it('does not fetch messages when goal tracking is not configured', async () => {
    const harness = makeHarness();

    expect(await harness.orchestrator.completeTurnFromSession('ses_1')).toBe(false);
    expect(harness.messages).not.toHaveBeenCalled();
  });

  it('returns no progress summary when goal tracking is not configured', () => {
    const harness = makeHarness();

    expect(harness.orchestrator.completeTurn('ses_1')).toBe(false);
    expect(harness.orchestrator.progressMessage()).toBeNull();
  });

  it('exposes pending approvals through the orchestrator', () => {
    const goalTracker = createGoalTracker({ directory: tempDir, goalId: 'goal_test' });
    const harness = makeHarness({ goalTracker });

    expect(harness.orchestrator.pendingApprovalsMessage()).toBeNull();

    goalTracker.currentGoal.approvals.push({
      id: 'a1',
      kind: 'config-change',
      summary: 'Edit config',
      status: 'pending',
      requestedAt: '2026-11-06T00:00:00.000Z'
    });

    expect(harness.orchestrator.pendingApprovalsMessage()).toBe(
      '1 pending approval: Edit config'
    );
  });

  it('returns null for pending approvals when goal tracking is not configured', () => {
    const harness = makeHarness();

    expect(harness.orchestrator.pendingApprovalsMessage()).toBeNull();
  });
});

function paidModel(id: string, evidence = 'provider reports paid pricing'): NormalizedModel {
  const provider = id.split('/')[0]!;
  return {
    id,
    provider,
    providerModelId: id.split('/')[1] ?? id,
    displayName: id,
    pricing: 'paid',
    freeStatus: {
      modelId: id,
      provider,
      status: 'INELIGIBLE_PAID',
      evidence,
      verifiedAt: new Date().toISOString(),
      method: 'api-verification'
    },
    discoveredAt: new Date().toISOString(),
    rawEvidence: {}
  };
}

describe('PluginFallbackOrchestrator — free model lifecycle', () => {
  it('warns once when the active model became paid and names the ranked free replacement', async () => {
    const harness = makeHarness({
      candidates: [
        paidModel('openrouter/current:free'),
        freeModel('opencode/first-free'),
        freeModel('opencode/second-free')
      ]
    });

    const first = await harness.orchestrator.checkFreeModelStatus('ses_1', {
      providerID: 'openrouter',
      modelID: 'current:free'
    });
    const second = await harness.orchestrator.checkFreeModelStatus('ses_1', {
      providerID: 'openrouter',
      modelID: 'current:free'
    });

    expect(first?.state).toBe('PAID');
    expect(first?.replacement?.id).toBe('opencode/first-free');
    expect(second?.state).toBe('PAID');
    expect(harness.showToast).toHaveBeenCalledTimes(1);
    expect(harness.showToast).toHaveBeenCalledWith(
      expect.stringContaining('opencode/first-free'),
      'warning',
      'AutoPilot free model'
    );
  });

  it('does not warn about a deliberately selected non-free-looking paid model', async () => {
    const harness = makeHarness({
      candidates: [paidModel('openrouter/paid-claude'), freeModel('opencode/free-alt')]
    });

    const assessment = await harness.orchestrator.checkFreeModelStatus('ses_1', {
      providerID: 'openrouter',
      modelID: 'paid-claude'
    });

    expect(assessment?.state).toBe('PAID');
    expect(harness.showToast).not.toHaveBeenCalled();
  });

  it('detects a free model that disappeared after being verified free', async () => {
    const harness = makeHarness({
      candidates: [freeModel('openrouter/current:free'), freeModel('opencode/free-alt')],
      config: { discoveryTtlMs: 0 }
    });
    harness.discover.mockResolvedValueOnce([freeModel('openrouter/current:free'), freeModel('opencode/free-alt')]);
    harness.discover.mockResolvedValueOnce([freeModel('opencode/free-alt')]);

    const before = await harness.orchestrator.checkFreeModelStatus('ses_1', {
      providerID: 'openrouter',
      modelID: 'current:free'
    });
    const after = await harness.orchestrator.checkFreeModelStatus('ses_1', {
      providerID: 'openrouter',
      modelID: 'current:free'
    });

    expect(before?.state).toBe('ELIGIBLE');
    expect(after?.state).toBe('REMOVED');
    expect(after?.replacement?.id).toBe('opencode/free-alt');
    expect(harness.showToast).toHaveBeenCalledWith(
      expect.stringContaining('REMOVED'),
      'warning',
      'AutoPilot free model'
    );
  });

  it('falls back to the first still-free candidate in ranked order when the active model became paid', async () => {
    const harness = makeHarness({
      candidates: [
        paidModel('openrouter/alpha:free'),
        freeModel('opencode/first-free'),
        freeModel('opencode/second-free')
      ],
      messages: messagesWith()
    });

    const outcome = await harness.orchestrator.handleSessionError(rateLimitedEvent());

    expect(outcome.action).toBe('FALLBACK');
    expect(outcome.newModelId).toBe('opencode/first-free');
    expect(harness.fork).toHaveBeenCalledTimes(1);
  });
});
