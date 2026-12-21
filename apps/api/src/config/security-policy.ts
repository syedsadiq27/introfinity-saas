export type EmailProviderKind =
  'local' | 'disabled' | 'resend' | 'postmark' | 'webhook';

export type TransactionalEmailConfig = {
  provider: EmailProviderKind;
  fromAddress: string | null;
  fromName: string;
  replyTo: string | null;
  apiKey: string | null;
  endpoint: string | null;
};

export type RateLimitStoreKind = 'memory';

export type RateLimitConfig = {
  enabled: boolean;
  store: RateLimitStoreKind;
  trustProxyHops: number;
  trustCloudflareConnectingIp: boolean;
  publicSiteRpm: number;
  sensitiveAuthRpm: number;
  defaultApiRpm: number;
};

export type EdgeProtectionConfig = {
  originVerifySecret: string | null;
};

export type CdnPurgeConfig = {
  provider: 'disabled' | 'cloudflare';
  cloudflareZoneId: string | null;
  cloudflareApiToken: string | null;
};

export type CustomDomainSecurityConfig = {
  verificationRequired: boolean;
};

export type RateLimitDecision = {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAtEpochSeconds: number;
  retryAfterSeconds: number;
};

export interface RateLimitStore {
  consume(key: string, limit: number, windowMs: number): RateLimitDecision;
  clear(): void;
  readonly size: number;
}

type RateLimitBucket = {
  windowStartMs: number;
  count: number;
};

export class BoundedRateLimiter implements RateLimitStore {
  private readonly buckets = new Map<string, RateLimitBucket>();

  constructor(
    private readonly maxKeys = 10_000,
    private readonly nowFn: () => number = () => Date.now()
  ) {}

  consume(key: string, limit: number, windowMs: number): RateLimitDecision {
    const nowMs = this.nowFn();
    const safeLimit = Math.max(1, Math.trunc(limit));
    const safeWindowMs = Math.max(1_000, Math.trunc(windowMs));
    const existing = this.buckets.get(key);

    if (!existing || nowMs - existing.windowStartMs >= safeWindowMs) {
      this.buckets.delete(key);
      if (this.buckets.size >= this.maxKeys) {
        const oldestKey = this.buckets.keys().next().value;
        if (oldestKey !== undefined) {
          this.buckets.delete(oldestKey);
        }
      }
      const nextBucket: RateLimitBucket = {
        windowStartMs: nowMs,
        count: 1,
      };
      this.buckets.set(key, nextBucket);
      return {
        allowed: true,
        limit: safeLimit,
        remaining: Math.max(0, safeLimit - 1),
        resetAtEpochSeconds: Math.ceil((nowMs + safeWindowMs) / 1000),
        retryAfterSeconds: 0,
      };
    }

    this.buckets.delete(key);
    this.buckets.set(key, existing);

    const resetMs = existing.windowStartMs + safeWindowMs;
    const resetAtEpochSeconds = Math.ceil(resetMs / 1000);

    if (existing.count >= safeLimit) {
      return {
        allowed: false,
        limit: safeLimit,
        remaining: 0,
        resetAtEpochSeconds,
        retryAfterSeconds: Math.max(1, Math.ceil((resetMs - nowMs) / 1000)),
      };
    }

    existing.count += 1;
    return {
      allowed: true,
      limit: safeLimit,
      remaining: Math.max(0, safeLimit - existing.count),
      resetAtEpochSeconds,
      retryAfterSeconds: 0,
    };
  }

  clear(): void {
    this.buckets.clear();
  }

  get size(): number {
    return this.buckets.size;
  }
}

export type ApiRateLimitTier = 'public_site' | 'sensitive_auth' | 'default';

const PUBLIC_SITE_PATH_RE = /^\/v1\/public\/sites(?:\/|$)/;
const SENSITIVE_AUTH_PATH_RE =
  /^\/v1\/(?:invitations\/accept|customer-links\/accept|me\/revoke-sessions|platform\/admins(?:\/|$)|public\/(?:platform\/)?inquiries(?:\/|$)|public\/sites\/[^/]+\/inquiries(?:\/|$)|tenants\/[^/]+\/website\/custom-domain\/verify)(?:\/|$)/;

export function classifyApiRateLimitTier(pathname: string): ApiRateLimitTier {
  if (SENSITIVE_AUTH_PATH_RE.test(pathname)) {
    return 'sensitive_auth';
  }
  if (PUBLIC_SITE_PATH_RE.test(pathname)) {
    return 'public_site';
  }
  return 'default';
}

const CLIENT_IP_RE = /^[0-9a-fA-F:.]{3,64}$/;

