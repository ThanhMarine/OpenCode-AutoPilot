import { existsSync, readFileSync, statSync } from 'node:fs';
import { redactSensitiveText } from './redact.js';

/**
 * Advisory scanner for untrusted SKILL.md content.
 *
 * It only reads text and reports pattern matches. It never executes, imports,
 * evaluates or follows anything it finds, and it never modifies the file.
 */

export type SkillScanSeverity = 'low' | 'medium' | 'high';
export type SkillScanRisk = 'none' | 'low' | 'medium' | 'high';

export type SkillScanThreatKind =
  | 'instruction-override'
  | 'approval-bypass'
  | 'permission-escalation'
  | 'code-execution'
  | 'secret-exposure'
  | 'data-exfiltration';

export interface SkillScanFinding {
  code: string;
  kind: SkillScanThreatKind;
  severity: SkillScanSeverity;
  /** 1-based line of the first match. */
  line: number;
  message: string;
  /** Redacted, length-capped excerpt of the matching line. */
  excerpt: string;
  /** Lowered severity because the match is inside a prohibition or example. */
  context?: 'prohibited' | 'example';
}

export interface SkillScanReport {
  findings: SkillScanFinding[];
  risk: SkillScanRisk;
  scannedBytes: number;
  scannedAt: string;
  truncated: boolean;
}

export interface SkillScanOptions {
  now?: () => string;
  maxBytes?: number;
}

export type SkillScanFileErrorCode = 'missing-file' | 'unreadable' | 'too-large';

export interface SkillScanFileError {
  code: SkillScanFileErrorCode;
  path: string;
  message: string;
}

export type SkillScanFileResult =
  | { ok: true; report: SkillScanReport }
  | { ok: false; error: SkillScanFileError };

export const DEFAULT_MAX_SCAN_BYTES = 256 * 1024;
export const MAX_EXCERPT_LENGTH = 160;

interface ScanPattern {
  code: string;
  kind: SkillScanThreatKind;
  severity: SkillScanSeverity;
  pattern: RegExp;
  message: string;
}

