import type { NormalizedModel, FreeVerificationResult } from '../discovery/types.js';
import type { AvailabilityMonitor } from '../availability/monitor.js';
import type { FallbackPolicy } from '../fallback/policy.js';
import type { SessionRecovery } from '../fallback/recovery.js';
import type { CheckpointStore } from '../state/checkpoint-store.js';
import type { ForkMode } from '../fallback/forker.js';
import type { GoalTracker } from '../orchestration/tracker.js';
import type {
  PluginClientLike,
  PluginError,
  PluginEvent,
  PluginModelRef,
  PluginSessionMessage,
  ToastVariant
} from './types.js';
import type { ExecutionEvidence } from '../orchestration/types.js';
import { FallbackEngine } from '../fallback/engine.js';
import { AvailabilityVerifier } from '../availability/verifier.js';
import { classifyErrorSignals } from '../availability/classification.js';

export interface FallbackContext {
  sourceSessionId: string;
  forkedSessionId: string;
  forkedModelId: string;
  failure: string;
}

export interface TurnContext {
  sessionId: string;
  userText?: string;
  assistantText?: string;
  toolParts?: boolean;
  evidence?: ExecutionEvidence;
}

export interface OrchestratorConfig {
  /** When false (default), AutoPilot only forks + persists a checkpoint. */
  autoContinue: boolean;
  discoveryTtlMs: number;
  dedupeWindowMs: number;
  resumePrompt: string;
}

const DEFAULT_CONFIG: OrchestratorConfig = {
  autoContinue: false,
  discoveryTtlMs: 60_000,
  dedupeWindowMs: 10_000,
  resumePrompt:
    'Continue the interrupted task using the conversation above. ' +
    'Do not repeat work that is already complete and do not re-run tools that already succeeded.'
};

export interface OrchestratorDeps {
  client: PluginClientLike;
  directory: string;
  discoverCandidates: () => Promise<NormalizedModel[]>;
  store: CheckpointStore;
  monitor: AvailabilityMonitor;
  policy: FallbackPolicy;
  recovery: SessionRecovery;
  notify: (message: string, variant: ToastVariant, title?: string) => Promise<void>;
  log: (level: 'debug' | 'info' | 'warn' | 'error', message: string, extra?: Record<string, unknown>) => Promise<void>;
  goalTracker?: GoalTracker;
  now?: () => number;
  config?: Partial<OrchestratorConfig>;
}

export type OrchestratorAction = 'FALLBACK' | 'PAUSE' | 'COOLDOWN' | 'IGNORED' | 'ERROR';

export interface OrchestratorOutcome {
  action: OrchestratorAction;
  reason: string;
  newSessionId?: string;
  newModelId?: string;
  forkMode?: ForkMode;
  continued?: boolean;
}

interface KnownModel {
  ref: PluginModelRef;
  agent?: string;
}

/**
 * Turns OpenCode `session.error` events into a bounded, free-only recovery:
 * classify → checkpoint → real session fork → persist → notify.
 *
 * By default it does NOT re-issue the request (no duplicate tool execution).
 * `autoContinue` is opt-in and additionally refuses when the failed assistant
 * turn already contains tool parts.
 */
export class PluginFallbackOrchestrator {
  private readonly deps: OrchestratorDeps;
  private readonly config: OrchestratorConfig;
  private readonly now: () => number;
  private readonly knownModels = new Map<string, KnownModel>();
  private readonly attemptsBySession = new Map<string, number>();
  private readonly lastHandledAt = new Map<string, number>();
  private readonly inFlight = new Set<string>();
  private candidateCache: { models: NormalizedModel[]; fetchedAt: number } | null = null;
  private goalTracker?: GoalTracker;

  constructor(deps: OrchestratorDeps) {
    this.deps = deps;
    this.config = { ...DEFAULT_CONFIG, ...deps.config };
    this.now = deps.now ?? (() => Date.now());
    this.goalTracker = deps.goalTracker;
  }

  rememberModel(sessionID: string, model: { id?: string; providerID: string; modelID?: string }, agent?: string): void {
    const modelID = model.modelID ?? model.id;
    if (!modelID) return;
    this.knownModels.set(sessionID, { ref: { providerID: model.providerID, modelID }, agent });
  }

