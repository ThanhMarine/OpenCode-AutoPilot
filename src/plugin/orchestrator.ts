import type { NormalizedModel } from '../discovery/types.js';
import type { AvailabilityMonitor } from '../availability/monitor.js';
import type { FallbackPolicy } from '../fallback/policy.js';
import type { SessionRecovery } from '../fallback/recovery.js';
import type { CheckpointStore } from '../state/checkpoint-store.js';
import type { RuntimeStateStore } from '../state/runtime-state.js';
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
import {
  buildReplayApprovalInput,
  evaluateReplayPlan
} from '../fallback/replay-safety.js';
import type { ReplayDecision, ReplayPlan } from '../fallback/replay-safety.js';
import {
  FreeModelWatch,
  assessFreeModel,
  type FreeModelAssessment
} from '../eligibility/free-lifecycle.js';
import { DEFAULT_FREE_VERIFICATION_TTL_MS } from '../eligibility/free-policy.js';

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
  /** Maximum age of a free verification before it stops being eligible. */
  freeVerificationTtlMs: number;
  /** Minimum interval between repeated warnings about the same model/session. */
  modelWatchDedupeMs: number;
  /** Preflight check that warns when the active model is no longer verified free. */
  proactiveFreeWatch: boolean;
}

const DEFAULT_CONFIG: OrchestratorConfig = {
  autoContinue: false,
  discoveryTtlMs: 60_000,
  dedupeWindowMs: 10_000,
  resumePrompt:
    'Continue the interrupted task using the conversation above. ' +
    'Do not repeat work that is already complete and do not re-run tools that already succeeded.',
  freeVerificationTtlMs: DEFAULT_FREE_VERIFICATION_TTL_MS,
  modelWatchDedupeMs: 5 * 60_000,
  proactiveFreeWatch: true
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
  runtimeState?: RuntimeStateStore;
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
 * Represents the active session model without claiming free eligibility from
 * its name alone. A model is only ELIGIBLE when it matches a freshly
 * metadata-verified candidate returned by discovery.
 */
export function normalizeSessionModel(ref: PluginModelRef): NormalizedModel {
  const id = `${ref.providerID}/${ref.modelID}`;
  const looksFree = ref.modelID.endsWith(':free') || ref.modelID.endsWith('-free');
  return {
    id,
    provider: ref.providerID,
    providerModelId: ref.modelID,
    displayName: ref.modelID,
    pricing: 'unknown',
    freeStatus: {
      modelId: id,
      provider: ref.providerID,
      status: 'INELIGIBLE_UNKNOWN',
      evidence: looksFree
        ? 'active model has a free-looking suffix, but pricing was not verified against fresh provider metadata'
        : 'active session model pricing was not verified against fresh provider metadata',
      verifiedAt: new Date().toISOString(),
      method: 'manual'
    },
    discoveredAt: new Date().toISOString(),
    rawEvidence: { source: 'plugin-session', looksFree }
  };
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
  private readonly freeWatchNotifiedAt = new Map<string, number>();
  private readonly freeWatch: FreeModelWatch;
  private candidateCache: { models: NormalizedModel[]; fetchedAt: number } | null = null;
  private goalTracker?: GoalTracker;

  constructor(deps: OrchestratorDeps) {
    this.deps = deps;
    this.config = { ...DEFAULT_CONFIG, ...deps.config };
    this.now = deps.now ?? (() => Date.now());
    this.freeWatch = new FreeModelWatch({
      ttlMs: this.config.freeVerificationTtlMs,
      now: this.now
    });
    this.goalTracker = deps.goalTracker;
    this.restoreRuntimeState();
  }

  rememberModel(sessionID: string, model: { id?: string; providerID: string; modelID?: string }, agent?: string): void {
    const modelID = model.modelID ?? model.id;
    if (!modelID) return;
    this.knownModels.set(sessionID, { ref: { providerID: model.providerID, modelID }, agent });
    this.persistRuntimeSnapshot({
      modelId: `${model.providerID}/${modelID}`,
      sessionId: sessionID
    });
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
    if (classified.ignore) {
      await this.deps.log('info', 'Ignored non-recoverable session error', {
        sessionID,
        state: classified.state,
        reason: classified.reason
      });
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

      const activeModel = normalizeSessionModel(known.ref);
      const attempts = this.attemptsBySession.get(sessionID) ?? 0;
      const initialContext = this.buildContext(sessionID, activeModel, attempts, messages);

      this.deps.monitor.recordFailure(activeModel.id, activeModel.provider, classified.state, classified.reason);

      let candidates: NormalizedModel[];
      try {
        candidates = await this.getCandidates();
      } catch (error) {
        const checkpoint = this.deps.recovery.createCheckpoint(initialContext, activeModel, sessionID);
        this.deps.store.save(checkpoint);
        const reason = `Free-model discovery failed (${(error as Error).message}); task paused with checkpoint`;
        await this.deps.log('error', reason);
        await this.deps.notify(reason, 'error', 'AutoPilot paused');
        return { action: 'PAUSE', reason };
      }

      // Only adopt richer metadata/free verification when the active model is
      // present in the freshly discovered, metadata-verified candidate set.
      const currentModel =
        candidates.find(candidate => candidate.id === activeModel.id) ?? activeModel;
      const context =
        currentModel === activeModel
          ? initialContext
          : { ...initialContext, originalModel: currentModel };

      const activeAssessment = assessFreeModel(candidates, activeModel.id, {
        ttlMs: this.config.freeVerificationTtlMs,
        now: this.now
      });
      if (activeAssessment.state !== 'ELIGIBLE') {
        await this.deps.log('warn', 'Active model is not a currently verified free model', {
          sessionID,
          model: activeModel.id,
          state: activeAssessment.state,
          reason: activeAssessment.reason,
          replacement: activeAssessment.replacement?.id ?? null
        });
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
      const rotationPending = this.deps.runtimeState?.getRotationPending() ?? null;
      const result = await engine.handleFailure(
        classified.state,
        this.deps.policy.getMaxRetriesBeforeCooldown(),
        rotationPending
      );

      if (result.checkpoint) {
        this.deps.store.save(result.checkpoint);
      }

      if (result.action === 'FALLBACK' && result.newModel && result.newSessionId) {
        this.attemptsBySession.set(result.newSessionId, attempts + 1);
        this.persistRuntimeSnapshot({
          modelId: result.newModel.id,
          sessionId: result.newSessionId,
          attempts: attempts + 1
        });
        await this.deps.log('info', 'Fallback session forked', {
          sourceSessionId: sessionID,
          forkedSessionId: result.newSessionId,
          model: result.newModel.id,
          forkMode: result.forkMode,
          failure: classified.state
        });

        const continued = await this.maybeContinue(
          sessionID,
          result.newSessionId,
          result.newModel,
          known,
          messages
        );
        const suffix = continued ? ' The request was continued automatically.' : ' Continue in the forked session.';
        await this.deps.notify(
          `Switched to ${result.newModel.id} (${result.forkMode}). Forked session: ${result.newSessionId}.${suffix}`,
          'success',
          'AutoPilot fallback'
        );
        this.recordFallback(sessionID, result.newSessionId, result.newModel.id, classified.state);
        // A successful fallback moves to a new model; any rotation intent for
        // the previous model is no longer relevant.
        this.deps.runtimeState?.setRotationPending(null);
        this.deps.runtimeState?.save();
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
        this.persistRuntimeSnapshot({
          modelId: currentModel.id,
          sessionId: sessionID,
          attempts
        });
        const reason = `All free alternatives are cooling down; task paused. ${result.reason}`;
        await this.deps.log('warn', reason);
        await this.deps.notify(reason, 'warning', 'AutoPilot');
        this.recordFailure(sessionID, reason, 'blocked');
        return { action: 'COOLDOWN', reason };
      }

      const reason = result.reason || 'No recoverable free model remains';
      this.persistRuntimeSnapshot({
        modelId: currentModel.id,
        sessionId: sessionID,
        attempts
      });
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
    const turn = this.currentTurnMessages(messages);
    return {
      taskGoal: goal,
      constraints: { freeOnly: true, noPaidModels: true, source: 'opencode-plugin' },
      currentPlan: [],
      completedWork: this.extractCompletedWork(turn),
      pendingWork: ['Continue the interrupted request from the forked session'],
      changedFiles: this.extractChangedFiles(turn),
      testStatus: this.extractTestStatus(turn),
      originalModel: currentModel,
      originalSessionId: sessionID,
      fallbackAttempts
    };
  }

  private currentTurnMessages(messages: PluginSessionMessage[]): PluginSessionMessage[] {
    let start = 0;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i]?.info.role === 'user') {
        start = i + 1;
        break;
      }
    }
    return messages.slice(start);
  }

  private extractCompletedWork(turn: PluginSessionMessage[]): string[] {
    const seen = new Set<string>();
    const work: string[] = [];
    for (const message of turn) {
      if (message.info.role !== 'assistant') continue;
      for (const part of message.parts) {
        if (part.type !== 'text' || typeof part.text !== 'string') continue;
        const text = part.text.trim();
        if (!text || seen.has(text)) continue;
        seen.add(text);
        work.push(text.length > 300 ? `${text.slice(0, 297)}...` : text);
        if (work.length >= 5) return work;
      }
    }
    return work;
  }

  private extractChangedFiles(turn: PluginSessionMessage[]): string[] {
    const files = new Set<string>();
    const addCandidate = (value: unknown): void => {
      if (typeof value === 'string' && value.trim().length > 0 && value.trim().length <= 300) {
        files.add(value.trim());
      } else if (Array.isArray(value)) {
        for (const item of value) addCandidate(item);
      }
    };

    for (const message of turn) {
      if (message.info.role !== 'assistant') continue;
      for (const part of message.parts) {
        if (part.type !== 'tool') continue;
        if (
          typeof part.tool === 'string' &&
          !/^(edit|write|patch|multiedit|apply_patch|create|delete)/i.test(part.tool)
        ) {
          continue;
        }
        for (const source of [part.state?.input, part.state?.metadata]) {
          if (!source) continue;
          for (const key of ['filePath', 'path', 'file', 'files']) {
            addCandidate(source[key]);
          }
        }
        if (files.size >= 20) return [...files];
      }
    }
    return [...files];
  }

  private extractTestStatus(turn: PluginSessionMessage[]): 'passing' | 'failing' | 'unknown' {
    let status: 'passing' | 'failing' | 'unknown' = 'unknown';
    for (const message of turn) {
      if (message.info.role !== 'assistant') continue;
      for (const part of message.parts) {
        if (part.type !== 'tool') continue;
        const raw = part.state?.metadata?.['testStatus'];
        if (typeof raw !== 'string') continue;
        const lower = raw.toLowerCase();
        if (lower === 'passing' || lower === 'pass') status = 'passing';
        else if (lower === 'failing' || lower === 'fail') status = 'failing';
      }
    }
    return status;
  }

  private restoreRuntimeState(): void {
    const state = this.deps.runtimeState?.getState();
    if (!state) return;

    if (state.activeSessionId && state.activeModelId) {
      const slash = state.activeModelId.indexOf('/');
      if (slash > 0 && slash < state.activeModelId.length - 1) {
        this.knownModels.set(state.activeSessionId, {
          ref: {
            providerID: state.activeModelId.slice(0, slash),
            modelID: state.activeModelId.slice(slash + 1)
          }
        });
      }
    }

    if (state.activeSessionId && state.fallbackAttempts > 0) {
      this.attemptsBySession.set(state.activeSessionId, state.fallbackAttempts);
    }

    for (const status of state.statuses) {
      this.deps.monitor.setStatus(status);
    }
  }

  private persistRuntimeSnapshot(active?: {
    modelId: string;
    sessionId: string;
    attempts?: number;
  }): void {
    const state = this.deps.runtimeState;
    if (!state) return;
    if (active) {
      state.setActive(active.modelId, active.sessionId);
      if (active.attempts !== undefined) state.setFallbackAttempts(active.attempts);
    }
    state.setStatuses(this.deps.monitor.getAllStatuses());
    this.saveRuntimeState();
  }

  private saveRuntimeState(): void {
    const state = this.deps.runtimeState;
    if (!state) return;
    try {
      state.save();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      void this.deps
        .log('warn', 'Failed to persist runtime state', { error: message })
        .catch(() => undefined);
    }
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

  /**
   * Build the replay plan for the failed turn from its tool parts. Only the
   * tool identifiers are collected; tool inputs are deliberately ignored so
   * commands, paths or secrets never leak into approval summaries/logs.
   */
  private buildReplayPlan(sessionId: string, messages: PluginSessionMessage[]): ReplayPlan {
    const actions: ReplayPlan['actions'] = [];
    for (const message of this.currentTurnMessages(messages)) {
      if (message.info.role !== 'assistant') continue;
      for (const part of message.parts) {
        if (part.type !== 'tool') continue;
        actions.push({ tool: typeof part.tool === 'string' ? part.tool : 'unknown-tool' });
      }
    }
    return { sessionId, actions };
  }

  private async requestReplayConfirmation(
    plan: ReplayPlan,
    decision: ReplayDecision
  ): Promise<void> {
    const input = buildReplayApprovalInput(plan, decision);
    if (!input) return;

    const existing = this.goalTracker?.currentGoal.approvals.find(
      approval =>
        approval.status === 'pending' &&
        approval.kind === input.kind &&
        approval.targetFingerprint === input.targetFingerprint
    );
    if (existing) {
      await this.deps.log('warn', 'Auto-continue refused: replay confirmation is pending', {
        sessionID: plan.sessionId,
        approvalId: existing.id,
        fingerprint: decision.fingerprint,
        requiredKind: decision.requiredKind
      });
      return;
    }

    let approvalId: string | undefined;
    if (this.goalTracker) {
      approvalId = this.goalTracker.requestApproval(input).id;
    }
    await this.deps.log('warn', 'Auto-continue refused: replay requires explicit confirmation', {
      sessionID: plan.sessionId,
      fingerprint: decision.fingerprint,
      requiredKind: decision.requiredKind,
      blockedActions: decision.blockedActions.length,
      ...(approvalId ? { approvalId } : {})
    });
    const instruction = approvalId
      ? `Approve the ${decision.requiredKind} request before continuing.`
      : 'Goal tracking is disabled, so no approval request could be recorded.';
    await this.deps.notify(
      `Confirmation required before replaying ${decision.blockedActions.length} destructive or externally visible action(s). ${instruction}`,
      'warning',
      'AutoPilot approval'
    );
  }

  private async maybeContinue(
    sourceSessionId: string,
    forkedSessionId: string,
    newModel: NormalizedModel,
    known: KnownModel,
    messages: PluginSessionMessage[]
  ): Promise<boolean> {
    if (!this.config.autoContinue) return false;
    if (this.deps.runtimeState?.hasAutoContinued(forkedSessionId)) {
      await this.deps.log('warn', 'Auto-continue refused: resume was already sent for this session');
      return false;
    }

    const plan = this.buildReplayPlan(sourceSessionId, messages);
    const approvals = this.goalTracker?.currentGoal.approvals ?? [];
    const decision = evaluateReplayPlan(plan, approvals);
    if (!decision.allowed) {
      if (decision.requiresConfirmation) {
        await this.requestReplayConfirmation(plan, decision);
      } else {
        await this.deps.log('warn', `Auto-continue refused: ${decision.reason}`, {
          sessionID: sourceSessionId
        });
      }
      return false;
    }
    // The existing conservative guard still refuses any tool-using turn unless
    // an approval bound to this exact replay plan was explicitly granted.
    if (this.hasToolParts(messages) && !decision.approvedApprovalId) {
      await this.deps.log('warn', 'Auto-continue refused: the failed turn already contains tool parts', {
        sessionID: sourceSessionId,
        fingerprint: decision.fingerprint
      });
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
      if (this.deps.runtimeState) {
        this.deps.runtimeState.markAutoContinued(forkedSessionId);
        this.saveRuntimeState();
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
    const observation = this.freeWatch.observe(models);
    if (observation.changes.length > 0) {
      await this.deps.log('info', 'Free model eligibility changes detected', {
        changes: observation.changes.map(change => ({
          modelId: change.modelId,
          transition: change.transition,
          currentStatus: change.currentStatus
        }))
      });
    }
    return models;
  }

  /**
   * Proactive free-model lease check for the active session model. It never
   * changes the host model (OpenCode 1.19.5 has no reliable switch API); it
   * warns the operator and names the next verified free replacement that the
   * normal error-triggered fallback will select.
   */
  async checkFreeModelStatus(
    sessionID: string,
    ref: PluginModelRef
  ): Promise<FreeModelAssessment | null> {
    if (!this.config.proactiveFreeWatch) return null;
    try {
      const candidates = await this.getCandidates();
      const modelId = `${ref.providerID}/${ref.modelID}`;
      const assessment = assessFreeModel(candidates, modelId, {
        ttlMs: this.config.freeVerificationTtlMs,
        now: this.now
      });
      if (assessment.state === 'ELIGIBLE') {
        // Active model is still a verified free model; clear any pending rotation intent.
        if (this.deps.runtimeState?.hasRotationPending()) {
          this.deps.runtimeState.setRotationPending(null);
          this.deps.runtimeState.save();
        }
        return assessment;
      }

      const looksFree = ref.modelID.endsWith(':free') || ref.modelID.endsWith('-free');
      if (!looksFree && !this.freeWatch.wasEverEligible(modelId)) {
        // A non-free-looking model the user selected intentionally is outside
        // the free-model watch; fallback still refuses paid candidates.
        return assessment;
      }

      // Persist a durable rotation intent so the operator (and a restart-safe
      // resume) knows this model should be moved off before the next failure.
      this.deps.runtimeState?.setRotationPending({
        fromModel: modelId,
        toModel: assessment.replacement?.id ?? null,
        reason: assessment.reason,
        detectedAt: new Date(this.now()).toISOString()
      });
      this.deps.runtimeState?.save();

      const dedupeKey = `${sessionID}:${modelId}:${assessment.state}:${assessment.replacement?.id ?? 'none'}`;
      const lastNotifiedAt = this.freeWatchNotifiedAt.get(dedupeKey);
      if (lastNotifiedAt !== undefined && this.now() - lastNotifiedAt < this.config.modelWatchDedupeMs) {
        return assessment;
      }
      this.freeWatchNotifiedAt.set(dedupeKey, this.now());

      await this.deps.log('warn', 'Active model is no longer a verified free model', {
        sessionID,
        model: modelId,
        state: assessment.state,
        reason: assessment.reason,
        replacement: assessment.replacement?.id ?? null
      });
      const replacementText = assessment.replacement
        ? `Verified free alternative: ${assessment.replacement.id}. AutoPilot will switch to it on the next recoverable provider error; select it manually to switch now.`
        : 'No verified free alternative is available; AutoPilot will pause instead of selecting a paid model.';
      await this.deps.notify(
        `Model ${modelId} is not currently eligible as a free model (${assessment.state}). ${replacementText}`,
        'warning',
        'AutoPilot free model'
      );
      return assessment;
    } catch (error) {
      await this.deps.log(
        'warn',
        `Free-model eligibility check failed: ${(error as Error).message}`
      );
      return null;
    }
  }

  recordRequest(sessionId: string, text?: string, messageId?: string): void {
    if (this.deps.runtimeState) {
      this.deps.runtimeState.setTaskGoal(text ? text.slice(0, 500) : null);
      this.saveRuntimeState();
    }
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
