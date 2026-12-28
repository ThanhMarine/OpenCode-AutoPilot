import {
  inspectSwitchModelCapability,
  resolveSwitchModelCall,
  type SwitchModelCapability
} from './model-switch.js';
import { redactSensitiveText } from '../skills/redact.js';

export interface SwitchProbeModelRef {
  provider: string;
  providerModelId: string;
}

export interface SwitchModelProbeOptions {
  /** Live SDK client exposing legacy session create/prompt/delete. */
  client: unknown;
  /**
   * Optional second client used only to resolve `switchModel` (e.g. the v2
   * SDK client while `client` is the v1 root client holding legacy session
   * operations). Defaults to `client`.
   */
  switchClient?: unknown;
  modelA: SwitchProbeModelRef;
  modelB: SwitchProbeModelRef;
  number: string;
  title?: string;
}

export interface SwitchModelProbeEvidence {
  capability: SwitchModelCapability;
  /** Capability of the legacy/runtime `client`; differs when `switchClient` is supplied. */
  runtimeCapability: SwitchModelCapability;
  modelA: SwitchProbeModelRef;
  modelB: SwitchProbeModelRef;
  number: string;
  sourceSessionId: string | null;
  sourceReply: string | null;
  sourceCost: number | null;
  switchSucceeded: boolean;
  switchError: string | null;
  switchedSessionId: string | null;
  sameSessionId: boolean | null;
  secondReply: string | null;
  secondCost: number | null;
  observedModel: { providerID: string | null; modelID: string | null };
  modelSwitched: boolean | null;
  contextPreserved: boolean;
  cleanup: { sessionDeleted: boolean; error: string | null };
  verified: boolean;
  error: string | null;
}

interface SessionCreateResult {
  data?: { id?: unknown };
  error?: unknown;
}

interface SessionPromptResult {
  data?: { info?: unknown; parts?: unknown };
  error?: unknown;
}

interface SessionDeleteResult {
  error?: unknown;
}

