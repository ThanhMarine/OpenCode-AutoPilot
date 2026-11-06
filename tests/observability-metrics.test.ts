import { describe, it, expect } from 'vitest';
import { MetricsCollector } from '../src/observability/metrics.js';

const AT = '2026-11-06T00:00:00.000Z';

describe('MetricsCollector', () => {
  it('increments counters', () => {
    const metrics = new MetricsCollector({ now: () => AT });
    metrics.increment('runs');
    metrics.increment('runs', 2);
    metrics.increment('runs', 0.5);

    expect(metrics.getCounter('runs')).toBe(3.5);
  });

  it('ignores non-finite increments', () => {
    const metrics = new MetricsCollector({ now: () => AT });
    metrics.increment('runs', NaN);
    metrics.increment('runs', Infinity);

    expect(metrics.getCounter('runs')).toBe(0);
  });

  it('sets gauges', () => {
    const metrics = new MetricsCollector({ now: () => AT });
    metrics.gauge('queue', 5);
    metrics.gauge('queue', 2);

    expect(metrics.getGauge('queue')).toBe(2);
  });

  it('resets state', () => {
    const metrics = new MetricsCollector({ now: () => AT });
    metrics.increment('runs');
    metrics.gauge('queue', 5);
    metrics.reset();

    expect(metrics.getCounter('runs')).toBe(0);
    expect(metrics.getGauge('queue')).toBeUndefined();
  });

  it('produces a serializable snapshot', () => {
    const metrics = new MetricsCollector({ now: () => AT });
    metrics.increment('runs', 2);
    metrics.gauge('queue', 5);

    const snapshot = metrics.snapshot();

    expect(snapshot.counters).toEqual({ runs: 2 });
    expect(snapshot.gauges).toEqual({ queue: 5 });
    expect(snapshot.capturedAt).toBe(AT);
    expect(JSON.stringify(snapshot)).toContain('runs');
  });
});
