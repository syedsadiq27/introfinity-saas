const SENSITIVE_KEY_PATTERN =
  /authorization|token|rawtoken|idtoken|refreshtoken|accesstoken|secret|clientsecret|originsecret|purgetoken|password|passwd|passphrase|apikey|api_key|credential|private_key|privatekey|cookie|set-cookie|session|smtppass|email|phone|whatsapp|address|txtvalue/i;
const BEARER_PATTERN = /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi;
const JWT_PATTERN =
  /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g;
const EMAIL_PATTERN = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const SHARED_DOCUMENT_PATH_PATTERN = /(\/v1\/shared-documents\/)([^/?#]+)/gi;
const SENSITIVE_PATH_TOKEN_PATTERN =
  /(\/(?:tokens?|invites?|invitations?|verify|reset-password)\/)([A-Za-z0-9\-._~%+/=]{16,})/gi;

export function redactUrlPathForLog(rawUrl: string): string {
  const withoutFragment = rawUrl.split('#')[0] ?? rawUrl;
  const pathOnly = withoutFragment.split('?')[0] ?? withoutFragment;
  return pathOnly
    .replace(SHARED_DOCUMENT_PATH_PATTERN, '$1[REDACTED_TOKEN]')
    .replace(SENSITIVE_PATH_TOKEN_PATTERN, '$1[REDACTED_TOKEN]');
}

function sanitizeString(value: string): string {
  return value
    .replace(BEARER_PATTERN, 'Bearer [REDACTED]')
    .replace(JWT_PATTERN, '[REDACTED_JWT]')
    .replace(EMAIL_PATTERN, '[REDACTED_EMAIL]')
    .replace(SHARED_DOCUMENT_PATH_PATTERN, '$1[REDACTED_TOKEN]')
    .replace(SENSITIVE_PATH_TOKEN_PATTERN, '$1[REDACTED_TOKEN]');
}

export function redactForLog(value: unknown, key = ''): unknown {
  if (key && SENSITIVE_KEY_PATTERN.test(key)) {
    return '[REDACTED]';
  }
  if (typeof value === 'string') {
    return sanitizeString(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactForLog(item));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [entryKey, entryValue] of Object.entries(
      value as Record<string, unknown>
    )) {
      out[entryKey] = redactForLog(entryValue, entryKey);
    }
    return out;
  }
  return value;
}

export type LogLevel = 'info' | 'warn' | 'error';

export function writeStructuredLog(
  level: LogLevel,
  message: string,
  context: Record<string, unknown> = {}
): void {
  const payload = redactForLog({
    timestamp: new Date().toISOString(),
    level,
    message,
    ...context,
  });
  const line = `${JSON.stringify(payload)}\n`;
  if (level === 'error') {
    process.stderr.write(line);
  } else {
    process.stdout.write(line);
  }
}
