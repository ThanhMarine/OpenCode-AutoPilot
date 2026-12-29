import type { NormalizedModel } from '../discovery/types.js';
import {
  FreePolicy,
  computeFreeLease,
  resolveFreeVerificationTtlMs,
  type EligibilityStatus
} from './free-policy.js';

export interface FreeListEntry {
  id: string;
  provider: string;
  providerModelId: string;
  displayName: string;
  eligible: boolean;
  status: EligibilityStatus;
  reason: string;
  evidence: string;
  method: string;
  verifiedAt: string;
  validUntil: string | null;
  remainingMs: number | null;
  pricing: 'free' | 'paid' | 'unknown';
  contextWindow?: number;
  supportsTools?: boolean;
  supportsReasoning?: boolean;
}

export interface FreeListReport {
  generatedAt: string;
  ttlMs: number;
  totalModels: number;
  eligibleCount: number;
  entries: FreeListEntry[];
  disclaimer: string;
}

export interface FreeListOptions {
  includeIneligible?: boolean;
  ttlMs?: number;
  now?: number | (() => number);
}

const DISCLAIMER =
  'Free status is time-bound: verification expires and is re-checked against provider metadata before selection. Expired, paid or unknown models are never eligible.';

export function buildFreeListReport(
  models: NormalizedModel[],
  options: FreeListOptions = {}
): FreeListReport {
  const ttlMs = resolveFreeVerificationTtlMs(options.ttlMs);
  const nowMs =
    typeof options.now === 'function' ? options.now() : options.now ?? Date.now();
  const policy = new FreePolicy({ verificationTtlMs: ttlMs, now: () => nowMs });

  const entries: FreeListEntry[] = [];
  for (const model of models) {
    const evaluation = policy.evaluate(model);
    if (!options.includeIneligible && evaluation.status !== 'ELIGIBLE') continue;
    const lease = computeFreeLease(model.freeStatus, ttlMs, nowMs);
    entries.push({
      id: model.id,
      provider: model.provider,
      providerModelId: model.providerModelId,
      displayName: model.displayName,
      eligible: evaluation.status === 'ELIGIBLE',
      status: evaluation.status,
      reason: evaluation.reason,
      evidence: model.freeStatus.evidence,
      method: model.freeStatus.method,
      verifiedAt: model.freeStatus.verifiedAt,
      validUntil: lease.expiresAt,
      remainingMs: lease.remainingMs,
      pricing: model.pricing,
      ...(model.contextWindow !== undefined ? { contextWindow: model.contextWindow } : {}),
      ...(model.supportsTools !== undefined ? { supportsTools: model.supportsTools } : {}),
      ...(model.supportsReasoning !== undefined
        ? { supportsReasoning: model.supportsReasoning }
        : {})
    });
  }

  return {
    generatedAt: new Date(nowMs).toISOString(),
    ttlMs,
    totalModels: models.length,
    eligibleCount: entries.filter(entry => entry.eligible).length,
    entries,
    disclaimer: DISCLAIMER
  };
}

export function formatFreeListReport(report: FreeListReport): string {
  const lines: string[] = [];
  const ttlHours = report.ttlMs / (60 * 60 * 1000);
  lines.push('OpenCode AutoPilot — verified free models');
  lines.push(`Generated: ${report.generatedAt}`);
  lines.push(
    `Verification TTL: ${Number.isInteger(ttlHours) ? ttlHours : ttlHours.toFixed(2)}h; observed models: ${report.totalModels}; eligible: ${report.eligibleCount}`
  );
  lines.push(report.disclaimer);

  if (report.entries.length === 0) {
    lines.push('');
    lines.push('No verified free models are currently eligible.');
    return lines.join('\n');
  }

  lines.push('');
  lines.push('STATUS | MODEL | VERIFIED | VALID UNTIL | EVIDENCE');
  for (const entry of report.entries) {
    lines.push(
      `${entry.status} | ${entry.id} | ${entry.verifiedAt} | ${entry.validUntil ?? 'unknown'} | ${entry.evidence}`
    );
  }
  return lines.join('\n');
}
