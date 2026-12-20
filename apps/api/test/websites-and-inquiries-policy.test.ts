import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canStaffAccessInquiryBranch,
  canUpdateInquiryStatus,
  detectTenantInquirySpam,
  isFollowUpDue,
} from '../src/business/inquiries/inquiry-policy';
import {
  createDefaultWebsiteConfig,
  isValidCustomDomainInput,
  normalizeCustomDomain,
  normalizeGalleryOrder,
  normalizeHexColor,
  normalizeSafeHttpUrl,
  projectPublicWebsitePayload,
} from '../src/business/websites/website-policy';
import {
  BoundedMediaByteCache,
  BoundedTtlCache,
} from '../src/infrastructure/firebase/public-website-snapshot.service';
import { filterPublicGymPlans } from '../src/products/gym/gym-website-content.service';
import {
  detectInquirySpam,
  normalizeInquiryEmail,
} from '../src/foundation/inquiries/platform-inquiry-policy';

test('spam detection blocks honeypot and sub-threshold submissions while accepting normal humans', () => {
  assert.equal(
    detectInquirySpam({
      websiteTrap: 'http://spam.bot',
      submittedAfterMs: 4000,
    }).isSpam,
    true
  );
  assert.equal(
    detectInquirySpam({ websiteTrap: '', submittedAfterMs: 300 }).isSpam,
    true
  );
  assert.equal(
    detectInquirySpam({ websiteTrap: '', submittedAfterMs: 2500 }).isSpam,
    false
  );
  assert.equal(
    detectTenantInquirySpam({ websiteTrap: 'bot', submittedAfterMs: 3000 })
      .isSpam,
    true
  );
  assert.equal(
    detectTenantInquirySpam({ websiteTrap: '', submittedAfterMs: 1800 }).isSpam,
    false
  );
  assert.equal(
    normalizeInquiryEmail('  Owner@Gym.Example '),
    'owner@gym.example'
  );
});

test('website policy normalizes colors, URLs, and custom domains safely', () => {
  assert.equal(normalizeHexColor('#0F172A', '#000000'), '#0f172a');
  assert.equal(normalizeHexColor('javascript:alert(1)', '#0f172a'), '#0f172a');
  assert.equal(normalizeSafeHttpUrl('javascript:alert(1)'), null);
  assert.equal(
    normalizeSafeHttpUrl('https://maps.google.com/?q=dubai'),
    'https://maps.google.com/?q=dubai'
  );
  assert.equal(
    normalizeCustomDomain('HTTPS://Gym.Example.COM/path'),
    'gym.example.com'
  );
  assert.equal(normalizeCustomDomain('invalid host'), null);
  assert.equal(isValidCustomDomainInput(''), true);
  assert.equal(isValidCustomDomainInput('club.example.org'), true);
  assert.equal(isValidCustomDomainInput('not_a_domain'), false);
});

