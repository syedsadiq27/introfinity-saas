import { z } from 'zod';
import {
  type DomainTopology,
  normalizeOrigin,
  resolveDomainTopology,
} from './domain-policy';
import type { StorageConfig } from '../infrastructure/storage/object-storage.port';
import type {
  CdnPurgeConfig,
  CustomDomainSecurityConfig,
  EdgeProtectionConfig,
  EmailProviderKind,
  RateLimitConfig,
  RateLimitStoreKind,
  TransactionalEmailConfig,
} from './security-policy';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '0.0.0.0']);
const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const GCS_BUCKET_NAME_RE = /^[a-z0-9][a-z0-9._-]{1,61}[a-z0-9]$/;

function extractHostname(hostPort: string): string {
  const trimmed = hostPort.trim();
  if (trimmed.startsWith('[')) {
    const endBracket = trimmed.indexOf(']');
    return endBracket > 1 ? trimmed.slice(1, endBracket) : '';
  }
  return trimmed.split(':')[0] ?? '';
}

function isLoopbackHostPort(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.includes('://')) {
    return false;
  }
  const hostname = extractHostname(trimmed);
  const parts = trimmed.startsWith('[')
    ? trimmed.slice(trimmed.indexOf(']') + 1).split(':')
    : trimmed.split(':');
  const port = Number(parts[parts.length - 1]);
  return (
    (hostname === '127.0.0.1' ||
      hostname === 'localhost' ||
      hostname === '::1') &&
    Number.isInteger(port) &&
    port > 0 &&
    port <= 65535
  );
}

function isLoopbackOrigin(origin: string): boolean {
  const parsed = new URL(origin);
  const host = parsed.hostname.toLowerCase();
  return LOOPBACK_HOSTS.has(host) || host.endsWith('.localhost');
}

function parseOptionalBoolean(
  raw: string | undefined,
  label: string
): boolean | undefined {
  if (raw === undefined || raw.trim() === '') {
    return undefined;
  }
  const lower = raw.trim().toLowerCase();
  if (lower === 'true' || lower === '1') {
    return true;
  }
  if (lower === 'false' || lower === '0') {
    return false;
  }
  throw new Error(`${label} must be 'true' or 'false'.`);
}

const rawEnvSchema = z.object({
  APP_ENV: z.enum(['local', 'test', 'staging', 'production']).default('local'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  CORS_ORIGINS: z.string().optional(),
  PLATFORM_BASE_DOMAIN: z.string().trim().optional(),
  PLATFORM_PARENT_DOMAIN: z.string().trim().optional(),
  PLATFORM_TENANT_SUBDOMAIN_BASE: z.string().trim().optional(),
  PLATFORM_PROTOCOL: z.enum(['http', 'https']).optional(),
  PLATFORM_MARKETING_ORIGIN: z.string().trim().optional(),
  PLATFORM_ADMIN_ORIGIN: z.string().trim().optional(),
  PLATFORM_PORTAL_ORIGIN: z.string().trim().optional(),
  PLATFORM_API_ORIGIN: z.string().trim().optional(),
  PLATFORM_EXTRA_RESERVED_SUBDOMAINS: z.string().trim().optional(),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).optional(),
  TRUST_CLOUDFLARE_CONNECTING_IP: z.string().trim().optional(),
  EDGE_ORIGIN_VERIFY_SECRET: z.string().trim().optional(),
  RATE_LIMIT_ENABLED: z.string().trim().optional(),
  RATE_LIMIT_STORE: z.enum(['memory']).optional(),
  RATE_LIMIT_PUBLIC_SITE_RPM: z.coerce
    .number()
    .int()
    .min(1)
    .max(100_000)
    .optional(),
  RATE_LIMIT_SENSITIVE_AUTH_RPM: z.coerce
    .number()
    .int()
    .min(1)
    .max(10_000)
    .optional(),
  RATE_LIMIT_DEFAULT_API_RPM: z.coerce
    .number()
    .int()
    .min(1)
    .max(100_000)
    .optional(),
  CUSTOM_DOMAIN_VERIFICATION_REQUIRED: z.string().trim().optional(),
  CDN_PURGE_PROVIDER: z.enum(['disabled', 'cloudflare']).optional(),
  CLOUDFLARE_ZONE_ID: z.string().trim().optional(),
  CLOUDFLARE_PURGE_API_TOKEN: z.string().trim().optional(),
  EMAIL_PROVIDER: z
    .enum(['local', 'disabled', 'resend', 'postmark', 'webhook'])
    .optional(),
  EMAIL_FROM_ADDRESS: z.string().trim().optional(),
  EMAIL_FROM_NAME: z.string().trim().max(120).optional(),
  EMAIL_REPLY_TO: z.string().trim().optional(),
  EMAIL_PROVIDER_API_KEY: z.string().trim().optional(),
  EMAIL_PROVIDER_ENDPOINT: z.string().trim().optional(),
  FIREBASE_PROJECT_ID: z.string().trim().min(1),
  FIRESTORE_EMULATOR_HOST: z.string().trim().optional(),
  FIREBASE_AUTH_EMULATOR_HOST: z.string().trim().optional(),
  FIREBASE_STORAGE_EMULATOR_HOST: z.string().trim().optional(),
  STORAGE_EMULATOR_HOST: z.string().trim().optional(),
  STORAGE_MEDIA_BUCKET: z.string().trim().optional(),
  STORAGE_BACKUP_BUCKET: z.string().trim().optional(),
  GOOGLE_APPLICATION_CREDENTIALS: z.string().trim().optional(),
});