interface ProbeSessionApi {
  create(input: { body?: { title?: string } }): Promise<SessionCreateResult>;
  prompt(input: {
    path: { id: string };
    body: {
      model?: { providerID: string; modelID: string };
      parts: Array<{ type: 'text'; text: string }>;
    };
  }): Promise<SessionPromptResult>;
  delete(input: { path: { id: string } }): Promise<SessionDeleteResult | undefined>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function extractReply(data: unknown): string | null {
  if (!isRecord(data) || !Array.isArray(data['parts'])) return null;
  const texts: string[] = [];
  for (const part of data['parts']) {
    if (isRecord(part) && part['type'] === 'text' && typeof part['text'] === 'string') {
      texts.push(part['text']);
    }
  }
  return texts.join(' ').trim();
}

function extractInfo(data: unknown): {
  sessionID: string | null;
  providerID: string | null;
  modelID: string | null;
  cost: number | null;
} {
  if (!isRecord(data) || !isRecord(data['info'])) {
    return { sessionID: null, providerID: null, modelID: null, cost: null };
  }
  const info = data['info'];
  return {
    sessionID: asString(info['sessionID']),
    providerID: asString(info['providerID']),
    modelID: asString(info['modelID']),
    cost: asNumber(info['cost'])
  };
}

function describeError(error: unknown): string {
  let text: string;
  try {
    text = typeof error === 'string' ? error : JSON.stringify(error);
  } catch {
    text = String(error);
  }
  return redactSensitiveText(text ?? 'unknown error').slice(0, 200);
}

export function assertSwitchModelProbeAuthorized(
  env: Record<string, string | undefined> = process.env
): void {
  if (env['AUTHORIZED_TEST'] !== 'true') {
    throw new Error(
      'AUTHORIZED_TEST=true is required for the live switchModel probe (real provider calls)'
    );
  }
}

/**
 * Isolated live probe for v2 `session.switchModel` (`client.v2.session.switchModel`
 * on the v2 SDK client). `client` provides legacy session create/prompt/delete.
 *
 * It creates a session on model A, asks it to remember a number, calls the
 * runtime switchModel function to model B, then prompts the same session without
 * a model override. It is only "verified" when the same session id responds
 * with model B and the remembered number, and cleanup succeeded.
 *
 * This function itself does not check authorization; callers must call
 * `assertSwitchModelProbeAuthorized` before invoking it with a real client.
 */
export async function runSwitchModelProbe(
  options: SwitchModelProbeOptions
): Promise<SwitchModelProbeEvidence> {
  const { client, modelA, modelB, number, title } = options;
  const runtimeCapability = inspectSwitchModelCapability(client);
  const switchTarget = options.switchClient ?? client;
  const capability =
    options.switchClient === undefined ? runtimeCapability : inspectSwitchModelCapability(switchTarget);
  const evidence: SwitchModelProbeEvidence = {
    capability,
    runtimeCapability,
    modelA,
    modelB,
    number,
    sourceSessionId: null,
    sourceReply: null,
    sourceCost: null,
    switchSucceeded: false,
    switchError: null,
    switchedSessionId: null,
    sameSessionId: null,
    secondReply: null,
    secondCost: null,
    observedModel: { providerID: null, modelID: null },
    modelSwitched: null,
    contextPreserved: false,
    cleanup: { sessionDeleted: false, error: null },
    verified: false,
    error: null
  };

  if (!capability.available) {
    evidence.error = capability.reason;
    return evidence;
  }

  const switchCall = resolveSwitchModelCall(switchTarget);
  const session = isRecord(client) && isRecord(client['session'])
    ? (client['session'] as unknown as ProbeSessionApi)
    : null;
  if (
    !switchCall ||
    !session ||
    typeof session.create !== 'function' ||
    typeof session.prompt !== 'function' ||
    typeof session.delete !== 'function'
  ) {
    evidence.error = 'Runtime client does not expose legacy session create/prompt/delete needed to seed the probe';
    return evidence;
  }

  let sessionId: string | null = null;
  try {
    const created = await session.create({
      body: { title: title ?? 'autopilot-switch-probe' }
    });
    if (created?.error) {
      throw new Error(`session.create failed: ${describeError(created.error)}`);
    }
    const createdId = asString(created?.data?.id);
    if (!createdId) {
      throw new Error('session.create returned no session id');
    }
    sessionId = createdId;
    evidence.sourceSessionId = sessionId;

    const first = await session.prompt({
      path: { id: sessionId },
      body: {
        model: { providerID: modelA.provider, modelID: modelA.providerModelId },
        parts: [{ type: 'text', text: `Remember this number: ${number}. Reply with just: ACK` }]
      }
    });
    if (first?.error) {
      throw new Error(`first prompt failed: ${describeError(first.error)}`);
    }
    evidence.sourceReply = extractReply(first?.data);
    evidence.sourceCost = extractInfo(first?.data).cost;

    const switchResponse = await switchCall.fn({
      sessionID: sessionId,
      model: { id: modelB.providerModelId, providerID: modelB.provider }
    });
    if (switchResponse?.error) {
      evidence.switchError = describeError(switchResponse.error);
    } else {
      evidence.switchSucceeded = true;

      const second = await session.prompt({
        path: { id: sessionId },
        body: {
          parts: [
            {
              type: 'text',
              text: 'What number did I ask you to remember? Reply with just the number.'
            }
          ]
        }
      });
      if (second?.error) {
        throw new Error(`second prompt failed: ${describeError(second.error)}`);
      }
      evidence.secondReply = extractReply(second?.data);
      const info = extractInfo(second?.data);
      evidence.secondCost = info.cost;
      evidence.switchedSessionId = info.sessionID;
      evidence.observedModel = { providerID: info.providerID, modelID: info.modelID };
      evidence.sameSessionId = info.sessionID === sessionId;
      evidence.modelSwitched =
        info.providerID === modelB.provider && info.modelID === modelB.providerModelId;
      evidence.contextPreserved = evidence.secondReply?.includes(number) === true;
    }
  } catch (error) {
    evidence.error = describeError(error);
  } finally {
    if (sessionId) {
      try {
        const deleted = await session.delete({ path: { id: sessionId } });
        evidence.cleanup.sessionDeleted = !deleted?.error;
        if (deleted?.error) {
          evidence.cleanup.error = describeError(deleted.error);
        }
      } catch (error) {
        evidence.cleanup.error = describeError(error);
      }
    }
  }

  evidence.verified =
    evidence.error === null &&
    evidence.switchSucceeded &&
    evidence.sameSessionId === true &&
    evidence.modelSwitched === true &&
    evidence.contextPreserved &&
    evidence.cleanup.sessionDeleted;

  return evidence;
}
