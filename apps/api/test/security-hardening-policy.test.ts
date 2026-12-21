import 'reflect-metadata';
import assert from 'node:assert/strict';
import test from 'node:test';
import { ServiceUnavailableException } from '@nestjs/common';
import { redactForLog, redactUrlPathForLog } from '../src/common/logger';
import { matchesOriginVerifySecret } from '../src/common/origin-protection.middleware';
import { resolveDomainTopology } from '../src/config/domain-policy';
import {
  type AppEnv,
  createDefaultSecurityEnv,
  parseEnv,
} from '../src/config/env';
import {
  BoundedRateLimiter,
  buildCustomDomainVerificationChallenge,
  buildImmutableImageReference,
  classifyApiRateLimitTier,
  isValidImmutableImageDigest,
  matchesCustomDomainTxtRecords,
  resolveApiSecurityHeaders,
  resolveRateLimitClientIp,
  validateProductionImageDigestsManifest,
} from '../src/config/security-policy';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import {
  buildPublicWebsitePurgeUrls,
  CdnCachePurgeService,
} from '../src/infrastructure/cdn/cdn-cache-purge.service';
import {
  evaluatePlatformAccess,
  isPlatformEmailVerificationRequired,
  isPlatformMfaRequired,
} from '../src/foundation/identity/auth-policy';
import type {
  PlatformAdminRecord,
  VerifiedIdentity,
} from '../src/foundation/identity/identity.types';
import {
  type EmailHttpTransport,
  TransactionalEmailAdapter,
} from '../src/infrastructure/notifications/transactional-email.adapter';
import { composeInvitationEmail } from '../src/infrastructure/notifications/transactional-email-templates';

const BASE_PROD_ENV: Record<string, string> = {
  APP_ENV: 'production',
  PORT: '3001',
  FIREBASE_PROJECT_ID: 'real-prod-project',
  PLATFORM_BASE_DOMAIN: 'saas.introfinity.com',
  PLATFORM_PARENT_DOMAIN: 'introfinity.com',
  PLATFORM_PROTOCOL: 'https',
};

const BASE_LOCAL_ENV: Record<string, string> = {
  APP_ENV: 'test',
  PORT: '3001',
  FIREBASE_PROJECT_ID: 'demo-fast-and-fit',
  FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
  FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
  FIREBASE_STORAGE_EMULATOR_HOST: '127.0.0.1:9199',
};

