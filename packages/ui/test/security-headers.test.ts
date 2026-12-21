import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evaluateNextOriginProtection,
  matchesEdgeOriginSecret,
} from '../src/origin-protection.ts';
import {
  parseRuntimeConfigJson,
  readPublicRuntimeConfigFromEnv,
  serializeRuntimeConfigJson,
} from '../src/runtime-config.ts';
import {
  buildContentSecurityPolicy,
  buildWebAppSecurityHeaders,
  resolveDomainTopologyFromNextEnv,
} from '../src/security-headers.ts';

test('buildWebAppSecurityHeaders enforces CSP, anti-framing, MIME, referrer, COOP, and HTTPS-only HSTS', () => {
  const prodTopology = resolveDomainTopologyFromNextEnv({
    NEXT_PUBLIC_PLATFORM_BASE_DOMAIN: 'saas.introfinity.com',
    NEXT_PUBLIC_PLATFORM_PARENT_DOMAIN: 'introfinity.com',
    NEXT_PUBLIC_PLATFORM_PROTOCOL: 'https',
  });

  for (const app of ['website', 'portal', 'admin'] as const) {
    const headers = Object.fromEntries(
      buildWebAppSecurityHeaders({
        app,
        topology: prodTopology,
        isProduction: true,
      }).map((h) => [h.key, h.value])
    );

    assert.equal(headers['X-Frame-Options'], 'DENY');
    assert.equal(headers['X-Content-Type-Options'], 'nosniff');
    assert.equal(
      headers['Referrer-Policy'],
      app === 'admin' ? 'no-referrer' : 'strict-origin-when-cross-origin'
    );
    assert.equal(headers['Cross-Origin-Opener-Policy'], 'same-origin');
    assert.ok(headers['Permissions-Policy']?.includes('camera=()'));
    assert.ok(headers['Strict-Transport-Security']?.includes('max-age='));
    assert.ok(
      headers['Content-Security-Policy']?.includes("frame-ancestors 'none'")
    );
    assert.ok(
      headers['Content-Security-Policy']?.includes('upgrade-insecure-requests')
    );
    assert.ok(
      headers['Content-Security-Policy']?.includes(
        'https://api.saas.introfinity.com'
      )
    );
  }

  const websiteCsp = buildContentSecurityPolicy({
    app: 'website',
    topology: prodTopology,
    isProduction: true,
  });
  assert.equal(websiteCsp.includes('identitytoolkit.googleapis.com'), false);

  const adminCsp = buildContentSecurityPolicy({
    app: 'admin',
    topology: prodTopology,
    isProduction: true,
  });
  assert.ok(adminCsp.includes('https://identitytoolkit.googleapis.com'));

  const localTopology = resolveDomainTopologyFromNextEnv({});
  const localHeaders = Object.fromEntries(
    buildWebAppSecurityHeaders({
      app: 'portal',
      topology: localTopology,
      isProduction: false,
    }).map((h) => [h.key, h.value])
  );
  assert.equal(localHeaders['Strict-Transport-Security'], undefined);
  assert.equal(
    localHeaders['Content-Security-Policy']?.includes(
      'upgrade-insecure-requests'
    ),
    false
  );
});

test('origin protection and runtime config support immutable staging-to-production images across all Next.js apps', () => {
  assert.equal(matchesEdgeOriginSecret('secret-abc-123456', 'secret-abc-123456'), true);
  assert.equal(matchesEdgeOriginSecret('wrong-secret-1234', 'secret-abc-123456'), false);
  assert.equal(matchesEdgeOriginSecret(null, 'secret-abc-123456'), false);

  assert.deepEqual(
    evaluateNextOriginProtection({
      pathname: '/',
      providedSecret: null,
      expectedSecret: 'edge-secret-value-2026',
    }),
    { allowed: false, status: 403 }
  );
  assert.deepEqual(
    evaluateNextOriginProtection({
      pathname: '/api/health',
      providedSecret: null,
      expectedSecret: 'edge-secret-value-2026',
    }),
    { allowed: true }
  );
  assert.deepEqual(
    evaluateNextOriginProtection({
      pathname: '/t/ten-alpha',
      providedSecret: 'edge-secret-value-2026',
      expectedSecret: 'edge-secret-value-2026',
    }),
    { allowed: true }
  );

  const stagingEnv = {
    PLATFORM_BASE_DOMAIN: 'staging.introfinity.com',
    PLATFORM_PARENT_DOMAIN: 'introfinity.com',
    PLATFORM_MARKETING_ORIGIN: 'https://saas.staging.introfinity.com',
    PLATFORM_PROTOCOL: 'https',
    FIREBASE_PROJECT_ID: 'introfinity-saas-staging',
    FIREBASE_WEB_API_KEY: 'staging-web-key',
  };
  const prodEnv = {
    PLATFORM_BASE_DOMAIN: 'introfinity.com',
    PLATFORM_PARENT_DOMAIN: 'introfinity.com',
    PLATFORM_MARKETING_ORIGIN: 'https://saas.introfinity.com',
    PLATFORM_PROTOCOL: 'https',
    FIREBASE_PROJECT_ID: 'introfinity-saas-prod',
    FIREBASE_WEB_API_KEY: 'prod-web-key',
  };

  const stagingCfg = readPublicRuntimeConfigFromEnv(stagingEnv);
  const prodCfg = readPublicRuntimeConfigFromEnv(prodEnv);
  assert.equal(stagingCfg.firebaseProjectId, 'introfinity-saas-staging');
  assert.equal(prodCfg.firebaseProjectId, 'introfinity-saas-prod');

  const stagingCsp = buildContentSecurityPolicy({
    app: 'portal',
    topology: resolveDomainTopologyFromNextEnv(stagingEnv),
    isProduction: true,
  });
  const prodCsp = buildContentSecurityPolicy({
    app: 'portal',
    topology: resolveDomainTopologyFromNextEnv(prodEnv),
    isProduction: true,
  });
  assert.ok(stagingCsp.includes('https://api.staging.introfinity.com'));
  assert.ok(prodCsp.includes('https://api.introfinity.com'));
  assert.equal(prodCsp.includes('staging.introfinity.com'), false);

  const xssSerialized = serializeRuntimeConfigJson({
    platformBaseDomain: '</script><script>alert(1)</script>',
  });
  assert.equal(xssSerialized.includes('</script>'), false);
  assert.equal(
    parseRuntimeConfigJson(xssSerialized).platformBaseDomain,
    '</script><script>alert(1)</script>'
  );
});
