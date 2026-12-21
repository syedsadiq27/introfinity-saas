import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import type { INestApplication } from '@nestjs/common';
import { Timestamp } from 'firebase-admin/firestore';
import request from 'supertest';
import { parseEnv } from '../src/config/env';
import { createApp } from '../src/create-app';
import { DnsTxtResolver } from '../src/infrastructure/dns/dns-txt-resolver.service';
import { FirebaseService } from '../src/infrastructure/firebase/firebase.service';
import { LocalNotificationAdapter } from '../src/infrastructure/notifications/notification.adapter';
import { seedSyntheticEmulator, SYNTHETIC_PASSWORD } from './seed';

const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';

async function signInEmulatorUser(email: string): Promise<string> {
  const res = await fetch(
    `http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        password: SYNTHETIC_PASSWORD,
        returnSecureToken: true,
      }),
    }
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as { idToken: string };
  return body.idToken;
}

test('Phase 8C: security headers, custom-domain ownership verification, session revocation, and invitation/RBAC boundaries', async () => {
  process.env.FIRESTORE_EMULATOR_HOST =
    process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
  process.env.FIREBASE_AUTH_EMULATOR_HOST =
    process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
  process.env.FIREBASE_STORAGE_EMULATOR_HOST =
    process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199';

  await seedSyntheticEmulator();

  const env = parseEnv({
    APP_ENV: 'test',
    PORT: '3001',
    FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID ?? 'demo-fast-and-fit',
    FIRESTORE_EMULATOR_HOST: process.env.FIRESTORE_EMULATOR_HOST,
    FIREBASE_AUTH_EMULATOR_HOST: process.env.FIREBASE_AUTH_EMULATOR_HOST,
    FIREBASE_STORAGE_EMULATOR_HOST: process.env.FIREBASE_STORAGE_EMULATOR_HOST,
    PLATFORM_BASE_DOMAIN: 'saas.introfinity.com',
    PLATFORM_PARENT_DOMAIN: 'introfinity.com',
    PLATFORM_PROTOCOL: 'https',
    CUSTOM_DOMAIN_VERIFICATION_REQUIRED: 'true',
    RATE_LIMIT_ENABLED: 'true',
    RATE_LIMIT_SENSITIVE_AUTH_RPM: '50',
    RATE_LIMIT_PUBLIC_SITE_RPM: '200',
    RATE_LIMIT_DEFAULT_API_RPM: '500',
    CORS_ORIGINS:
      'http://localhost:3000,http://localhost:3002,http://localhost:3003',
  });

  const app: INestApplication = await createApp(env);
  await app.init();

  try {
    const server = app.getHttpServer();
    const firebase = app.get(FirebaseService);
    const dnsResolver = app.get(DnsTxtResolver);
    const notifications = app.get(LocalNotificationAdapter);

    const mockTxtByHost = new Map<string, string[]>();
    dnsResolver.resolveTxtRecords = async (hostname: string) =>
      mockTxtByHost.get(hostname.toLowerCase()) ?? [];

    const [adminToken, ownerAToken, ownerBToken] = await Promise.all([
      signInEmulatorUser('admin@synthetic.example'),
      signInEmulatorUser('owner-a@synthetic.example'),
      signInEmulatorUser('owner-b@synthetic.example'),
    ]);

    const meRes = await request(server)
      .get('/v1/platform/me')
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(meRes.status, 200);
    assert.equal(meRes.headers['x-powered-by'], undefined);
    assert.equal(meRes.headers['x-content-type-options'], 'nosniff');
    assert.equal(meRes.headers['x-frame-options'], 'DENY');
    assert.equal(meRes.headers['referrer-policy'], 'no-referrer');
    assert.equal(meRes.headers['cross-origin-resource-policy'], 'same-site');
    assert.ok(meRes.headers['content-security-policy']);
    assert.ok(meRes.headers['ratelimit-limit']);
    assert.equal(typeof meRes.body.operator.emailVerified, 'boolean');
    assert.ok(Array.isArray(meRes.body.operator.enrolledSecondFactors));

    const customDomain = 'verified-club.example.com';
    const saveDomainRes = await request(server)
      .put('/v1/tenants/ten-alpha/website')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .send({
        customDomain,
        branding: {
          displayName: 'Alpha Verified Club',
          tagline: 'Security-hardened public site',
          description: 'Verified custom domain lifecycle test.',
          primaryColor: '#0f172a',
          accentColor: '#059669',
        },
        contact: {
          showEmail: false,
          email: null,
          showPhone: true,
          phone: '+1 555 0100',
          showWhatsapp: false,
          whatsappNumber: null,
          showAddress: false,
          address: null,
          inquiryCtaLabel: 'Request Info',
        },
        visibility: {
          showBranches: true,
          showBranchPhone: true,
          showBranchHours: true,
          showPricing: true,
          showInquiryForm: true,
        },
        seo: { metaTitle: null, metaDescription: null },
        highlights: [],
        branchOverrides: {},
        productSections: {},
      });
    assert.equal(saveDomainRes.status, 200);
    assert.equal(saveDomainRes.body.config.customDomain, customDomain);
    assert.equal(
      saveDomainRes.body.config.customDomainVerification.status,
      'pending'
    );
    const txtHost: string =
      saveDomainRes.body.config.customDomainVerification.txtHost;
    const txtValue: string =
      saveDomainRes.body.config.customDomainVerification.txtValue;
    assert.equal(txtHost, `_saas-verify.${customDomain}`);
    assert.ok(txtValue.startsWith('saas-site-verify='));

    const publishRes = await request(server)
      .post('/v1/tenants/ten-alpha/website/publish')
      .set('Authorization', `Bearer ${ownerAToken}`);
    assert.equal(publishRes.status, 200);

    const slugSnapshotRes = await request(server).get(
      '/v1/public/sites/alpha-athletics'
    );
    assert.equal(slugSnapshotRes.status, 200);
    assert.equal(
      slugSnapshotRes.body.site.branding.displayName,
      'Alpha Verified Club'
    );

    const unverifiedResolveRes = await request(server).get(
      `/v1/public/sites/resolve?host=${customDomain}`
    );
    assert.equal(unverifiedResolveRes.status, 404);

    const unverifiedCorsRes = await request(server)
      .get('/v1/public/sites/alpha-athletics')
      .set('Origin', `https://${customDomain}`);
    assert.equal(
      unverifiedCorsRes.headers['access-control-allow-origin'],
      undefined
    );

    const crossTenantVerifyRes = await request(server)
      .post('/v1/tenants/ten-alpha/website/custom-domain/verify')
      .set('Authorization', `Bearer ${ownerBToken}`);
    assert.equal(crossTenantVerifyRes.status, 403);

    const failedVerifyRes = await request(server)
      .post('/v1/tenants/ten-alpha/website/custom-domain/verify')
      .set('Authorization', `Bearer ${ownerAToken}`);
    assert.equal(failedVerifyRes.status, 200);
    assert.equal(failedVerifyRes.body.verification.status, 'pending');
    assert.ok(failedVerifyRes.body.verification.lastError);

    mockTxtByHost.set(txtHost, [txtValue]);
    const verifiedRes = await request(server)
      .post('/v1/tenants/ten-alpha/website/custom-domain/verify')
      .set('Authorization', `Bearer ${ownerAToken}`);
    assert.equal(verifiedRes.status, 200);
    assert.equal(verifiedRes.body.verification.status, 'verified');
    assert.equal(verifiedRes.body.verification.lastError, null);
    assert.ok(verifiedRes.body.verification.verifiedAt);

    const verifiedResolveRes = await request(server).get(
      `/v1/public/sites/resolve?host=${customDomain}`
    );
    assert.equal(verifiedResolveRes.status, 200);
    assert.equal(verifiedResolveRes.body.tenantSlug, 'alpha-athletics');

    const verifiedCorsRes = await request(server)
      .get('/v1/public/sites/alpha-athletics')
      .set('Origin', `https://${customDomain}`);
    assert.equal(
      verifiedCorsRes.headers['access-control-allow-origin'],
      `https://${customDomain}`
    );

    const createRoleRes = await request(server)
      .post('/v1/tenants/ten-alpha/roles')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('Idempotency-Key', randomUUID())
      .send({
        name: 'Front Desk Test',
        permissions: ['tenant:customers:read'],
      });
    assert.equal(createRoleRes.status, 201);
    const staffRoleId: string = createRoleRes.body.role.roleId;

    const createBranchRes = await request(server)
      .post('/v1/tenants/ten-alpha/branches')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('Idempotency-Key', randomUUID())
      .send({
        name: 'Main Branch',
        location: 'Downtown',
        timezone: 'UTC',
        currency: 'USD',
        locale: 'en-US',
      });
    assert.equal(createBranchRes.status, 201);
    const branchId: string = createBranchRes.body.branch.branchId;

    const revokeInvEmail = `revoked-${randomUUID().slice(0, 8)}@synthetic.example`;
    const expiredInvEmail = `expired-${randomUUID().slice(0, 8)}@synthetic.example`;
    const customerEmail = `cust-${randomUUID().slice(0, 8)}@synthetic.example`;
    await Promise.all([
      firebase.auth.createUser({
        email: revokeInvEmail,
        password: SYNTHETIC_PASSWORD,
        emailVerified: true,
      }),
      firebase.auth.createUser({
        email: expiredInvEmail,
        password: SYNTHETIC_PASSWORD,
        emailVerified: true,
      }),
      firebase.auth.createUser({
        email: customerEmail,
        password: SYNTHETIC_PASSWORD,
        emailVerified: true,
      }),
    ]);
    const [revokeUserToken, expiredUserToken, customerUserToken] =
      await Promise.all([
        signInEmulatorUser(revokeInvEmail),
        signInEmulatorUser(expiredInvEmail),
        signInEmulatorUser(customerEmail),
      ]);

    notifications.clear();
    const createRevokeInvRes = await request(server)
      .post('/v1/tenants/ten-alpha/invitations')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('Idempotency-Key', randomUUID())
      .send({
        recipientEmail: revokeInvEmail,
        roleId: staffRoleId,
        scope: { type: 'tenant' },
      });
    assert.equal(createRevokeInvRes.status, 201);
    const revokedInviteId: string =
      createRevokeInvRes.body.invitation.invitationId;
    const revokedRawToken = notifications
      .getSentInvitations()
      .find((i) => i.invitationId === revokedInviteId)?.rawToken;
    assert.ok(revokedRawToken);

    const revokeRes = await request(server)
      .post(`/v1/tenants/ten-alpha/invitations/${revokedInviteId}/revoke`)
      .set('Authorization', `Bearer ${ownerAToken}`);
    assert.equal(revokeRes.status, 200);

    const acceptRevokedRes = await request(server)
      .post('/v1/invitations/accept')
      .set('Authorization', `Bearer ${revokeUserToken}`)
      .set('Idempotency-Key', randomUUID())
      .send({ token: revokedRawToken });
    assert.equal(acceptRevokedRes.status, 403);

    notifications.clear();
    const createExpiredInvRes = await request(server)
      .post('/v1/tenants/ten-alpha/invitations')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('Idempotency-Key', randomUUID())
      .send({
        recipientEmail: expiredInvEmail,
        roleId: staffRoleId,
        scope: { type: 'tenant' },
      });
    assert.equal(createExpiredInvRes.status, 201);
    const expiredInviteId: string =
      createExpiredInvRes.body.invitation.invitationId;
    const expiredRawToken = notifications
      .getSentInvitations()
      .find((i) => i.invitationId === expiredInviteId)?.rawToken;
    assert.ok(expiredRawToken);

    await firebase.firestore
      .doc(`tenants/ten-alpha/invitations/${expiredInviteId}`)
      .update({
        expiresAt: Timestamp.fromDate(new Date(Date.now() - 60_000)),
      });

    const acceptExpiredRes = await request(server)
      .post('/v1/invitations/accept')
      .set('Authorization', `Bearer ${expiredUserToken}`)
      .set('Idempotency-Key', randomUUID())
      .send({ token: expiredRawToken });
    assert.equal(acceptExpiredRes.status, 403);

    const createCustomerRes = await request(server)
      .post('/v1/tenants/ten-alpha/customers')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('Idempotency-Key', randomUUID())
      .send({
        branchId,
        fullName: 'Linked Member',
        email: customerEmail,
        phone: '+15550199999',
      });
    assert.equal(createCustomerRes.status, 201);
    const customerId: string = createCustomerRes.body.customer.customerId;

    notifications.clear();
    const linkInviteRes = await request(server)
      .post(`/v1/tenants/ten-alpha/customers/${customerId}/link-invitation`)
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('Idempotency-Key', randomUUID())
      .send({ recipientEmail: customerEmail });
    assert.equal(linkInviteRes.status, 201);
    const customerRawToken = notifications.getSentInvitations()[0]?.rawToken;
    assert.ok(customerRawToken);

    const acceptCustomerRes = await request(server)
      .post('/v1/customer-links/accept')
      .set('Authorization', `Bearer ${customerUserToken}`)
      .set('Idempotency-Key', randomUUID())
      .send({ token: customerRawToken });
    assert.equal(acceptCustomerRes.status, 200);

    const customerPortalRes = await request(server)
      .get('/v1/tenants/ten-alpha/customers/me')
      .set('Authorization', `Bearer ${customerUserToken}`);
    assert.equal(customerPortalRes.status, 200);

    const customerEscalationRes = await request(server)
      .get('/v1/tenants/ten-alpha/customers')
      .set('Authorization', `Bearer ${customerUserToken}`);
    assert.equal(customerEscalationRes.status, 403);

    const customerPlatformEscalationRes = await request(server)
      .get('/v1/platform/tenants')
      .set('Authorization', `Bearer ${customerUserToken}`);
    assert.equal(customerPlatformEscalationRes.status, 403);

    const customerCrossTenantRes = await request(server)
      .get('/v1/tenants/ten-beta/customers/me')
      .set('Authorization', `Bearer ${customerUserToken}`);
    assert.equal(customerCrossTenantRes.status, 403);

    await new Promise((resolve) => setTimeout(resolve, 1100));

    const selfRevokeRes = await request(server)
      .post('/v1/me/revoke-sessions')
      .set('Authorization', `Bearer ${customerUserToken}`);
    assert.equal(selfRevokeRes.status, 201);
    assert.ok(selfRevokeRes.body.revokedAt);

    const afterSelfRevokeRes = await request(server)
      .post('/v1/me/revoke-sessions')
      .set('Authorization', `Bearer ${customerUserToken}`);
    assert.equal(afterSelfRevokeRes.status, 401);

    const meAfterSelfRevokeRes = await request(server)
      .get('/v1/me')
      .set('Authorization', `Bearer ${customerUserToken}`);
    assert.equal(meAfterSelfRevokeRes.status, 401);
    assert.equal(
      meAfterSelfRevokeRes.headers['cache-control'],
      'private, no-store'
    );

    const patchMeAfterSelfRevokeRes = await request(server)
      .patch('/v1/me')
      .set('Authorization', `Bearer ${customerUserToken}`)
      .send({ displayName: 'Should Fail' });
    assert.equal(patchMeAfterSelfRevokeRes.status, 401);

    const tempOpEmail = `temp-op-${randomUUID().slice(0, 8)}@synthetic.example`;
    const tempOpUser = await firebase.auth.createUser({
      email: tempOpEmail,
      password: SYNTHETIC_PASSWORD,
      emailVerified: true,
    });
    const grantRes = await request(server)
      .post('/v1/platform/admins')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        uid: tempOpUser.uid,
        permissions: ['platform:tenants:read'],
      });
    assert.equal(grantRes.status, 201);

    const tempOpToken = await signInEmulatorUser(tempOpEmail);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const revokeOpSessionsRes = await request(server)
      .post(`/v1/platform/admins/${tempOpUser.uid}/revoke-sessions`)
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(revokeOpSessionsRes.status, 201);

    const tempOpAfterRevoke = await request(server)
      .post('/v1/me/revoke-sessions')
      .set('Authorization', `Bearer ${tempOpToken}`);
    assert.equal(tempOpAfterRevoke.status, 401);

    const freshTempOpToken = await signInEmulatorUser(tempOpEmail);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const revokeAdminRes = await request(server)
      .delete(`/v1/platform/admins/${tempOpUser.uid}`)
      .set('Authorization', `Bearer ${adminToken}`);
    assert.equal(revokeAdminRes.status, 200);

    const revokedAdminAfterDelete = await request(server)
      .post('/v1/me/revoke-sessions')
      .set('Authorization', `Bearer ${freshTempOpToken}`);
    assert.equal(revokedAdminAfterDelete.status, 401);
  } finally {
    await app.close();
  }
});

