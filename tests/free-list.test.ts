import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { buildFreeListReport, formatFreeListReport } from '../src/eligibility/free-list.js';
import type { NormalizedModel } from '../src/discovery/types.js';

const T0 = Date.parse('2026-01-01T00:00:00.000Z');
const TTL = 60 * 60 * 1000;

function model(
  id: string,
  options: {
    status?: NormalizedModel['freeStatus']['status'];
    verifiedAt?: string;
    pricing?: NormalizedModel['pricing'];
  } = {}
): NormalizedModel {
  const provider = id.split('/')[0] ?? 'test';
  return {
    id,
    provider,
    providerModelId: id.slice(provider.length + 1),
    displayName: id,
    pricing: options.pricing ?? 'free',
    contextWindow: 128000,
    supportsTools: true,
    freeStatus: {
      modelId: id,
      provider,
      status: options.status ?? 'ELIGIBLE',
      evidence: 'metadata verified zero price',
      verifiedAt: options.verifiedAt ?? new Date(T0).toISOString(),
      method: 'api-verification'
    },
    discoveredAt: new Date(T0).toISOString(),
    rawEvidence: {}
  };
}

describe('buildFreeListReport', () => {
  it('lists only fresh eligible models by default with evidence and expiry', () => {
    const models = [
      model('opencode/a-free'),
      model('openrouter/b:free', {
        verifiedAt: new Date(T0 - TTL * 2).toISOString()
      }),
      model('openrouter/paid:free', { status: 'INELIGIBLE_PAID', pricing: 'paid' }),
      model('openrouter/unknown:free', { status: 'INELIGIBLE_UNKNOWN', pricing: 'unknown' })
    ];
    const report = buildFreeListReport(models, { ttlMs: TTL, now: T0 + 1000 });

    expect(report.totalModels).toBe(4);
    expect(report.eligibleCount).toBe(1);
    expect(report.entries).toHaveLength(1);
    expect(report.entries[0]).toEqual(
      expect.objectContaining({
        id: 'opencode/a-free',
        eligible: true,
        status: 'ELIGIBLE',
        evidence: 'metadata verified zero price',
        verifiedAt: new Date(T0).toISOString(),
        validUntil: new Date(T0 + TTL).toISOString(),
        method: 'api-verification'
      })
    );
    expect(report.disclaimer).toContain('time-bound');
  });

  it('shows expired and ineligible models only when explicitly requested', () => {
    const models = [
      model('opencode/expired-free', { verifiedAt: new Date(T0 - TTL * 2).toISOString() }),
      model('openrouter/paid:free', { status: 'INELIGIBLE_PAID', pricing: 'paid' })
    ];
    const report = buildFreeListReport(models, {
      ttlMs: TTL,
      now: T0,
      includeIneligible: true
    });

    expect(report.entries).toHaveLength(2);
    expect(report.eligibleCount).toBe(0);
    const expired = report.entries.find(entry => entry.id === 'opencode/expired-free');
    expect(expired?.eligible).toBe(false);
    expect(expired?.reason).toContain('expired');
    const paid = report.entries.find(entry => entry.id === 'openrouter/paid:free');
    expect(paid?.status).toBe('INELIGIBLE_PAID');
  });

  it('is JSON-serializable without leaking unexpected fields', () => {
    const report = buildFreeListReport([model('opencode/a-free')], { ttlMs: TTL, now: T0 });
    const roundTrip = JSON.parse(JSON.stringify(report)) as typeof report;
    expect(roundTrip.entries[0]?.id).toBe('opencode/a-free');
    expect(roundTrip.entries[0]?.provider).toBe('opencode');
    expect(roundTrip.generatedAt).toBe(new Date(T0).toISOString());
  });
});

describe('formatFreeListReport', () => {
  it('prints eligible entries with status and validity', () => {
    const report = buildFreeListReport([model('opencode/a-free')], { ttlMs: TTL, now: T0 });
    const text = formatFreeListReport(report);

    expect(text).toContain('verified free models');
    expect(text).toContain('eligible: 1');
    expect(text).toContain('ELIGIBLE | opencode/a-free');
    expect(text).toContain(new Date(T0 + TTL).toISOString());
  });

  it('prints a clear empty message when nothing is eligible', () => {
    const report = buildFreeListReport(
      [model('openrouter/paid:free', { status: 'INELIGIBLE_PAID', pricing: 'paid' })],
      { ttlMs: TTL, now: T0 }
    );
    const text = formatFreeListReport(report);

    expect(text).toContain('No verified free models are currently eligible.');
    expect(text).not.toContain('openrouter/paid:free');
  });
});

describe('list-free CLI help', () => {
  it('prints usage without requiring build output or network', () => {
    const script = resolve(process.cwd(), 'scripts', 'list-free-models.mjs');
    const result = spawnSync(process.execPath, [script, '--help'], { encoding: 'utf8' });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain('Usage: npm run list-free');
    expect(result.stdout).toContain('--json');
  });

  it('rejects unknown options with a non-zero exit code', () => {
    const script = resolve(process.cwd(), 'scripts', 'list-free-models.mjs');
    const result = spawnSync(process.execPath, [script, '--bogus'], { encoding: 'utf8' });

    expect(result.status).toBe(2);
  });
});