  async handleSessionError(event: PluginEvent): Promise<OrchestratorOutcome> {
    if (event.type !== 'session.error') {
      return { action: 'IGNORED', reason: `Not a session.error event: ${event.type}` };
    }

    const sessionID = event.properties?.sessionID;
    if (!sessionID) {
      return { action: 'IGNORED', reason: 'Event has no sessionID' };
    }

    const classified = classifyErrorSignals(this.errorSignals(event.properties?.error));
    console.error('[AutoPilot:orchestrator]', 'Classified error:', classified.state, classified.reason, classified.ignore ? '(ignored)' : '');
    if (classified.ignore) {
      return { action: 'IGNORED', reason: classified.reason };
    }

    const handledAt = this.lastHandledAt.get(sessionID);
    if (this.inFlight.has(sessionID) || (handledAt !== undefined && this.now() - handledAt < this.config.dedupeWindowMs)) {
      return { action: 'IGNORED', reason: 'Duplicate error event for this session' };
    }

    this.inFlight.add(sessionID);
    this.lastHandledAt.set(sessionID, this.now());

    try {
      const messages = await this.loadMessages(sessionID);
      const known = this.resolveModel(sessionID, messages);
      if (!known) {
        const reason = `Cannot determine the failed model for session ${sessionID}; no fallback attempted`;
        await this.deps.log('warn', reason);
        await this.deps.notify(reason, 'warning', 'AutoPilot');
        return { action: 'PAUSE', reason };
      }

      const currentModel = this.toNormalizedModel(known.ref);
      const attempts = this.attemptsBySession.get(sessionID) ?? 0;
      const context = this.buildContext(sessionID, currentModel, attempts, messages);

      this.deps.monitor.recordFailure(currentModel.id, currentModel.provider, classified.state, classified.reason);

      let candidates: NormalizedModel[];
      try {
        candidates = await this.getCandidates();
      } catch (error) {
        const checkpoint = this.deps.recovery.createCheckpoint(context, currentModel, sessionID);
        this.deps.store.save(checkpoint);
        const reason = `Free-model discovery failed (${(error as Error).message}); task paused with checkpoint`;
        await this.deps.log('error', reason);
        await this.deps.notify(reason, 'error', 'AutoPilot paused');
        return { action: 'PAUSE', reason };
      }

      const engine = new FallbackEngine(
        this.deps.policy,
        this.deps.monitor,
        new AvailabilityVerifier(this.deps.monitor, { requireExplicitAuth: false }),
        this.deps.recovery
      );
      engine.setCandidates(candidates);
      engine.initialize(context);

      // OpenCode has already surfaced a terminal error for this turn, so the
      // engine is asked at the "retries exhausted" boundary: switch model or
      // pause/cooldown. It must never silently loop retries internally.
      const result = await engine.handleFailure(
        classified.state,
        this.deps.policy.getMaxRetriesBeforeCooldown()
      );

      if (result.checkpoint) {
        this.deps.store.save(result.checkpoint);
      }

      if (result.action === 'FALLBACK' && result.newModel && result.newSessionId) {
        this.attemptsBySession.set(result.newSessionId, attempts + 1);
        await this.deps.log('info', 'Fallback session forked', {
          sourceSessionId: sessionID,
          forkedSessionId: result.newSessionId,
          model: result.newModel.id,
          forkMode: result.forkMode,
          failure: classified.state
        });

        const continued = await this.maybeContinue(result.newSessionId, result.newModel, known, messages);
        const suffix = continued ? ' The request was continued automatically.' : ' Continue in the forked session.';
        await this.deps.notify(
          `Switched to ${result.newModel.id} (${result.forkMode}). Forked session: ${result.newSessionId}.${suffix}`,
          'success',
          'AutoPilot fallback'
        );
        this.recordFallback(sessionID, result.newSessionId, result.newModel.id, classified.state);
        return {
          action: 'FALLBACK',
          reason: result.reason,
          newSessionId: result.newSessionId,
          newModelId: result.newModel.id,
          forkMode: result.forkMode,
          continued
        };
      }

      if (result.action === 'COOLDOWN') {
        const checkpoint =
          result.checkpoint ?? this.deps.recovery.createCheckpoint(context, currentModel, sessionID);
        this.deps.store.save(checkpoint);
        const reason = `All free alternatives are cooling down; task paused. ${result.reason}`;
        await this.deps.log('warn', reason);
        await this.deps.notify(reason, 'warning', 'AutoPilot');
        this.recordFailure(sessionID, reason, 'blocked');
        return { action: 'COOLDOWN', reason };
      }

      const reason = result.reason || 'No recoverable free model remains';
      await this.deps.log('warn', `Fallback paused: ${reason}`);
      await this.deps.notify(`Task paused and state preserved: ${reason}`, 'warning', 'AutoPilot paused');
      this.recordFailure(sessionID, reason, 'blocked');
      return { action: 'PAUSE', reason };
    } catch (error) {
      const message = (error as Error).message;
      await this.deps.log('error', `AutoPilot fallback failed: ${message}`);
      await this.deps.notify(`AutoPilot fallback failed: ${message}`, 'error', 'AutoPilot error');
      return { action: 'ERROR', reason: message };
    } finally {
      this.inFlight.delete(sessionID);
    }
  }

