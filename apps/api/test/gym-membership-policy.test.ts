import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addCalendarMonths,
  computeEnrollmentPeriod,
  computeForfeitedDaysOnRestart,
  computeRenewalPeriod,
  evaluatePlanEligibilityForBranch,
  evaluatePlanMutationAuthority,
  evaluatePlanReadAuthority,
  hasOverlappingCurrentMembership,
  resolveMembershipEffectiveState,
} from '../src/products/gym/gym-membership-policy';

test('addCalendarMonths clamps month-end dates accurately across leap and non-leap years', () => {
  assert.equal(addCalendarMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(addCalendarMonths('2024-01-31', 1), '2024-02-29');
  assert.equal(addCalendarMonths('2026-03-31', 1), '2026-04-30');
  assert.equal(addCalendarMonths('2026-08-31', 6), '2027-02-28');
  assert.equal(addCalendarMonths('2026-05-15', 12), '2027-05-15');
  assert.throws(() => addCalendarMonths('2026-02-30', 1));
  assert.throws(() => addCalendarMonths('2026-01-01', 0));
});

test('computeEnrollmentPeriod honors branch timezone day boundaries and scheduled start dates', () => {
  const utcInstant = new Date('2026-03-01T21:30:00.000Z');
  const istEnrollment = computeEnrollmentPeriod({
    durationMonths: 3,
    branchTimeZone: 'Asia/Kolkata',
    now: utcInstant,
  });
  assert.deepEqual(istEnrollment, {
    startDate: '2026-03-02',
    endDate: '2026-06-02',
    storedStatus: 'active',
  });

  const nyEnrollment = computeEnrollmentPeriod({
    durationMonths: 3,
    branchTimeZone: 'America/New_York',
    now: utcInstant,
  });
  assert.deepEqual(nyEnrollment, {
    startDate: '2026-03-01',
    endDate: '2026-06-01',
    storedStatus: 'active',
  });

  const futureScheduled = computeEnrollmentPeriod({
    durationMonths: 1,
    branchTimeZone: 'Asia/Kolkata',
    startDate: '2026-03-10',
    now: utcInstant,
  });
  assert.deepEqual(futureScheduled, {
    startDate: '2026-03-10',
    endDate: '2026-04-10',
    storedStatus: 'scheduled',
  });
});

test('computeRenewalPeriod chains unexpired memberships seamlessly and restarts expired or restart_from_today memberships from branch today', () => {
  const now = new Date('2026-06-15T12:00:00.000Z');

  const unexpiredExtend = computeRenewalPeriod({
    currentStartDate: '2026-05-20',
    currentEndDate: '2026-06-20',
    durationMonths: 1,
    branchTimeZone: 'UTC',
    mode: 'extend',
    now,
  });
  assert.deepEqual(unexpiredExtend, {
    periodStart: '2026-06-20',
    periodEnd: '2026-07-20',
    nextStartDate: '2026-05-20',
    nextEndDate: '2026-07-20',
    nextStoredStatus: 'active',
  });

  const expiredExtend = computeRenewalPeriod({
    currentStartDate: '2026-04-01',
    currentEndDate: '2026-05-01',
    durationMonths: 3,
    branchTimeZone: 'UTC',
    mode: 'extend',
    now,
  });
  assert.deepEqual(expiredExtend, {
    periodStart: '2026-06-15',
    periodEnd: '2026-09-15',
    nextStartDate: '2026-04-01',
    nextEndDate: '2026-09-15',
    nextStoredStatus: 'active',
  });

  const restartToday = computeRenewalPeriod({
    currentStartDate: '2026-05-20',
    currentEndDate: '2026-06-20',
    durationMonths: 1,
    branchTimeZone: 'UTC',
    mode: 'restart_from_today',
    now,
  });
  assert.deepEqual(restartToday, {
    periodStart: '2026-06-15',
    periodEnd: '2026-07-15',
    nextStartDate: '2026-06-15',
    nextEndDate: '2026-07-15',
    nextStoredStatus: 'active',
  });
});

test('resolveMembershipEffectiveState derives scheduled, active, inclusive last-day active, expired, and canceled states in branch timezone', () => {
  const utcInstant = new Date('2026-06-15T20:30:00.000Z');

  assert.deepEqual(
    resolveMembershipEffectiveState({
      status: 'active',
      startDate: '2026-05-15',
      endDate: '2026-06-15',
      branchTimeZone: 'America/New_York',
      now: utcInstant,
    }),
    { effectiveStatus: 'active', daysRemaining: 0 }
  );

  assert.deepEqual(
    resolveMembershipEffectiveState({
      status: 'active',
      startDate: '2026-05-15',
      endDate: '2026-06-15',
      branchTimeZone: 'Asia/Kolkata',
      now: utcInstant,
    }),
    { effectiveStatus: 'expired', daysRemaining: 0 }
  );

  assert.deepEqual(
    resolveMembershipEffectiveState({
      status: 'scheduled',
      startDate: '2026-06-20',
      endDate: '2026-07-20',
      branchTimeZone: 'UTC',
      now: utcInstant,
    }),
    { effectiveStatus: 'scheduled', daysRemaining: 35 }
  );

  assert.deepEqual(
    resolveMembershipEffectiveState({
      status: 'canceled',
      startDate: '2026-05-15',
      endDate: '2026-07-15',
      branchTimeZone: 'UTC',
      now: utcInstant,
    }),
    { effectiveStatus: 'canceled', daysRemaining: 0 }
  );
});

test('plan authority, branch/currency eligibility, and overlapping membership detection enforce business invariants', () => {
  assert.equal(
    evaluatePlanReadAuthority({
      actorScope: { type: 'branches', branchIds: ['br-a'] },
      planBranchId: null,
    }),
    true
  );
  assert.equal(
    evaluatePlanReadAuthority({
      actorScope: { type: 'branches', branchIds: ['br-a'] },
      planBranchId: 'br-b',
    }),
    false
  );

  assert.equal(
    evaluatePlanMutationAuthority({
      actorScope: { type: 'branches', branchIds: ['br-a'] },
      planBranchId: null,
      planStatus: 'active',
    }).allowed,
    false
  );
  assert.equal(
    evaluatePlanMutationAuthority({
      actorScope: { type: 'tenant' },
      planBranchId: null,
      planStatus: 'archived',
    }).allowed,
    false
  );
  assert.equal(
    evaluatePlanMutationAuthority({
      actorScope: { type: 'branches', branchIds: ['br-a'] },
      planBranchId: 'br-a',
      planStatus: 'active',
    }).allowed,
    true
  );

  assert.equal(
    evaluatePlanEligibilityForBranch({
      planBranchId: 'br-a',
      planCurrency: 'AED',
      planStatus: 'active',
      targetBranchId: 'br-b',
      targetBranchCurrency: 'AED',
    }).eligible,
    false
  );
  assert.equal(
    evaluatePlanEligibilityForBranch({
      planBranchId: null,
      planCurrency: 'USD',
      planStatus: 'active',
      targetBranchId: 'br-a',
      targetBranchCurrency: 'AED',
    }).eligible,
    false
  );
  assert.equal(
    evaluatePlanEligibilityForBranch({
      planBranchId: null,
      planCurrency: 'AED',
      planStatus: 'archived',
      targetBranchId: 'br-a',
      targetBranchCurrency: 'AED',
    }).eligible,
    false
  );
  assert.equal(
    evaluatePlanEligibilityForBranch({
      planBranchId: null,
      planCurrency: 'AED',
      planStatus: 'active',
      targetBranchId: 'br-a',
      targetBranchCurrency: 'AED',
    }).eligible,
    true
  );

  const now = new Date('2026-06-15T12:00:00.000Z');
  assert.equal(
    hasOverlappingCurrentMembership({
      existingMemberships: [
        { status: 'canceled', endDate: '2026-09-01' },
        { status: 'active', endDate: '2026-06-14' },
      ],
      branchTimeZone: 'UTC',
      now,
    }),
    false
  );
  assert.equal(
    hasOverlappingCurrentMembership({
      existingMemberships: [{ status: 'active', endDate: '2026-06-15' }],
      branchTimeZone: 'UTC',
      now,
    }),
    true
  );
  assert.equal(
    hasOverlappingCurrentMembership({
      existingMemberships: [
        {
          status: 'active',
          startDate: '2025-01-01',
          endDate: '2025-02-01',
        },
      ],
      branchTimeZone: 'UTC',
      proposedStartDate: '2025-01-15',
      proposedEndDate: '2025-02-15',
      now,
    }),
    true
  );
  assert.equal(
    hasOverlappingCurrentMembership({
      existingMemberships: [
        {
          status: 'active',
          startDate: '2025-01-01',
          endDate: '2025-02-01',
        },
      ],
      branchTimeZone: 'UTC',
      proposedStartDate: '2025-02-02',
      proposedEndDate: '2025-03-02',
      now,
    }),
    false
  );
});

test('inclusive expiry boundaries, exact renewal transitions, remaining days preservation, and restart forfeiture calculation', () => {
  const exactExpiryInstant = new Date('2026-06-15T23:59:00.000Z');
  const nextDayInstant = new Date('2026-06-16T00:01:00.000Z');

  assert.deepEqual(
    resolveMembershipEffectiveState({
      status: 'active',
      startDate: '2026-05-15',
      endDate: '2026-06-15',
      branchTimeZone: 'UTC',
      now: exactExpiryInstant,
    }),
    { effectiveStatus: 'active', daysRemaining: 0 }
  );
  assert.deepEqual(
    resolveMembershipEffectiveState({
      status: 'active',
      startDate: '2026-05-15',
      endDate: '2026-06-15',
      branchTimeZone: 'UTC',
      now: nextDayInstant,
    }),
    { effectiveStatus: 'expired', daysRemaining: 0 }
  );

  const renewOnExactLastDay = computeRenewalPeriod({
    currentStartDate: '2026-05-15',
    currentEndDate: '2026-06-15',
    durationMonths: 1,
    branchTimeZone: 'UTC',
    mode: 'extend',
    now: exactExpiryInstant,
  });
  assert.equal(renewOnExactLastDay.periodStart, '2026-06-15');
  assert.equal(renewOnExactLastDay.periodEnd, '2026-07-15');

  const renewDayAfterExpiry = computeRenewalPeriod({
    currentStartDate: '2026-05-15',
    currentEndDate: '2026-06-15',
    durationMonths: 1,
    branchTimeZone: 'UTC',
    mode: 'extend',
    now: nextDayInstant,
  });
  assert.equal(renewDayAfterExpiry.periodStart, '2026-06-16');
  assert.equal(renewDayAfterExpiry.periodEnd, '2026-07-16');

  const earlyRenew = computeRenewalPeriod({
    currentStartDate: '2026-05-15',
    currentEndDate: '2026-06-25',
    durationMonths: 1,
    branchTimeZone: 'UTC',
    mode: 'extend',
    now: exactExpiryInstant,
  });
  assert.equal(earlyRenew.periodStart, '2026-06-25');
  assert.equal(earlyRenew.periodEnd, '2026-07-25');

  assert.equal(
    computeForfeitedDaysOnRestart({
      currentEndDate: '2026-06-25',
      branchTimeZone: 'UTC',
      now: exactExpiryInstant,
    }),
    10
  );
  assert.equal(
    computeForfeitedDaysOnRestart({
      currentEndDate: '2026-06-15',
      branchTimeZone: 'UTC',
      now: exactExpiryInstant,
    }),
    0
  );
  assert.equal(
    computeForfeitedDaysOnRestart({
      currentEndDate: '2026-06-14',
      branchTimeZone: 'UTC',
      now: exactExpiryInstant,
    }),
    0
  );

  assert.deepEqual(
    resolveMembershipEffectiveState({
      status: 'active',
      startDate: '2026-05-15',
      endDate: '2026-08-15',
      branchTimeZone: 'UTC',
      customerArchived: true,
      now: exactExpiryInstant,
    }),
    { effectiveStatus: 'archived', daysRemaining: 0 }
  );
  assert.deepEqual(
    resolveMembershipEffectiveState({
      status: 'canceled',
      startDate: '2026-05-15',
      endDate: '2026-08-15',
      branchTimeZone: 'UTC',
      customerArchived: true,
      now: exactExpiryInstant,
    }),
    { effectiveStatus: 'canceled', daysRemaining: 0 }
  );
});
