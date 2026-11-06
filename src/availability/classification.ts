import type { AvailabilityState } from './states.js';

/**
 * Signals available from an OpenCode `session.error` event or from a CLI
 * failure. Structured signals (statusCode/headers) are preferred; text is a
 * fallback for providers that only surface a message.
 */
export interface ErrorSignals {
  name?: string;
  code?: string;
  statusCode?: number;
  status?: number;
  message?: string;
  responseBody?: string;
  responseHeaders?: Record<string, string>;
  isRetryable?: boolean;
  stdout?: string;
  stderr?: string;
}

export interface ClassifiedError {
  state: AvailabilityState;
  reason: string;
  retryAfterMs?: number;
  /**
   * True when the failure must NOT trigger model fallback (user abort, output
   * length limit). Falling back would replay work or hide the user's intent.
   */
  ignore?: boolean;
}

function readRetryAfterMs(headers: Record<string, string> | undefined): number | undefined {
  if (!headers) return undefined;

  const raw = headers['retry-after'] ?? headers['Retry-After'] ?? headers['x-ratelimit-reset-after'];
  if (!raw) return undefined;

  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds > 0) return Math.round(seconds * 1000);

  const date = Date.parse(raw);
  if (Number.isFinite(date)) {
    const delta = date - Date.now();
    return delta > 0 ? delta : undefined;
  }

  return undefined;
}

  function textSignals(input: ErrorSignals): string {
  const parts = [input.name, input.code, input.message, input.responseBody, input.stdout, input.stderr];
  return parts
    .filter((value): value is string => typeof value === 'string' && value.length > 0)
    .join(' ')
    .toLowerCase();
}

/**
 * Classifies a provider failure into an AvailabilityState.
 * Verified against the installed SDK's `ApiError` shape (1.19.5):
 *   { name, data: { message, statusCode?, isRetryable, responseHeaders?, responseBody? } }
 */
export function classifyErrorSignals(input: ErrorSignals): ClassifiedError {
  if (input.name === 'MessageAbortedError') {
    return { state: 'REQUEST_REJECTED', reason: 'Request aborted by user', ignore: true };
  }
  if (input.name === 'MessageOutputLengthError') {
    return { state: 'REQUEST_REJECTED', reason: 'Model output length limit reached', ignore: true };
  }
  if (input.name === 'ProviderAuthError') {
    return { state: 'AUTH_ERROR', reason: 'Provider authentication failed' };
  }

  const text = textSignals(input);
  const status = input.statusCode ?? input.status;

  if (status === 429) {
    return {
      state: 'RATE_LIMITED',
      reason: 'Rate limited by provider',
      retryAfterMs: readRetryAfterMs(input.responseHeaders)
    };
  }
  if (status === 402) {
    return { state: 'QUOTA_EXHAUSTED', reason: 'Quota exhausted' };
  }
  if (status === 401) {
    return { state: 'AUTH_ERROR', reason: 'Authentication failed' };
  }
  if (status === 403) {
    if (/(quota|exhausted|insufficient|billing|credit)/.test(text)) {
      return { state: 'QUOTA_EXHAUSTED', reason: 'Quota exhausted (403)' };
    }
    return { state: 'REQUEST_REJECTED', reason: 'Request rejected (403)' };
  }
  if (status === 404) {
    return { state: 'MODEL_UNAVAILABLE', reason: 'Model not available' };
  }
  if (status === 408) {
    return { state: 'REQUEST_REJECTED', reason: 'Request timeout' };
  }
  if (typeof status === 'number' && status >= 500) {
    return { state: 'PROVIDER_UNAVAILABLE', reason: `Provider unavailable (${status})` };
  }

  if (/(rate limit|too many requests|429)/.test(text)) {
    return { state: 'RATE_LIMITED', reason: 'Rate limited by provider' };
  }
  if (/(quota|exhausted|insufficient credits|billing)/.test(text)) {
    return { state: 'QUOTA_EXHAUSTED', reason: 'Quota exhausted' };
  }
  if (/(unauthorized|invalid api key|authentication|401)/.test(text)) {
    return { state: 'AUTH_ERROR', reason: 'Authentication failed' };
  }
  if (/(model not found|model unavailable|model not available|does not exist)/.test(text)) {
    return { state: 'MODEL_UNAVAILABLE', reason: 'Model not available' };
  }
  if (/provider.*(unavailable|down|offline|503|502)/.test(text)) {
    return { state: 'PROVIDER_UNAVAILABLE', reason: 'Provider unavailable' };
  }
  if (/(timeout|timed out)/.test(text)) {
    return { state: 'REQUEST_REJECTED', reason: 'Request timeout' };
  }
  if (/(rejected|refused|403|forbidden)/.test(text)) {
    return { state: 'REQUEST_REJECTED', reason: 'Request rejected' };
  }

  const detail = input.message?.slice(0, 200) ?? 'no details';
  return { state: 'UNKNOWN', reason: `Unknown error: ${detail}` };
}
