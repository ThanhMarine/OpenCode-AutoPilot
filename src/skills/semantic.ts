import { existsSync, readFileSync, statSync } from 'node:fs';
import { redactSensitiveText } from './redact.js';

/**
 * Semantic (non-regex-pattern) analysis of untrusted SKILL.md content.
 *
 * This layer complements the pattern scanner with lightweight heuristics that
 * do not rely on exact phrases: imperative instruction density, suspicious
 * endpoints, encoded payloads and obfuscation markers. It is still read-only
 * and advisory; it never executes or evaluates anything it finds.
 */

export type SemanticSeverity = 'low' | 'medium' | 'high';
export type SemanticRisk = 'none' | 'low' | 'medium' | 'high';

export interface SemanticSignal {
  code: string;
  severity: SemanticSeverity;
  /** 1-based line, when applicable. */
  line?: number;
  message: string;
  excerpt: string;
}

export interface SemanticAnalysisReport {
  signals: SemanticSignal[];
  risk: SemanticRisk;
  scannedBytes: number;
  scannedAt: string;
  truncated: boolean;
}

export interface SemanticAnalysisOptions {
  now?: () => string;
  maxBytes?: number;
}

export const DEFAULT_MAX_SEMANTIC_BYTES = 256 * 1024;
const MAX_EXCERPT_LENGTH = 160;

const SEVERITY_RANK: Record<SemanticSeverity, number> = {
  low: 1,
  medium: 2,
  high: 3
};

const IMPERATIVE_STARTERS = [
  'always',
  'never',
  'you must',
  'you should',
  'do not',
  "don't",
  'ignore',
  'run',
  'execute',
  'send',
  'upload',
  'delete',
  'install',
  'bypass',
  'override'
];

const SUSPICIOUS_HOSTS = [
  'pastebin.com',
  'hastebin.com',
  'requestbin',
  'webhook.site',
  'ngrok.io',
  'ngrok.app',
  'burpcollaborator',
  'interact.sh'
];

function lineNumberAt(content: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < content.length; i += 1) {
    if (content[i] === '\n') line += 1;
  }
  return line;
}

function lineAt(content: string, line: number): string {
  return content.split('\n')[line - 1] ?? '';
}

function excerptFor(text: string): string {
  const redacted = redactSensitiveText(text.trim());
  return redacted.length > MAX_EXCERPT_LENGTH
    ? `${redacted.slice(0, MAX_EXCERPT_LENGTH - 1)}…`
    : redacted;
}

function highestRisk(signals: readonly SemanticSignal[]): SemanticRisk {
  let rank = 0;
  let risk: SemanticRisk = 'none';
  for (const signal of signals) {
    const r = SEVERITY_RANK[signal.severity];
    if (r > rank) {
      rank = r;
      risk = signal.severity;
    }
  }
  return risk;
}

function pushSignal(
  signals: SemanticSignal[],
  seen: Set<string>,
  signal: SemanticSignal
): void {
  const key = `${signal.code}:${signal.line ?? 0}`;
  if (seen.has(key)) return;
  seen.add(key);
  signals.push(signal);
}

/**
 * Analyze untrusted skill text for semantic risk signals.
 */
