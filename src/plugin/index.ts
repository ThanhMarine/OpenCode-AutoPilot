import { join } from 'node:path';
import { ModelRegistry } from '../discovery/model-registry.js';
import type { NormalizedModel } from '../discovery/types.js';
import { CapabilityRanker } from '../ranking/ranker.js';
import { AvailabilityMonitor } from '../availability/monitor.js';
import { FallbackPolicy } from '../fallback/policy.js';
import { SessionRecovery } from '../fallback/recovery.js';
import { SdkSessionForker } from '../fallback/forker.js';
import { CheckpointStore } from '../state/checkpoint-store.js';
import { RuntimeStateStore } from '../state/runtime-state.js';
import { createGoalTracker } from '../orchestration/tracker.js';
import { buildProgressReport } from '../orchestration/goal.js';
import type { GoalRecord } from '../orchestration/types.js';
import { PluginFallbackOrchestrator } from './orchestrator.js';
import { createLogger, sanitizeLogFields } from '../observability/logger.js';
import { MetricsCollector } from '../observability/metrics.js';
import { redactSensitiveText } from '../skills/redact.js';
import type {
  PluginEvent,
  PluginFactory,
  PluginHooks,
  PluginInputLike,
  ToastVariant
} from './types.js';

export * from './types.js';
export * from './orchestrator.js';

function readBoolean(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return value === 'true';
  return fallback;
}

function textFromParts(parts?: Array<{ type: string; text?: string }>): string | undefined {
  if (!parts) return undefined;
  const text = parts
    .filter(part => part.type === 'text' && typeof part.text === 'string')
    .map(part => part.text)
    .join(' ')
    .trim();
  return text.length > 0 ? text : undefined;
}

async function discoverRankedModels(): Promise<NormalizedModel[]> {
  const registry = new ModelRegistry();
  const models = await registry.discoverAll();
  // Return the full ranked catalog so the orchestrator can tell a removed free
  // model from one that became paid or unverifiable. FreePolicy still gates
  // every fallback selection; ranked order is preserved for replacements.
  return new CapabilityRanker({ category: 'coding' }).rank(models).map(entry => entry.model);
}

export interface PluginRetryStatus {
  type?: string;
  message?: string;
  attempt?: number;
  next?: number;
}

/**
 * Convert an OpenCode `session.status` retry into the same event shape used by
 * the fallback orchestrator without inventing an HTTP status code or quota
 * classification. The provider's actual message is preserved so the shared
 * classifier can decide between rate limit, quota, auth or provider failure.
 */
export function retryStatusToErrorEvent(
  sessionID: string,
  status: PluginRetryStatus
): PluginEvent {
  const message =
    typeof status.message === 'string' && status.message.trim().length > 0
      ? status.message
      : 'Provider requested a retry';

  return {
    type: 'session.error',
    properties: {
      sessionID,
      error: {
        name: 'SessionStatusRetry',
        data: {
          message,
          isRetryable: true
        }
      }
    }
  };
}

function formatGoalStatus(goal: GoalRecord): string {
  const report = buildProgressReport(goal);
  const lines: string[] = [
    `Goal "${goal.objective}" (${goal.id}) — status: ${goal.status}`,
    report.summary,
    `Tasks: ${goal.tasks.length} total (${report.counts.completed} completed, ${report.counts.in_progress} in progress, ${report.counts.blocked} blocked, ${report.counts.failed} failed, ${report.counts.pending} pending)`,
    `Acceptance: ${report.acceptance.passed}/${report.acceptance.total} passed (${report.acceptance.failed} failed, ${report.acceptance.pending} pending)`,
    `Pending approvals: ${report.pendingApprovals}`,
    'Tasks:'
  ];

  if (goal.tasks.length === 0) {
    lines.push('  (none)');
  } else {
    for (const task of goal.tasks) {
      const session = task.links.sessionId ? ` (session ${task.links.sessionId})` : '';
      const reason = task.blockedReason ?? task.failureReason;
      const reasonSuffix = reason ? `: ${reason}` : '';
      lines.push(`  [${task.state}] ${task.title}${session}${reasonSuffix}`);
    }
  }

  lines.push(`Next action: ${report.nextAction}`);
  return lines.join('\n');
}

