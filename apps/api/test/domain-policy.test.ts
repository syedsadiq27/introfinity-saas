import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  BASE_RESERVED_SUBDOMAINS,
  buildTenantPortalEntryUrl,
  buildTenantPublicSiteUrl,
  classifyIncomingHost,
  DOMAIN_UNAVAILABLE_PATH,
  extractCustomDomainCandidateFromOrigin,
  isAllowedTenantSubdomainOrigin,
  isReservedSubdomain,
  isValidTenantSlug,
  parseRequestHostHeader,
  resolveDomainTopology,
  resolveWebsiteHostRouteAction,
  sanitizePlatformRedirectUrl,
  sanitizeRedirectPath,
  validateTenantCustomDomain,
} from '../src/config/domain-policy';
import { parseEnv } from '../src/config/env';

test('resolveDomainTopology derives all origins from PLATFORM_BASE_DOMAIN without hardcoded domains', () => {
  const local = resolveDomainTopology();
  assert.equal(local.baseDomain, null);
  assert.equal(local.parentDomain, null);
  assert.equal(local.protocol, 'http');
  assert.equal(local.marketingOrigin, 'http://localhost:3000');
  assert.equal(local.adminOrigin, 'http://localhost:3003');
  assert.equal(local.portalOrigin, 'http://localhost:3002');
  assert.equal(local.apiOrigin, 'http://localhost:3001');
  assert.equal(
    buildTenantPublicSiteUrl('fastnfit', local),
    'http://localhost:3000/sites/fastnfit'
  );
  assert.equal(
    buildTenantPortalEntryUrl('fastnfit', local),
    'http://localhost:3002/enter/fastnfit'
  );

  const saasNamespace = resolveDomainTopology({
    baseDomain: 'saas.introfinity.com',
    parentDomain: 'introfinity.com',
  });
  assert.equal(saasNamespace.baseDomain, 'saas.introfinity.com');
  assert.equal(saasNamespace.parentDomain, 'introfinity.com');
  assert.equal(saasNamespace.tenantSubdomainBase, 'saas.introfinity.com');
  assert.equal(saasNamespace.protocol, 'https');
  assert.equal(saasNamespace.marketingOrigin, 'https://saas.introfinity.com');
  assert.equal(saasNamespace.adminOrigin, 'https://admin.saas.introfinity.com');
  assert.equal(
    saasNamespace.portalOrigin,
    'https://portal.saas.introfinity.com'
  );
  assert.equal(saasNamespace.apiOrigin, 'https://api.saas.introfinity.com');
  assert.equal(
    buildTenantPublicSiteUrl('fastnfit', saasNamespace),
    'https://fastnfit.saas.introfinity.com'
  );
  assert.equal(
    buildTenantPublicSiteUrl('fastnfit', saasNamespace, 'www.fitnfast.in'),
    'https://www.fitnfast.in'
  );
  assert.equal(
    buildTenantPortalEntryUrl('fastnfit', saasNamespace),
    'https://portal.saas.introfinity.com/enter/fastnfit'
  );

  const directRoot = resolveDomainTopology({
    baseDomain: 'introfinity.com',
    parentDomain: 'introfinity.com',
  });
  assert.equal(directRoot.marketingOrigin, 'https://introfinity.com');
  assert.equal(directRoot.adminOrigin, 'https://admin.introfinity.com');
  assert.equal(directRoot.portalOrigin, 'https://portal.introfinity.com');
  assert.equal(directRoot.apiOrigin, 'https://api.introfinity.com');
  assert.equal(
    buildTenantPublicSiteUrl('fastnfit', directRoot),
    'https://fastnfit.introfinity.com'
  );

  const finalizedIntrofinity = resolveDomainTopology({
    baseDomain: 'introfinity.com',
    parentDomain: 'introfinity.com',
    marketingOrigin: 'https://saas.introfinity.com',
  });
  assert.equal(
    finalizedIntrofinity.marketingOrigin,
    'https://saas.introfinity.com'
  );
  assert.equal(
    finalizedIntrofinity.adminOrigin,
    'https://admin.introfinity.com'
  );
  assert.equal(
    finalizedIntrofinity.portalOrigin,
    'https://portal.introfinity.com'
  );
  assert.equal(finalizedIntrofinity.apiOrigin, 'https://api.introfinity.com');
  assert.equal(
    buildTenantPublicSiteUrl('fastnfit', finalizedIntrofinity),
    'https://fastnfit.introfinity.com'
  );
  assert.deepEqual(
    classifyIncomingHost('saas.introfinity.com', finalizedIntrofinity),
    { kind: 'marketing', host: 'saas.introfinity.com' }
  );
  assert.deepEqual(
    classifyIncomingHost('introfinity.com', finalizedIntrofinity),
    { kind: 'parent_reserved', host: 'introfinity.com' }
  );
  assert.deepEqual(
    classifyIncomingHost('www.introfinity.com', finalizedIntrofinity),
    { kind: 'parent_reserved', host: 'www.introfinity.com' }
  );
  assert.equal(
    classifyIncomingHost('admin.introfinity.com', finalizedIntrofinity).kind,
    'platform_reserved'
  );
  assert.equal(
    classifyIncomingHost('portal.introfinity.com', finalizedIntrofinity).kind,
    'platform_reserved'
  );
  assert.equal(
    classifyIncomingHost('api.introfinity.com', finalizedIntrofinity).kind,
    'platform_reserved'
  );
  assert.deepEqual(
    classifyIncomingHost('fastnfit.introfinity.com', finalizedIntrofinity),
    {
      kind: 'tenant_subdomain',
      host: 'fastnfit.introfinity.com',
      tenantSlug: 'fastnfit',
    }
  );
  assert.deepEqual(
    classifyIncomingHost('www.fitnfast.in', finalizedIntrofinity),
    { kind: 'custom_domain', host: 'www.fitnfast.in' }
  );
  assert.equal(
    validateTenantCustomDomain('introfinity.com', finalizedIntrofinity).valid,
    false
  );
  assert.equal(
    validateTenantCustomDomain('saas.introfinity.com', finalizedIntrofinity)
      .valid,
    false
  );
});