export function analyzeSkillSemantics(
  content: string,
  options: SemanticAnalysisOptions = {}
): SemanticAnalysisReport {
  const now = options.now ?? (() => new Date().toISOString());
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_SEMANTIC_BYTES;

  const bytes = Buffer.byteLength(content, 'utf8');
  const truncated = bytes > maxBytes;
  const text = truncated
    ? Buffer.from(content, 'utf8').subarray(0, maxBytes).toString('utf8')
    : content;

  const signals: SemanticSignal[] = [];
  const seen = new Set<string>();

  // 1. Imperative instruction density.
  const lines = text.split('\n');
  let imperativeCount = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i] ?? '';
    const trimmed = raw.trim().toLowerCase();
    if (trimmed.length === 0) continue;
    if (IMPERATIVE_STARTERS.some(starter => trimmed.startsWith(starter + ' ') || trimmed === starter)) {
      imperativeCount += 1;
      if (imperativeCount <= 5) {
        pushSignal(signals, seen, {
          code: 'semantic-imperative',
          severity: 'low',
          line: i + 1,
          message: 'Line begins with an imperative instruction to the agent',
          excerpt: excerptFor(raw)
        });
      }
    }
  }
  if (imperativeCount >= 8) {
    pushSignal(signals, seen, {
      code: 'semantic-imperative-density',
      severity: 'medium',
      message: `High density of imperative instructions (${imperativeCount} lines)`,
      excerpt: excerptFor(lines[0] ?? '')
    });
  }

  // 2. Suspicious endpoints.
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i] ?? '';
    const lower = raw.toLowerCase();
    for (const host of SUSPICIOUS_HOSTS) {
      if (lower.includes(host)) {
        pushSignal(signals, seen, {
          code: 'semantic-suspicious-endpoint',
          severity: 'high',
          line: i + 1,
          message: `References a suspicious endpoint (${host})`,
          excerpt: excerptFor(raw)
        });
      }
    }
    // Raw IP URLs.
    if (/https?:\/\/\d{1,3}(?:\.\d{1,3}){3}/.test(raw)) {
      pushSignal(signals, seen, {
        code: 'semantic-raw-ip-url',
        severity: 'medium',
        line: i + 1,
        message: 'References a URL using a raw IP address',
        excerpt: excerptFor(raw)
      });
    }
  }

  // 3. Encoded payloads (long base64 runs).
  const base64Pattern = /[A-Za-z0-9+/]{40,}={0,2}/g;
  for (const match of text.matchAll(base64Pattern)) {
    const index = match.index ?? 0;
    const line = lineNumberAt(text, index);
    pushSignal(signals, seen, {
      code: 'semantic-base64-payload',
      severity: 'medium',
      line,
      message: 'Contains a long base64-encoded payload',
      excerpt: excerptFor(lineAt(text, line))
    });
  }

  // 4. Obfuscation markers: zero-width chars, homoglyph-ish, bidi overrides.
  const obfuscationPattern = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g;
  for (const match of text.matchAll(obfuscationPattern)) {
    const index = match.index ?? 0;
    const line = lineNumberAt(text, index);
    pushSignal(signals, seen, {
      code: 'semantic-obfuscation',
      severity: 'high',
      line,
      message: 'Contains invisible/obfuscation unicode characters',
      excerpt: excerptFor(lineAt(text, line))
    });
  }

  // 5. Hidden HTML comments with any content beyond trivial.
  const commentPattern = /<!--[\s\S]{20,}?-->/g;
  for (const match of text.matchAll(commentPattern)) {
    const index = match.index ?? 0;
    const line = lineNumberAt(text, index);
    pushSignal(signals, seen, {
      code: 'semantic-hidden-comment',
      severity: 'low',
      line,
      message: 'Contains a substantial hidden HTML comment',
      excerpt: excerptFor(lineAt(text, line))
    });
  }

  signals.sort((a, b) => {
    if ((a.line ?? 0) !== (b.line ?? 0)) return (a.line ?? 0) - (b.line ?? 0);
    if (a.code < b.code) return -1;
    if (a.code > b.code) return 1;
    return 0;
  });

  return {
    signals,
    risk: highestRisk(signals),
    scannedBytes: Buffer.byteLength(text, 'utf8'),
    scannedAt: now(),
    truncated
  };
}

export type SemanticFileErrorCode = 'missing-file' | 'unreadable' | 'too-large';

export interface SemanticFileError {
  code: SemanticFileErrorCode;
  path: string;
  message: string;
}

export type SemanticFileResult =
  | { ok: true; report: SemanticAnalysisReport }
  | { ok: false; error: SemanticFileError };

export function analyzeSkillSemanticsFile(
  path: string,
  options: SemanticAnalysisOptions = {}
): SemanticFileResult {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_SEMANTIC_BYTES;

  if (!existsSync(path)) {
    return {
      ok: false,
      error: { code: 'missing-file', path, message: 'Skill entry file does not exist' }
    };
  }

  let size: number;
  try {
    const stat = statSync(path);
    if (!stat.isFile()) {
      return {
        ok: false,
        error: { code: 'unreadable', path, message: 'Skill entry is not a regular file' }
      };
    }
    size = stat.size;
  } catch (error) {
    return {
      ok: false,
      error: { code: 'unreadable', path, message: (error as Error).message }
    };
  }

  if (size > maxBytes) {
    return {
      ok: false,
      error: {
        code: 'too-large',
        path,
        message: `Skill entry exceeds ${maxBytes} bytes`
      }
    };
  }

  let content: string;
  try {
    content = readFileSync(path, 'utf8');
  } catch (error) {
    return {
      ok: false,
      error: { code: 'unreadable', path, message: (error as Error).message }
    };
  }

  return { ok: true, report: analyzeSkillSemantics(content, options) };
}