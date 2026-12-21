import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCustomerSearchIndexFields,
  CUSTOMER_SEARCH_INDEX_VERSION,
  DEFAULT_PHOTO_CROP,
  evaluateCustomerMutationAuthority,
  isValidCalendarDateOnly,
  isValidE164Phone,
  isValidPhotoCrop,
  MAX_CUSTOMER_SEARCH_TRIGRAMS,
  normalizeE164Phone,
  normalizePhotoCrop,
  selectCustomerSearchTrigram,
} from '../src/business/customers/customer-policy';
import {
  detectImageMimeType,
  MAX_IMAGE_UPLOAD_BYTES,
  validatePrivateImageUpload,
} from '../src/infrastructure/firebase/private-storage.service';
import { buildDefaultGymCustomerProfile } from '../src/products/gym/gym-policy';

test('normalizeE164Phone supports international E.164 numbers and rejects invalid formats', () => {
  const validCases: Array<[string, string]> = [
    ['+1 415-555-2671', '+14155552671'],
    ['+971 (50) 123 4567', '+971501234567'],
    ['+91 98765-43210', '+919876543210'],
    ['+81 3-1234-5678', '+81312345678'],
    ['+44 20 7946 0958', '+442079460958'],
  ];

  for (const [input, expected] of validCases) {
    const res = normalizeE164Phone(input);
    assert.equal(res.valid, true, `Expected valid phone for ${input}`);
    if (res.valid) {
      assert.equal(res.e164, expected);
      assert.equal(isValidE164Phone(res.e164), true);
    }
  }

  const invalidCases = [
    '',
    '   ',
    '9876543210',
    '+0123456789',
    '+12345',
    '+1234567890123456',
    '+1-415-ABC-2671',
    '++14155552671',
  ];

  for (const input of invalidCases) {
    const res = normalizeE164Phone(input);
    assert.equal(res.valid, false, `Expected invalid phone for ${input}`);
  }
});

test('photo crop validation and normalization enforce percentage bounds', () => {
  assert.equal(isValidPhotoCrop(DEFAULT_PHOTO_CROP), true);
  assert.equal(normalizePhotoCrop(null), null);
  assert.equal(normalizePhotoCrop(undefined), null);
  assert.equal(
    normalizePhotoCrop({ x: 80, y: 0, width: 30, height: 50 }),
    null
  );
  assert.deepEqual(
    normalizePhotoCrop({ x: 10.123, y: 15.678, width: 60.444, height: 60.444 }),
    { x: 10.123, y: 15.678, width: 60.444, height: 60.444 }
  );

  assert.equal(isValidPhotoCrop({ x: -1, y: 0, width: 50, height: 50 }), false);
  assert.equal(isValidPhotoCrop({ x: 60, y: 0, width: 50, height: 50 }), false);
  assert.equal(isValidPhotoCrop({ x: 0, y: 0, width: 0, height: 50 }), false);
  assert.equal(isValidPhotoCrop({ x: 0, y: 55, width: 50, height: 50 }), false);
  assert.equal(
    isValidPhotoCrop({ x: Number.NaN, y: 0, width: 50, height: 50 }),
    false
  );
});

test('isValidCalendarDateOnly validates real YYYY-MM-DD calendar dates including leap years', () => {
  assert.equal(isValidCalendarDateOnly('2026-03-15'), true);
  assert.equal(isValidCalendarDateOnly('2024-02-29'), true);
  assert.equal(isValidCalendarDateOnly('2025-02-29'), false);
  assert.equal(isValidCalendarDateOnly('2026-04-31'), false);
  assert.equal(isValidCalendarDateOnly('2026-13-01'), false);
  assert.equal(isValidCalendarDateOnly('2026-3-5'), false);
});

test('evaluateCustomerMutationAuthority enforces branch scope, transfer scope, and archived lock', () => {
  assert.deepEqual(
    evaluateCustomerMutationAuthority({
      actorScope: { type: 'tenant' },
      branchId: 'br-a',
      targetBranchId: 'br-b',
      customerStatus: 'active',
    }),
    { allowed: true }
  );

  const outOfScopeSource = evaluateCustomerMutationAuthority({
    actorScope: { type: 'branches', branchIds: ['br-a'] },
    branchId: 'br-b',
    customerStatus: 'active',
  });
  assert.equal(outOfScopeSource.allowed, false);
  if (!outOfScopeSource.allowed) {
    assert.equal(outOfScopeSource.code, 'FORBIDDEN');
  }

  const outOfScopeTarget = evaluateCustomerMutationAuthority({
    actorScope: { type: 'branches', branchIds: ['br-a'] },
    branchId: 'br-a',
    targetBranchId: 'br-b',
    customerStatus: 'active',
  });
  assert.equal(outOfScopeTarget.allowed, false);
  if (!outOfScopeTarget.allowed) {
    assert.equal(outOfScopeTarget.code, 'FORBIDDEN');
  }

  assert.deepEqual(
    evaluateCustomerMutationAuthority({
      actorScope: { type: 'branches', branchIds: ['br-a', 'br-b'] },
      branchId: 'br-a',
      targetBranchId: 'br-b',
      customerStatus: 'active',
    }),
    { allowed: true }
  );

  const archivedLocked = evaluateCustomerMutationAuthority({
    actorScope: { type: 'tenant' },
    branchId: 'br-a',
    customerStatus: 'archived',
  });
  assert.equal(archivedLocked.allowed, false);
  if (!archivedLocked.allowed) {
    assert.equal(archivedLocked.code, 'CONFLICT');
  }

  assert.deepEqual(
    evaluateCustomerMutationAuthority({
      actorScope: { type: 'tenant' },
      branchId: 'br-a',
      customerStatus: 'archived',
      allowArchived: true,
    }),
    { allowed: true }
  );
});

