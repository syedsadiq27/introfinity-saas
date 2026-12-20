import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compareDateOnly,
  dateOnlyDaysAgo,
  daysLeftInTimeZone,
  evaluateBranchUpdateAuthority,
  formatDateInTimeZone,
  getCurrencyMinorUnitDigits,
  isBeforeTodayInTimeZone,
  isSameDayInTimeZone,
  isSameMonthInTimeZone,
  isValidIsoCurrency,
  isValidLocale,
  isValidTimeZone,
  normalizeBranchCode,
  startOfLastNDaysInTimeZoneMs,
  startOfMonthInTimeZoneMs,
  startOfZonedDayMs,
  todayInTimeZone,
  toDateOnlyString,
  zonedDateTimeToUtc,
} from '../src/business/branches/branch-policy';
import { buildDefaultBusinessSettings } from '../src/business/settings/business-settings.policy';
import { buildDefaultGymSettings } from '../src/products/gym/gym-policy';

test('currency, timezone, and locale validation honor ISO-4217 minor units without assuming 2 decimals', () => {
  for (const code of [
    'INR',
    'USD',
    'AED',
    'SGD',
    'THB',
    'GBP',
    'JPY',
    'KWD',
    'BHD',
    'EUR',
  ]) {
    assert.equal(
      isValidIsoCurrency(code),
      true,
      `Expected valid currency: ${code}`
    );
  }
  for (const invalid of ['', 'US', 'USDD', 'ZZZ', '123', 'ABC']) {
    assert.equal(
      isValidIsoCurrency(invalid),
      false,
      `Expected invalid currency: ${invalid}`
    );
  }

  assert.equal(getCurrencyMinorUnitDigits('JPY'), 0);
  assert.equal(getCurrencyMinorUnitDigits('KRW'), 0);
  assert.equal(getCurrencyMinorUnitDigits('INR'), 2);
  assert.equal(getCurrencyMinorUnitDigits('USD'), 2);
  assert.equal(getCurrencyMinorUnitDigits('KWD'), 3);
  assert.equal(getCurrencyMinorUnitDigits('BHD'), 3);

  assert.equal(isValidTimeZone('Asia/Kolkata'), true);
  assert.equal(isValidTimeZone('America/New_York'), true);
  assert.equal(isValidTimeZone('UTC'), true);
  assert.equal(isValidTimeZone('Mars/Olympus_Mons'), false);

  assert.equal(isValidLocale('en-IN'), true);
  assert.equal(isValidLocale('en-US'), true);
  assert.equal(isValidLocale('ar-AE'), true);
  assert.equal(isValidLocale('invalid_locale!'), false);
});

test('timezone date-boundary calculations preserve IST and DST calendar semantics', () => {
  // 2026-03-08 20:00 UTC is already 2026-03-09 01:30 in Asia/Kolkata (+05:30)
  // and still 2026-03-08 16:00 in America/New_York (EDT, -04:00 after spring DST transition).
  const instant = new Date('2026-03-08T20:00:00.000Z');
  assert.equal(formatDateInTimeZone(instant, 'UTC'), '2026-03-08');
  assert.equal(formatDateInTimeZone(instant, 'Asia/Kolkata'), '2026-03-09');
  assert.equal(formatDateInTimeZone(instant, 'America/New_York'), '2026-03-08');

  assert.equal(todayInTimeZone('Asia/Kolkata', instant), '2026-03-09');
  assert.equal(toDateOnlyString('2026-03-12T10:00:00.000Z'), '2026-03-12');
  assert.equal(compareDateOnly('2026-03-10', '2026-03-09') > 0, true);
  assert.equal(daysLeftInTimeZone('2026-03-12', 'Asia/Kolkata', instant), 3);
  assert.equal(
    isBeforeTodayInTimeZone('2026-03-08', 'Asia/Kolkata', instant),
    true
  );
  assert.equal(
    isBeforeTodayInTimeZone('2026-03-08', 'America/New_York', instant),
    false
  );

  assert.equal(
    isSameDayInTimeZone('2026-03-08T19:00:00.000Z', 'Asia/Kolkata', instant),
    true
  );
  assert.equal(
    isSameDayInTimeZone('2026-03-08T17:00:00.000Z', 'Asia/Kolkata', instant),
    false
  );
  assert.equal(
    isSameMonthInTimeZone('2026-03-01T00:00:00.000Z', 'Asia/Kolkata', instant),
    true
  );

  // Midnight in Asia/Kolkata on 2026-03-09 is 2026-03-08T18:30:00.000Z.
  assert.equal(
    zonedDateTimeToUtc('2026-03-09', 'Asia/Kolkata', 0, 0, 0).toISOString(),
    '2026-03-08T18:30:00.000Z'
  );
  // Midnight in America/New_York on 2026-03-09 (post-DST spring forward) is 04:00Z.
  assert.equal(
    startOfZonedDayMs('2026-03-09', 'America/New_York'),
    Date.parse('2026-03-09T04:00:00.000Z')
  );
  assert.equal(dateOnlyDaysAgo('Asia/Kolkata', 6, instant), '2026-03-03');
  assert.equal(
    startOfLastNDaysInTimeZoneMs('Asia/Kolkata', 7, instant),
    Date.parse('2026-03-02T18:30:00.000Z')
  );
  assert.equal(
    startOfMonthInTimeZoneMs('Asia/Kolkata', instant),
    Date.parse('2026-02-28T18:30:00.000Z')
  );
});

