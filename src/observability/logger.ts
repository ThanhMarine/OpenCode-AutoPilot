import { redactSensitiveText } from '../skills/redact.js';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40
};

export interface LogEntry {
  level: LogLevel;
  message: string;
  timestamp: string;
  correlationId?: string;
  fields?: Record<string, unknown>;
}

export interface LoggerOptions {
  minLevel?: LogLevel;
  now?: () => string;
  sink?: (entry: LogEntry) => void;
  correlationId?: string;
  redact?: boolean;
}

export interface Logger {
  debug(message: string, fields?: Record<string, unknown>): void;
  info(message: string, fields?: Record<string, unknown>): void;
  warn(message: string, fields?: Record<string, unknown>): void;
  error(message: string, fields?: Record<string, unknown>): void;
  withCorrelationId(id: string): Logger;
  getEntries(): LogEntry[];
}

/**
 * A tiny structured logger. Output is JSON lines through an injectable sink so
 * tests can capture entries without touching stdout. Free-form messages and
 * field values are redacted for credential-shaped fragments.
 */
export function createLogger(options: LoggerOptions = {}): Logger {
  const minLevel = options.minLevel ?? 'info';
  const now = options.now ?? (() => new Date().toISOString());
  const sink = options.sink ?? (() => { /* noop */ });
  const baseCorrelationId = options.correlationId;
  const redact = options.redact ?? true;
  const entries: LogEntry[] = [];

  function emit(level: LogLevel, message: string, fields?: Record<string, unknown>) {
    if (LEVEL_RANK[level] < LEVEL_RANK[minLevel]) return;

    const safeMessage = redact ? redactSensitiveText(message) : message;
    const safeFields = fields ? scrubFields(fields, redact) : undefined;

    const entry: LogEntry = {
      level,
      message: safeMessage,
      timestamp: now(),
      ...(baseCorrelationId ? { correlationId: baseCorrelationId } : {}),
      ...(safeFields && Object.keys(safeFields).length > 0 ? { fields: safeFields } : {})
    };

    entries.push(entry);
    sink(entry);
  }

  const logger: Logger = {
    debug: (message, fields) => emit('debug', message, fields),
    info: (message, fields) => emit('info', message, fields),
    warn: (message, fields) => emit('warn', message, fields),
    error: (message, fields) => emit('error', message, fields),
    withCorrelationId: id =>
      createLogger({
        minLevel,
        now,
        sink,
        correlationId: id,
        redact
      }),
    getEntries: () => entries.map(entry => ({ ...entry }))
  };

  return logger;
}

function scrubFields(
  fields: Record<string, unknown>,
  redact: boolean
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (typeof value === 'string') {
      out[key] = redact ? redactSensitiveText(value) : value;
    } else if (Array.isArray(value)) {
      out[key] = (value as unknown[]).map(item =>
        typeof item === 'string'
          ? (redact ? redactSensitiveText(item) : item)
          : item
      );
    } else if (value !== null && typeof value === 'object') {
      out[key] = scrubFields(value as Record<string, unknown>, redact);
    } else {
      out[key] = value;
    }
  }
  return out;
}