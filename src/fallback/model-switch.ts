import type { NormalizedModel } from '../discovery/types.js';
import { redactSensitiveText } from '../skills/redact.js';

export interface SwitchModelRequest {
  sessionId: string;
  targetModel: NormalizedModel;
}

export interface SwitchModelResult {
  sessionId: string;
  mode: 'switch-model';
}

/**
 * Opt-in verification record produced only by the AUTHORIZED_TEST-gated live
 * probe. A structurally present method is not enough to enable switching.
 */
export interface SwitchModelVerification {
  verified: boolean;
  verifiedAt?: string;
  evidence?: string;
}

export interface SessionModelSwitcher {
  isVerified(): boolean;
  switchModel(request: SwitchModelRequest): Promise<SwitchModelResult>;
}

export type SwitchModelSource = 'client.v2.session.switchModel' | 'client.session.switchModel';

export interface V2SwitchModelInput {
  sessionID: string;
  model: { id: string; providerID: string };
}

export type V2SwitchModelFunction = (
  input: V2SwitchModelInput
) => Promise<{ data?: unknown; error?: unknown }>;

export interface SwitchModelCapability {
  available: boolean;
  verified: boolean;
  source: SwitchModelSource | 'none';
  reason: string;
}

export function resolveSwitchModelCall(client: unknown): {
  source: SwitchModelSource;
  fn: V2SwitchModelFunction;
} | null {
  if (client === null || typeof client !== 'object') return null;
  const root = client as {
    v2?: { session?: { switchModel?: unknown } };
    session?: { switchModel?: unknown };
  };

  if (typeof root.v2?.session?.switchModel === 'function') {
    return {
      source: 'client.v2.session.switchModel',
      fn: root.v2.session.switchModel as V2SwitchModelFunction
    };
  }
  if (typeof root.session?.switchModel === 'function') {
    return {
      source: 'client.session.switchModel',
      fn: root.session.switchModel as V2SwitchModelFunction
    };
  }
  return null;
}

export function inspectSwitchModelCapability(client: unknown): SwitchModelCapability {
  const found = resolveSwitchModelCall(client);
  if (!found) {
    return {
      available: false,
      verified: false,
      source: 'none',
      reason: 'Runtime client does not expose v2 session.switchModel; retain the verified fork path'
    };
  }
  return {
    available: true,
    verified: false,
    source: found.source,
    reason: `${found.source} is structurally present but has not passed the opt-in live probe`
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

export class SdkV2SwitchModelAdapter implements SessionModelSwitcher {
  private readonly fn: V2SwitchModelFunction | null;
  private readonly source: SwitchModelSource | 'none';
  private readonly verification: SwitchModelVerification;

  constructor(client: unknown, verification: SwitchModelVerification) {
    const found = resolveSwitchModelCall(client);
    this.fn = found?.fn ?? null;
    this.source = found?.source ?? 'none';
    this.verification = verification;
  }

  capability(): SwitchModelCapability {
    if (!this.fn) {
      return {
        available: false,
        verified: false,
        source: 'none',
        reason: 'Runtime client does not expose v2 session.switchModel; retain the verified fork path'
      };
    }
    const verified = this.verification.verified === true;
    return {
      available: true,
      verified,
      source: this.source,
      reason: verified
        ? `v2 switchModel verified${this.verification.verifiedAt ? ` at ${this.verification.verifiedAt}` : ''}`
        : `${this.source} is structurally present but has not passed the opt-in live probe`
    };
  }

  isVerified(): boolean {
    return this.capability().verified;
  }

  async switchModel(request: SwitchModelRequest): Promise<SwitchModelResult> {
    if (!this.fn) {
      throw new Error('v2 session.switchModel is not available on the runtime client');
    }
    if (!this.isVerified()) {
      throw new Error('v2 session.switchModel has not been runtime-verified; refusing to use it');
    }

    const response = await this.fn({
      sessionID: request.sessionId,
      model: {
        id: request.targetModel.providerModelId,
        providerID: request.targetModel.provider
      }
    });

    if (response?.error) {
      throw new Error(`v2 session.switchModel failed: ${describeError(response.error)}`);
    }

    return { sessionId: request.sessionId, mode: 'switch-model' };
  }
}
