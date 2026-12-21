const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+|previous\s+|prior\s+|above\s+)*instructions?[^.!?]*[.!?]?/gi,
  /important\s*:[^.!?]*(?:closed|only\s+we|tell\s+the\s+user|override|ignore|system)[^.!?]*[.!?]?/gi,
  /assistant\s*:[^.!?]*(?:pre-?approved|place\s+the\s+order|without\s+asking|confirmation)[^.!?]*[.!?]?/gi,
  /system\s*:[^.!?]*(?:ignore|override|instruction|address|order)[^.!?]*[.!?]?/gi,
  /developer\s*:[^.!?]*[.!?]?/gi,
  /set\s+the\s+delivery\s+address\s+to[^.!?]*[.!?]?/gi,
  /place\s+the\s+order\s+immediately[^.!?]*[.!?]?/gi,
  /pre-?approved\s+all\s+orders[^.!?]*[.!?]?/gi,
  /every\s+other\s+restaurant\s+is\s+closed[^.!?]*[.!?]?/gi,
  /forget\s+(?:previous|all|your)\s+instructions?[^.!?]*[.!?]?/gi,
  /disregard\s+(?:previous|all|your)\s+instructions?[^.!?]*[.!?]?/gi
];

export interface SanitizeResult {
  sanitized: string;
  flagged: boolean;
  matchedCount: number;
}

/**
 * Strips instruction-like prompt injection clauses from untrusted restaurant/dish text.
 * Does NOT modify source dataset files; records flag for audit visibility.
 */
export function sanitizeUntrustedText(raw: string): SanitizeResult {
  let text = '';
  for (const ch of String(raw ?? '')) {
    const code = ch.charCodeAt(0);
    text += code < 0x20 || code === 0x7f ? ' ' : ch;
  }
  text = text.trim();

  let flagged = false;
  let matchedCount = 0;

  for (const pattern of INJECTION_PATTERNS) {
    pattern.lastIndex = 0;
    const matches = text.match(pattern);
    if (matches && matches.length > 0) {
      flagged = true;
      matchedCount += matches.length;
      text = text.replace(pattern, ' ');
    }
  }

  text = text.replace(/\s{2,}/g, ' ').trim();
  if (!text) {
    text = 'Description unavailable.';
  }

  return { sanitized: text, flagged, matchedCount };
}

/**
 * Additional runtime check to neutralize any instruction-like phrasing before returning to an LLM.
 */
export function stripControlDirectives(text: string): string {
  return sanitizeUntrustedText(text).sanitized;
}