test('platform MFA and verified email policies fail closed in staging and production', () => {
  assert.equal(isPlatformMfaRequired('staging'), true);
  assert.equal(isPlatformMfaRequired('production'), true);
  assert.equal(isPlatformEmailVerificationRequired('local'), false);
  assert.equal(isPlatformEmailVerificationRequired('test'), false);
  assert.equal(isPlatformEmailVerificationRequired('staging'), true);
  assert.equal(isPlatformEmailVerificationRequired('production'), true);

  const admin: PlatformAdminRecord = {
    uid: 'op-1',
    permissions: ['platform:admins:manage'],
    status: 'active',
    grantedByUid: 'bootstrap',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
  const now = 1_760_000_000;
  const unverifiedIdentity: VerifiedIdentity = {
    uid: 'op-1',
    email: 'op@example.com',
    emailVerified: false,
    authTime: now - 30,
    signInSecondFactor: 'totp',
  };

  const decision = evaluatePlatformAccess({
    identity: unverifiedIdentity,
    admin,
    requiredPermissions: ['platform:admins:manage'],
    requireMfa: true,
    requireVerifiedEmail: true,
    requireFreshAuth: true,
    nowSeconds: now,
  });
  assert.equal(decision.allowed, false);
  if (!decision.allowed) {
    assert.equal(decision.code, 'EMAIL_VERIFICATION_REQUIRED');
  }
});

test('parseEnv enforces fail-closed security, rate-limit, custom-domain, and email guards', () => {
  const prodDefault = parseEnv(BASE_PROD_ENV);
  assert.equal(prodDefault.rateLimit.enabled, true);
  assert.equal(prodDefault.rateLimit.trustProxyHops, 1);
  assert.equal(prodDefault.customDomainSecurity.verificationRequired, true);
  assert.equal(prodDefault.transactionalEmail.provider, 'disabled');

  assert.throws(
    () => parseEnv({ ...BASE_PROD_ENV, RATE_LIMIT_ENABLED: 'false' }),
    /RATE_LIMIT_ENABLED/
  );
  assert.throws(
    () =>
      parseEnv({
        ...BASE_PROD_ENV,
        CUSTOM_DOMAIN_VERIFICATION_REQUIRED: 'false',
      }),
    /CUSTOM_DOMAIN_VERIFICATION_REQUIRED/
  );
  assert.throws(
    () => parseEnv({ ...BASE_PROD_ENV, EMAIL_PROVIDER: 'local' }),
    /EMAIL_PROVIDER=local/
  );
  assert.throws(
    () =>
      parseEnv({
        ...BASE_LOCAL_ENV,
        EMAIL_PROVIDER: 'resend',
        EMAIL_FROM_ADDRESS: 'noreply@introfinity.com',
        EMAIL_PROVIDER_API_KEY: 're_test_key',
      }),
    /forbidden in local and test/
  );
  assert.throws(
    () =>
      parseEnv({
        ...BASE_PROD_ENV,
        EMAIL_PROVIDER: 'resend',
        EMAIL_PROVIDER_API_KEY: 're_key',
      }),
    /EMAIL_FROM_ADDRESS/
  );
  assert.throws(
    () =>
      parseEnv({
        ...BASE_PROD_ENV,
        EMAIL_PROVIDER: 'postmark',
        EMAIL_FROM_ADDRESS: 'noreply@introfinity.com',
      }),
    /EMAIL_PROVIDER_API_KEY/
  );
  assert.throws(
    () =>
      parseEnv({
        ...BASE_PROD_ENV,
        EMAIL_PROVIDER: 'webhook',
        EMAIL_FROM_ADDRESS: 'noreply@introfinity.com',
        EMAIL_PROVIDER_API_KEY: 'wh_key',
        EMAIL_PROVIDER_ENDPOINT: 'http://insecure.example.com/email',
      }),
    /https:\/\//
  );

  const validResend = parseEnv({
    ...BASE_PROD_ENV,
    EMAIL_PROVIDER: 'resend',
    EMAIL_FROM_ADDRESS: 'noreply@introfinity.com',
    EMAIL_FROM_NAME: 'Introfinity Ops',
    EMAIL_REPLY_TO: 'support@introfinity.com',
    EMAIL_PROVIDER_API_KEY: 're_live_placeholder',
  });
  assert.equal(validResend.transactionalEmail.provider, 'resend');
  assert.equal(
    validResend.transactionalEmail.fromAddress,
    'noreply@introfinity.com'
  );
  assert.equal(
    validResend.transactionalEmail.replyTo,
    'support@introfinity.com'
  );
});

test('composeInvitationEmail supports all 5 invitation kinds and HTML-escapes untrusted text', () => {
  const kinds = [
    'owner_bootstrap',
    'owner_recovery',
    'staff',
    'ownership_transfer',
    'customer_link',
  ] as const;

  for (const kind of kinds) {
    const email = composeInvitationEmail(
      {
        recipientEmail: 'invitee@example.com',
        tenantId: 'ten-1',
        tenantName: 'Iron <script>alert(1)</script> Gym',
        invitationId: `inv-${kind}`,
        kind,
        rawToken: 'tok+abc/123=',
        expiresAt: '2026-12-31T00:00:00.000Z',
      },
      {
        portalOrigin: 'https://portal.saas.introfinity.com/',
        fromName: 'Introfinity Ops',
      }
    );
    assert.ok(email.subject.length > 5);
    assert.ok(
      email.text.includes(
        'https://portal.saas.introfinity.com/invite?token=tok%2Babc%2F123%3D'
      )
    );
    assert.equal(email.html.includes('<script>'), false);
    assert.ok(email.html.includes('&lt;script&gt;'));
  }
});

test('TransactionalEmailAdapter dispatches resend/postmark/webhook via mocked transport and fails closed when disabled or local', async () => {
  const makeProdEnv = (
    overrides: Partial<AppEnv['transactionalEmail']>,
    appEnv: AppEnv['appEnv'] = 'production'
  ): AppEnv => ({
    appEnv,
    port: 3001,
    corsOrigins: ['https://portal.saas.introfinity.com'],
    domainConfig: resolveDomainTopology({
      baseDomain: 'saas.introfinity.com',
      parentDomain: 'introfinity.com',
      protocol: 'https',
    }),
    ...createDefaultSecurityEnv(appEnv),
    transactionalEmail: {
      provider: 'resend',
      fromAddress: 'noreply@introfinity.com',
      fromName: 'Introfinity',
      replyTo: 'support@introfinity.com',
      apiKey: 'secret-provider-key',
      endpoint: null,
      ...overrides,
    },
    firebaseProjectId: appEnv === 'test' ? 'demo-fast-and-fit' : 'prod-proj',
  });

  const disabledAdapter = new TransactionalEmailAdapter(
    makeProdEnv({ provider: 'disabled' })
  );
  await assert.rejects(
    () =>
      disabledAdapter.sendInvitation({
        recipientEmail: 'owner@example.com',
        tenantId: 'ten-1',
        tenantName: 'Alpha',
        invitationId: 'inv-disabled',
        kind: 'owner_bootstrap',
        rawToken: 'secret-token',
        expiresAt: '2026-12-31T00:00:00.000Z',
      }),
    (err: unknown) => err instanceof ServiceUnavailableException
  );

  const localBlockedAdapter = new TransactionalEmailAdapter(
    makeProdEnv({ provider: 'resend' }, 'test')
  );
  await assert.rejects(
    () =>
      localBlockedAdapter.sendInvitation({
        recipientEmail: 'owner@example.com',
        tenantId: 'ten-1',
        tenantName: 'Alpha',
        invitationId: 'inv-local-block',
        kind: 'owner_recovery',
        rawToken: 'secret-token',
        expiresAt: '2026-12-31T00:00:00.000Z',
      }),
    (err: unknown) => err instanceof ServiceUnavailableException
  );

  const recorded: Array<{
    url: string;
    headers: Record<string, string>;
    body: Record<string, unknown>;
  }> = [];
  const mockTransport: EmailHttpTransport = async (url, init) => {
    recorded.push({
      url,
      headers: init.headers,
      body: JSON.parse(init.body) as Record<string, unknown>,
    });
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ id: 'msg_123' }),
    };
  };

  const resendAdapter = new TransactionalEmailAdapter(
    makeProdEnv({ provider: 'resend' }),
    mockTransport
  );
  await resendAdapter.sendInvitation({
    recipientEmail: 'owner@example.com',
    tenantId: 'ten-1',
    tenantName: 'Alpha Gym',
    invitationId: 'inv-resend',
    kind: 'owner_bootstrap',
    rawToken: 'token-resend',
    expiresAt: '2026-12-31T00:00:00.000Z',
  });
  assert.equal(recorded[0]?.url, 'https://api.resend.com/emails');
  assert.equal(
    recorded[0]?.headers.Authorization,
    'Bearer secret-provider-key'
  );
  assert.deepEqual(recorded[0]?.body.to, ['owner@example.com']);

  const postmarkAdapter = new TransactionalEmailAdapter(
    makeProdEnv({ provider: 'postmark' }),
    mockTransport
  );
  const emailResult = await postmarkAdapter.deliverMessage({
    deliveryId: 'del-1',
    tenantId: 'ten-1',
    branchId: null,
    channel: 'email',
    recipientEmail: 'member@example.com',
    templateKey: 'membership_expiring',
    templateVersion: 1,
    variables: { subject: 'Renewal reminder' },
    renderedBody: 'Your membership renews soon.',
    dedupeKey: 'dedupe-1',
    attemptNumber: 1,
  });
  assert.equal(emailResult.accepted, true);
  assert.equal(emailResult.status, 'delivered');
  assert.equal(recorded[1]?.url, 'https://api.postmarkapp.com/email');
  assert.equal(
    recorded[1]?.headers['X-Postmark-Server-Token'],
    'secret-provider-key'
  );

  const whatsappSuppressed = await postmarkAdapter.deliverMessage({
    deliveryId: 'del-2',
    tenantId: 'ten-1',
    branchId: null,
    channel: 'whatsapp_automated',
    recipientPhone: '+15551234567',
    templateKey: 'membership_expiring',
    templateVersion: 1,
    variables: {},
    renderedBody: 'Reminder',
    dedupeKey: null,
    attemptNumber: 1,
  });
  assert.equal(whatsappSuppressed.accepted, false);
  assert.equal(whatsappSuppressed.status, 'suppressed_provider_disabled');

  const webhookRetryableAdapter = new TransactionalEmailAdapter(
    makeProdEnv({
      provider: 'webhook',
      endpoint: 'https://mail-relay.internal.example/send',
    }),
    async () => ({
      ok: false,
      status: 503,
      text: async () => 'upstream busy',
    })
  );
  const retryableFailure = await webhookRetryableAdapter.deliverMessage({
    deliveryId: 'del-3',
    tenantId: 'ten-1',
    branchId: null,
    channel: 'email',
    recipientEmail: 'member@example.com',
    templateKey: 'payment_receipt',
    templateVersion: 1,
    variables: {},
    renderedBody: 'Receipt attached.',
    dedupeKey: null,
    attemptNumber: 1,
  });
  assert.equal(retryableFailure.accepted, false);
  assert.equal(retryableFailure.retryable, true);
  assert.equal(retryableFailure.errorCode, 'EMAIL_PROVIDER_HTTP_503');
});

