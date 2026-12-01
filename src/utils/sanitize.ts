/**
 * Sanitizes untrusted text input by stripping null bytes and trimming control characters
 * while preserving Devanagari and standard Unicode characters.
 */
export function sanitizeText(input: string, maxLength = 2000): string {
  return input
    .replace(/\0/g, '')
    .replace(/[\u0001-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLength);
}

/**
 * Masks sensitive values before logging.
 */
export function redactSensitive(text: string): string {
  return text
    .replace(/\b\d{12}\b/g, '[REDACTED_AADHAAR]')
    .replace(/Bearer\s+[A-Za-z0-9\-_.]+/gi, 'Bearer [REDACTED_TOKEN]');
}