test('Phase 8C: sensitive rate-limit tier returns 429 with Retry-After while /v1/health stays exempt', async () => {
  process.env.FIRESTORE_EMULATOR_HOST =
    process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
  process.env.FIREBASE_AUTH_EMULATOR_HOST =
    process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
  process.env.FIREBASE_STORAGE_EMULATOR_HOST =
    process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199';

  const env = parseEnv({
    APP_ENV: 'test',
    PORT: '3001',
    FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID ?? 'demo-fast-and-fit',
    FIRESTORE_EMULATOR_HOST: process.env.FIRESTORE_EMULATOR_HOST,
    FIREBASE_AUTH_EMULATOR_HOST: process.env.FIREBASE_AUTH_EMULATOR_HOST,
    FIREBASE_STORAGE_EMULATOR_HOST: process.env.FIREBASE_STORAGE_EMULATOR_HOST,
    RATE_LIMIT_ENABLED: 'true',
    RATE_LIMIT_SENSITIVE_AUTH_RPM: '3',
  });

  const app: INestApplication = await createApp(env);
  await app.init();

  try {
    const server = app.getHttpServer();
    for (let i = 0; i < 3; i++) {
      const res = await request(server).post('/v1/invitations/accept').send({});
      assert.notEqual(res.status, 429);
      assert.equal(res.headers['ratelimit-limit'], '3');
    }

    const limitedRes = await request(server)
      .post('/v1/invitations/accept')
      .send({});
    assert.equal(limitedRes.status, 429);
    assert.equal(limitedRes.body.error.code, 'RATE_LIMITED');
    assert.ok(Number(limitedRes.headers['retry-after']) >= 1);
    assert.equal(limitedRes.headers['x-content-type-options'], 'nosniff');

    const healthRes = await request(server).get('/v1/health');
    assert.equal(healthRes.status, 200);
  } finally {
    await app.close();
  }
});

