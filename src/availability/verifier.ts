import { execSync } from 'node:child_process';
import type { AvailabilityState } from './states.js';
import { AvailabilityMonitor } from './monitor.js';
import { classifyErrorSignals } from './classification.js';

export interface VerifierConfig {
  testPrompt: string;
  timeoutMs: number;
  requireExplicitAuth: boolean;
  authorizedEnvVar: string;
}

const DEFAULT_CONFIG: VerifierConfig = {
  testPrompt: 'Say "OK" if you can respond.',
  timeoutMs: 30000,
  requireExplicitAuth: true,
  authorizedEnvVar: 'AUTHORIZED_TEST'
};

export interface VerificationResult {
  modelId: string;
  provider: string;
  state: AvailabilityState;
  latencyMs: number;
  success: boolean;
  reason: string;
  errorDetails?: Record<string, unknown>;
  verifiedAt: string;
}

interface ExecSyncError extends Error {
  stdout?: Buffer | string;
  stderr?: Buffer | string;
  status?: number;
}

export class AvailabilityVerifier {
  private monitor: AvailabilityMonitor;
  private config: VerifierConfig;

  constructor(monitor: AvailabilityMonitor, config: Partial<VerifierConfig> = {}) {
    this.monitor = monitor;
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  isAuthorized(): boolean {
    if (!this.config.requireExplicitAuth) return true;
    return process.env[this.config.authorizedEnvVar] === 'true';
  }

  verify(modelId: string, provider: string): VerificationResult {
    if (!this.isAuthorized()) {
      return {
        modelId,
        provider,
        state: 'UNKNOWN',
        latencyMs: 0,
        success: false,
        reason: `Verification not authorized. Set ${this.config.authorizedEnvVar}=true to enable.`,
        verifiedAt: new Date().toISOString()
      };
    }

    const startTime = Date.now();
    
    try {
      const output = execSync(
        `opencode run -m "${modelId}" "${this.config.testPrompt.replace(/"/g, '\\"')}"`,
        { 
          encoding: 'utf-8', 
          timeout: this.config.timeoutMs,
          stdio: ['ignore', 'pipe', 'pipe']
        }
      );

      const latencyMs = Date.now() - startTime;
      
      if (output.trim().toLowerCase().includes('ok')) {
        this.monitor.recordSuccess(modelId, provider);
        return {
          modelId,
          provider,
          state: 'AVAILABLE',
          latencyMs,
          success: true,
          reason: 'Test prompt succeeded',
          verifiedAt: new Date().toISOString()
        };
      } else {
        this.monitor.recordFailure(modelId, provider, 'REQUEST_REJECTED', 'Unexpected response', undefined, { output });
        return {
          modelId,
          provider,
          state: 'REQUEST_REJECTED',
          latencyMs,
          success: false,
          reason: 'Model responded but not with expected output',
          errorDetails: { output: output.slice(0, 500) },
          verifiedAt: new Date().toISOString()
        };
      }
    } catch (error) {
      const execError = error as ExecSyncError;
      const latencyMs = Date.now() - startTime;
      const { state, reason } = this.classifyError(execError);
      
      this.monitor.recordFailure(modelId, provider, state, reason, undefined, { 
        error: execError.message,
        stdout: execError.stdout?.toString?.()?.slice(0, 500),
        stderr: execError.stderr?.toString?.()?.slice(0, 500)
      });

      return {
        modelId,
        provider,
        state,
        latencyMs,
        success: false,
        reason,
        errorDetails: { error: execError.message },
        verifiedAt: new Date().toISOString()
      };
    }
  }

  private classifyError(error: ExecSyncError): { state: AvailabilityState; reason: string } {
    const classified = classifyErrorSignals({
      message: error.message,
      stderr: error.stderr?.toString?.(),
      stdout: error.stdout?.toString?.()
    });
    return { state: classified.state, reason: classified.reason };
  }

  verifyMultiple(models: Array<{ modelId: string; provider: string }>): VerificationResult[] {
    const results: VerificationResult[] = [];
    
    for (const { modelId, provider } of models) {
      const result = this.verify(modelId, provider);
      results.push(result);
      
      if (results.length < models.length) {
        // Small delay between verifications
        const start = Date.now();
        while (Date.now() - start < 1000) { /* busy wait */ }
      }
    }
    
    return results;
  }
}

export const defaultVerifier = (() => {
  const monitor = new AvailabilityMonitor();
  return new AvailabilityVerifier(monitor);
})();