export type AppEnv = {
  appEnv: 'local' | 'test' | 'staging' | 'production';
  port: number;
  corsOrigins: string[];
  domainConfig: DomainTopology;
  rateLimit: RateLimitConfig;
  edgeProtection: EdgeProtectionConfig;
  cdnPurge: CdnPurgeConfig;
  customDomainSecurity: CustomDomainSecurityConfig;
  transactionalEmail: TransactionalEmailConfig;
  storage: StorageConfig;
  firebaseProjectId: string;
  firestoreEmulatorHost?: string;
  firebaseAuthEmulatorHost?: string;
  firebaseStorageEmulatorHost?: string;
};

export function createDefaultSecurityEnv(
  appEnv: AppEnv['appEnv'] = 'test'
): Pick<
  AppEnv,
  | 'rateLimit'
  | 'edgeProtection'
  | 'cdnPurge'
  | 'customDomainSecurity'
  | 'transactionalEmail'
  | 'storage'
> {
  const isLocalOrTest = appEnv === 'local' || appEnv === 'test';
  return {
    rateLimit: {
      enabled: true,
      store: 'memory',
      trustProxyHops: isLocalOrTest ? 0 : 1,
      trustCloudflareConnectingIp: false,
      publicSiteRpm: 600,
      sensitiveAuthRpm: 60,
      defaultApiRpm: 1200,
    },
    edgeProtection: {
      originVerifySecret: null,
    },
    cdnPurge: {
      provider: 'disabled',
      cloudflareZoneId: null,
      cloudflareApiToken: null,
    },
    customDomainSecurity: {
      verificationRequired: !isLocalOrTest,
    },
    transactionalEmail: {
      provider: isLocalOrTest ? 'local' : 'disabled',
      fromAddress: null,
      fromName: 'Platform Operations',
      replyTo: null,
      apiKey: null,
      endpoint: null,
    },
    storage: {
      provider: 'gcs',
      mediaBucket: isLocalOrTest
        ? 'demo-fast-and-fit-media'
        : 'prod-project-media',
      backupBucket: isLocalOrTest
        ? 'demo-fast-and-fit-backups'
        : 'prod-project-backups',
      emulatorHost: isLocalOrTest ? '127.0.0.1:9199' : undefined,
    },
  };
}