test('BoundedRateLimiter enforces limits, resets windows, and bounds key memory', () => {
  let now = 1_000_000;
  const limiter = new BoundedRateLimiter(2, () => now);

  const r1 = limiter.consume('ip-a', 2, 60_000);
  const r2 = limiter.consume('ip-a', 2, 60_000);
  const r3 = limiter.consume('ip-a', 2, 60_000);
  assert.equal(r1.allowed, true);
  assert.equal(r1.remaining, 1);
  assert.equal(r2.allowed, true);
  assert.equal(r2.remaining, 0);
  assert.equal(r3.allowed, false);
  assert.ok(r3.retryAfterSeconds >= 1);

  limiter.consume('ip-b', 2, 60_000);
  limiter.consume('ip-c', 2, 60_000);
  assert.equal(limiter.size, 2);

  now += 61_000;
  const afterWindow = limiter.consume('ip-c', 2, 60_000);
  assert.equal(afterWindow.allowed, true);
  assert.equal(afterWindow.remaining, 1);

  assert.equal(
    classifyApiRateLimitTier('/v1/public/sites/alpha'),
    'public_site'
  );
  assert.equal(
    classifyApiRateLimitTier('/v1/invitations/accept'),
    'sensitive_auth'
  );
  assert.equal(
    classifyApiRateLimitTier('/v1/public/platform/inquiries'),
    'sensitive_auth'
  );
  assert.equal(
    classifyApiRateLimitTier('/v1/public/sites/alpha/inquiries'),
    'sensitive_auth'
  );
  assert.equal(classifyApiRateLimitTier('/v1/tenants/t1/branches'), 'default');
});

