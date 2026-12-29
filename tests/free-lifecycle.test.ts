import { describe, it, expect } from 'vitest';
import {
  FreeModelWatch,
  assessFreeModel,
  selectVerifiedReplacement
} from '../src/eligibility/free-lifecycle.js';
import {
  DEFAULT_FREE_VERIFICATION_TTL_MS,
  FreePolicy,
  computeFreeLease
} from '../src/eligibility/free-policy.js';
import type { NormalizedModel } from '../src/discovery/types.js';

const T0 = Date.parse('2026-01-01T00:00:00.000Z');

function model(
  id: string,
  options: {
    status?: NormalizedModel['freeStatus']['status'];
    verifiedAt?: string;
    pricing?: NormalizedModel['pricing'];
  } = {}
): NormalizedModel {
  const provider = id.split('/')[0] ?? 'test';
  const pricing = options.pricing ?? (options.status === 'INELIGIBLE_PAID' ? 'paid' : 'free');
  return {
    id,
    provider,
    providerModelId: id.slice(provider.length + 1),
    displayName: id,
    pricing,
    freeStatus: {
      modelId: id,
      provider,
      status: options.status ?? 'ELIGIBLE',
      evidence: 'metadata verified',
      verifiedAt: options.verifiedAt ?? new Date(T0).toISOString(),
      method: 'api-verification'
    },
    discoveredAt: new Date(T0).toISOString(),
    rawEvidence: {}
  };
}

describe('computeFreeLease / FreePolicy TTL', () => {
  it('marks a fresh eligible verification valid with an expiry timestamp', () => {
    const freeStatus = model('opencode/a').freeStatus;
    const lease = computeFreeLease(freeStatus, 60_000, T0 + 10_000);
    expect(lease.valid).toBe(true);
    expect(lease.expiresAt).toBe('2026-01-01T00:01:00.000Z');
    expect(lease.remainingMs).toBe(50_000);

    const policy = new FreePolicy({ verificationTtlMs: 60_000, now: () => T0 + 10_000 });
    const result = policy.evaluate(model('opencode/a'));
    expect(result.status).toBe('ELIGIBLE');
    expect(result.verificationValidUntil).toBe('2026-01-01T00:01:00.000Z');
  });

  it('makes an expired eligible verification ineligible instead of trusting it', () => {
    const expired = model('opencode/a');
    const policy = new FreePolicy({ verificationTtlMs: 60_000, now: () => T0 + 60_001 });
    const result = policy.evaluate(expired);

    expect(result.status).toBe('INELIGIBLE_UNKNOWN');
    expect(result.reason).toContain('expired');
    expect(result.verificationValidUntil).toBe('2026-01-01T00:01:00.000Z');
  });

  it('fails closed for invalid verification timestamps and pricing mismatch', () => {
    const invalid = model('opencode/a', { verifiedAt: 'not-a-date' });
    const policy = new FreePolicy({ now: () => T0 });
    expect(policy.evaluate(invalid).status).toBe('INELIGIBLE_UNKNOWN');
    expect(policy.evaluate(invalid).reason).toContain('timestamp');

    const mismatch = model('opencode/a', { pricing: 'unknown' });
    expect(policy.evaluate(mismatch).status).toBe('INELIGIBLE_UNKNOWN');
    expect(policy.evaluate(mismatch).reason).toContain('pricing metadata is unknown');
  });

  it('uses a 24h default verification lease', () => {
    expect(DEFAULT_FREE_VERIFICATION_TTL_MS).toBe(24 * 60 * 60 * 1000);
    const lease = computeFreeLease(model('opencode/a').freeStatus, undefined, T0 + 1000);
    expect(lease.valid).toBe(true);
    expect(lease.expiresAt).toBe('2026-01-02T00:00:00.000Z');
  });
});