test('private storage image validation checks magic bytes, content type, and size bounds', () => {
  const jpegBytes = Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
  ]);
  const pngBytes = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  ]);
  const webpBytes = Buffer.concat([
    Buffer.from('RIFF'),
    Buffer.from([0x24, 0x00, 0x00, 0x00]),
    Buffer.from('WEBP'),
    Buffer.from('VP8 '),
  ]);
  const svgBytes = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg"></svg>'
  );

  assert.equal(detectImageMimeType(jpegBytes), 'image/jpeg');
  assert.equal(detectImageMimeType(pngBytes), 'image/png');
  assert.equal(detectImageMimeType(webpBytes), 'image/webp');
  assert.equal(detectImageMimeType(svgBytes), null);

  const jpegRes = validatePrivateImageUpload({
    buffer: jpegBytes,
    rawContentType: 'image/jpeg',
  });
  assert.equal(jpegRes.contentType, 'image/jpeg');
  assert.equal(jpegRes.extension, 'jpg');

  const pngRes = validatePrivateImageUpload({
    buffer: pngBytes,
    rawContentType: 'image/png; charset=binary',
  });
  assert.equal(pngRes.contentType, 'image/png');
  assert.equal(pngRes.extension, 'png');

  const webpRes = validatePrivateImageUpload({
    buffer: webpBytes,
    rawContentType: 'image/webp',
  });
  assert.equal(webpRes.contentType, 'image/webp');
  assert.equal(webpRes.extension, 'webp');

  assert.throws(() =>
    validatePrivateImageUpload({
      buffer: Buffer.alloc(0),
      rawContentType: 'image/png',
    })
  );
  assert.throws(() =>
    validatePrivateImageUpload({
      buffer: svgBytes,
      rawContentType: 'image/svg+xml',
    })
  );
  assert.throws(() =>
    validatePrivateImageUpload({
      buffer: pngBytes,
      rawContentType: 'image/jpeg',
    })
  );
  assert.throws(() =>
    validatePrivateImageUpload({
      buffer: Buffer.concat([jpegBytes, Buffer.alloc(MAX_IMAGE_UPLOAD_BYTES)]),
      rawContentType: 'image/jpeg',
    })
  );
});

test('buildDefaultGymCustomerProfile returns clean unset gym customer attributes', () => {
  assert.deepEqual(buildDefaultGymCustomerProfile('ten-a', 'cust-1', 'br-1'), {
    customerId: 'cust-1',
    tenantId: 'ten-a',
    branchId: 'br-1',
    memberCode: null,
    emergencyContactName: null,
    emergencyContactPhone: null,
    healthNotes: null,
    fitnessGoal: null,
    updatedByUid: null,
    updatedAt: null,
  });
});

test('buildCustomerSearchIndexFields and selectCustomerSearchTrigram preserve substring and phone search', () => {
  const indexed = buildCustomerSearchIndexFields({
    fullName: 'Aarav Deshmukh',
    phone: '+919820012345',
    email: 'aarav.d@mumbai-fit.in',
  });

  assert.equal(indexed.searchIndexVersion, CUSTOMER_SEARCH_INDEX_VERSION);
  assert.ok(indexed.searchTrigrams.length <= MAX_CUSTOMER_SEARCH_TRIGRAMS);

  const queries = [
    'rav',
    'shmukh',
    'aarav',
    'deshmukh',
    '345',
    '12345',
    '+91 98200-12345',
    'mumbai-fit',
    'aarav.d',
  ];
  for (const q of queries) {
    const trigram = selectCustomerSearchTrigram(q);
    assert.ok(trigram, `Expected trigram for query "${q}"`);
    assert.ok(
      indexed.searchTrigrams.includes(trigram),
      `Expected trigram "${trigram}" for "${q}" to exist in customer searchTrigrams`
    );
  }

  assert.equal(selectCustomerSearchTrigram('a'), null);
  assert.equal(selectCustomerSearchTrigram('91'), null);
  assert.equal(selectCustomerSearchTrigram('   '), null);
  assert.equal(selectCustomerSearchTrigram('+91 98200-0050'), '050');

  const huge = buildCustomerSearchIndexFields({
    fullName:
      'AlphaBetaGammaDeltaEpsilonZetaEtaThetaIotaKappaLambdaMuNuXiOmicronPiRhoSigmaTauUpsilonPhiChiPsiOmega',
    phone: '+919876543210123',
    email:
      'very.long.unique.identifier.string.for.testing@subdomain.example.com',
  });
  assert.equal(huge.searchIndexVersion, 0);
  assert.equal(huge.searchTrigrams.length, MAX_CUSTOMER_SEARCH_TRIGRAMS);
});
