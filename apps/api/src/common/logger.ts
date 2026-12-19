const SENSITIVE_KEY_PATTERN =
  /authorization|token|secret|password|passwd|apikey|api_key|credential|private_key|cookie|session/i;
const BEARER_PATTERN = /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi;
const JWT_PATTERN =
  /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g;

function sanitizeString(value: string): string {
  return value
    .replace(BEARER_PATTERN, 'Bearer [REDACTED]')
    .replace(JWT_PATTERN, '[REDACTED_JWT]');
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