  private errorSignals(error: PluginError | undefined): {
    name?: string;
    code?: string;
    statusCode?: number;
    status?: number;
    message?: string;
    responseBody?: string;
    responseHeaders?: Record<string, string>;
    isRetryable?: boolean;
  } {
    if (!error) return {};
    return {
      name: error.name,
      code: error.data?.code,
      statusCode: error.data?.statusCode,
      status: error.data?.status,
      message: error.data?.message,
      responseBody: error.data?.responseBody,
      responseHeaders: error.data?.responseHeaders,
      isRetryable: error.data?.isRetryable
    };
  }

  private async loadMessages(sessionID: string): Promise<PluginSessionMessage[]> {
    try {
      const response = await this.deps.client.session.messages({
        path: { id: sessionID },
        query: { directory: this.deps.directory }
      });
      if (response.error || !Array.isArray(response.data)) return [];
      return response.data;
    } catch {
      return [];
    }
  }

  private resolveModel(sessionID: string, messages: PluginSessionMessage[]): KnownModel | null {
    const known = this.knownModels.get(sessionID);
    if (known) return known;

    for (let i = messages.length - 1; i >= 0; i--) {
      const message = messages[i];
      if (!message || message.info.role !== 'assistant') continue;
      const providerID = message.info.model?.providerID ?? message.info.providerID;
      const modelID = message.info.model?.modelID ?? message.info.modelID;
      if (providerID && modelID) {
        return { ref: { providerID, modelID } };
      }
    }
    return null;
  }

  private toNormalizedModel(ref: PluginModelRef): NormalizedModel {
    const id = `${ref.providerID}/${ref.modelID}`;
    const explicitFree = ref.modelID.endsWith(':free') || ref.modelID.endsWith('-free');
    const freeStatus: FreeVerificationResult = explicitFree
      ? {
          modelId: id,
          provider: ref.providerID,
          status: 'ELIGIBLE',
          evidence: 'explicit free suffix observed in the active session',
          verifiedAt: new Date().toISOString(),
          method: 'catalog-suffix'
        }
      : {
          modelId: id,
          provider: ref.providerID,
          status: 'INELIGIBLE_UNKNOWN',
          evidence: 'active session model has no explicit free indicator',
          verifiedAt: new Date().toISOString(),
          method: 'manual'
        };

    return {
      id,
      provider: ref.providerID,
      providerModelId: ref.modelID,
      displayName: ref.modelID,
      pricing: explicitFree ? 'free' : 'unknown',
      freeStatus,
      discoveredAt: new Date().toISOString(),
      rawEvidence: { source: 'plugin-session' }
    };
  }

  private buildContext(
    sessionID: string,
    currentModel: NormalizedModel,
    fallbackAttempts: number,
    messages: PluginSessionMessage[]
  ): {
    taskGoal: string;
    constraints: Record<string, unknown>;
    currentPlan: string[];
    completedWork: string[];
    pendingWork: string[];
    changedFiles: string[];
    testStatus: 'passing' | 'failing' | 'unknown';
    originalModel: NormalizedModel;
    originalSessionId: string;
    fallbackAttempts: number;
  } {
    const goal = this.lastUserText(messages) ?? `Resume the interrupted task in session ${sessionID}`;
    return {
      taskGoal: goal,
      constraints: { freeOnly: true, noPaidModels: true, source: 'opencode-plugin' },
      currentPlan: [],
      completedWork: [],
      pendingWork: ['Continue the interrupted request from the forked session'],
      changedFiles: [],
      testStatus: 'unknown',
      originalModel: currentModel,
      originalSessionId: sessionID,
      fallbackAttempts
    };
  }

  private lastUserText(messages: PluginSessionMessage[]): string | null {
    for (let i = messages.length - 1; i >= 0; i--) {
      const message = messages[i];
      if (!message || message.info.role !== 'user') continue;
      const text = message.parts
        .filter(part => part.type === 'text' && typeof part.text === 'string')
        .map(part => part.text)
        .join(' ')
        .trim();
      if (text.length > 0) return text.slice(0, 500);
    }
    return null;
  }

  private hasToolParts(messages: PluginSessionMessage[]): boolean {
    for (let i = messages.length - 1; i >= 0; i--) {
      const message = messages[i];
      if (!message || message.info.role !== 'assistant') continue;
      return message.parts.some(part => part.type === 'tool');
    }
    return false;
  }