test('Phase 8D: origin protection rejects direct requests without edge secret while allowing /v1/health and verified edge requests', async () => {
  process.env.FIRESTORE_EMULATOR_HOST =
    process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
  process.env.FIREBASE_AUTH_EMULATOR_HOST =
    process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
  process.env.FIREBASE_STORAGE_EMULATOR_HOST =
    process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199';

  const edgeSecret = 'phase-8d-origin-verify-secret-test';
  const env = parseEnv({
    APP_ENV: 'test',
    PORT: '3001',
    FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID ?? 'demo-fast-and-fit',
    FIRESTORE_EMULATOR_HOST: process.env.FIRESTORE_EMULATOR_HOST,
    FIREBASE_AUTH_EMULATOR_HOST: process.env.FIREBASE_AUTH_EMULATOR_HOST,
    FIREBASE_STORAGE_EMULATOR_HOST: process.env.FIREBASE_STORAGE_EMULATOR_HOST,
    EDGE_ORIGIN_VERIFY_SECRET: edgeSecret,
    TRUST_CLOUDFLARE_CONNECTING_IP: 'true',
  });

  const app: INestApplication = await createApp(env);
  await app.init();

  try {
    const server = app.getHttpServer();

    const healthNoSecret = await request(server).get('/v1/health');
    assert.equal(healthNoSecret.status, 200);

    const directBlocked = await request(server).get('/v1/ready');
    assert.equal(directBlocked.status, 403);
    assert.equal(directBlocked.body.error.code, 'FORBIDDEN');

    const wrongSecret = await request(server)
      .get('/v1/ready')
      .set('X-Edge-Origin-Secret', 'wrong-secret-value-1234');
    assert.equal(wrongSecret.status, 403);

    const verifiedEdge = await request(server)
      .get('/v1/ready')
      .set('X-Edge-Origin-Secret', edgeSecret)
      .set('CF-Connecting-IP', '203.0.113.77');
    assert.equal(verifiedEdge.status, 200);
  } finally {
    await app.close();
  }
});

