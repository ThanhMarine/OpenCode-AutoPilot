import { describe, it, expect } from 'vitest';
import { createLogger } from '../src/observability/logger.js';

const AT = '2026-11-06T00:00:00.000Z';

describe('createLogger', () => {
  it('captures entries above min level', () => {
    const entries: unknown[] = [];
    const logger = createLogger({ minLevel: 'warn', now: () => AT, sink: e => entries.push(e) });

    logger.debug('debug msg');
    logger.info('info msg');
    logger.warn('warn msg');
    logger.error('error msg');

    expect(entries).toHaveLength(2);
    expect((entries[0] as { level: string }).level).toBe('warn');
    expect((entries[1] as { level: string }).level).toBe('error');
  });

  it('redacts credential-shaped content in messages and fields', () => {
    const entries: Array<{ message: string; fields?: Record<string, unknown> }> = [];
    const logger = createLogger({ now: () => AT, sink: e => entries.push(e as never) });

    logger.info('token: supersecret', { note: 'password: hunter2hunter2', count: 3 });

    expect(entries[0]?.message).toBe('token=[redacted]');
    expect(entries[0]?.fields?.note).toBe('password=[redacted]');
    expect(entries[0]?.fields?.count).toBe(3);
  });

  it('redacts nested objects, arrays and sensitive keys', () => {
    const entries: Array<{ fields?: Record<string, unknown> }> = [];
    const logger = createLogger({ now: () => AT, sink: e => entries.push(e as never) });

    logger.warn('failure', {
      response: {
        headers: { authorization: 'Bearer top-secret-token-value', accept: 'application/json' },
        body: 'api_key=sk-supersecret123456',
        nested: [{ note: 'password: hunter2hunter2' }]
      }
    });

    const serialized = JSON.stringify(entries[0]?.fields);
    expect(serialized).not.toContain('top-secret-token-value');
    expect(serialized).not.toContain('sk-supersecret123456');
    expect(serialized).not.toContain('hunter2hunter2');
    expect(serialized).toContain('application/json');
    expect(serialized).toContain('[REDACTED]');
  });

  it('supports correlation ids', () => {
    const entries: Array<{ correlationId?: string }> = [];
    const logger = createLogger({ now: () => AT, correlationId: 'corr_1', sink: e => entries.push(e as never) });

    logger.info('hello');

    expect(entries[0]?.correlationId).toBe('corr_1');
  });

  it('withCorrelationId returns a new logger', () => {
    const entries: Array<{ correlationId?: string }> = [];
    const base = createLogger({ now: () => AT, sink: e => entries.push(e as never) });
    const child = base.withCorrelationId('child_1');

    child.info('hi');

    expect(entries[0]?.correlationId).toBe('child_1');
    expect(base.getEntries()).toHaveLength(0);
  });

  it('getEntries returns a copy', () => {
    const logger = createLogger({ now: () => AT });
    logger.info('one');
    const first = logger.getEntries();
    logger.info('two');
    expect(first).toHaveLength(1);
    expect(logger.getEntries()).toHaveLength(2);
  });
});