test('public website projection strictly excludes hidden branches, contact channels, and archived branches', () => {
  const cfg = createDefaultWebsiteConfig({
    tenantId: 'ten-alpha',
    tenantName: 'Alpha Athletics',
  });
  cfg.published = true;
  cfg.contact = {
    showEmail: false,
    email: 'private@alpha.example',
    showPhone: true,
    phone: '+97145550100',
    showWhatsapp: false,
    whatsappNumber: '+971500000000',
    showAddress: false,
    address: 'Secret Warehouse',
    inquiryCtaLabel: 'Book Tour',
  };
  cfg.visibility = {
    showBranches: true,
    showBranchPhone: false,
    showBranchHours: true,
    showPricing: false,
    showInquiryForm: true,
  };
  cfg.branchOverrides = {
    'br-1': {
      visible: true,
      publicDescription: 'Main club',
      businessHours: '6am-10pm',
      publicPhone: '+97145550111',
      publicAddress: 'Downtown',
      mapUrl: 'javascript:alert(1)',
    },
    'br-2': {
      visible: false,
      publicDescription: 'Hidden warehouse',
      businessHours: null,
      publicPhone: null,
      publicAddress: null,
      mapUrl: null,
    },
  };

  const projected = projectPublicWebsitePayload({
    slug: 'alpha-athletics',
    config: cfg,
    activeBranches: [
      {
        branchId: 'br-1',
        tenantId: 'ten-alpha',
        name: 'Downtown',
        code: 'DT',
        location: 'Downtown Dubai',
        managerName: 'Internal Manager Name',
        phone: '+97145550111',
        timezone: 'Asia/Dubai',
        currency: 'AED',
        locale: 'en-AE',
        logoAssetPath: null,
        status: 'active',
        createdByUid: 'u1',
        updatedByUid: 'u1',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        branchId: 'br-2',
        tenantId: 'ten-alpha',
        name: 'Hidden Branch',
        code: 'HB',
        location: 'Back office',
        managerName: 'Internal',
        phone: '+97145550112',
        timezone: 'Asia/Dubai',
        currency: 'AED',
        locale: 'en-AE',
        logoAssetPath: null,
        status: 'active',
        createdByUid: 'u1',
        updatedByUid: 'u1',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    productSections: [],
    mediaBasePath: '/v1/public/sites/alpha-athletics/media',
  });

  assert.equal(projected.contact.email, null);
  assert.equal(projected.contact.whatsappNumber, null);
  assert.equal(projected.contact.address, null);
  assert.equal(projected.contact.phone, '+97145550100');
  assert.equal(projected.branches.length, 1);
  assert.equal(projected.branches[0]?.branchId, 'br-1');
  assert.equal(projected.branches[0]?.phone, null);
  assert.equal(projected.branches[0]?.mapUrl, null);
  assert.equal('managerName' in (projected.branches[0] ?? {}), false);
});

test('inquiry policy enforces branch scoping, conversion immutability, and follow-up due logic', () => {
  assert.equal(
    canStaffAccessInquiryBranch({ type: 'branches', branchIds: ['b1'] }, 'b1'),
    true
  );
  assert.equal(
    canStaffAccessInquiryBranch({ type: 'branches', branchIds: ['b1'] }, 'b2'),
    false
  );
  assert.equal(
    canStaffAccessInquiryBranch({ type: 'branches', branchIds: ['b1'] }, null),
    true
  );
  assert.equal(canUpdateInquiryStatus('converted', 'contacted'), false);
  assert.equal(canUpdateInquiryStatus('contacted', 'converted'), false);
  assert.equal(canUpdateInquiryStatus('new', 'follow_up'), true);
  assert.equal(isFollowUpDue('follow_up', '2026-12-20', '2026-12-20'), true);
  assert.equal(isFollowUpDue('converted', '2026-12-20', '2026-12-20'), false);
  assert.equal(isFollowUpDue('follow_up', '2026-12-25', '2026-12-20'), false);
});

test('gallery ordering and versioned media URLs preserve tenant configuration cleanly', () => {
  assert.deepEqual(normalizeGalleryOrder(['gallery_3', 'gallery_1']), [
    'gallery_3',
    'gallery_1',
    'gallery_2',
  ]);
  assert.deepEqual(normalizeGalleryOrder(['invalid', 'gallery_2']), [
    'gallery_2',
    'gallery_1',
    'gallery_3',
  ]);

  const cfg = createDefaultWebsiteConfig({
    tenantId: 'ten-alpha',
    tenantName: 'Alpha Athletics',
  });
  cfg.published = true;
  cfg.branding.mediaSlots = {
    hero: 'tenants/ten-alpha/website-media/hero-v1.jpg',
    gallery_1: 'tenants/ten-alpha/website-media/gallery_1-a1.jpg',
    gallery_3: 'tenants/ten-alpha/website-media/gallery_3-c3.jpg',
  };
  cfg.branding.mediaSlotVersions = {
    hero: 'v1',
    gallery_1: 'a1',
    gallery_3: 'c3',
  };
  cfg.branding.galleryOrder = ['gallery_3', 'gallery_2', 'gallery_1'];

  const projected = projectPublicWebsitePayload({
    slug: 'alpha-athletics',
    config: cfg,
    activeBranches: [],
    productSections: [],
    mediaBasePath: '/v1/public/sites/alpha-athletics/media',
  });

  assert.equal(
    projected.branding.heroImageUrl,
    '/v1/public/sites/alpha-athletics/media/hero?v=v1'
  );
  assert.deepEqual(projected.branding.galleryImageUrls, [
    '/v1/public/sites/alpha-athletics/media/gallery_3?v=c3',
    '/v1/public/sites/alpha-athletics/media/gallery_1?v=a1',
  ]);
});

test('filterPublicGymPlans prevents hidden-branch leakage and strips branch metadata when showBranches is false', () => {
  const activePlans = [
    {
      planId: 'p-global',
      branchId: null,
      branchName: null,
      name: 'All-Club Pass',
      description: null,
      category: null,
      durationMonths: 1,
      priceMinor: 25000,
      currency: 'AED',
      features: [],
    },
    {
      planId: 'p-visible',
      branchId: 'br-1',
      branchName: 'Downtown',
      name: 'Downtown Monthly',
      description: null,
      category: null,
      durationMonths: 1,
      priceMinor: 20000,
      currency: 'AED',
      features: [],
    },
    {
      planId: 'p-hidden',
      branchId: 'br-2',
      branchName: 'Secret Warehouse',
      name: 'Warehouse Plan',
      description: null,
      category: null,
      durationMonths: 1,
      priceMinor: 10000,
      currency: 'AED',
      features: [],
    },
  ];

  const allBranchesHidden = filterPublicGymPlans({
    activePlans,
    showBranches: true,
    visibleBranchIds: [],
    priceVisible: true,
  });
  assert.deepEqual(
    allBranchesHidden.map((p) => p.planId),
    ['p-global']
  );

  const branchesSectionHidden = filterPublicGymPlans({
    activePlans,
    showBranches: false,
    visibleBranchIds: ['br-1'],
    priceVisible: false,
  });
  assert.deepEqual(
    branchesSectionHidden.map((p) => ({
      planId: p.planId,
      branchId: p.branchId,
      branchName: p.branchName,
      priceMinor: p.priceMinor,
    })),
    [
      {
        planId: 'p-global',
        branchId: null,
        branchName: null,
        priceMinor: null,
      },
      {
        planId: 'p-visible',
        branchId: null,
        branchName: null,
        priceMinor: null,
      },
    ]
  );
});

test('BoundedTtlCache and BoundedMediaByteCache enforce bounds, TTL, instant invalidation, and request deduplication', async () => {
  let now = 1000;
  const cache = new BoundedTtlCache<string>(2, 500, () => now);
  cache.set('a', '1');
  cache.set('b', '2');
  assert.deepEqual(cache.get('a'), { hit: true, value: '1' });
  cache.set('c', '3');
  assert.deepEqual(cache.get('b'), { hit: false });
  assert.deepEqual(cache.get('a'), { hit: true, value: '1' });

  now += 600;
  assert.deepEqual(cache.get('a'), { hit: false });

  let loaderCalls = 0;
  const results = await Promise.all(
    Array.from({ length: 10 }, () =>
      cache.getOrLoad('shared', async () => {
        loaderCalls += 1;
        await new Promise((r) => setTimeout(r, 15));
        return 'loaded';
      })
    )
  );
  assert.equal(loaderCalls, 1);
  assert.ok(results.every((r) => r === 'loaded'));

  const mediaCache = new BoundedMediaByteCache(10, 500, () => now);
  mediaCache.set('alpha:hero:v1', {
    buffer: Buffer.alloc(6),
    contentType: 'image/png',
    version: 'v1',
    slug: 'alpha',
  });
  mediaCache.set('alpha:gallery_1:v1', {
    buffer: Buffer.alloc(6),
    contentType: 'image/png',
    version: 'v1',
    slug: 'alpha',
  });
  assert.equal(mediaCache.get('alpha:hero:v1'), null);
  assert.notEqual(mediaCache.get('alpha:gallery_1:v1'), null);
  mediaCache.deleteBySlug('alpha');
  assert.equal(mediaCache.get('alpha:gallery_1:v1'), null);
});