test('reserved subdomain validation blocks platform, infrastructure, auth, and parent brand labels', () => {
  const topology = resolveDomainTopology({
    baseDomain: 'saas.introfinity.com',
    parentDomain: 'introfinity.com',
    extraReservedSubdomains: 'enterprise, partners',
  });

  for (const blocked of [
    'www',
    'admin',
    'portal',
    'api',
    'auth',
    'login',
    'mail',
    'cdn',
    'staging',
    'saas',
    'introfinity',
    'enterprise',
    'partners',
  ]) {
    assert.equal(
      isReservedSubdomain(blocked, topology.reservedSubdomains),
      true,
      `Expected '${blocked}' to be reserved`
    );
    assert.equal(
      isValidTenantSlug(blocked, topology.reservedSubdomains),
      false,
      `Expected '${blocked}' to be rejected as tenant slug`
    );
  }

  for (const valid of ['fastnfit', 'iron-forge', 'club-99', 'fit24']) {
    assert.equal(
      isValidTenantSlug(valid, topology.reservedSubdomains),
      true,
      `Expected '${valid}' to be accepted as tenant slug`
    );
  }

  assert.equal(isValidTenantSlug('a'), false);
  assert.equal(isValidTenantSlug('-bad'), false);
  assert.equal(isValidTenantSlug('bad-'), false);
  assert.equal(isValidTenantSlug('bad--slug'), false);
  assert.equal(isValidTenantSlug('a'.repeat(64)), false);
});

test('validateTenantCustomDomain blocks platform/parent domains, IPs, and localhost while allowing tenant domains', () => {
  const topology = resolveDomainTopology({
    baseDomain: 'saas.introfinity.com',
    parentDomain: 'introfinity.com',
  });

  assert.deepEqual(validateTenantCustomDomain('www.fitnfast.in', topology), {
    valid: true,
    domain: 'www.fitnfast.in',
  });
  assert.deepEqual(validateTenantCustomDomain('fitnfast.in', topology), {
    valid: true,
    domain: 'fitnfast.in',
  });
  assert.deepEqual(validateTenantCustomDomain('', topology), {
    valid: true,
    domain: null,
  });

  for (const rejected of [
    'introfinity.com',
    'www.introfinity.com',
    'saas.introfinity.com',
    'admin.saas.introfinity.com',
    'portal.saas.introfinity.com',
    'api.saas.introfinity.com',
    'fastnfit.saas.introfinity.com',
    'other.introfinity.com',
    'localhost',
    'gym.localhost',
    '127.0.0.1',
    '192.168.1.10',
    'not-a-domain',
    'evil.local',
    'evil.internal',
  ]) {
    const res = validateTenantCustomDomain(rejected, topology);
    assert.equal(res.valid, false, `Expected '${rejected}' to be rejected`);
  }
});