export function parseEnv(
  source: Record<string, string | undefined> = process.env
): AppEnv {
  const parsed = rawEnvSchema.parse({
    APP_ENV: source.APP_ENV || undefined,
    PORT: source.PORT || undefined,
    CORS_ORIGINS: source.CORS_ORIGINS || undefined,
    PLATFORM_BASE_DOMAIN: source.PLATFORM_BASE_DOMAIN || undefined,
    PLATFORM_PARENT_DOMAIN: source.PLATFORM_PARENT_DOMAIN || undefined,
    PLATFORM_TENANT_SUBDOMAIN_BASE:
      source.PLATFORM_TENANT_SUBDOMAIN_BASE || undefined,
    PLATFORM_PROTOCOL: source.PLATFORM_PROTOCOL || undefined,
    PLATFORM_MARKETING_ORIGIN: source.PLATFORM_MARKETING_ORIGIN || undefined,
    PLATFORM_ADMIN_ORIGIN: source.PLATFORM_ADMIN_ORIGIN || undefined,
    PLATFORM_PORTAL_ORIGIN: source.PLATFORM_PORTAL_ORIGIN || undefined,
    PLATFORM_API_ORIGIN: source.PLATFORM_API_ORIGIN || undefined,
    PLATFORM_EXTRA_RESERVED_SUBDOMAINS:
      source.PLATFORM_EXTRA_RESERVED_SUBDOMAINS || undefined,
    TRUST_PROXY_HOPS: source.TRUST_PROXY_HOPS || undefined,
    TRUST_CLOUDFLARE_CONNECTING_IP:
      source.TRUST_CLOUDFLARE_CONNECTING_IP || undefined,
    EDGE_ORIGIN_VERIFY_SECRET: source.EDGE_ORIGIN_VERIFY_SECRET || undefined,
    RATE_LIMIT_ENABLED: source.RATE_LIMIT_ENABLED || undefined,
    RATE_LIMIT_STORE: source.RATE_LIMIT_STORE || undefined,
    RATE_LIMIT_PUBLIC_SITE_RPM: source.RATE_LIMIT_PUBLIC_SITE_RPM || undefined,
    RATE_LIMIT_SENSITIVE_AUTH_RPM:
      source.RATE_LIMIT_SENSITIVE_AUTH_RPM || undefined,
    RATE_LIMIT_DEFAULT_API_RPM: source.RATE_LIMIT_DEFAULT_API_RPM || undefined,
    CUSTOM_DOMAIN_VERIFICATION_REQUIRED:
      source.CUSTOM_DOMAIN_VERIFICATION_REQUIRED || undefined,
    CDN_PURGE_PROVIDER: source.CDN_PURGE_PROVIDER || undefined,
    CLOUDFLARE_ZONE_ID: source.CLOUDFLARE_ZONE_ID || undefined,
    CLOUDFLARE_PURGE_API_TOKEN: source.CLOUDFLARE_PURGE_API_TOKEN || undefined,
    EMAIL_PROVIDER: source.EMAIL_PROVIDER || undefined,
    EMAIL_FROM_ADDRESS: source.EMAIL_FROM_ADDRESS || undefined,
    EMAIL_FROM_NAME: source.EMAIL_FROM_NAME || undefined,
    EMAIL_REPLY_TO: source.EMAIL_REPLY_TO || undefined,
    EMAIL_PROVIDER_API_KEY: source.EMAIL_PROVIDER_API_KEY || undefined,
    EMAIL_PROVIDER_ENDPOINT: source.EMAIL_PROVIDER_ENDPOINT || undefined,
    FIREBASE_PROJECT_ID: source.FIREBASE_PROJECT_ID,
    FIRESTORE_EMULATOR_HOST: source.FIRESTORE_EMULATOR_HOST || undefined,
    FIREBASE_AUTH_EMULATOR_HOST:
      source.FIREBASE_AUTH_EMULATOR_HOST || undefined,
    FIREBASE_STORAGE_EMULATOR_HOST:
      source.FIREBASE_STORAGE_EMULATOR_HOST || undefined,
    STORAGE_EMULATOR_HOST: source.STORAGE_EMULATOR_HOST || undefined,
    STORAGE_MEDIA_BUCKET: source.STORAGE_MEDIA_BUCKET || undefined,
    STORAGE_BACKUP_BUCKET: source.STORAGE_BACKUP_BUCKET || undefined,
    GOOGLE_APPLICATION_CREDENTIALS:
      source.GOOGLE_APPLICATION_CREDENTIALS || undefined,
  });

  const isLocalOrTest = parsed.APP_ENV === 'local' || parsed.APP_ENV === 'test';
  const effectiveStorageEmulatorHost =
    parsed.STORAGE_EMULATOR_HOST || parsed.FIREBASE_STORAGE_EMULATOR_HOST;

  if (isLocalOrTest) {
    if (!parsed.FIREBASE_PROJECT_ID.startsWith('demo-')) {
      throw new Error(
        'Local and test environments must use a demo- FIREBASE_PROJECT_ID.'
      );
    }
    if (
      !parsed.FIRESTORE_EMULATOR_HOST ||
      !parsed.FIREBASE_AUTH_EMULATOR_HOST ||
      !effectiveStorageEmulatorHost
    ) {
      throw new Error(
        'Local and test environments require FIRESTORE_EMULATOR_HOST, FIREBASE_AUTH_EMULATOR_HOST, and STORAGE_EMULATOR_HOST (or FIREBASE_STORAGE_EMULATOR_HOST).'
      );
    }
    if (
      !isLoopbackHostPort(parsed.FIRESTORE_EMULATOR_HOST) ||
      !isLoopbackHostPort(parsed.FIREBASE_AUTH_EMULATOR_HOST) ||
      !isLoopbackHostPort(effectiveStorageEmulatorHost)
    ) {
      throw new Error(
        'Local and test emulator hosts must point to loopback host:port addresses.'
      );
    }
    if (parsed.GOOGLE_APPLICATION_CREDENTIALS) {
      throw new Error(
        'GOOGLE_APPLICATION_CREDENTIALS must not be set in local or test environments.'
      );
    }
  } else {
    if (parsed.FIREBASE_PROJECT_ID.startsWith('demo-')) {
      throw new Error(
        'Staging and production environments must not use a demo- FIREBASE_PROJECT_ID.'
      );
    }
    if (
      parsed.FIRESTORE_EMULATOR_HOST ||
      parsed.FIREBASE_AUTH_EMULATOR_HOST ||
      parsed.FIREBASE_STORAGE_EMULATOR_HOST ||
      parsed.STORAGE_EMULATOR_HOST
    ) {
      throw new Error(
        'Staging and production environments must not set Firebase or Storage emulator host variables.'
      );
    }
    if (parsed.PLATFORM_PROTOCOL === 'http') {
      throw new Error(
        'Staging and production environments require HTTPS platform origins.'
      );
    }
  }

  const domainConfig = resolveDomainTopology({
    baseDomain: parsed.PLATFORM_BASE_DOMAIN,
    parentDomain: parsed.PLATFORM_PARENT_DOMAIN,
    tenantSubdomainBase: parsed.PLATFORM_TENANT_SUBDOMAIN_BASE,
    protocol: parsed.PLATFORM_PROTOCOL,
    marketingOrigin: parsed.PLATFORM_MARKETING_ORIGIN,
    adminOrigin: parsed.PLATFORM_ADMIN_ORIGIN,
    portalOrigin: parsed.PLATFORM_PORTAL_ORIGIN,
    apiOrigin: parsed.PLATFORM_API_ORIGIN,
    extraReservedSubdomains: parsed.PLATFORM_EXTRA_RESERVED_SUBDOMAINS,
  });

  const originList: string[] = [];
  const seenOrigins = new Set<string>();
  const addOrigin = (raw: string, label: string) => {
    if (raw.trim() === '*') {
      throw new Error(`${label} must not allow wildcard '*'.`);
    }
    const normalized = normalizeOrigin(raw);
    if (!normalized) {
      throw new Error(`Invalid origin in ${label}: '${raw}'.`);
    }
    if (!isLocalOrTest) {
      if (!normalized.startsWith('https://')) {
        throw new Error(
          `Staging and production ${label} must use https:// ('${normalized}').`
        );
      }
      if (isLoopbackOrigin(normalized)) {
        throw new Error(
          `Staging and production ${label} must not include loopback origins ('${normalized}').`
        );
      }
    }
    if (!seenOrigins.has(normalized)) {
      seenOrigins.add(normalized);
      originList.push(normalized);
    }
  };

  if (parsed.CORS_ORIGINS) {
    for (const raw of parsed.CORS_ORIGINS.split(',')) {
      const trimmed = raw.trim();
      if (trimmed) {
        addOrigin(trimmed, 'CORS_ORIGINS');
      }
    }
  }

  const hasConfiguredPlatformOrigins = Boolean(
    domainConfig.baseDomain ||
    parsed.PLATFORM_MARKETING_ORIGIN ||
    parsed.PLATFORM_ADMIN_ORIGIN ||
    parsed.PLATFORM_PORTAL_ORIGIN
  );

  if (hasConfiguredPlatformOrigins) {
    addOrigin(domainConfig.marketingOrigin, 'PLATFORM_MARKETING_ORIGIN');
    addOrigin(domainConfig.adminOrigin, 'PLATFORM_ADMIN_ORIGIN');
    addOrigin(domainConfig.portalOrigin, 'PLATFORM_PORTAL_ORIGIN');
  } else if (originList.length === 0 && isLocalOrTest) {
    addOrigin('http://localhost:3000', 'default local CORS_ORIGINS');
    addOrigin('http://localhost:3002', 'default local CORS_ORIGINS');
    addOrigin('http://localhost:3003', 'default local CORS_ORIGINS');
  }

  if (originList.length === 0) {
    throw new Error(
      'CORS_ORIGINS or PLATFORM_BASE_DOMAIN must configure at least one allowed origin.'
    );
  }

  const defaults = createDefaultSecurityEnv(parsed.APP_ENV);
  const rateLimitEnabled =
    parseOptionalBoolean(parsed.RATE_LIMIT_ENABLED, 'RATE_LIMIT_ENABLED') ??
    defaults.rateLimit.enabled;
  if (!isLocalOrTest && !rateLimitEnabled) {
    throw new Error(
      'RATE_LIMIT_ENABLED cannot be disabled in staging or production.'
    );
  }

  const originVerifySecret = parsed.EDGE_ORIGIN_VERIFY_SECRET || null;
  if (originVerifySecret && originVerifySecret.length < 16) {
    throw new Error(
      'EDGE_ORIGIN_VERIFY_SECRET must be at least 16 characters when configured.'
    );
  }
  const trustCloudflareConnectingIp =
    parseOptionalBoolean(
      parsed.TRUST_CLOUDFLARE_CONNECTING_IP,
      'TRUST_CLOUDFLARE_CONNECTING_IP'
    ) ?? defaults.rateLimit.trustCloudflareConnectingIp;
  if (trustCloudflareConnectingIp && !originVerifySecret) {
    throw new Error(
      'TRUST_CLOUDFLARE_CONNECTING_IP requires EDGE_ORIGIN_VERIFY_SECRET so client headers cannot be spoofed.'
    );
  }

  const rateLimitStore: RateLimitStoreKind =
    parsed.RATE_LIMIT_STORE ?? defaults.rateLimit.store;

  const rateLimit: RateLimitConfig = {
    enabled: rateLimitEnabled,
    store: rateLimitStore,
    trustProxyHops:
      parsed.TRUST_PROXY_HOPS ?? defaults.rateLimit.trustProxyHops,
    trustCloudflareConnectingIp,
    publicSiteRpm:
      parsed.RATE_LIMIT_PUBLIC_SITE_RPM ?? defaults.rateLimit.publicSiteRpm,
    sensitiveAuthRpm:
      parsed.RATE_LIMIT_SENSITIVE_AUTH_RPM ??
      defaults.rateLimit.sensitiveAuthRpm,
    defaultApiRpm:
      parsed.RATE_LIMIT_DEFAULT_API_RPM ?? defaults.rateLimit.defaultApiRpm,
  };

  const edgeProtection: EdgeProtectionConfig = {
    originVerifySecret,
  };

  const cdnPurgeProvider = parsed.CDN_PURGE_PROVIDER ?? 'disabled';
  if (isLocalOrTest && cdnPurgeProvider !== 'disabled') {
    throw new Error(
      'External CDN_PURGE_PROVIDER is forbidden in local and test environments.'
    );
  }
  const cloudflareZoneId = parsed.CLOUDFLARE_ZONE_ID || null;
  const cloudflareApiToken = parsed.CLOUDFLARE_PURGE_API_TOKEN || null;
  if (
    cdnPurgeProvider === 'cloudflare' &&
    (!cloudflareZoneId || !cloudflareApiToken)
  ) {
    throw new Error(
      'CLOUDFLARE_ZONE_ID and CLOUDFLARE_PURGE_API_TOKEN are required when CDN_PURGE_PROVIDER=cloudflare.'
    );
  }
  const cdnPurge: CdnPurgeConfig = {
    provider: cdnPurgeProvider,
    cloudflareZoneId,
    cloudflareApiToken,
  };

  const explicitCustomDomainVerification = parseOptionalBoolean(
    parsed.CUSTOM_DOMAIN_VERIFICATION_REQUIRED,
    'CUSTOM_DOMAIN_VERIFICATION_REQUIRED'
  );
  if (!isLocalOrTest && explicitCustomDomainVerification === false) {
    throw new Error(
      'CUSTOM_DOMAIN_VERIFICATION_REQUIRED cannot be disabled in staging or production.'
    );
  }
  const customDomainSecurity: CustomDomainSecurityConfig = {
    verificationRequired: isLocalOrTest
      ? (explicitCustomDomainVerification ?? false)
      : true,
  };

  const emailProvider: EmailProviderKind =
    parsed.EMAIL_PROVIDER ?? (isLocalOrTest ? 'local' : 'disabled');

  if (
    isLocalOrTest &&
    emailProvider !== 'local' &&
    emailProvider !== 'disabled'
  ) {
    throw new Error(
      'External EMAIL_PROVIDER delivery is forbidden in local and test environments.'
    );
  }
  if (!isLocalOrTest && emailProvider === 'local') {
    throw new Error(
      'EMAIL_PROVIDER=local is forbidden in staging and production environments.'
    );
  }

  const fromAddress = parsed.EMAIL_FROM_ADDRESS || null;
  const replyTo = parsed.EMAIL_REPLY_TO || null;
  const apiKey = parsed.EMAIL_PROVIDER_API_KEY || null;
  const endpoint = parsed.EMAIL_PROVIDER_ENDPOINT || null;

  if (fromAddress && !SIMPLE_EMAIL_RE.test(fromAddress)) {
    throw new Error('EMAIL_FROM_ADDRESS must be a valid email address.');
  }
  if (replyTo && !SIMPLE_EMAIL_RE.test(replyTo)) {
    throw new Error('EMAIL_REPLY_TO must be a valid email address.');
  }

  if (
    emailProvider === 'resend' ||
    emailProvider === 'postmark' ||
    emailProvider === 'webhook'
  ) {
    if (!fromAddress) {
      throw new Error(
        `EMAIL_FROM_ADDRESS is required when EMAIL_PROVIDER=${emailProvider}.`
      );
    }
    if (!apiKey) {
      throw new Error(
        `EMAIL_PROVIDER_API_KEY is required when EMAIL_PROVIDER=${emailProvider}.`
      );
    }
    if (emailProvider === 'webhook') {
      if (!endpoint) {
        throw new Error(
          'EMAIL_PROVIDER_ENDPOINT is required when EMAIL_PROVIDER=webhook.'
        );
      }
      let parsedEndpoint: URL;
      try {
        parsedEndpoint = new URL(endpoint);
      } catch {
        throw new Error('EMAIL_PROVIDER_ENDPOINT must be a valid URL.');
      }
      if (parsedEndpoint.protocol !== 'https:') {
        throw new Error('EMAIL_PROVIDER_ENDPOINT must use https://.');
      }
    }
  }

  const transactionalEmail: TransactionalEmailConfig = {
    provider: emailProvider,
    fromAddress,
    fromName: parsed.EMAIL_FROM_NAME || defaults.transactionalEmail.fromName,
    replyTo,
    apiKey,
    endpoint,
  };

  const mediaBucket =
    parsed.STORAGE_MEDIA_BUCKET || `${parsed.FIREBASE_PROJECT_ID}-media`;
  const backupBucket =
    parsed.STORAGE_BACKUP_BUCKET || `${parsed.FIREBASE_PROJECT_ID}-backups`;
  if (!GCS_BUCKET_NAME_RE.test(mediaBucket)) {
    throw new Error(`Invalid STORAGE_MEDIA_BUCKET name: '${mediaBucket}'.`);
  }
  if (!GCS_BUCKET_NAME_RE.test(backupBucket)) {
    throw new Error(`Invalid STORAGE_BACKUP_BUCKET name: '${backupBucket}'.`);
  }
  if (mediaBucket === backupBucket) {
    throw new Error(
      'STORAGE_MEDIA_BUCKET and STORAGE_BACKUP_BUCKET must be distinct buckets.'
    );
  }
  const storage: StorageConfig = {
    provider: 'gcs',
    mediaBucket,
    backupBucket,
    emulatorHost: isLocalOrTest ? effectiveStorageEmulatorHost : undefined,
  };

  return {
    appEnv: parsed.APP_ENV,
    port: parsed.PORT,
    corsOrigins: originList,
    domainConfig,
    rateLimit,
    edgeProtection,
    cdnPurge,
    customDomainSecurity,
    transactionalEmail,
    storage,
    firebaseProjectId: parsed.FIREBASE_PROJECT_ID,
    firestoreEmulatorHost: parsed.FIRESTORE_EMULATOR_HOST,
    firebaseAuthEmulatorHost: parsed.FIREBASE_AUTH_EMULATOR_HOST,
    firebaseStorageEmulatorHost: effectiveStorageEmulatorHost,
  };
}