export function resolveRateLimitClientIp(params: {
  expressIp?: string | null;
  remoteAddress?: string | null;
  cfConnectingIp?: string | null;
  trustCloudflareConnectingIp: boolean;
}): string {
  if (params.trustCloudflareConnectingIp && params.cfConnectingIp) {
    const candidate = params.cfConnectingIp.trim();
    if (CLIENT_IP_RE.test(candidate)) {
      return candidate;
    }
  }
  const expressCandidate = params.expressIp?.trim();
  if (expressCandidate) {
    return expressCandidate;
  }
  const remoteCandidate = params.remoteAddress?.trim();
  return remoteCandidate || 'unknown';
}

export function resolveApiSecurityHeaders(params: {
  pathname: string;
  enableHsts: boolean;
}): Record<string, string> {
  const isPublicSite = PUBLIC_SITE_PATH_RE.test(params.pathname);
  const isPublicMedia = /^\/v1\/public\/sites\/[^/]+\/media\/[^/]+$/.test(
    params.pathname
  );
  const headers: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy':
      "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    'Permissions-Policy':
      'camera=(), microphone=(), geolocation=(), payment=(), interest-cohort=()',
    'Cross-Origin-Resource-Policy': isPublicMedia
      ? 'cross-origin'
      : 'same-site',
  };

  if (!isPublicSite) {
    headers['Cache-Control'] = 'private, no-store';
  }

  if (params.enableHsts) {
    headers['Strict-Transport-Security'] =
      'max-age=31536000; includeSubDomains';
  }

  return headers;
}

export const CUSTOM_DOMAIN_TXT_PREFIX = '_saas-verify';
export const CUSTOM_DOMAIN_TXT_VALUE_PREFIX = 'saas-site-verify=';

export function buildCustomDomainVerificationChallenge(
  customDomain: string,
  tokenHex: string
): { txtHost: string; txtValue: string } {
  const cleanDomain = customDomain.trim().toLowerCase();
  const cleanToken = tokenHex.trim().toLowerCase();
  return {
    txtHost: `${CUSTOM_DOMAIN_TXT_PREFIX}.${cleanDomain}`,
    txtValue: `${CUSTOM_DOMAIN_TXT_VALUE_PREFIX}${cleanToken}`,
  };
}

export function matchesCustomDomainTxtRecords(
  records: readonly (string | readonly string[])[],
  expectedTxtValue: string
): boolean {
  const target = expectedTxtValue.trim();
  if (!target) {
    return false;
  }
  for (const record of records) {
    const joined = Array.isArray(record) ? record.join('') : String(record);
    if (joined.trim() === target) {
      return true;
    }
  }
  return false;
}

export const DEPLOYABLE_CLOUD_RUN_SERVICES = [
  'api',
  'website',
  'portal',
  'admin',
] as const;

export type DeployableCloudRunService =
  (typeof DEPLOYABLE_CLOUD_RUN_SERVICES)[number];

const IMMUTABLE_IMAGE_DIGEST_REGEX = /^sha256:[a-f0-9]{64}$/;

export function isValidImmutableImageDigest(digest: string): boolean {
  return IMMUTABLE_IMAGE_DIGEST_REGEX.test(digest.trim());
}

export function buildImmutableImageReference(params: {
  registryPrefix: string;
  service: DeployableCloudRunService;
  digest: string;
}): string {
  const cleanRegistry = params.registryPrefix.trim().replace(/\/+$/, '');
  const cleanDigest = params.digest.trim();
  if (!cleanRegistry) {
    throw new Error('Registry prefix must be non-empty');
  }
  if (!isValidImmutableImageDigest(cleanDigest)) {
    throw new Error(
      `Service "${params.service}" requires an immutable sha256 digest (sha256:<64 lowercase hex>); mutable tags are forbidden`
    );
  }
  return `${cleanRegistry}/${params.service}@${cleanDigest}`;
}

export function validateProductionImageDigestsManifest(
  rawJson: string
): Record<DeployableCloudRunService, string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('Production image digest manifest must be valid JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(
      'Production image digest manifest must be a JSON object keyed by service name'
    );
  }
  const obj = parsed as Record<string, unknown>;
  const result = {} as Record<DeployableCloudRunService, string>;
  for (const service of DEPLOYABLE_CLOUD_RUN_SERVICES) {
    const val = obj[service];
    if (typeof val !== 'string' || !isValidImmutableImageDigest(val)) {
      throw new Error(
        `Missing or invalid immutable sha256 digest for service "${service}"`
      );
    }
    result[service] = val.trim();
  }
  return result;
}
