import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { parseEnv } from '../src/config/env';
import { createApp } from '../src/create-app';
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

test('Phase 8B: reserved subdomains, safe custom domains, strict CORS origins, and host-independent tenant authorization', async () => {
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
    PLATFORM_EXTRA_RESERVED_SUBDOMAINS: 'partners',
    CORS_ORIGINS:
      'http://localhost:3000,http://localhost:3002,http://localhost:3003',
  });

  const app: INestApplication = await createApp(env);
  await app.init();

  try {
    const server = app.getHttpServer();
    const [adminToken, ownerAToken, ownerBToken] = await Promise.all([
      signInEmulatorUser('admin@synthetic.example'),
      signInEmulatorUser('owner-a@synthetic.example'),
      signInEmulatorUser('owner-b@synthetic.example'),
    ]);

    for (const reservedSlug of [
      'admin',
      'portal',
      'api',
      'www',
      'saas',
      'introfinity',
      'partners',
    ]) {
      const res = await request(server)
        .post('/v1/platform/tenants')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('Idempotency-Key', randomUUID())
        .send({
          name: `Blocked ${reservedSlug}`,
          slug: reservedSlug,
          ownerEmail: 'blocked-owner@synthetic.example',
          enabledProducts: ['gym'],
        });
      assert.equal(
        res.status,
        400,
        `Expected reserved slug '${reservedSlug}' to be rejected`
      );
    }

    const meARes = await request(server)
      .get('/v1/me')
      .set('Authorization', `Bearer ${ownerAToken}`);
    assert.equal(meARes.status, 200);
    assert.equal(meARes.body.tenants.length, 1);
    assert.equal(meARes.body.tenants[0].tenantId, 'ten-alpha');
    assert.equal(meARes.body.tenants[0].tenantSlug, 'alpha-athletics');
    assert.equal(meARes.body.tenants[0].tenantName, 'Alpha Athletics');

    const spoofedAuthRes = await request(server)
      .get('/v1/tenants/ten-alpha/context')
      .set('Authorization', `Bearer ${ownerBToken}`)
      .set('Host', 'alpha-athletics.saas.introfinity.com')
      .set('X-Forwarded-Host', 'alpha-athletics.saas.introfinity.com')
      .set('Origin', 'https://portal.saas.introfinity.com');
    assert.equal(spoofedAuthRes.status, 403);

    const baseWebsitePayload = {
      branding: {
        displayName: 'Alpha Athletics',
        tagline: 'Train strong',
        description: 'Public website',
        primaryColor: '#0f172a',
        accentColor: '#059669',
        galleryOrder: ['gallery_1', 'gallery_2', 'gallery_3'],
      },
      contact: {
        showEmail: false,
        email: null,
        showPhone: false,
        phone: null,
        showWhatsapp: false,
        whatsappNumber: null,
        showAddress: false,
        address: null,
        inquiryCtaLabel: 'Join Today',
      },
      visibility: {
        showBranches: true,
        showBranchPhone: false,
        showBranchHours: true,
        showPricing: true,
        showInquiryForm: true,
      },
      seo: {
        metaTitle: 'Alpha Athletics',
        metaDescription: 'Modern gym club',
      },
      highlights: [],
      branchOverrides: {},
      productSections: {},
    };

    for (const forbiddenDomain of [
      'introfinity.com',
      'www.introfinity.com',
      'saas.introfinity.com',
      'admin.saas.introfinity.com',
      'alpha-athletics.saas.introfinity.com',
      '127.0.0.1',
      'localhost',
    ]) {
      const badRes = await request(server)
        .put('/v1/tenants/ten-alpha/website')
        .set('Authorization', `Bearer ${ownerAToken}`)
        .send({ ...baseWebsitePayload, customDomain: forbiddenDomain });
      assert.equal(
        badRes.status,
        400,
        `Expected custom domain '${forbiddenDomain}' to be rejected`
      );
    }

    const validDomainSave = await request(server)
      .put('/v1/tenants/ten-alpha/website')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .send({
        ...baseWebsitePayload,
        customDomain: 'www.alpha-custom.example',
      });
    assert.equal(validDomainSave.status, 200);
    assert.equal(
      validDomainSave.body.config.customDomain,
      'www.alpha-custom.example'
    );

    const prePublishResolve = await request(server).get(
      '/v1/public/sites/resolve?host=www.alpha-custom.example'
    );
    assert.equal(prePublishResolve.status, 404);

    const publishRes = await request(server)
      .post('/v1/tenants/ten-alpha/website/publish')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .send({ published: true });
    assert.equal(publishRes.status, 200);

    const resolvedCustom = await request(server).get(
      '/v1/public/sites/resolve?host=www.alpha-custom.example'
    );
    assert.equal(resolvedCustom.status, 200);
    assert.equal(resolvedCustom.body.tenantSlug, 'alpha-athletics');

    for (const negativeHost of [
      'admin.saas.introfinity.com',
      'introfinity.com',
      'localhost',
      'unknown.example',
    ]) {
      const negRes = await request(server).get(
        `/v1/public/sites/resolve?host=${encodeURIComponent(negativeHost)}`
      );
      assert.equal(negRes.status, 404);
    }

    const platformCorsAllowed = await request(server)
      .get('/v1/me')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('Origin', 'https://portal.saas.introfinity.com');
    assert.equal(platformCorsAllowed.status, 200);
    assert.equal(
      platformCorsAllowed.headers['access-control-allow-origin'],
      'https://portal.saas.introfinity.com'
    );

    const evilCorsRejected = await request(server)
      .get('/v1/me')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('Origin', 'https://evil.example');
    assert.equal(
      evilCorsRejected.headers['access-control-allow-origin'],
      undefined
    );

    const tenantSubdomainBlockedOnAuth = await request(server)
      .get('/v1/me')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('Origin', 'https://alpha-athletics.saas.introfinity.com');
    assert.equal(
      tenantSubdomainBlockedOnAuth.headers['access-control-allow-origin'],
      undefined
    );

    const customDomainBlockedOnAuth = await request(server)
      .get('/v1/tenants/ten-alpha/context')
      .set('Authorization', `Bearer ${ownerAToken}`)
      .set('Origin', 'https://www.alpha-custom.example');
    assert.equal(
      customDomainBlockedOnAuth.headers['access-control-allow-origin'],
      undefined
    );

    const tenantSubdomainAllowedOnPublic = await request(server)
      .get('/v1/public/sites/alpha-athletics')
      .set('Origin', 'https://alpha-athletics.saas.introfinity.com');
    assert.equal(tenantSubdomainAllowedOnPublic.status, 200);
    assert.equal(
      tenantSubdomainAllowedOnPublic.headers['access-control-allow-origin'],
      'https://alpha-athletics.saas.introfinity.com'
    );

    const customDomainAllowedOnPublic = await request(server)
      .get('/v1/public/sites/alpha-athletics')
      .set('Origin', 'https://www.alpha-custom.example');
    assert.equal(customDomainAllowedOnPublic.status, 200);
    assert.equal(
      customDomainAllowedOnPublic.headers['access-control-allow-origin'],
      'https://www.alpha-custom.example'
    );

    const evilBlockedOnPublic = await request(server)
      .get('/v1/public/sites/alpha-athletics')
      .set('Origin', 'https://evil.example');
    assert.equal(
      evilBlockedOnPublic.headers['access-control-allow-origin'],
      undefined
    );

    const reservedBlockedOnPublic = await request(server)
      .get('/v1/public/sites/alpha-athletics')
      .set('Origin', 'https://billing.saas.introfinity.com');
    assert.equal(
      reservedBlockedOnPublic.headers['access-control-allow-origin'],
      undefined
    );
  } finally {
    await app.close();
  }
});
