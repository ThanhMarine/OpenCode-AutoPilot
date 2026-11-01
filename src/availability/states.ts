export type AvailabilityState = 
  | 'AVAILABLE'
  | 'RATE_LIMITED'
  | 'QUOTA_EXHAUSTED'
  | 'PROVIDER_UNAVAILABLE'
  | 'MODEL_UNAVAILABLE'
  | 'AUTH_ERROR'
  | 'REQUEST_REJECTED'
  | 'UNKNOWN'
  | 'COOLDOWN';

export interface AvailabilityStatus {
  modelId: string;
  provider: string;
  state: AvailabilityState;
  previousState?: AvailabilityState;
  changedAt: string;
  reason: string;
  retryAfterMs?: number;
  cooldownUntil?: string;
  errorDetails?: Record<string, unknown>;
}

export interface StateTransition {
  from: AvailabilityState;
  to: AvailabilityState;
  allowed: boolean;
  reason?: string;
}

export const STATE_TRANSITIONS: StateTransition[] = [
  { from: 'AVAILABLE', to: 'RATE_LIMITED', allowed: true },
  { from: 'AVAILABLE', to: 'QUOTA_EXHAUSTED', allowed: true },
  { from: 'AVAILABLE', to: 'PROVIDER_UNAVAILABLE', allowed: true },
  { from: 'AVAILABLE', to: 'MODEL_UNAVAILABLE', allowed: true },
  { from: 'AVAILABLE', to: 'AUTH_ERROR', allowed: true },
  { from: 'AVAILABLE', to: 'REQUEST_REJECTED', allowed: true },
  { from: 'AVAILABLE', to: 'UNKNOWN', allowed: true },
  { from: 'AVAILABLE', to: 'COOLDOWN', allowed: true },
  { from: 'RATE_LIMITED', to: 'AVAILABLE', allowed: true },
  { from: 'RATE_LIMITED', to: 'COOLDOWN', allowed: true },
  { from: 'RATE_LIMITED', to: 'QUOTA_EXHAUSTED', allowed: true },
  { from: 'QUOTA_EXHAUSTED', to: 'AVAILABLE', allowed: true },
  { from: 'QUOTA_EXHAUSTED', to: 'COOLDOWN', allowed: true },
  { from: 'PROVIDER_UNAVAILABLE', to: 'AVAILABLE', allowed: true },
  { from: 'PROVIDER_UNAVAILABLE', to: 'COOLDOWN', allowed: true },
  { from: 'MODEL_UNAVAILABLE', to: 'AVAILABLE', allowed: true },
  { from: 'MODEL_UNAVAILABLE', to: 'COOLDOWN', allowed: true },
  { from: 'AUTH_ERROR', to: 'AVAILABLE', allowed: true },
  { from: 'AUTH_ERROR', to: 'COOLDOWN', allowed: true },
  { from: 'REQUEST_REJECTED', to: 'AVAILABLE', allowed: true },
  { from: 'REQUEST_REJECTED', to: 'COOLDOWN', allowed: true },
  { from: 'UNKNOWN', to: 'AVAILABLE', allowed: true },
  { from: 'UNKNOWN', to: 'COOLDOWN', allowed: true },
  { from: 'COOLDOWN', to: 'AVAILABLE', allowed: true },
  { from: 'COOLDOWN', to: 'RATE_LIMITED', allowed: true },
  { from: 'COOLDOWN', to: 'QUOTA_EXHAUSTED', allowed: true },
  { from: 'COOLDOWN', to: 'PROVIDER_UNAVAILABLE', allowed: true },
  { from: 'COOLDOWN', to: 'MODEL_UNAVAILABLE', allowed: true },
  { from: 'COOLDOWN', to: 'AUTH_ERROR', allowed: true },
  { from: 'COOLDOWN', to: 'REQUEST_REJECTED', allowed: true },
  { from: 'COOLDOWN', to: 'UNKNOWN', allowed: true },
];

export function isValidTransition(from: AvailabilityState, to: AvailabilityState): boolean {
  if (from === to) return true;
  return STATE_TRANSITIONS.some(t => t.from === from && t.to === to && t.allowed);
}

export const TRANSIENT_STATES: AvailabilityState[] = [
  'RATE_LIMITED',
  'PROVIDER_UNAVAILABLE',
  'MODEL_UNAVAILABLE',
  'REQUEST_REJECTED',
  'UNKNOWN'
];

export const PERMANENT_STATES: AvailabilityState[] = [
  'QUOTA_EXHAUSTED',
  'AUTH_ERROR'
];

export const COOLDOWN_STATES: AvailabilityState[] = ['COOLDOWN'];

export function isTransientState(state: AvailabilityState): boolean {
  return TRANSIENT_STATES.includes(state);
}

export function isPermanentState(state: AvailabilityState): boolean {
  return PERMANENT_STATES.includes(state);
}

export function isCooldownState(state: AvailabilityState): boolean {
  return COOLDOWN_STATES.includes(state);
}

export function getDefaultRetryDelay(state: AvailabilityState, attempt: number): number {
  const baseDelays: Record<AvailabilityState, number> = {
    'RATE_LIMITED': 60000,
    'QUOTA_EXHAUSTED': 3600000,
    'PROVIDER_UNAVAILABLE': 30000,
    'MODEL_UNAVAILABLE': 60000,
    'AUTH_ERROR': 0,
    'REQUEST_REJECTED': 10000,
    'UNKNOWN': 10000,
    'AVAILABLE': 0,
    'COOLDOWN': 0
  };

  const base = baseDelays[state] ?? 10000;
  if (base === 0) return 0;
  return Math.min(base * Math.pow(2, attempt), 3600000);
}