  private async maybeContinue(
    forkedSessionId: string,
    newModel: NormalizedModel,
    known: KnownModel,
    messages: PluginSessionMessage[]
  ): Promise<boolean> {
    if (!this.config.autoContinue) return false;
    if (this.hasToolParts(messages)) {
      await this.deps.log('warn', 'Auto-continue refused: the failed turn already contains tool parts');
      return false;
    }

    try {
      const response = await this.deps.client.session.prompt({
        path: { id: forkedSessionId },
        query: { directory: this.deps.directory },
        body: {
          model: { providerID: newModel.provider, modelID: newModel.providerModelId },
          parts: [{ type: 'text', text: this.config.resumePrompt }],
          ...(known.agent ? { agent: known.agent } : {})
        }
      });
      if (response.error) {
        await this.deps.log('warn', 'Auto-continue prompt returned an error');
        return false;
      }
      return true;
    } catch (error) {
      await this.deps.log('warn', `Auto-continue failed: ${(error as Error).message}`);
      return false;
    }
  }

  private async getCandidates(): Promise<NormalizedModel[]> {
    const cached = this.candidateCache;
    if (cached && this.now() - cached.fetchedAt < this.config.discoveryTtlMs) {
      return cached.models;
    }
    const models = await this.deps.discoverCandidates();
    this.candidateCache = { models, fetchedAt: this.now() };
    return models;
  }

  recordRequest(sessionId: string, text?: string, messageId?: string): void {
    if (!this.goalTracker) return;
    this.goalTracker.recordRequest({ sessionId, text, messageId });
  }

  completeTurn(sessionId: string, assistantText?: string): boolean {
    if (!this.goalTracker) return false;
    return this.goalTracker.completeTurn({ sessionId, assistantText });
  }

  /**
   * Complete the in-progress task for a session and attach the last assistant
   * message as evidence. `session.idle` only carries a session id, so the text
   * has to be fetched. Returns false when there is nothing to complete or the
   * fetch fails (evidence is best-effort, never blocking).
   */
  async completeTurnFromSession(sessionId: string): Promise<boolean> {
    if (!this.goalTracker) return false;
    const pending = this.goalTracker.currentGoal.tasks.some(
      task => task.links.sessionId === sessionId && task.state === 'in_progress'
    );
    if (!pending) return false;

    const messages = await this.loadMessages(sessionId);
    const evidence = this.lastAssistantEvidence(messages);
    return this.goalTracker.completeTurn({
      sessionId,
      ...(evidence.assistantText ? { assistantText: evidence.assistantText } : {}),
      toolParts: evidence.toolParts
    });
  }

  private lastAssistantEvidence(messages: PluginSessionMessage[]): {
    assistantText?: string;
    toolParts: boolean;
  } {
    // A turn can contain several assistant messages (one per step). Scope the
    // evidence to the messages after the last user message so a trailing
    // tool-only step does not hide the assistant's actual text.
    let start = 0;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i]?.info.role === 'user') {
        start = i + 1;
        break;
      }
    }

    const turn = messages.slice(start);
    const assistantMessages = turn.filter(message => message.info.role === 'assistant');
    const assistantText = assistantMessages
      .flatMap(message => message.parts)
      .filter(part => part.type === 'text' && typeof part.text === 'string')
      .map(part => part.text?.trim() ?? '')
      .filter(chunk => chunk.length > 0)
      .join('\n');
    const toolParts = assistantMessages.some(message =>
      message.parts.some(part => part.type === 'tool')
    );

    return {
      ...(assistantText ? { assistantText } : {}),
      toolParts
    };
  }

  progressMessage(): string | null {
    if (!this.goalTracker) return null;
    return this.goalTracker.progressMessage();
  }

  pendingApprovalsMessage(): string | null {
    if (!this.goalTracker) return null;
    return this.goalTracker.pendingApprovalsMessage();
  }

  recordTurn(sessionId: string, userText?: string, assistantText?: string, toolParts?: boolean, evidence?: ExecutionEvidence): void {
    if (!this.goalTracker) return;
    const now = new Date().toISOString();
    const turnEvidence = evidence ? evidence : { timestamp: now, kind: 'note' as const, summary: assistantText ? assistantText.slice(0, 200) : 'Assistant response', status: 'success' as const };
    this.goalTracker.recordTurn({ sessionId, userText, assistantText, toolParts, evidence: turnEvidence });
  }

  recordFallback(sourceSessionId: string, forkedSessionId: string, modelId: string, failure: string): void {
    if (!this.goalTracker) return;
    const fallbackContext: FallbackContext = {
      sourceSessionId,
      forkedSessionId,
      forkedModelId: modelId,
      failure
    };
    this.goalTracker.recordFallback(fallbackContext);
  }

  recordFailure(sessionId: string, reason: string, type: 'blocked' | 'failed'): void {
    if (!this.goalTracker) return;
    this.goalTracker.recordFailure({ sessionId, reason, type });
  }
}
