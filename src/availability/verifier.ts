import { spawn } from 'node:child_process';
import type { AvailabilityState } from './states.js';
import { AvailabilityMonitor } from './monitor.js';
import { classifyErrorSignals } from './classification.js';

export interface VerifierConfig {
  testPrompt: string;
  timeoutMs: number;
  requireExplicitAuth: boolean;
  authorizedEnvVar: string;
  delayBetweenMs: number;
}

const DEFAULT_CONFIG: VerifierConfig = {
  testPrompt: 'Say OK if you can respond.',
  timeoutMs: 30000,
  requireExplicitAuth: true,
  authorizedEnvVar: 'AUTHORIZED_TEST',
  delayBetweenMs: 1000
};

export interface ProbeStreamResult {
  stdout: string;
  stderr: string;
}

export type ProbeRunner = (
  modelId: string,
  prompt: string,
  timeoutMs: number
) => Promise<ProbeStreamResult>;

export interface VerifierOptions extends Partial<VerifierConfig> {
  probeRunner?: ProbeRunner;
  sleep?: (ms: number) => Promise<void>;
}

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

interface ProbeExecError extends Error {
  stdout?: string;
  stderr?: string;
  status?: number;
  code?: string;
}

const SAFE_MODEL_ID = /^[A-Za-z0-9._:@/-]+$/;
const SAFE_PROMPT = /^[A-Za-z0-9 .,?!:_'()-]+$/;

function spawnCapture(
  command: string,
  args: string[],
  timeoutMs: number
): Promise<ProbeStreamResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };

    const timer = setTimeout(() => {
      const error = new Error(`Probe timed out after ${timeoutMs}ms`) as ProbeExecError;
      error.code = 'ETIMEDOUT';
      child.kill();
      finish(() => reject(error));
    }, timeoutMs);

    child.stdout?.on('data', (chunk: Buffer | string) => {
      stdout += chunk.toString();
    });
    child.stderr?.on('data', (chunk: Buffer | string) => {
      stderr += chunk.toString();
    });
    child.on('error', error => {
      finish(() => reject(error));
    });
    child.on('close', code => {
      if (code === 0) {
        finish(() => resolve({ stdout, stderr }));
        return;
      }
      const error = new Error(`opencode exited with code ${code ?? 'unknown'}`) as ProbeExecError;
      error.stdout = stdout;
      error.stderr = stderr;
      if (code !== null) error.status = code;
      finish(() => reject(error));
    });
  });
}

/**
 * Default opt-in live probe. It requires an explicit model id and prompt that
 * contain no shell metacharacters. On Windows the `opencode` npm shim is a
 * `.cmd` file, so it is invoked through `cmd.exe` with validated arguments;
 * on POSIX it is executed directly without a shell.
 */
const defaultProbeRunner: ProbeRunner = async (modelId, prompt, timeoutMs) => {
  if (!SAFE_MODEL_ID.test(modelId)) {
    throw new Error('Invalid model id for verification probe');
  }
  if (!SAFE_PROMPT.test(prompt)) {
    throw new Error('Verification prompt contains unsupported characters');
  }

  if (process.platform === 'win32') {
    const commandLine = `opencode run -m "${modelId}" "${prompt}"`;
    return spawnCapture('cmd.exe', ['/d', '/s', '/c', commandLine], timeoutMs);
  }
  return spawnCapture('opencode', ['run', '-m', modelId, prompt], timeoutMs);
};

export class AvailabilityVerifier {
  private monitor: AvailabilityMonitor;
  private config: VerifierConfig;
  private probeRunner: ProbeRunner;
  private sleep: (ms: number) => Promise<void>;

  constructor(monitor: AvailabilityMonitor, options: VerifierOptions = {}) {
    this.monitor = monitor;
    const { probeRunner, sleep, ...config } = options;
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.probeRunner = probeRunner ?? defaultProbeRunner;
    this.sleep = sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
  }

  isAuthorized(): boolean {
    if (!this.config.requireExplicitAuth) return true;
    return process.env[this.config.authorizedEnvVar] === 'true';
  }

  async verify(modelId: string, provider: string): Promise<VerificationResult> {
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
      const probe = await this.probeRunner(
        modelId,
        this.config.testPrompt,
        this.config.timeoutMs
      );
      const output = probe.stdout;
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
      }

      this.monitor.recordFailure(modelId, provider, 'REQUEST_REJECTED', 'Unexpected response', undefined, {
        output: output.slice(0, 500)
      });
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
    } catch (error) {
      const execError = error as ProbeExecError;
      const latencyMs = Date.now() - startTime;
      const { state, reason } = this.classifyError(execError);

      this.monitor.recordFailure(modelId, provider, state, reason, undefined, {
        error: execError.message,
        stdout: execError.stdout?.slice(0, 500),
        stderr: execError.stderr?.slice(0, 500)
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

  private classifyError(error: ProbeExecError): { state: AvailabilityState; reason: string } {
    const classified = classifyErrorSignals({
      message: error.message,
      stderr: error.stderr,
      stdout: error.stdout
    });
    return { state: classified.state, reason: classified.reason };
  }

  async verifyMultiple(
    models: Array<{ modelId: string; provider: string }>
  ): Promise<VerificationResult[]> {
    const results: VerificationResult[] = [];

    for (let i = 0; i < models.length; i++) {
      const { modelId, provider } = models[i]!;
      const result = await this.verify(modelId, provider);
      results.push(result);

      if (i < models.length - 1 && this.config.delayBetweenMs > 0) {
        await this.sleep(this.config.delayBetweenMs);
      }
    }

    return results;
  }
}

export const defaultVerifier = (() => {
  const monitor = new AvailabilityMonitor();
  return new AvailabilityVerifier(monitor);
})();
