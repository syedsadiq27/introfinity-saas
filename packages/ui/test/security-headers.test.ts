import assert from 'node:assert/strict';
import test from 'node:test';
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