test('classifyIncomingHost handles marketing, www redirect, reserved subdomains, parent domain, and spoofed headers safely', () => {
  const topology = resolveDomainTopology({
    baseDomain: 'saas.introfinity.com',
    parentDomain: 'introfinity.com',
  });

  assert.equal(classifyIncomingHost('localhost:3000', topology).kind, 'local');
  assert.equal(classifyIncomingHost('127.0.0.1:3000', topology).kind, 'local');
  assert.deepEqual(
    classifyIncomingHost('fastnfit.localhost:3000', topology, {
      allowLocalhostSubdomains: true,
    }),
    {
      kind: 'tenant_subdomain',
      host: 'fastnfit.localhost',
      tenantSlug: 'fastnfit',
    }
  );
  assert.equal(
    classifyIncomingHost('admin.localhost:3000', topology, {
      allowLocalhostSubdomains: true,
    }).kind,
    'platform_reserved'
  );
  assert.equal(
    classifyIncomingHost('fastnfit.localhost:3000', topology, {
      allowLocalhostSubdomains: false,
    }).kind,
    'invalid'
  );

  assert.deepEqual(classifyIncomingHost('saas.introfinity.com', topology), {
    kind: 'marketing',
    host: 'saas.introfinity.com',
  });
  assert.deepEqual(classifyIncomingHost('www.saas.introfinity.com', topology), {
    kind: 'marketing_www_redirect',
    host: 'www.saas.introfinity.com',
    targetOrigin: 'https://saas.introfinity.com',
  });
  assert.deepEqual(classifyIncomingHost('introfinity.com', topology), {
    kind: 'parent_reserved',
    host: 'introfinity.com',
  });
  assert.deepEqual(classifyIncomingHost('www.introfinity.com', topology), {
    kind: 'parent_reserved',
    host: 'www.introfinity.com',
  });
  assert.deepEqual(classifyIncomingHost('blog.introfinity.com', topology), {
    kind: 'parent_reserved',
    host: 'blog.introfinity.com',
  });
  assert.equal(
    classifyIncomingHost('admin.saas.introfinity.com', topology).kind,
    'platform_reserved'
  );
  assert.equal(
    classifyIncomingHost('portal.saas.introfinity.com', topology).kind,
    'platform_reserved'
  );
  assert.equal(
    classifyIncomingHost('api.saas.introfinity.com', topology).kind,
    'platform_reserved'
  );
  assert.equal(
    classifyIncomingHost('a.b.saas.introfinity.com', topology).kind,
    'platform_reserved'
  );
  assert.deepEqual(
    classifyIncomingHost('fastnfit.saas.introfinity.com', topology),
    {
      kind: 'tenant_subdomain',
      host: 'fastnfit.saas.introfinity.com',
      tenantSlug: 'fastnfit',
    }
  );
  assert.deepEqual(classifyIncomingHost('www.fitnfast.in', topology), {
    kind: 'custom_domain',
    host: 'www.fitnfast.in',
  });

  for (const malicious of [
    '',
    'evil.com\r\nX-Injected: 1',
    'user@fastnfit.saas.introfinity.com',
    'fastnfit.saas.introfinity.com/path',
    'fastnfit.saas.introfinity.com?foo=1',
    'fastnfit.saas.introfinity.com:99999',
    'fastnfit..saas.introfinity.com',
    '10.0.0.1',
  ]) {
    assert.equal(
      parseRequestHostHeader(malicious),
      null,
      `Expected malformed host '${malicious}' to be rejected`
    );
    assert.equal(classifyIncomingHost(malicious, topology).kind, 'invalid');
  }
});