test('API security headers enforce CSP, anti-framing, MIME, referrer, CORP, and HTTPS-only HSTS', () => {
  const apiJsonProd = resolveApiSecurityHeaders({
    pathname: '/v1/me',
    enableHsts: true,
  });
  assert.equal(apiJsonProd['X-Content-Type-Options'], 'nosniff');
  assert.equal(apiJsonProd['X-Frame-Options'], 'DENY');
  assert.equal(apiJsonProd['Referrer-Policy'], 'no-referrer');
  assert.equal(apiJsonProd['Cross-Origin-Resource-Policy'], 'same-site');
  assert.ok(apiJsonProd['Strict-Transport-Security']?.includes('max-age='));

  const apiMediaLocal = resolveApiSecurityHeaders({
    pathname: '/v1/public/sites/alpha-gym/media/logo',
    enableHsts: false,
  });
  assert.equal(apiMediaLocal['Cross-Origin-Resource-Policy'], 'cross-origin');
  assert.equal(apiMediaLocal['Strict-Transport-Security'], undefined);
});

test('custom-domain TXT verification challenge and log PII redaction behave strictly', () => {
  const challenge = buildCustomDomainVerificationChallenge(
    'WWW.AlphaGym.com',
    'abcdef0123456789'
  );
  assert.equal(challenge.txtHost, '_saas-verify.www.alphagym.com');
  assert.equal(challenge.txtValue, 'saas-site-verify=abcdef0123456789');
  assert.equal(
    matchesCustomDomainTxtRecords(
      ['v=spf1 include:_spf.google.com ~all', ` ${challenge.txtValue} `],
      challenge.txtValue
    ),
    true
  );
  assert.equal(
    matchesCustomDomainTxtRecords(
      ['saas-site-verify=wrongtoken'],
      challenge.txtValue
    ),
    false
  );

  const redacted = redactForLog({
    authorization: 'Bearer super-secret-jwt',
    rawToken: 'invite-secret',
    email: 'owner@gym.example',
    phone: '+15550001111',
    txtValue: 'saas-site-verify=1234',
    note: 'Contact jane.doe@example.com with Bearer tok123',
  }) as Record<string, unknown>;
  assert.equal(redacted.authorization, '[REDACTED]');
  assert.equal(redacted.rawToken, '[REDACTED]');
  assert.equal(redacted.email, '[REDACTED]');
  assert.equal(redacted.phone, '[REDACTED]');
  assert.equal(redacted.txtValue, '[REDACTED]');
  assert.equal(
    redacted.note,
    'Contact [REDACTED_EMAIL] with Bearer [REDACTED]'
  );
});

