import 'reflect-metadata';
import assert from 'node:assert/strict';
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

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000000020001e221bc330000000049454e44ae426082',
  'hex'
);

test('Phase 7D: public SaaS inquiries, tenant websites, privacy boundaries, and inquiry-to-customer conversion', async (t) => {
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
    CORS_ORIGINS:
      'http://localhost:3000,http://localhost:3002,http://localhost:3003',
    FIREBASE_PROJECT_ID: 'demo-fast-and-fit',
    FIRESTORE_EMULATOR_HOST: process.env.FIRESTORE_EMULATOR_HOST,
    FIREBASE_AUTH_EMULATOR_HOST: process.env.FIREBASE_AUTH_EMULATOR_HOST,
    FIREBASE_STORAGE_EMULATOR_HOST: process.env.FIREBASE_STORAGE_EMULATOR_HOST,
  });

  const app: INestApplication = await createApp(env);
  await app.init();

  const adminToken = await signInEmulatorUser('admin@synthetic.example');
  const ownerAToken = await signInEmulatorUser('owner-a@synthetic.example');
  const ownerBToken = await signInEmulatorUser('owner-b@synthetic.example');

  await request(app.getHttpServer())
    .put('/v1/platform/tenants/ten-alpha/subscription')
    .set('Authorization', `Bearer ${adminToken}`)
    .send({
      planCode: 'gym-pro',
      status: 'active',
      enabledProducts: ['gym'],
      effectiveUntil: null,
    })
    .expect(200);

  const branchRes = await request(app.getHttpServer())
    .post('/v1/tenants/ten-alpha/branches')
    .set('Authorization', `Bearer ${ownerAToken}`)
    .set('Idempotency-Key', 'p7d-br-alpha-1')
    .send({
      name: 'Downtown Flagship',
      location: 'Downtown Dubai',
      managerName: 'Confidential Manager',
      phone: '+97145550100',
      timezone: 'Asia/Dubai',
      currency: 'AED',
      locale: 'en-AE',
    })
    .expect(201);
  const alphaBranchId = branchRes.body.branch.branchId as string;

  const hiddenBranchRes = await request(app.getHttpServer())
    .post('/v1/tenants/ten-alpha/branches')
    .set('Authorization', `Bearer ${ownerAToken}`)
    .set('Idempotency-Key', 'p7d-br-alpha-2')
    .send({
      name: 'Backoffice Depot',
      location: 'Industrial Zone',
      phone: '+97145559999',
      timezone: 'Asia/Dubai',
      currency: 'AED',
      locale: 'en-AE',
    })
    .expect(201);
  const hiddenBranchId = hiddenBranchRes.body.branch.branchId as string;

  const betaBranchRes = await request(app.getHttpServer())
    .post('/v1/tenants/ten-beta/branches')
    .set('Authorization', `Bearer ${ownerBToken}`)
    .set('Idempotency-Key', 'p7d-br-beta-1')
    .send({
      name: 'Beta Main',
      location: 'Sharjah',
      timezone: 'Asia/Dubai',
      currency: 'AED',
      locale: 'en-AE',
    })
    .expect(201);
  const betaBranchId = betaBranchRes.body.branch.branchId as string;

  await request(app.getHttpServer())
    .post('/v1/tenants/ten-alpha/gym/plans')
    .set('Authorization', `Bearer ${ownerAToken}`)
    .set('Idempotency-Key', 'p7d-plan-1')
    .send({
      branchId: alphaBranchId,
      name: 'Strength Quarterly',
      durationMonths: 3,
      priceMinor: 54000,
      features: ['24/7 floor access', 'Sauna'],
    })
    .expect(201);

  try {
    await t.test(
      'SaaS platform demo inquiries enforce spam checks, never auto-create tenants, and are accessible only to platform admins',
      async () => {
        const tenantsBefore = await request(app.getHttpServer())
          .get('/v1/platform/tenants')
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200);
        const initialTenantCount = tenantsBefore.body.data.length;

        await request(app.getHttpServer())
          .post('/v1/public/platform/inquiries')
          .send({
            kind: 'demo_request',
            fullName: 'Spam Bot',
            businessName: 'Bot Gym',
            email: 'bot@example.com',
            message: 'Automated spam message trying to bypass checks.',
            websiteTrap: 'https://spam.invalid',
            submittedAfterMs: 3000,
          })
          .expect(400);

        await request(app.getHttpServer())
          .post('/v1/public/platform/inquiries')
          .send({
            kind: 'demo_request',
            fullName: 'Fast Bot',
            businessName: 'Speed Gym',
            email: 'fast@example.com',
            message: 'Submitted too fast without human interaction.',
            submittedAfterMs: 250,
          })
          .expect(400);

        const created = await request(app.getHttpServer())
          .post('/v1/public/platform/inquiries')
          .send({
            kind: 'demo_request',
            fullName: 'Tariq Al-Sayed',
            businessName: 'Iron Peak Athletics',
            email: 'tariq@ironpeak.example',
            phone: '+971 50 123 9988',
            branchCount: 4,
            message: 'We want a platform walkthrough for 4 gym branches.',
            submittedAfterMs: 3500,
          })
          .expect(201);
        const inquiryId = created.body.inquiryId as string;
        assert.ok(inquiryId);

        const tenantsAfter = await request(app.getHttpServer())
          .get('/v1/platform/tenants')
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200);
        assert.equal(tenantsAfter.body.data.length, initialTenantCount);

        await request(app.getHttpServer())
          .get('/v1/platform/inquiries')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(403);

        const listRes = await request(app.getHttpServer())
          .get('/v1/platform/inquiries')
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200);
        assert.ok(
          listRes.body.items.some(
            (item: { inquiryId: string }) => item.inquiryId === inquiryId
          )
        );

        const updated = await request(app.getHttpServer())
          .patch(`/v1/platform/inquiries/${inquiryId}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            status: 'qualified',
            operatorNotes: 'Scheduled offline onboarding review call.',
          })
          .expect(200);
        assert.equal(updated.body.inquiry.status, 'qualified');
        assert.equal(
          updated.body.inquiry.operatorNotes,
          'Scheduled offline onboarding review call.'
        );
      }
    );

    await t.test(
      'Tenant public websites strictly separate draft vs published state, honor visibility & pricing controls, serve media safely, and support custom domain resolution',
      async () => {
        await request(app.getHttpServer())
          .get('/v1/public/sites/alpha-athletics')
          .expect(404);

        await request(app.getHttpServer())
          .post('/v1/public/sites/alpha-athletics/inquiries')
          .send({
            fullName: 'Early Visitor',
            phone: '+971501111111',
            submittedAfterMs: 3000,
          })
          .expect(404);

        await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/website')
          .set('Authorization', `Bearer ${ownerBToken}`)
          .expect(403);

        await request(app.getHttpServer())
          .put('/v1/tenants/ten-alpha/website/media/logo')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Content-Type', 'image/png')
          .send(TINY_PNG)
          .expect(200);

        await request(app.getHttpServer())
          .get('/v1/public/sites/alpha-athletics/media/logo')
          .expect(404);

        await request(app.getHttpServer())
          .put('/v1/tenants/ten-alpha/website')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .send({
            customDomain: 'alpha-club.example.com',
            branding: {
              displayName: 'Alpha Athletics',
              tagline: 'Dubai Strength Club',
              description: 'Modern performance training facility.',
              primaryColor: '#0f172a',
              accentColor: '#059669',
            },
            contact: {
              showEmail: false,
              email: 'hidden-private@alpha.example',
              showPhone: true,
              phone: '+97145550100',
              showWhatsapp: false,
              whatsappNumber: '+971509999999',
              showAddress: true,
              address: 'Downtown Boulevard, Dubai',
              inquiryCtaLabel: 'Book Trial',
            },
            visibility: {
              showBranches: true,
              showBranchPhone: true,
              showBranchHours: true,
              showPricing: false,
              showInquiryForm: true,
            },
            seo: {
              metaTitle: 'Alpha Athletics Dubai',
              metaDescription: 'Performance strength club.',
            },
            highlights: [
              { title: 'Olympic Floor', description: 'Calibrated racks.' },
            ],
            branchOverrides: {
              [alphaBranchId]: {
                visible: true,
                publicDescription: 'Flagship branch',
                businessHours: '6am – 10pm',
                publicPhone: '+97145550100',
                publicAddress: 'Downtown Dubai',
                mapUrl: 'https://maps.google.com/?q=dubai',
              },
              [hiddenBranchId]: {
                visible: false,
              },
            },
            productSections: {
              gym: {
                showPlans: true,
                showPrices: true,
                headline: 'Strength & Conditioning',
                facilities: ['Lifting Platforms', 'Sauna'],
                services: ['Personal Training'],
              },
            },
          })
          .expect(200);

        const previewRes = await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/website/preview')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(previewRes.headers['cache-control'], 'private, no-store');
        assert.equal(previewRes.body.site.published, false);
        assert.equal(previewRes.body.site.branches.length, 1);

        await request(app.getHttpServer())
          .put('/v1/tenants/ten-alpha/website/media/gallery_1')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Content-Type', 'image/png')
          .send(TINY_PNG)
          .expect(200);

        await request(app.getHttpServer())
          .put('/v1/tenants/ten-alpha/website/media/gallery_2')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Content-Type', 'image/png')
          .send(TINY_PNG)
          .expect(200);

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/website/publish')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);

        const publicSite = await request(app.getHttpServer())
          .get('/v1/public/sites/alpha-athletics')
          .expect(200);
        assert.equal(
          publicSite.body.site.branding.displayName,
          'Alpha Athletics'
        );
        assert.equal(publicSite.body.site.contact.email, null);
        assert.equal(publicSite.body.site.contact.whatsappNumber, null);
        assert.equal(publicSite.body.site.contact.phone, '+97145550100');
        assert.equal(publicSite.body.site.branches.length, 1);
        assert.equal(publicSite.body.site.branches[0].branchId, alphaBranchId);
        assert.equal('managerName' in publicSite.body.site.branches[0], false);
        assert.equal(publicSite.body.site.branding.galleryImageUrls.length, 2);
        assert.match(
          publicSite.body.site.branding.galleryImageUrls[0],
          /\/media\/gallery_1\?v=/
        );

        const gymSec = publicSite.body.site.productSections.find(
          (s: { productKey: string }) => s.productKey === 'gym'
        );
        assert.ok(gymSec);
        assert.equal(gymSec.data.priceVisible, false);
        assert.equal(gymSec.data.plans[0].priceMinor, null);

        const mediaRes = await request(app.getHttpServer())
          .get('/v1/public/sites/alpha-athletics/media/logo')
          .expect(200);
        assert.equal(mediaRes.headers['content-type'], 'image/png');
        assert.ok(mediaRes.headers.etag);

        await request(app.getHttpServer())
          .get('/v1/public/sites/alpha-athletics/media/logo')
          .set('If-None-Match', mediaRes.headers.etag)
          .expect(304);

        const domainRes = await request(app.getHttpServer())
          .get('/v1/public/sites/resolve?host=alpha-club.example.com')
          .expect(200);
        assert.equal(domainRes.body.tenantSlug, 'alpha-athletics');

        const draftSaveRes = await request(app.getHttpServer())
          .put('/v1/tenants/ten-alpha/website')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .send({
            customDomain: 'alpha-v2.example.com',
            branding: {
              displayName: 'Alpha Athletics Draft',
              tagline: 'Dubai Strength Club',
              description: 'Modern performance training facility.',
              primaryColor: '#0f172a',
              accentColor: '#059669',
              galleryOrder: ['gallery_2', 'gallery_1', 'gallery_3'],
            },
            contact: {
              showEmail: false,
              email: null,
              showPhone: true,
              phone: '+97145550100',
              showWhatsapp: false,
              whatsappNumber: null,
              showAddress: false,
              address: null,
              inquiryCtaLabel: 'Book Trial',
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
            branchOverrides: {
              [alphaBranchId]: { visible: true },
              [hiddenBranchId]: { visible: false },
            },
            productSections: {
              gym: {
                showPlans: true,
                showPrices: true,
                facilities: ['Lifting Platforms'],
                services: ['Personal Training'],
              },
            },
          })
          .expect(200);
        assert.equal(draftSaveRes.body.config.hasUnpublishedChanges, true);

        const stillOldPublic = await request(app.getHttpServer())
          .get('/v1/public/sites/alpha-athletics')
          .expect(200);
        assert.equal(
          stillOldPublic.body.site.branding.displayName,
          'Alpha Athletics'
        );
        const stillHiddenPrices = stillOldPublic.body.site.productSections.find(
          (s: { productKey: string }) => s.productKey === 'gym'
        );
        assert.equal(stillHiddenPrices.data.priceVisible, false);

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/gym/plans')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .set('Idempotency-Key', 'p7d-plan-2')
          .send({
            branchId: alphaBranchId,
            name: 'Annual Pro',
            durationMonths: 12,
            priceMinor: 180000,
            features: ['All access'],
          })
          .expect(201);

        const rebuiltWithoutDraftLeak = await request(app.getHttpServer())
          .get('/v1/public/sites/alpha-athletics')
          .expect(200);
        assert.equal(
          rebuiltWithoutDraftLeak.body.site.branding.displayName,
          'Alpha Athletics'
        );
        const rebuiltGym =
          rebuiltWithoutDraftLeak.body.site.productSections.find(
            (s: { productKey: string }) => s.productKey === 'gym'
          );
        assert.equal(rebuiltGym.data.plans.length, 2);
        assert.equal(rebuiltGym.data.priceVisible, false);

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/website/publish')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);

        const publicWithPrices = await request(app.getHttpServer())
          .get('/v1/public/sites/alpha-athletics')
          .expect(200);
        assert.equal(
          publicWithPrices.body.site.branding.displayName,
          'Alpha Athletics Draft'
        );
        assert.match(
          publicWithPrices.body.site.branding.galleryImageUrls[0],
          /\/media\/gallery_2\?v=/
        );
        const gymSecPrices = publicWithPrices.body.site.productSections.find(
          (s: { productKey: string }) => s.productKey === 'gym'
        );
        assert.equal(gymSecPrices.data.priceVisible, true);
        assert.equal(gymSecPrices.data.plans[0].priceMinor, 54000);

        await request(app.getHttpServer())
          .get('/v1/public/sites/resolve?host=alpha-club.example.com')
          .expect(404);
        const newDomainRes = await request(app.getHttpServer())
          .get('/v1/public/sites/resolve?host=alpha-v2.example.com')
          .expect(200);
        assert.equal(newDomainRes.body.tenantSlug, 'alpha-athletics');

        await request(app.getHttpServer())
          .post('/v1/platform/tenants/ten-alpha/lifecycle')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ status: 'suspended', reason: 'Billing review' })
          .expect(200);

        await request(app.getHttpServer())
          .get('/v1/public/sites/alpha-athletics')
          .expect(404);
        await request(app.getHttpServer())
          .get('/v1/public/sites/alpha-athletics/media/logo')
          .expect(404);
        await request(app.getHttpServer())
          .get('/v1/public/sites/resolve?host=alpha-v2.example.com')
          .expect(404);

        await request(app.getHttpServer())
          .post('/v1/platform/tenants/ten-alpha/lifecycle')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ status: 'active', reason: 'Restored' })
          .expect(200);

        await request(app.getHttpServer())
          .get('/v1/public/sites/alpha-athletics')
          .expect(200);
        await request(app.getHttpServer())
          .get('/v1/public/sites/resolve?host=alpha-v2.example.com')
          .expect(200);
      }
    );

    await t.test(
      'Tenant website, walk-in, and phone inquiries enforce tenant/branch isolation, track communication history, and convert atomically to customers while preserving history',
      async () => {
        await request(app.getHttpServer())
          .post('/v1/public/sites/alpha-athletics/inquiries')
          .send({
            branchId: betaBranchId,
            fullName: 'Cross Tenant Probe',
            phone: '+971501234567',
            submittedAfterMs: 2500,
          })
          .expect(400);

        await request(app.getHttpServer())
          .post('/v1/public/sites/alpha-athletics/inquiries')
          .send({
            branchId: hiddenBranchId,
            fullName: 'Hidden Branch Probe',
            phone: '+971501234567',
            submittedAfterMs: 2500,
          })
          .expect(400);

        const webInqRes = await request(app.getHttpServer())
          .post('/v1/public/sites/alpha-athletics/inquiries')
          .send({
            branchId: alphaBranchId,
            fullName: 'Lina Darwish',
            phone: '+971501122334',
            email: 'lina@synthetic.example',
            interestedService: 'Strength Quarterly',
            message: 'Interested in Saturday trial session.',
            submittedAfterMs: 2500,
          })
          .expect(201);
        const webInquiryId = webInqRes.body.inquiryId as string;

        const walkInRes = await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/inquiries')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .send({
            source: 'walk_in',
            branchId: alphaBranchId,
            fullName: 'Kareem Nassar',
            phone: '+971509988776',
            interestedService: 'Monthly Standard',
            followUpDate: '2026-12-20',
            notes: 'Visited front desk at noon.',
          })
          .expect(201);
        assert.equal(walkInRes.body.inquiry.source, 'walk_in');

        await request(app.getHttpServer())
          .get('/v1/tenants/ten-alpha/inquiries')
          .set('Authorization', `Bearer ${ownerBToken}`)
          .expect(403);

        const updatedWeb = await request(app.getHttpServer())
          .patch(`/v1/tenants/ten-alpha/inquiries/${webInquiryId}`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .send({
            status: 'follow_up',
            followUpDate: '2026-12-21',
            assignedStaffUid: 'syn-tenant-a-owner',
            notes: 'Confirmed Saturday tour slot.',
          })
          .expect(200);
        assert.equal(updatedWeb.body.inquiry.status, 'follow_up');
        assert.equal(
          updatedWeb.body.inquiry.assignedStaffUid,
          'syn-tenant-a-owner'
        );

        const commRes = await request(app.getHttpServer())
          .post(
            `/v1/tenants/ten-alpha/inquiries/${webInquiryId}/communications`
          )
          .set('Authorization', `Bearer ${ownerAToken}`)
          .send({
            channel: 'whatsapp',
            summary: 'Sent location pin and class schedule on WhatsApp.',
          })
          .expect(201);
        assert.ok(commRes.body.inquiry.communications.length >= 3);

        const convertRes = await request(app.getHttpServer())
          .post(`/v1/tenants/ten-alpha/inquiries/${webInquiryId}/convert`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .send({
            branchId: alphaBranchId,
          })
          .expect(200);
        const customerId = convertRes.body.customerId as string;
        assert.ok(customerId);
        assert.equal(convertRes.body.inquiry.status, 'converted');
        assert.equal(convertRes.body.inquiry.convertedCustomerId, customerId);
        assert.ok(convertRes.body.inquiry.communications.length >= 4);

        await request(app.getHttpServer())
          .post(`/v1/tenants/ten-alpha/inquiries/${webInquiryId}/convert`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .send({
            branchId: alphaBranchId,
          })
          .expect(409);

        const customerRes = await request(app.getHttpServer())
          .get(`/v1/tenants/ten-alpha/customers/${customerId}`)
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);
        assert.equal(customerRes.body.customer.fullName, 'Lina Darwish');
        assert.equal(customerRes.body.customer.phone, '+971501122334');
        assert.equal(customerRes.body.customer.email, 'lina@synthetic.example');
        assert.equal(customerRes.body.customer.branchId, alphaBranchId);

        await request(app.getHttpServer())
          .post('/v1/tenants/ten-alpha/website/unpublish')
          .set('Authorization', `Bearer ${ownerAToken}`)
          .expect(200);

        await request(app.getHttpServer())
          .get('/v1/public/sites/alpha-athletics')
          .expect(404);
        await request(app.getHttpServer())
          .get('/v1/public/sites/resolve?host=alpha-v2.example.com')
          .expect(404);
      }
    );
  } finally {
    await app.close();
  }
});