describe('FreeModelWatch transitions', () => {
  it('reports newly free models on first observation', () => {
    const watch = new FreeModelWatch({ ttlMs: 60_000, now: () => T0 });
    const first = watch.observe([model('opencode/a'), model('opencode/b')]);

    expect(first.eligible.map(m => m.id)).toEqual(['opencode/a', 'opencode/b']);
    expect(first.changes.map(c => c.transition)).toEqual(['newly-free', 'newly-free']);
    expect(watch.wasEverEligible('opencode/a')).toBe(true);
  });

  it('reports a free model that became paid and drops it from eligible', () => {
    const watch = new FreeModelWatch({ ttlMs: 60_000, now: () => T0 });
    watch.observe([model('opencode/a'), model('opencode/b')]);
    const second = watch.observe([
      model('opencode/a', { status: 'INELIGIBLE_PAID', pricing: 'paid' }),
      model('opencode/b')
    ]);

    expect(second.eligible.map(m => m.id)).toEqual(['opencode/b']);
    expect(second.changes).toEqual([
      expect.objectContaining({
        modelId: 'opencode/a',
        transition: 'became-paid',
        currentStatus: 'INELIGIBLE_PAID'
      })
    ]);
  });

  it('reports a removed free model', () => {
    const watch = new FreeModelWatch({ ttlMs: 60_000, now: () => T0 });
    watch.observe([model('opencode/a')]);
    const second = watch.observe([]);

    expect(second.eligible).toHaveLength(0);
    expect(second.changes).toEqual([
      expect.objectContaining({
        modelId: 'opencode/a',
        transition: 'removed',
        currentStatus: 'REMOVED'
      })
    ]);
  });

  it('reports expired verification and newly free after re-verification', () => {
    let now = T0;
    const watch = new FreeModelWatch({ ttlMs: 1_000, now: () => now });
    watch.observe([model('opencode/a')]);

    now = T0 + 2_000;
    const expired = watch.observe([model('opencode/a')]);
    expect(expired.eligible).toHaveLength(0);
    expect(expired.changes[0]).toEqual(
      expect.objectContaining({ modelId: 'opencode/a', transition: 'expired' })
    );

    const refreshed = watch.observe([model('opencode/a', { verifiedAt: new Date(now).toISOString() })]);
    expect(refreshed.eligible.map(m => m.id)).toEqual(['opencode/a']);
    expect(refreshed.changes[0]).toEqual(
      expect.objectContaining({ modelId: 'opencode/a', transition: 'newly-free' })
    );
  });

  it('reports became-unverified when metadata verification is lost', () => {
    const watch = new FreeModelWatch({ ttlMs: 60_000, now: () => T0 });
    watch.observe([model('opencode/a')]);
    const second = watch.observe([
      model('opencode/a', { status: 'INELIGIBLE_UNKNOWN', pricing: 'unknown' })
    ]);

    expect(second.eligible).toHaveLength(0);
    expect(second.changes[0]).toEqual(
      expect.objectContaining({ modelId: 'opencode/a', transition: 'became-unverified' })
    );
  });
});

describe('assessFreeModel / replacement selection', () => {
  const fresh = (id: string) => model(id);
  const options = { ttlMs: 60_000, now: T0 + 10_000 };

  it('keeps a fresh eligible model', () => {
    const assessment = assessFreeModel([fresh('opencode/a'), fresh('opencode/b')], 'opencode/a', options);
    expect(assessment.state).toBe('ELIGIBLE');
    expect(assessment.eligible).toBe(true);
  });

  it('classifies paid, expired, unverified and removed active models', () => {
    const paid = model('openrouter/paid:free', {
      status: 'INELIGIBLE_PAID',
      pricing: 'paid'
    });
    const expired = model('openrouter/expired:free', {
      verifiedAt: new Date(T0 - 120_000).toISOString()
    });
    const unverified = model('openrouter/unknown:free', {
      status: 'INELIGIBLE_UNKNOWN',
      pricing: 'unknown'
    });
    const candidates = [paid, expired, unverified, fresh('opencode/fresh')];

    expect(assessFreeModel(candidates, 'openrouter/paid:free', options).state).toBe('PAID');
    expect(assessFreeModel(candidates, 'openrouter/unknown:free', options).state).toBe('UNVERIFIED');
    expect(assessFreeModel(candidates, 'openrouter/expired:free', options).state).toBe('EXPIRED');
    expect(assessFreeModel(candidates, 'openrouter/gone:free', options).state).toBe('REMOVED');
  });

  it('selects the first verified replacement in ranked order and skips ineligible models', () => {
    const candidates = [
      model('openrouter/paid:free', { status: 'INELIGIBLE_PAID', pricing: 'paid' }),
      model('openrouter/expired:free', {
        verifiedAt: new Date(T0 - 120_000).toISOString()
      }),
      fresh('opencode/first-free'),
      fresh('opencode/second-free')
    ];
    const assessment = assessFreeModel(candidates, 'openrouter/current:free', options);

    expect(assessment.state).toBe('REMOVED');
    expect(assessment.replacement?.id).toBe('opencode/first-free');
  });

  it('returns no replacement when every alternative is ineligible or expired', () => {
    const candidates = [
      model('openrouter/paid:free', { status: 'INELIGIBLE_PAID', pricing: 'paid' }),
      model('opencode/expired-free', {
        verifiedAt: new Date(T0 - 120_000).toISOString()
      })
    ];
    const assessment = assessFreeModel(candidates, 'opencode/current', options);
    expect(assessment.replacement).toBeUndefined();

    expect(
      selectVerifiedReplacement(
        [fresh('opencode/a'), fresh('opencode/b')],
        { ...options, excludeModelId: 'opencode/a' }
      )?.id
    ).toBe('opencode/b');
  });
});
