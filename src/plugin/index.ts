import { join } from 'node:path';
import { ModelRegistry } from '../discovery/model-registry.js';
import type { NormalizedModel } from '../discovery/types.js';
import { freePolicy } from '../eligibility/free-policy.js';
import { CapabilityRanker } from '../ranking/ranker.js';
import { AvailabilityMonitor } from '../availability/monitor.js';
import { FallbackPolicy } from '../fallback/policy.js';
import { SessionRecovery } from '../fallback/recovery.js';
import { SdkSessionForker } from '../fallback/forker.js';
import { CheckpointStore } from '../state/checkpoint-store.js';
import { createGoalTracker } from '../orchestration/tracker.js';
import { PluginFallbackOrchestrator } from './orchestrator.js';
import type {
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

async function discoverFreeCandidates(): Promise<NormalizedModel[]> {
  const registry = new ModelRegistry();
  const models = await registry.discoverAll();
  const free = models.filter(model => freePolicy.evaluate(model).status === 'ELIGIBLE');
  return new CapabilityRanker({ category: 'coding' }).rank(free).map(entry => entry.model);
}

/**
 * OpenCode plugin entry point.
 *
 * Load it from `.opencode/plugin/autopilot.js` (or a configured plugin path).
 * It reacts to provider failures with the real SDK session fork, persists a
 * checkpoint, and notifies the user. Automatic re-issue of the request is
 * opt-in (`AUTOPILOT_AUTO_CONTINUE=true`) and is refused when the failed turn
 * already executed tools, to avoid duplicate side effects.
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

  const monitor = new AvailabilityMonitor({ maxRetries: 3 });
  const policy = new FallbackPolicy({ maxFallbackAttempts: 3, cooldownMs: 60_000 });
  const recovery = new SessionRecovery({}, new SdkSessionForker(input.client, input.directory));
  const store = new CheckpointStore({
    filePath: join(input.directory, '.opencode-autopilot', 'checkpoints.json')
  });

  const log = async (
    level: 'debug' | 'info' | 'warn' | 'error',
    message: string,
    extra?: Record<string, unknown>
  ): Promise<void> => {
    try {
      await input.client.app?.log?.({
        body: {
          service: 'opencode-autopilot',
          level,
          message,
          ...(extra ? { extra } : {})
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
    try {
      await input.client.tui?.showToast?.({
        body: { title, message, variant, duration: 8000 }
      });
    } catch {
      // Headless/server mode has no TUI; the app log still records the event.
    }
    await log(variant === 'error' ? 'error' : variant === 'warning' ? 'warn' : 'info', message);
  };

  const goalTracker = trackGoals
    ? createGoalTracker({ directory: input.directory, goalId: 'default' })
    : undefined;

  const orchestrator = new PluginFallbackOrchestrator({
    client: input.client,
    directory: input.directory,
    discoverCandidates: discoverFreeCandidates,
    store,
    monitor,
    policy,
    recovery,
    notify,
    log,
    ...(goalTracker ? { goalTracker } : {}),
    config: { autoContinue }
  });

  await log('info', 'AutoPilot plugin loaded', {
    directory: input.directory,
    autoContinue,
    trackGoals
  });

  return {
    event: async ({ event }) => {
      if (event.type === 'session.idle') {
        const sessionID = event.properties?.sessionID;
        if (sessionID && orchestrator.completeTurn(sessionID)) {
          const progress = orchestrator.progressMessage();
          if (progress) {
            await notify(progress, 'success', 'AutoPilot progress');
          }
        }
        return;
      }
      await orchestrator.handleSessionError(event);
    },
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
      return Promise.resolve();
    }
  };
};

export default AutoPilotPlugin;