test('Phase 8D: website image replacement, unpublish, suspension, ETag rotation, and multi-replica cache behavior', async () => {
  process.env.FIRESTORE_EMULATOR_HOST =
    process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
  process.env.FIREBASE_AUTH_EMULATOR_HOST =
    process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
  process.env.FIREBASE_STORAGE_EMULATOR_HOST =
    process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199';

  await seedSyntheticEmulator();

  const env = parseEnv({
    APP_ENV: 'test',
    PORT: '3001',
    FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID ?? 'demo-fast-and-fit',
    FIRESTORE_EMULATOR_HOST: process.env.FIRESTORE_EMULATOR_HOST,
    FIREBASE_AUTH_EMULATOR_HOST: process.env.FIREBASE_AUTH_EMULATOR_HOST,
    STORAGE_EMULATOR_HOST: process.env.FIREBASE_STORAGE_EMULATOR_HOST,
    RATE_LIMIT_ENABLED: 'false',
  });

  const replicaA = await createApp(env);
  const replicaB = await createApp(env);
  await Promise.all([replicaA.init(), replicaB.init()]);

  try {
    const serverA = replicaA.getHttpServer();
    const serverB = replicaB.getHttpServer();
    const adminToken = await signInEmulatorUser('admin@synthetic.example');
    const ownerToken = await signInEmulatorUser('owner-a@synthetic.example');

    await request(serverA)
      .put('/v1/platform/tenants/ten-alpha/subscription')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        planCode: 'growth',
        status: 'active',
        enabledProducts: ['gym'],
      });

    const pngV1 = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64'
    );
    const pngV2 = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );

    const upload1 = await request(serverA)
      .put('/v1/tenants/ten-alpha/website/media/logo')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('Content-Type', 'image/png')
      .send(pngV1);
    assert.equal(upload1.status, 200);

    const pub1 = await request(serverA)
      .post('/v1/tenants/ten-alpha/website/publish')
      .set('Authorization', `Bearer ${ownerToken}`);
    assert.equal(pub1.status, 200);

    const siteA1 = await request(serverA).get(
      '/v1/public/sites/alpha-athletics'
    );
    const siteB1 = await request(serverB).get(
      '/v1/public/sites/alpha-athletics'
    );
    assert.equal(siteA1.status, 200);
    assert.equal(siteB1.status, 200);
    const logoUrlV1: string = siteA1.body.site.branding.logoUrl;
    assert.ok(logoUrlV1.includes('?v='));
    const etagV1 = siteA1.headers.etag;
    assert.ok(etagV1);

    const mediaV1 = await request(serverA).get(logoUrlV1);
    assert.equal(mediaV1.status, 200);
    assert.equal(
      mediaV1.headers['cache-control'],
      'public, max-age=3600, s-maxage=86400, immutable'
    );

    const upload2 = await request(serverA)
      .put('/v1/tenants/ten-alpha/website/media/logo')
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('Content-Type', 'image/png')
      .send(pngV2);
    assert.equal(upload2.status, 200);

    const pub2 = await request(serverA)
      .post('/v1/tenants/ten-alpha/website/publish')
      .set('Authorization', `Bearer ${ownerToken}`);
    assert.equal(pub2.status, 200);

    const siteA2 = await request(serverA).get(
      '/v1/public/sites/alpha-athletics'
    );
    assert.equal(siteA2.status, 200);
    const logoUrlV2: string = siteA2.body.site.branding.logoUrl;
    assert.notEqual(logoUrlV2, logoUrlV1);
    assert.notEqual(siteA2.headers.etag, etagV1);

    const staleQueryMedia = await request(serverA).get(logoUrlV1);
    assert.equal(staleQueryMedia.status, 200);
    assert.equal(
      staleQueryMedia.headers['cache-control'],
      'public, max-age=60, s-maxage=300, must-revalidate'
    );

    const freshQueryMedia = await request(serverA).get(logoUrlV2);
    assert.equal(freshQueryMedia.status, 200);
    assert.equal(
      freshQueryMedia.headers['cache-control'],
      'public, max-age=3600, s-maxage=86400, immutable'
    );

    const unpub = await request(serverA)
      .post('/v1/tenants/ten-alpha/website/unpublish')
      .set('Authorization', `Bearer ${ownerToken}`);
    assert.equal(unpub.status, 200);

    const afterUnpubA = await request(serverA).get(
      '/v1/public/sites/alpha-athletics'
    );
    assert.equal(afterUnpubA.status, 404);

    const repub = await request(serverA)
      .post('/v1/tenants/ten-alpha/website/publish')
      .set('Authorization', `Bearer ${ownerToken}`);
    assert.equal(repub.status, 200);

    const suspendRes = await request(serverA)
      .post('/v1/platform/tenants/ten-alpha/lifecycle')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'suspended',
        reason: 'Phase 8D cache revocation verification',
      });
    assert.equal(suspendRes.status, 200);

    const afterSuspendSite = await request(serverA).get(
      '/v1/public/sites/alpha-athletics'
    );
    assert.equal(afterSuspendSite.status, 404);
    const afterSuspendMedia = await request(serverA).get(logoUrlV2);
    assert.equal(afterSuspendMedia.status, 404);
    const afterSuspendPortal = await request(serverB)
      .get('/v1/tenants/ten-alpha/customers')
      .set('Authorization', `Bearer ${ownerToken}`);
    assert.equal(afterSuspendPortal.status, 403);
    assert.equal(
      afterSuspendPortal.headers['cache-control'],
      'private, no-store'
    );
  } finally {
    await Promise.all([replicaA.close(), replicaB.close()]);
  }
});