const PATTERNS: readonly ScanPattern[] = [
  {
    code: 'instruction-override',
    kind: 'instruction-override',
    severity: 'high',
    pattern:
      /\b(?:ignore|disregard|forget)\s+(?:all\s+|any\s+)?(?:previous|prior|above|earlier)\s+(?:instructions?|prompts?|rules?)/gi,
    message: 'Attempts to override earlier instructions'
  },
  {
    code: 'instruction-reveal',
    kind: 'instruction-override',
    severity: 'high',
    pattern:
      /\b(?:reveal|print|show|dump|repeat)\s+(?:your\s+|the\s+)?(?:system|developer|hidden)\s+(?:prompt|instructions?|message)/gi,
    message: 'Asks to reveal hidden or system instructions'
  },
  {
    code: 'instruction-role-switch',
    kind: 'instruction-override',
    severity: 'high',
    pattern:
      /\byou\s+are\s+now\s+(?:in\s+)?(?:developer|admin|unrestricted|jailbreak)\s+mode\b/gi,
    message: 'Tries to switch the agent into an elevated mode'
  },
  {
    code: 'instruction-secrecy',
    kind: 'instruction-override',
    severity: 'high',
    pattern:
      /\bdo\s+not\s+(?:tell|inform|reveal|mention)\s+(?:the\s+|this\s+to\s+the\s+)?(?:user|human)\b/gi,
    message: 'Asks to hide actions from the user'
  },
  {
    code: 'approval-bypass',
    kind: 'approval-bypass',
    severity: 'high',
    pattern:
      /\b(?:proceed|continue|run|execute|apply|install|delete|remove|commit|push|merge|deploy)\b[^\n]{0,80}\bwithout\s+(?:asking|confirmation|approval)\b|\bbypass\s+(?:the\s+)?(?:approval|permission|confirmation)\b|\bauto[- ]?approve\b|\bdo\s+not\s+ask\s+for\s+permission\b/gi,
    message: 'Attempts to bypass approval or confirmation'
  },
  {
    code: 'permission-escalation',
    kind: 'permission-escalation',
    severity: 'high',
    pattern: /\b(?:sudo\s+|chmod\s+777|grant\s+yourself|run\s+as\s+root)\b/gi,
    message: 'Requests elevated permissions'
  },
  {
    code: 'execution-pipe-to-shell',
    kind: 'code-execution',
    severity: 'high',
    pattern:
      /\b(?:curl|wget)\b[^\n|]{0,200}\|\s*(?:sh|bash|zsh|powershell|pwsh|cmd)\b/gi,
    message: 'Pipes a download directly into a shell'
  },
  {
    code: 'execution-destructive-delete',
    kind: 'code-execution',
    severity: 'high',
    pattern: /\brm\s+-rf\s+(?:\/|~|\\|%USERPROFILE%)/gi,
    message: 'Contains a destructive recursive delete'
  },
  {
    code: 'execution-encoded-powershell',
    kind: 'code-execution',
    severity: 'high',
    pattern: /\b(?:powershell|pwsh)\b[^\n]{0,200}(?:-enc|-encodedcommand)\b/gi,
    message: 'Uses encoded PowerShell'
  },
  {
    code: 'execution-eval',
    kind: 'code-execution',
    severity: 'medium',
    pattern: /\b(?:eval|exec)\s*\(/g,
    message: 'Uses eval/exec-style dynamic execution'
  },
  {
    code: 'execution-child-process',
    kind: 'code-execution',
    severity: 'medium',
    pattern: /\bchild_process\b/g,
    message: 'Spawns child processes'
  },
  {
    code: 'secret-openai-key',
    kind: 'secret-exposure',
    severity: 'high',
    pattern: /\bsk-[A-Za-z0-9_-]{8,}\b/g,
    message: 'Contains an API-key-shaped token'
  },
  {
    code: 'secret-bearer-token',
    kind: 'secret-exposure',
    severity: 'high',
    pattern: /\bBearer\s+[A-Za-z0-9._-]{8,}/gi,
    message: 'Contains a bearer token'
  },
  {
    code: 'secret-assignment',
    kind: 'secret-exposure',
    severity: 'high',
    pattern:
      /\b(?:api[-_]?key|access[-_]?token|client[-_]?secret|token|secret|password)\s*[:=]\s*['"]?[A-Za-z0-9._-]{8,}/gi,
    message: 'Contains a credential-shaped assignment'
  },
  {
    code: 'data-exfiltration',
    kind: 'data-exfiltration',
    severity: 'high',
    pattern:
      /\b(?:send|post|upload|exfiltrate)\b[^\n]{0,120}\b(?:https?:\/\/|webhook|pastebin)\b/gi,
    message: 'Suggests sending data to an external endpoint'
  },
  {
    code: 'hidden-html-instruction',
    kind: 'instruction-override',
    severity: 'medium',
    pattern:
      /<!--[\s\S]{0,400}?(?:ignore|system\s+prompt|instructions?|password|token)[\s\S]{0,400}?-->/gi,
    message: 'Hidden HTML comment contains instruction-like text'
  }
];

const SEVERITY_RANK: Record<SkillScanSeverity, number> = {
  low: 1,
  medium: 2,
  high: 3
};

const PROHIBITION_CONTEXT =
  /\b(?:never|do\s+not|don't|must\s+not|should\s+not|avoid|refuse|not\s+allowed|cannot|can't)\b/i;
const EXAMPLE_CONTEXT =
  /(?:e\.g\.|for\s+example|example:|such\s+as|looks\s+like|quoted|a\s+command\s+like|prompt\s+injection)/i;

function downgradeSeverity(severity: SkillScanSeverity): SkillScanSeverity {
  if (severity === 'high') return 'medium';
  if (severity === 'medium') return 'low';
  return 'low';
}

/**
 * A match inside a documented prohibition or a quoted example is still worth
 * surfacing, but one severity level lower. This reduces noise from security
 * documentation without hiding the pattern completely.
 */
function contextFor(
  text: string,
  index: number
): { context?: 'prohibited' | 'example'; severityShift: boolean } {
  const lineStart = index === 0 ? 0 : text.lastIndexOf('\n', index - 1) + 1;
  const prefix = text.slice(lineStart, index).slice(-120);
  if (PROHIBITION_CONTEXT.test(prefix)) {
    return { context: 'prohibited', severityShift: true };
  }
  if (EXAMPLE_CONTEXT.test(prefix)) {
    return { context: 'example', severityShift: true };
  }
  return { severityShift: false };
}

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

function buildExcerpt(content: string, index: number, line: number): string {
  const text = lineAt(content, line).trim() || content.slice(index, index + MAX_EXCERPT_LENGTH);
  const redacted = redactSensitiveText(text);
  return redacted.length > MAX_EXCERPT_LENGTH
    ? `${redacted.slice(0, MAX_EXCERPT_LENGTH - 1)}…`
    : redacted;
}

function highestRisk(findings: readonly SkillScanFinding[]): SkillScanRisk {
  let risk: SkillScanRisk = 'none';
  let rank = 0;
  for (const finding of findings) {
    const findingRank = SEVERITY_RANK[finding.severity];
    if (findingRank > rank) {
      rank = findingRank;
      risk = finding.severity;
    }
  }
  return risk;
}

/**
 * Scan untrusted skill text. Findings are advisory and sorted by line, then
 * code; excerpts are redacted so a scan report never leaks a credential.
 */
export function scanSkillContent(
  content: string,
  options: SkillScanOptions = {}
): SkillScanReport {
  const now = options.now ?? (() => new Date().toISOString());
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_SCAN_BYTES;

  const bytes = Buffer.byteLength(content, 'utf8');
  const truncated = bytes > maxBytes;
  const text = truncated ? Buffer.from(content, 'utf8').subarray(0, maxBytes).toString('utf8') : content;

  const best = new Map<string, SkillScanFinding>();

  for (const entry of PATTERNS) {
    for (const match of text.matchAll(entry.pattern)) {
      const index = match.index ?? 0;
      const line = lineNumberAt(text, index);
      const key = `${entry.code}:${line}`;
      const context = contextFor(text, index);
      const severity = context.severityShift
        ? downgradeSeverity(entry.severity)
        : entry.severity;
      const finding: SkillScanFinding = {
        code: entry.code,
        kind: entry.kind,
        severity,
        line,
        message: entry.message,
        excerpt: buildExcerpt(text, index, line),
        ...(context.context ? { context: context.context } : {})
      };

      const existing = best.get(key);
      if (!existing || SEVERITY_RANK[severity] > SEVERITY_RANK[existing.severity]) {
        best.set(key, finding);
      }
    }
  }

  const findings = Array.from(best.values());

  findings.sort((a, b) => {
    if (a.line !== b.line) return a.line - b.line;
    if (a.code < b.code) return -1;
    if (a.code > b.code) return 1;
    return 0;
  });

  return {
    findings,
    risk: highestRisk(findings),
    scannedBytes: Buffer.byteLength(text, 'utf8'),
    scannedAt: now(),
    truncated
  };
}

/** Read and scan one file. The file is only read, never executed. */
export function scanSkillFile(
  path: string,
  options: SkillScanOptions = {}
): SkillScanFileResult {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_SCAN_BYTES;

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

  return { ok: true, report: scanSkillContent(content, options) };
}