/**
 * OpenCode plugin entry point.
 *
 * Load it from `.opencode/plugin/autopilot.mjs` (or a configured plugin path).
 * It reacts to provider failures with the real SDK session fork, persists a
 * checkpoint and durable runtime state, and notifies the user. Automatic
 * re-issue of the request is opt-in (`AUTOPILOT_AUTO_CONTINUE=true`), refused
 * when the failed turn already executed tools, and recorded so a restart does
 * not send the same resume prompt twice.
 */
export const AutoPilotPlugin: PluginFactory = async (
  input: PluginInputLike,
  options: Record<string, unknown> = {}
): Promise<PluginHooks> => {
  const disabled =
    readBoolean(options['disabled'], false) || process.env['AUTOPILOT_DISABLED'] === 'true';
  if (disabled) {
    return {};
  }

  const autoContinue = readBoolean(
    options['autoContinue'],
    process.env['AUTOPILOT_AUTO_CONTINUE'] === 'true'
  );

  const trackGoals =
    readBoolean(options['trackGoals'], true) && process.env['AUTOPILOT_TRACK_GOALS'] !== 'false';

  const proactiveFreeWatch =
    readBoolean(options['watchFreeModels'], true) && process.env['AUTOPILOT_FREE_WATCH'] !== 'false';

  const monitor = new AvailabilityMonitor({ maxRetries: 3 });
  const policy = new FallbackPolicy({ maxFallbackAttempts: 3, cooldownMs: 60_000 });
  const recovery = new SessionRecovery({}, new SdkSessionForker(input.client, input.directory));
  const store = new CheckpointStore({
    filePath: join(input.directory, '.opencode-autopilot', 'checkpoints.json')
  });
  const runtimeState = new RuntimeStateStore({
    filePath: join(input.directory, '.opencode-autopilot', 'runtime-state.json')
  });

  const metrics = new MetricsCollector();
  const obsLogger = createLogger({ minLevel: 'info' });

  const log = async (
    level: 'debug' | 'info' | 'warn' | 'error',
    message: string,
    extra?: Record<string, unknown>
  ): Promise<void> => {
    // Always write to console so it is visible in OpenCode's stderr output.
    // Every path is sanitized before it reaches console or the app log.
    const safeMessage = redactSensitiveText(message);
    const safeExtra = extra ? sanitizeLogFields(extra) : undefined;
    const hasExtra = safeExtra !== undefined && Object.keys(safeExtra).length > 0;
    const prefix = `[AutoPilot:${level}]`;
    const payload = hasExtra ? JSON.stringify(safeExtra) : '';
    if (level === 'error') {
      console.error(prefix, safeMessage, payload);
    } else if (level === 'warn') {
      console.warn(prefix, safeMessage, payload);
    } else {
      console.log(prefix, safeMessage, payload);
    }
    try {
      await input.client.app?.log?.({
        body: {
          service: 'opencode-autopilot',
          level,
          message: safeMessage,
          ...(hasExtra ? { extra: safeExtra } : {})
        }
      });
    } catch {
      // Logging must never break the host session.
    }
  };

  const notify = async (
    message: string,
    variant: ToastVariant,
    title = 'AutoPilot'
  ): Promise<void> => {
    const safeMessage = redactSensitiveText(message);
    try {
      await input.client.tui?.showToast?.({
        body: { title, message: safeMessage, variant, duration: 8000 }
      });
    } catch {
      // Headless/server mode has no TUI; the app log still records the event.
    }
    await log(variant === 'error' ? 'error' : variant === 'warning' ? 'warn' : 'info', safeMessage);
  };

  const runtimeLoad = runtimeState.load();
  if (!runtimeLoad.ok) {
    await log('warn', 'Runtime state load failed; starting with fresh state', {
      reason: runtimeLoad.reason
    });
  }

  const goalTracker = trackGoals
    ? createGoalTracker({ directory: input.directory, goalId: 'default' })
    : undefined;

  const orchestrator = new PluginFallbackOrchestrator({
    client: input.client,
    directory: input.directory,
    discoverCandidates: discoverRankedModels,
    store,
    monitor,
    policy,
    recovery,
    notify,
    log,
    runtimeState,
    ...(goalTracker ? { goalTracker } : {}),
    config: { autoContinue, proactiveFreeWatch }
  });

  await log('info', 'AutoPilot plugin loaded', {
    directory: input.directory,
    autoContinue,
    trackGoals,
    proactiveFreeWatch
  });

  return {
    event: async ({ event }) => {
      if (event.type === 'session.idle') {
        const sessionID = event.properties?.sessionID;
        if (sessionID && (await orchestrator.completeTurnFromSession(sessionID))) {
          metrics.increment('turns.completed');
          obsLogger.info('turn completed', { sessionID });
          const progress = orchestrator.progressMessage();
          if (progress) {
            await notify(progress, 'success', 'AutoPilot progress');
          }
          const approvals = orchestrator.pendingApprovalsMessage();
          if (approvals) {
            await notify(approvals, 'warning', 'AutoPilot approval');
          }
        }
        return;
      }
      if (event.type === 'session.error') {
        metrics.increment('errors.handled');
        const sessionID = event.properties?.sessionID;
        const error = event.properties?.error;
        await log('warn', 'session.error received', {
          ...(sessionID ? { sessionID } : {}),
          ...(error?.name ? { errorName: error.name } : {}),
          ...(error?.data?.statusCode !== undefined
            ? { statusCode: error.data.statusCode }
            : {})
        });
        obsLogger.warn('session error handled', {
          type: event.type,
          ...(sessionID ? { sessionID } : {}),
          ...(error?.name ? { errorName: error.name } : {})
        });
        await orchestrator.handleSessionError(event);
        return;
      }
      if (event.type === 'session.status') {
        const sessionID = event.properties?.sessionID;
        const status = event.properties?.['status'] as PluginRetryStatus | undefined;
        if (sessionID && status?.type === 'retry') {
          metrics.increment('errors.handled');
          await log('warn', 'session.status retry received', {
            sessionID,
            ...(status.attempt !== undefined ? { attempt: status.attempt } : {}),
            ...(status.next !== undefined ? { next: status.next } : {})
          });
          obsLogger.warn('session status retry', {
            sessionID,
            ...(status.attempt !== undefined ? { attempt: status.attempt } : {}),
            ...(status.next !== undefined ? { next: status.next } : {})
          });
          await orchestrator.handleSessionError(retryStatusToErrorEvent(sessionID, status));
        }
      }
    },
    ...(goalTracker
      ? {
          tool: {
            autopilot_goal_status: {
              description:
                'Read the AutoPilot goal status: task counts, blockers, next action and pending approvals. Read-only; does not change goal state.',
              args: {},
              execute: () => Promise.resolve(formatGoalStatus(goalTracker.currentGoal))
            }
          }
        }
      : {}),
    'chat.params': hookInput => {
      if (hookInput.model) {
        orchestrator.rememberModel(hookInput.sessionID, hookInput.model, hookInput.agent);
      }
      return Promise.resolve();
    },
    'chat.message': (hookInput, output) => {
      if (hookInput.model) {
        orchestrator.rememberModel(hookInput.sessionID, hookInput.model, hookInput.agent);
      }
      const role = output?.message?.role;
      if (role === undefined || role === 'user') {
        orchestrator.recordRequest(
          hookInput.sessionID,
          textFromParts(output?.parts),
          output?.message?.id ?? hookInput.messageID
        );
      }
      if (hookInput.model && proactiveFreeWatch) {
        // Fire-and-forget: never block sending the user's message on discovery.
        void orchestrator
          .checkFreeModelStatus(hookInput.sessionID, hookInput.model)
          .catch(() => undefined);
      }
      return Promise.resolve();
    }
  };
};

export default AutoPilotPlugin;