test('evaluateBranchUpdateAuthority enforces scope, archived lock, and tenant-only restricted fields', () => {
  assert.equal(
    evaluateBranchUpdateAuthority({
      actorScope: { type: 'branches', branchIds: ['branch-a'] },
      branchId: 'branch-a',
      branchStatus: 'active',
      patchKeys: ['name', 'location', 'managerName', 'phone', 'locale'],
    }).allowed,
    true
  );

  for (const restricted of ['code', 'currency', 'timezone']) {
    const decision = evaluateBranchUpdateAuthority({
      actorScope: { type: 'branches', branchIds: ['branch-a'] },
      branchId: 'branch-a',
      branchStatus: 'active',
      patchKeys: ['name', restricted],
    });
    assert.equal(decision.allowed, false);
    if (!decision.allowed) {
      assert.equal(decision.code, 'FORBIDDEN');
    }
  }

  const outOfScope = evaluateBranchUpdateAuthority({
    actorScope: { type: 'branches', branchIds: ['branch-a'] },
    branchId: 'branch-b',
    branchStatus: 'active',
    patchKeys: ['name'],
  });
  assert.equal(outOfScope.allowed, false);
  if (!outOfScope.allowed) {
    assert.equal(outOfScope.code, 'FORBIDDEN');
  }

  const archived = evaluateBranchUpdateAuthority({
    actorScope: { type: 'tenant' },
    branchId: 'branch-a',
    branchStatus: 'archived',
    patchKeys: ['name'],
  });
  assert.equal(archived.allowed, false);
  if (!archived.allowed) {
    assert.equal(archived.code, 'CONFLICT');
  }

  assert.equal(
    evaluateBranchUpdateAuthority({
      actorScope: { type: 'tenant' },
      branchId: 'branch-a',
      branchStatus: 'active',
      patchKeys: ['code', 'currency', 'timezone'],
    }).allowed,
    true
  );

  assert.equal(normalizeBranchCode('  Main-North  '), 'main-north');
  assert.equal(normalizeBranchCode(null), null);
});

test('buildDefaultBusinessSettings and buildDefaultGymSettings return neutral unpersisted defaults with clear boundary split', () => {
  const businessDefaults = buildDefaultBusinessSettings('ten-1');
  assert.deepEqual(businessDefaults, {
    settingId: 'default',
    tenantId: 'ten-1',
    brandTagline: null,
    supportPhone: null,
    supportWebsite: null,
    updatedByUid: null,
    updatedAt: null,
  });

  const gymDefaults = buildDefaultGymSettings('ten-1');
  assert.deepEqual(gymDefaults, {
    settingId: 'default',
    tenantId: 'ten-1',
    receipt: {
      prefix: 'RCP',
      footerNote: null,
    },
    reminders: {
      enabled: true,
      offsetsDays: [-7, -3, 0, 3],
      automatedDispatchEnabled: false,
    },
    updatedByUid: null,
    updatedAt: null,
  });
});
