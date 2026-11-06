/**
 * In-memory metrics collector for production observability.
 *
 * Counters are monotonically increasing; gauges hold the last value. A snapshot
 * returns a plain JSON-serializable object so it can be logged or exposed.
 */

export interface MetricsSnapshot {
  counters: Record<string, number>;
  gauges: Record<string, number>;
  capturedAt: string;
}

export class MetricsCollector {
  private readonly counters = new Map<string, number>();
  private readonly gauges = new Map<string, number>();
  private readonly now: () => string;

  constructor(options: { now?: () => string } = {}) {
    this.now = options.now ?? (() => new Date().toISOString());
  }

  increment(name: string, value = 1): void {
    if (!Number.isFinite(value)) return;
    const current = this.counters.get(name) ?? 0;
    this.counters.set(name, current + value);
  }

  gauge(name: string, value: number): void {
    if (!Number.isFinite(value)) return;
    this.gauges.set(name, value);
  }

  getCounter(name: string): number {
    return this.counters.get(name) ?? 0;
  }

  getGauge(name: string): number | undefined {
    return this.gauges.get(name);
  }

  reset(): void {
    this.counters.clear();
    this.gauges.clear();
  }

  snapshot(): MetricsSnapshot {
    const counters: Record<string, number> = {};
    for (const [key, value] of this.counters) counters[key] = value;
    const gauges: Record<string, number> = {};
    for (const [key, value] of this.gauges) gauges[key] = value;
    return {
      counters,
      gauges,
      capturedAt: this.now()
    };
  }
}