import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AutoPilotPlugin, retryStatusToErrorEvent } from '../src/plugin/index.js';
import { classifyErrorSignals } from '../src/availability/classification.js';
import type { PluginClientLike } from '../src/plugin/types.js';

let tempDir: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'autopilot-plugin-security-'));
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(tempDir, { recursive: true, force: true });
});

function fakeInput(messages: unknown[] = []): { client: PluginClientLike; directory: string } {
  const client: PluginClientLike = {
    session: {
      fork: vi.fn().mockResolvedValue({ data: { id: 'ses_forked' } }),
      messages: vi.fn().mockResolvedValue({ data: messages }),
      prompt: vi.fn().mockResolvedValue({ data: {} })
    },
    tui: { showToast: vi.fn().mockResolvedValue({}) },
    app: { log: vi.fn().mockResolvedValue({}) }
  };
  return { client, directory: tempDir };
}

function eventSignals(event: ReturnType<typeof retryStatusToErrorEvent>) {
  const error = event.properties?.error;
  return {
    name: error?.name,
    code: error?.data?.code,
    statusCode: error?.data?.statusCode,
    status: error?.data?.status,
    message: error?.data?.message,
    isRetryable: error?.data?.isRetryable
  };
}

describe('session.status retry classification', () => {
  it('does not synthesize a quota error or HTTP status for generic retries', () => {
    const event = retryStatusToErrorEvent('ses_1', {
      type: 'retry',
      message: 'Provider is overloaded, please retry',
      attempt: 2,
      next: 5
    });
    const data = event.properties?.error?.data;

    expect(event.properties?.error?.name).toBe('SessionStatusRetry');
    expect(data?.statusCode).toBeUndefined();
    expect(data?.status).toBeUndefined();
    expect(data?.message).toBe('Provider is overloaded, please retry');
    expect(classifyErrorSignals(eventSignals(event)).state).toBe('PROVIDER_UNAVAILABLE');
  });

  it('classifies retry messages from their actual text', () => {
    const rate = retryStatusToErrorEvent('ses_1', {
      type: 'retry',
      message: '429 Too many requests'
    });
    const quota = retryStatusToErrorEvent('ses_1', {
      type: 'retry',
      message: 'Insufficient credits for this account'
    });

    expect(classifyErrorSignals(eventSignals(rate)).state).toBe('RATE_LIMITED');
    expect(classifyErrorSignals(eventSignals(quota)).state).toBe('QUOTA_EXHAUSTED');
  });

  it('uses a safe fallback message when retry status has no message', () => {
    const event = retryStatusToErrorEvent('ses_1', { type: 'retry' });

    expect(event.properties?.error?.data?.message).toBe('Provider requested a retry');
    expect(classifyErrorSignals(eventSignals(event)).state).toBe('PROVIDER_UNAVAILABLE');
  });
});

describe('plugin logging redaction', () => {
  it('never writes raw event payload credentials to console, app log or toast', async () => {
    const secret = 'sk-live-supersecret123456';
    const input = fakeInput();
    const consoleLog = vi.spyOn(console, 'log').mockImplementation(() => {});
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    const hooks = await AutoPilotPlugin(input, { trackGoals: false });
    await hooks.event?.({
      event: {
        type: 'session.error',
        properties: {
          sessionID: 'ses_secret_error',
          rawLeak: `Bearer ${secret}`,
          error: {
            name: 'APIError',
            data: {
              message: `Authorization: Bearer ${secret}`,
              statusCode: 500,
              isRetryable: false,
              responseHeaders: { authorization: `Bearer ${secret}` },
              responseBody: `api_key=${secret}`
            }
          }
        }
      }
    });

    const appLog = input.client.app?.log as ReturnType<typeof vi.fn>;
    const toast = input.client.tui?.showToast as ReturnType<typeof vi.fn>;
    const captured = [
      ...consoleLog.mock.calls,
      ...consoleWarn.mock.calls,
      ...consoleError.mock.calls,
      ...appLog.mock.calls,
      ...toast.mock.calls
    ]
      .flat()
      .map(value => (typeof value === 'string' ? value : JSON.stringify(value)))
      .join('\n');

    expect(captured).not.toContain(secret);
    expect(captured).not.toContain('Bearer sk-');
    expect(appLog).toHaveBeenCalled();
  });
});