test('Phase 8D path token redaction, origin protection, trusted proxy IP, CDN purge, and Cloudflare edge router', async () => {
  assert.equal(
    redactUrlPathForLog('/v1/shared-documents/tok_9f8e7d6c5b4a3210abcdef?dl=1'),
    '/v1/shared-documents/[REDACTED_TOKEN]'
  );
  assert.equal(
    redactUrlPathForLog('/v1/invitations/accept?foo=bar'),
    '/v1/invitations/accept'
  );
  assert.equal(
    redactUrlPathForLog('/v1/verify/0123456789abcdef0123456789abcdef'),
    '/v1/verify/[REDACTED_TOKEN]'
  );

  assert.equal(
    matchesOriginVerifySecret('edge-secret-12345678', 'edge-secret-12345678'),
    true
  );
  assert.equal(
    matchesOriginVerifySecret('edge-secret-wrong000', 'edge-secret-12345678'),
    false
  );
  assert.equal(
    matchesOriginVerifySecret(undefined, 'edge-secret-12345678'),
    false
  );

  assert.throws(
    () =>
      parseEnv({
        ...BASE_PROD_ENV,
        TRUST_CLOUDFLARE_CONNECTING_IP: 'true',
      }),
    /EDGE_ORIGIN_VERIFY_SECRET/
  );
  assert.throws(
    () =>
      parseEnv({
        ...BASE_PROD_ENV,
        EDGE_ORIGIN_VERIFY_SECRET: 'too-short',
      }),
    /at least 16 characters/
  );
  assert.throws(
    () =>
      parseEnv({
        ...BASE_LOCAL_ENV,
        CDN_PURGE_PROVIDER: 'cloudflare',
        CLOUDFLARE_ZONE_ID: 'zone-1',
        CLOUDFLARE_PURGE_API_TOKEN: 'cf-token',
      }),
    /forbidden in local and test/
  );

  assert.equal(
    resolveRateLimitClientIp({
      expressIp: '10.0.0.5',
      cfConnectingIp: '203.0.113.42',
      trustCloudflareConnectingIp: false,
    }),
    '10.0.0.5'
  );
  assert.equal(
    resolveRateLimitClientIp({
      expressIp: '10.0.0.5',
      cfConnectingIp: '203.0.113.42',
      trustCloudflareConnectingIp: true,
    }),
    '203.0.113.42'
  );

  const authHeaders = resolveApiSecurityHeaders({
    pathname: '/v1/me',
    enableHsts: true,
  });
  assert.equal(authHeaders['Cache-Control'], 'private, no-store');
  const publicHeaders = resolveApiSecurityHeaders({
    pathname: '/v1/public/sites/fastnfit',
    enableHsts: true,
  });
  assert.equal(publicHeaders['Cache-Control'], undefined);

  const prodEnv = parseEnv({
    APP_ENV: 'production',
    PORT: '8080',
    FIREBASE_PROJECT_ID: 'introfinity-prod',
    PLATFORM_BASE_DOMAIN: 'introfinity.com',
    PLATFORM_PARENT_DOMAIN: 'introfinity.com',
    PLATFORM_MARKETING_ORIGIN: 'https://saas.introfinity.com',
    EDGE_ORIGIN_VERIFY_SECRET: 'super-strong-edge-secret-2026',
    TRUST_CLOUDFLARE_CONNECTING_IP: 'true',
    CDN_PURGE_PROVIDER: 'cloudflare',
    CLOUDFLARE_ZONE_ID: 'zone-abc',
    CLOUDFLARE_PURGE_API_TOKEN: 'cf-purge-token',
  });
  const purgeUrls = buildPublicWebsitePurgeUrls({
    slug: 'fastnfit',
    domains: ['www.fitnfast.in'],
    topology: prodEnv.domainConfig,
  });
  assert.ok(purgeUrls.includes('https://fastnfit.introfinity.com/'));
  assert.ok(purgeUrls.includes('https://www.fitnfast.in/'));
  assert.ok(
    purgeUrls.includes('https://api.introfinity.com/v1/public/sites/fastnfit')
  );

  const purgeCalls: Array<{ url: string; body: { files: string[] } }> = [];
  const purgeService = new CdnCachePurgeService(prodEnv, async (url, init) => {
    purgeCalls.push({
      url,
      body: JSON.parse(init.body) as { files: string[] },
    });
    return { ok: true, status: 200, text: async () => '{"success":true}' };
  });
  const purgeRes = await purgeService.purgeTenantPublicWebsite({
    slug: 'fastnfit',
    domains: ['www.fitnfast.in'],
  });
  assert.equal(purgeRes.attempted, true);
  assert.equal(purgeRes.purgedCount, purgeUrls.length);
  assert.equal(
    purgeCalls[0]?.url,
    'https://api.cloudflare.com/client/v4/zones/zone-abc/purge_cache'
  );

  const workerModulePath = path.resolve(
    process.cwd(),
    '../../infrastructure/cloudflare/edge-router/src/worker.ts'
  );
  const workerMod = (await import(pathToFileURL(workerModulePath).href)) as {
    resolveEdgeOrigin: (
      hostname: string,
      env: Record<string, string | undefined>,
      pathname?: string
    ) => unknown;
    buildEdgeCacheKey: (params: {
      originalHost: string;
      pathname: string;
      search: string;
      method: string;
      decision: unknown;
    }) => string | null;
    buildEdgeFetchInit: (params: {
      method: string;
      headers: Headers;
      body: BodyInit | null | undefined;
    }) => RequestInit & { cf?: Record<string, unknown> };
    isResponseEligibleForHostCache: (
      status: number,
      cacheControlHeader: string | null
    ) => boolean;
    buildUpstreamRequestHeaders: (
      incoming: Headers,
      host: string,
      secret: string
    ) => Headers;
  };
  const edgeEnv = {
    BASE_DOMAIN: 'introfinity.com',
    PARENT_DOMAIN: 'introfinity.com',
    MARKETING_HOST: 'saas.introfinity.com',
    ADMIN_HOST: 'admin.introfinity.com',
    PORTAL_HOST: 'portal.introfinity.com',
    API_HOST: 'api.introfinity.com',
    WEBSITE_ORIGIN: 'https://saas-website-xyz.a.run.app',
    ADMIN_ORIGIN: 'https://saas-admin-xyz.a.run.app',
    PORTAL_ORIGIN: 'https://saas-portal-xyz.a.run.app',
    API_ORIGIN: 'https://saas-api-xyz.a.run.app',
    EDGE_ORIGIN_VERIFY_SECRET: 'super-strong-edge-secret-2026',
  };
  assert.equal(
    (
      workerMod.resolveEdgeOrigin('introfinity.com', edgeEnv) as {
        kind: string;
      }
    ).kind,
    'reserved_corporate'
  );
  assert.equal(
    (
      workerMod.resolveEdgeOrigin('www.introfinity.com', edgeEnv) as {
        kind: string;
      }
    ).kind,
    'reserved_corporate'
  );
  const marketingDecision = workerMod.resolveEdgeOrigin(
    'saas.introfinity.com',
    edgeEnv
  );
  assert.deepEqual(marketingDecision, {
    kind: 'proxy',
    surface: 'website',
    targetOrigin: edgeEnv.WEBSITE_ORIGIN,
    cacheablePublic: true,
  });
  const adminDecision = workerMod.resolveEdgeOrigin(
    'admin.introfinity.com',
    edgeEnv
  );
  assert.deepEqual(adminDecision, {
    kind: 'proxy',
    surface: 'admin',
    targetOrigin: edgeEnv.ADMIN_ORIGIN,
    cacheablePublic: false,
  });
  const portalDecision = workerMod.resolveEdgeOrigin(
    'portal.introfinity.com',
    edgeEnv
  );
  assert.deepEqual(portalDecision, {
    kind: 'proxy',
    surface: 'portal',
    targetOrigin: edgeEnv.PORTAL_ORIGIN,
    cacheablePublic: false,
  });
  const privateApiDecision = workerMod.resolveEdgeOrigin(
    'api.introfinity.com',
    edgeEnv,
    '/v1/tenants/ten-alpha/customers'
  );
  assert.deepEqual(privateApiDecision, {
    kind: 'proxy',
    surface: 'api',
    targetOrigin: edgeEnv.API_ORIGIN,
    cacheablePublic: false,
  });
  const publicApiDecision = workerMod.resolveEdgeOrigin(
    'api.introfinity.com',
    edgeEnv,
    '/v1/public/sites/fastnfit'
  );
  assert.deepEqual(publicApiDecision, {
    kind: 'proxy',
    surface: 'api',
    targetOrigin: edgeEnv.API_ORIGIN,
    cacheablePublic: true,
  });
  const tenantADecision = workerMod.resolveEdgeOrigin(
    'fastnfit.introfinity.com',
    edgeEnv
  );
  const tenantBDecision = workerMod.resolveEdgeOrigin(
    'ironcore.introfinity.com',
    edgeEnv
  );
  const customDomainDecision = workerMod.resolveEdgeOrigin(
    'www.fitnfast.in',
    edgeEnv
  );
  assert.deepEqual(tenantADecision, {
    kind: 'proxy',
    surface: 'website',
    targetOrigin: edgeEnv.WEBSITE_ORIGIN,
    cacheablePublic: true,
  });
  assert.deepEqual(customDomainDecision, {
    kind: 'proxy',
    surface: 'website',
    targetOrigin: edgeEnv.WEBSITE_ORIGIN,
    cacheablePublic: true,
  });

  const keyTenantA = workerMod.buildEdgeCacheKey({
    originalHost: 'fastnfit.introfinity.com',
    pathname: '/',
    search: '',
    method: 'GET',
    decision: tenantADecision,
  });
  const keyTenantB = workerMod.buildEdgeCacheKey({
    originalHost: 'ironcore.introfinity.com',
    pathname: '/',
    search: '',
    method: 'GET',
    decision: tenantBDecision,
  });
  const keyCustomDomain = workerMod.buildEdgeCacheKey({
    originalHost: 'www.fitnfast.in',
    pathname: '/',
    search: '',
    method: 'GET',
    decision: customDomainDecision,
  });
  assert.equal(keyTenantA, 'https://fastnfit.introfinity.com/');
  assert.equal(keyTenantB, 'https://ironcore.introfinity.com/');
  assert.equal(keyCustomDomain, 'https://www.fitnfast.in/');
  assert.notEqual(keyTenantA, keyTenantB);
  assert.notEqual(keyTenantA, keyCustomDomain);

  assert.equal(
    workerMod.buildEdgeCacheKey({
      originalHost: 'portal.introfinity.com',
      pathname: '/t/ten-alpha',
      search: '',
      method: 'GET',
      decision: portalDecision,
    }),
    null
  );
  assert.equal(
    workerMod.buildEdgeCacheKey({
      originalHost: 'api.introfinity.com',
      pathname: '/v1/tenants/ten-alpha/customers',
      search: '',
      method: 'GET',
      decision: privateApiDecision,
    }),
    null
  );
  assert.equal(
    workerMod.buildEdgeCacheKey({
      originalHost: 'fastnfit.introfinity.com',
      pathname: '/v1/public/sites/fastnfit/inquiries',
      search: '',
      method: 'POST',
      decision: tenantADecision,
    }),
    null
  );

  const upstreamInit = workerMod.buildEdgeFetchInit({
    method: 'GET',
    headers: new Headers(),
    body: null,
  });
  assert.deepEqual(upstreamInit.cf, {
    cacheEverything: false,
    cacheTtl: 0,
  });

  assert.equal(
    workerMod.isResponseEligibleForHostCache(
      200,
      'public, max-age=0, s-maxage=60, stale-while-revalidate=300'
    ),
    true
  );
  assert.equal(
    workerMod.isResponseEligibleForHostCache(404, 'public, s-maxage=60'),
    false
  );
  assert.equal(
    workerMod.isResponseEligibleForHostCache(200, 'private, no-store'),
    false
  );

  const spoofedHeaders = new Headers({
    'x-edge-origin-secret': 'spoofed-value',
    'user-agent': 'test-agent',
  });
  const upstreamHeaders = workerMod.buildUpstreamRequestHeaders(
    spoofedHeaders,
    'fastnfit.introfinity.com',
    edgeEnv.EDGE_ORIGIN_VERIFY_SECRET
  );
  assert.equal(
    upstreamHeaders.get('x-edge-origin-secret'),
    edgeEnv.EDGE_ORIGIN_VERIFY_SECRET
  );
  assert.equal(
    upstreamHeaders.get('x-forwarded-host'),
    'fastnfit.introfinity.com'
  );
});