test('website proxy routing enforces tenant isolation, canonical redirects, and zero custom-domain lookup for reserved hosts', async () => {
  const topology = resolveDomainTopology({
    baseDomain: 'saas.introfinity.com',
    parentDomain: 'introfinity.com',
  });

  let customDomainCalls = 0;
  const resolveCustomDomain = async (host: string) => {
    customDomainCalls += 1;
    return host === 'fitnfast.in' ? 'fastnfit' : null;
  };

  assert.deepEqual(
    await resolveWebsiteHostRouteAction({
      hostHeader: 'saas.introfinity.com',
      pathname: '/',
      topology,
      resolveCustomDomain,
    }),
    { action: 'next' }
  );
  assert.deepEqual(
    await resolveWebsiteHostRouteAction({
      hostHeader: 'localhost:3000',
      pathname: '/sites/fastnfit',
      topology,
      resolveCustomDomain,
    }),
    { action: 'next' }
  );

  assert.deepEqual(
    await resolveWebsiteHostRouteAction({
      hostHeader: 'www.saas.introfinity.com',
      pathname: '/pricing',
      search: '?ref=nav',
      topology,
      resolveCustomDomain,
    }),
    {
      action: 'redirect',
      location: 'https://saas.introfinity.com/pricing?ref=nav',
      status: 308,
    }
  );

  assert.deepEqual(
    await resolveWebsiteHostRouteAction({
      hostHeader: 'fastnfit.saas.introfinity.com',
      pathname: '/',
      topology,
      resolveCustomDomain,
    }),
    { action: 'rewrite', pathname: '/sites/fastnfit' }
  );
  assert.deepEqual(
    await resolveWebsiteHostRouteAction({
      hostHeader: 'fastnfit.saas.introfinity.com',
      pathname: '/sites/fastnfit',
      topology,
      resolveCustomDomain,
    }),
    { action: 'redirect', location: '/', status: 308 }
  );
  assert.deepEqual(
    await resolveWebsiteHostRouteAction({
      hostHeader: 'fastnfit.saas.introfinity.com',
      pathname: '/sites/other-tenant',
      topology,
      resolveCustomDomain,
    }),
    { action: 'rewrite', pathname: DOMAIN_UNAVAILABLE_PATH }
  );

  for (const blockedHost of [
    'introfinity.com',
    'www.introfinity.com',
    'admin.saas.introfinity.com',
    'portal.saas.introfinity.com',
    'api.saas.introfinity.com',
    'nested.sub.saas.introfinity.com',
  ]) {
    assert.deepEqual(
      await resolveWebsiteHostRouteAction({
        hostHeader: blockedHost,
        pathname: '/',
        topology,
        resolveCustomDomain,
      }),
      { action: 'rewrite', pathname: DOMAIN_UNAVAILABLE_PATH }
    );
  }
  assert.equal(customDomainCalls, 0);

  assert.deepEqual(
    await resolveWebsiteHostRouteAction({
      hostHeader: 'fitnfast.in',
      pathname: '/',
      topology,
      resolveCustomDomain,
    }),
    { action: 'rewrite', pathname: '/sites/fastnfit' }
  );
  assert.deepEqual(
    await resolveWebsiteHostRouteAction({
      hostHeader: 'fitnfast.in',
      pathname: '/sites/other-tenant',
      topology,
      resolveCustomDomain,
    }),
    { action: 'rewrite', pathname: DOMAIN_UNAVAILABLE_PATH }
  );
  assert.deepEqual(
    await resolveWebsiteHostRouteAction({
      hostHeader: 'unverified.example',
      pathname: '/',
      topology,
      resolveCustomDomain,
    }),
    { action: 'rewrite', pathname: DOMAIN_UNAVAILABLE_PATH }
  );
  assert.equal(customDomainCalls, 3);
});

test('redirect sanitizers block open redirects and protocol smuggling', () => {
  assert.equal(
    sanitizeRedirectPath('/enter/fastnfit?tab=billing', '/workspaces'),
    '/enter/fastnfit?tab=billing'
  );
  for (const malicious of [
    'https://evil.example',
    'http://evil.example/workspaces',
    '//evil.example/workspaces',
    '/\\evil.example',
    'javascript:alert(1)',
    '/workspaces\r\nSet-Cookie: a=b',
  ]) {
    assert.equal(
      sanitizeRedirectPath(malicious, '/workspaces'),
      '/workspaces',
      `Expected open redirect '${malicious}' to be neutralized`
    );
  }

  const allowed = [
    'https://saas.introfinity.com',
    'https://portal.saas.introfinity.com',
  ];
  assert.equal(
    sanitizePlatformRedirectUrl(
      'https://portal.saas.introfinity.com/enter/fastnfit',
      allowed,
      'https://saas.introfinity.com'
    ),
    'https://portal.saas.introfinity.com/enter/fastnfit'
  );
  assert.equal(
    sanitizePlatformRedirectUrl(
      'https://evil.example/phish',
      allowed,
      'https://saas.introfinity.com'
    ),
    'https://saas.introfinity.com'
  );
});

