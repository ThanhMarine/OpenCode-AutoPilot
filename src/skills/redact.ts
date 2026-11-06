/**
 * Credential redaction shared by usage tracking and content scanning.
 * These helpers only inspect text; they never resolve or use a credential.
 */

const REDACTION_PATTERNS: ReadonlyArray<[RegExp, string]> = [
  [/\bsk-[A-Za-z0-9_-]{8,}\b/g, '[redacted]'],
  [/\b(Bearer\s+)[A-Za-z0-9._-]{8,}/gi, '$1[redacted]'],
  [/\b(api[-_]?key|access[-_]?token|client[-_]?secret|token|secret|password)\s*[:=]\s*[^\s]+/gi, '$1=[redacted]']
];

const SECRET_TESTERS: readonly RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{8,}\b/,
  /\bBearer\s+[A-Za-z0-9._-]{8,}/i,
  /\b(?:api[-_]?key|access[-_]?token|client[-_]?secret|token|secret|password)\s*[:=]\s*['"]?[A-Za-z0-9._-]{8,}/i
];

/** Redact credential-shaped fragments from untrusted free-form text. */
export function redactSensitiveText(value: string): string {
  let result = value;
  for (const [pattern, replacement] of REDACTION_PATTERNS) {
    result = result.replace(pattern, replacement);
  }
  return result;
}

/** True when text contains something that looks like an actual credential. */
export function containsSensitiveText(value: string): boolean {
  return SECRET_TESTERS.some(pattern => pattern.test(value));
}