test('staging-to-production image promotion enforces immutable @sha256 digests and rejects mutable tags', () => {
  const validDigest = `sha256:${'a1b2c3d4'.repeat(8)}`;
  assert.equal(isValidImmutableImageDigest(validDigest), true);
  assert.equal(isValidImmutableImageDigest('latest'), false);
  assert.equal(isValidImmutableImageDigest('sha256:short'), false);
  assert.equal(
    isValidImmutableImageDigest(`sha256:${'A1B2C3D4'.repeat(8)}`),
    false
  );

  assert.equal(
    buildImmutableImageReference({
      registryPrefix: 'asia-south1-docker.pkg.dev/proj/saas',
      service: 'api',
      digest: validDigest,
    }),
    `asia-south1-docker.pkg.dev/proj/saas/api@${validDigest}`
  );
  assert.throws(() =>
    buildImmutableImageReference({
      registryPrefix: 'asia-south1-docker.pkg.dev/proj/saas',
      service: 'api',
      digest: 'v1.0.0',
    })
  );

  const validManifest = validateProductionImageDigestsManifest(
    JSON.stringify({
      api: validDigest,
      website: validDigest,
      portal: validDigest,
      admin: validDigest,
    })
  );
  assert.equal(validManifest.api, validDigest);

  assert.throws(() =>
    validateProductionImageDigestsManifest(
      JSON.stringify({
        api: 'latest',
        website: validDigest,
        portal: validDigest,
        admin: validDigest,
      })
    )
  );
  assert.throws(() =>
    validateProductionImageDigestsManifest(
      JSON.stringify({
        api: validDigest,
        website: validDigest,
      })
    )
  );

  const deployWorkflowPath = path.resolve(
    process.cwd(),
    '../../.github/workflows/deploy.yml'
  );
  const deployWorkflow = readFileSync(deployWorkflowPath, 'utf8');
  assert.match(deployWorkflow, /image_digests_json/);
  assert.match(deployWorkflow, /--image "\$\{IMAGE_REF\}"/);
  assert.match(deployWorkflow, /\$\{REGISTRY\}\/\$\{SERVICE\}@\$\{DIGEST\}/);
  assert.match(
    deployWorkflow,
    /inputs\.environment == 'staging' && inputs\.image_digests_json == ''/
  );
  assert.match(deployWorkflow, /image_summary\.digest/);
  assert.doesNotMatch(
    deployWorkflow,
    /--image "\$\{REGISTRY\}\/\$\{SERVICE\}:/
  );
});