test('parseEnv derives strict staging/production CORS origins and rejects unsafe origin configurations', () => {
  const prod = parseEnv({
    APP_ENV: 'production',
    PORT: '8080',
    FIREBASE_PROJECT_ID: 'introfinity-prod',
    PLATFORM_BASE_DOMAIN: 'saas.introfinity.com',
    PLATFORM_PARENT_DOMAIN: 'introfinity.com',
  });
  assert.deepEqual(prod.corsOrigins, [
    'https://saas.introfinity.com',
    'https://admin.saas.introfinity.com',
    'https://portal.saas.introfinity.com',
  ]);
  assert.equal(prod.domainConfig.apiOrigin, 'https://api.saas.introfinity.com');
  assert.equal(
    isAllowedTenantSubdomainOrigin(
      'https://fastnfit.saas.introfinity.com',
      prod.domainConfig,
      { allowLocalhostSubdomains: false }
    ),
    true
  );
  assert.equal(
    isAllowedTenantSubdomainOrigin(
      'https://admin.saas.introfinity.com',
      prod.domainConfig,
      { allowLocalhostSubdomains: false }
    ),
    false
  );
  assert.equal(
    isAllowedTenantSubdomainOrigin(
      'http://fastnfit.saas.introfinity.com',
      prod.domainConfig,
      { allowLocalhostSubdomains: false }
    ),
    false
  );
  assert.equal(
    extractCustomDomainCandidateFromOrigin(
      'https://www.fitnfast.in',
      prod.domainConfig,
      { requireHttps: true }
    ),
    'www.fitnfast.in'
  );
  assert.equal(
    extractCustomDomainCandidateFromOrigin(
      'https://introfinity.com',
      prod.domainConfig,
      { requireHttps: true }
    ),
    null
  );

  assert.throws(
    () =>
      parseEnv({
        APP_ENV: 'production',
        FIREBASE_PROJECT_ID: 'introfinity-prod',
        CORS_ORIGINS: '*',
      }),
    /wildcard/i
  );
  assert.throws(
    () =>
      parseEnv({
        APP_ENV: 'production',
        FIREBASE_PROJECT_ID: 'introfinity-prod',
        CORS_ORIGINS: 'http://portal.saas.introfinity.com',
      }),
    /https:\/\//
  );
  assert.throws(
    () =>
      parseEnv({
        APP_ENV: 'staging',
        FIREBASE_PROJECT_ID: 'introfinity-staging',
        CORS_ORIGINS: 'https://localhost:3002',
      }),
    /loopback/i
  );
  assert.throws(
    () =>
      parseEnv({
        APP_ENV: 'production',
        FIREBASE_PROJECT_ID: 'introfinity-prod',
        PLATFORM_BASE_DOMAIN: 'saas.introfinity.com',
        PLATFORM_PROTOCOL: 'http',
      }),
    /HTTPS/
  );
});

test('backend domain-policy and frontend @saas/ui/domain-config keep identical reserved subdomain catalogs', () => {
  const uiPolicySource = readFileSync(
    resolve(__dirname, '../../../packages/ui/src/domain-config.ts'),
    'utf8'
  );
  const match = uiPolicySource.match(
    /export const BASE_RESERVED_SUBDOMAINS: readonly string\[] = \[([\s\S]*?)\];/
  );
  assert.ok(
    match?.[1],
    'BASE_RESERVED_SUBDOMAINS declaration missing in UI module'
  );
  const uiReserved = Array.from(match[1].matchAll(/'([^']+)'/g)).map(
    (entry) => entry[1]
  );
  assert.deepEqual(uiReserved, [...BASE_RESERVED_SUBDOMAINS]);
});
