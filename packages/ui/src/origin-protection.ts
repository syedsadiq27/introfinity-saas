export const EDGE_ORIGIN_SECRET_HEADER = 'x-edge-origin-secret';

const DEFAULT_EXEMPT_PATHS = ['/api/health', '/healthz'] as const;

export function matchesEdgeOriginSecret(
  provided: string | null | undefined,
  expected: string | null | undefined
): boolean {
  if (!provided || !expected) {
    return false;
  }
  const encoder = new TextEncoder();
  const a = encoder.encode(provided);
  const b = encoder.encode(expected);
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

export function evaluateNextOriginProtection(params: {
  pathname: string;
  providedSecret: string | null | undefined;
  expectedSecret: string | null | undefined;
  exemptPaths?: readonly string[];
}): { allowed: true } | { allowed: false; status: 403 } {
  const expected = params.expectedSecret?.trim();
  if (!expected) {
    return { allowed: true };
  }
  const exempt = params.exemptPaths ?? DEFAULT_EXEMPT_PATHS;
  for (const path of exempt) {
    if (params.pathname === path) {
      return { allowed: true };
    }
  }
  if (matchesEdgeOriginSecret(params.providedSecret, expected)) {
    return { allowed: true };
  }
  return { allowed: false, status: 403 };
}
