import { describe, it, expect } from 'vitest';
import { classifyErrorSignals } from '../src/availability/classification.js';

describe('classifyErrorSignals — structured provider errors', () => {
  it('maps 429 to RATE_LIMITED and reads Retry-After seconds', () => {
    const result = classifyErrorSignals({
      name: 'APIError',
      statusCode: 429,
      message: 'Too many requests',
      isRetryable: true,
      responseHeaders: { 'retry-after': '12' }
    });

    expect(result.state).toBe('RATE_LIMITED');
    expect(result.retryAfterMs).toBe(12000);
  });

  it('maps 402 to QUOTA_EXHAUSTED', () => {
    const result = classifyErrorSignals({ name: 'APIError', statusCode: 402, isRetryable: false });
    expect(result.state).toBe('QUOTA_EXHAUSTED');
  });

  it('maps 401 to AUTH_ERROR', () => {
    const result = classifyErrorSignals({ name: 'APIError', statusCode: 401, isRetryable: false });
    expect(result.state).toBe('AUTH_ERROR');
  });

  it('maps 403 with quota text to QUOTA_EXHAUSTED', () => {
    const result = classifyErrorSignals({
      name: 'APIError',
      statusCode: 403,
      message: 'Insufficient credits',
      isRetryable: false
    });
    expect(result.state).toBe('QUOTA_EXHAUSTED');
  });

  it('maps 403 without quota text to REQUEST_REJECTED', () => {
    const result = classifyErrorSignals({
      name: 'APIError',
      statusCode: 403,
      message: 'Forbidden',
      isRetryable: false
    });
    expect(result.state).toBe('REQUEST_REJECTED');
  });

  it('maps 404 to MODEL_UNAVAILABLE', () => {
    const result = classifyErrorSignals({ name: 'APIError', statusCode: 404, isRetryable: false });
    expect(result.state).toBe('MODEL_UNAVAILABLE');
  });

  it('maps 5xx to PROVIDER_UNAVAILABLE', () => {
    const result = classifyErrorSignals({ name: 'APIError', statusCode: 503, isRetryable: true });
    expect(result.state).toBe('PROVIDER_UNAVAILABLE');
  });

  it('maps ProviderAuthError by name even without a status code', () => {
    const result = classifyErrorSignals({ name: 'ProviderAuthError', message: 'bad key' });
    expect(result.state).toBe('AUTH_ERROR');
  });
});

describe('classifyErrorSignals — non-fallback errors', () => {
  it('ignores user aborts so no model switch is attempted', () => {
    const result = classifyErrorSignals({ name: 'MessageAbortedError', message: 'aborted' });
    expect(result.ignore).toBe(true);
  });

  it('ignores output-length errors', () => {
    const result = classifyErrorSignals({ name: 'MessageOutputLengthError' });
    expect(result.ignore).toBe(true);
  });
});

describe('classifyErrorSignals — text fallback', () => {
  it('classifies rate-limit text when no status code is available', () => {
    const result = classifyErrorSignals({ message: 'provider returned 429 too many requests' });
    expect(result.state).toBe('RATE_LIMITED');
  });

  it('classifies CLI stderr', () => {
    const result = classifyErrorSignals({ stderr: 'Error: insufficient credits' });
    expect(result.state).toBe('QUOTA_EXHAUSTED');
  });

  it('classifies the captured real session.error payload as UNKNOWN', () => {
    const result = classifyErrorSignals({
      name: 'UnknownError',
      message: 'Unexpected server error. Check server logs for details.'
    });
    expect(result.state).toBe('UNKNOWN');
  });
});

describe('classifyErrorSignals — provider error code variants', () => {
  it('maps QUOTA_EXHAUSTED code to QUOTA_EXHAUSTED state', () => {
    const result = classifyErrorSignals({ name: 'APIError', code: 'QUOTA_EXHAUSTED', message: 'Quota exceeded' });
    expect(result.state).toBe('QUOTA_EXHAUSTED');
  });

  it('maps INSUFFICIENT_QUOTA code to QUOTA_EXHAUSTED state', () => {
    const result = classifyErrorSignals({ name: 'APIError', code: 'insufficient_quota', message: 'Insufficient quota remaining' });
    expect(result.state).toBe('QUOTA_EXHAUSTED');
  });

  it('maps RATE_LIMITED code to RATE_LIMITED state', () => {
    const result = classifyErrorSignals({ name: 'APIError', code: 'RATE_LIMITED', message: 'Too many requests' });
    expect(result.state).toBe('RATE_LIMITED');
  });

  it('maps AUTH_FAILED code to AUTH_ERROR state', () => {
    const result = classifyErrorSignals({ name: 'APIError', code: 'auth_failed', message: 'Authentication failed' });
    expect(result.state).toBe('AUTH_ERROR');
  });

  it('maps MODEL_NOT_FOUND code to MODEL_UNAVAILABLE state', () => {
    const result = classifyErrorSignals({ name: 'APIError', code: 'MODEL_NOT_FOUND', message: 'Model not found' });
    expect(result.state).toBe('MODEL_UNAVAILABLE');
  });

  it('maps PROVIDER_UNAVAILABLE code to PROVIDER_UNAVAILABLE state', () => {
    const result = classifyErrorSignals({ name: 'APIError', code: 'provider_unavailable', message: 'Provider is down' });
    expect(result.state).toBe('PROVIDER_UNAVAILABLE');
  });

  it('maps REQUEST_TIMEOUT code to REQUEST_REJECTED state', () => {
    const result = classifyErrorSignals({ name: 'APIError', code: 'request_timeout', message: 'Request timed out' });
    expect(result.state).toBe('REQUEST_REJECTED');
  });

  it('maps FORBIDDEN code to REQUEST_REJECTED state', () => {
    const result = classifyErrorSignals({ name: 'APIError', code: 'forbidden', message: 'Access forbidden' });
    expect(result.state).toBe('REQUEST_REJECTED');
  });

  it('treats isRetryable=true as PROVIDER_UNAVAILABLE when no specific match', () => {
    const result = classifyErrorSignals({ name: 'APIError', message: 'Something went wrong', isRetryable: true });
    expect(result.state).toBe('PROVIDER_UNAVAILABLE');
  });

  it('code matches are checked before status code matches', () => {
    // status 402 would normally map to QUOTA_EXHAUSTED, but a RATE_LIMITED code
    // should take precedence because it is more specific.
    const result = classifyErrorSignals({ name: 'APIError', statusCode: 402, code: 'RATE_LIMITED', message: 'Rate limited' });
    expect(result.state).toBe('RATE_LIMITED');
  });
});
