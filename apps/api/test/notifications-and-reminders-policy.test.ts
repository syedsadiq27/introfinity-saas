import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDefaultTenantNotificationSettings,
  buildWhatsAppShareUrl,
  computeNotificationDedupeHash,
  NOTIFICATION_TEMPLATE_CATALOG,
  renderNotificationTemplate,
} from '../src/business/notifications/notification-policy';
import { resolveExternalProviderTemplateMapping } from '../src/infrastructure/notifications/external-template-map';
import { aggregateGymMembershipAnalytics } from '../src/products/gym/gym-analytics-policy';
import {
  buildGymRenewalReminderDedupeKey,
  evaluateGymRenewalReminders,
  formatReminderTimingPhrase,
  type GymReminderMembershipInput,
} from '../src/products/gym/gym-reminder-policy';
import { DEFAULT_GYM_REMINDER_OFFSETS_DAYS } from '../src/products/gym/gym-policy';

test('renders all versioned notification templates with tenant branding and strict variables', () => {
  assert.equal(NOTIFICATION_TEMPLATE_CATALOG.length, 5);

  const reminder = renderNotificationTemplate({
    templateKey: 'membership_renewal_reminder',
    variables: {
      customerName: 'Aarav Synthetic',
      tenantName: 'Alpha Athletics',
      branchName: 'Downtown Branch',
      planName: 'Monthly Strength',
      endDate: '2026-12-27',
      timingPhrase: formatReminderTimingPhrase(-7),
      supportPhone: '+971500001111',
      ignoredExtra: 'SHOULD_NOT_APPEAR',
    },
  });

  assert.equal(reminder.templateVersion, 1);
  assert.match(reminder.renderedBody, /Aarav Synthetic/);
  assert.match(reminder.renderedBody, /Alpha Athletics \(Downtown Branch\)/);
  assert.match(reminder.renderedBody, /expires in 7 days/);
  assert.doesNotMatch(reminder.renderedBody, /SHOULD_NOT_APPEAR/);
  assert.equal('ignoredExtra' in reminder.sanitizedVariables, false);

  const receipt = renderNotificationTemplate({
    templateKey: 'payment_receipt',
    variables: {
      customerName: 'Aarav Synthetic',
      tenantName: 'Alpha Athletics',
      branchName: 'Downtown Branch',
      amountPaid: 'AED 150.00',
      paymentDate: '2026-12-20',
      paymentMethod: 'UPI',
      documentUrl: 'https://api.example/v1/shared-documents/temp-token',
      expiresAtLabel: '60 min',
    },
  });
  assert.match(receipt.renderedBody, /AED 150\.00/);
  assert.match(receipt.renderedBody, /temporary link, expires 60 min/);

  assert.throws(() =>
    renderNotificationTemplate({
      templateKey: 'invoice_summary',
      variables: { customerName: 'Missing Required Fields' },
    })
  );

  const waUrl = buildWhatsAppShareUrl('+971 50 123 4567', 'Hello World');
  assert.equal(waUrl, 'https://wa.me/971501234567?text=Hello%20World');

  const externalMapping = resolveExternalProviderTemplateMapping(
    'membership_renewal_reminder',
    1
  );
  assert.ok(externalMapping);
  assert.equal(externalMapping.approvalStatus, 'disabled_pending_approval');

  const defaults = buildDefaultTenantNotificationSettings('ten-1');
  assert.equal(defaults.externalProviderStatus, 'disabled_pending_approval');
  assert.equal(defaults.whatsappManualEnabled, true);
  assert.equal(defaults.whatsappAutomatedEnabled, false);
  assert.equal(defaults.receiptShareLinkTtlMinutes, 60);
});

test('evaluates gym renewal reminders across branch timezones, suppression rules, and cycle deduplication', () => {
  assert.deepEqual([...DEFAULT_GYM_REMINDER_OFFSETS_DAYS], [-7, -3, 0, 3]);

  const baseMember: GymReminderMembershipInput = {
    membershipId: 'mem-eligible',
    customerId: 'cust-eligible',
    customerFullName: 'Eligible Synthetic',
    customerPhone: '+919800001001',
    customerStatus: 'active',
    whatsappOptIn: true,
    branchId: 'br-ist',
    branchName: 'Chennai Branch',
    branchTimeZone: 'Asia/Kolkata',
    planId: 'plan-1',
    planName: 'Monthly Plan',
    status: 'active',
    startDate: '2026-11-21',
    endDate: '2026-12-21',
    renewalCount: 0,
  };

  const memberships: GymReminderMembershipInput[] = [
    baseMember,
    {
      ...baseMember,
      membershipId: 'mem-la',
      customerId: 'cust-la',
      customerFullName: 'Pacific Synthetic',
      branchId: 'br-la',
      branchName: 'LA Branch',
      branchTimeZone: 'America/Los_Angeles',
      endDate: '2026-12-21',
    },
    {
      ...baseMember,
      membershipId: 'mem-opted-out',
      customerId: 'cust-opted-out',
      customerFullName: 'Opted Out Synthetic',
      whatsappOptIn: false,
    },
    {
      ...baseMember,
      membershipId: 'mem-archived',
      customerId: 'cust-archived',
      customerFullName: 'Archived Synthetic',
      customerStatus: 'archived',
    },
    {
      ...baseMember,
      membershipId: 'mem-canceled',
      customerId: 'cust-canceled',
      customerFullName: 'Canceled Synthetic',
      status: 'canceled',
    },
    {
      ...baseMember,
      membershipId: 'mem-old-renewed',
      customerId: 'cust-renewed',
      customerFullName: 'Renewed Synthetic',
      endDate: '2026-12-21',
    },
    {
      ...baseMember,
      membershipId: 'mem-new-cycle',
      customerId: 'cust-renewed',
      customerFullName: 'Renewed Synthetic',
      startDate: '2026-12-22',
      endDate: '2027-01-21',
      renewalCount: 1,
    },
    {
      ...baseMember,
      membershipId: 'mem-already-sent',
      customerId: 'cust-sent',
      customerFullName: 'Already Sent Synthetic',
      endDate: '2026-12-21',
    },
  ];

  const sentKey = buildGymRenewalReminderDedupeKey({
    membershipId: 'mem-already-sent',
    endDate: '2026-12-21',
    renewalCount: 0,
    offsetDays: 0,
  });

  const nowAtUtcBoundary = new Date('2026-12-20T22:30:00.000Z');
  const queue = evaluateGymRenewalReminders({
    memberships,
    offsetsDays: [-7, -3, 0, 3],
    remindersEnabled: true,
    automatedDispatchEnabled: false,
    sentDedupeKeys: new Set([sentKey]),
    includeSuppressed: true,
    now: nowAtUtcBoundary,
    generatedAt: nowAtUtcBoundary.toISOString(),
  });

  const eligibleItem = queue.dueItems.find(
    (i) => i.membershipId === 'mem-eligible'
  );
  assert.ok(eligibleItem);
  assert.equal(eligibleItem.branchToday, '2026-12-21');
  assert.equal(eligibleItem.offsetDays, 0);
  assert.equal(eligibleItem.eligible, true);
  assert.equal(eligibleItem.suppressionReason, null);

  const laDue = queue.dueItems.find((i) => i.membershipId === 'mem-la');
  assert.equal(laDue, undefined);
  const laUpcoming = queue.upcomingItems.find(
    (i) => i.membershipId === 'mem-la' && i.offsetDays === 0
  );
  assert.ok(laUpcoming);
  assert.equal(laUpcoming.branchToday, '2026-12-20');
  assert.equal(laUpcoming.daysUntilDue, 1);

  assert.equal(
    queue.dueItems.find((i) => i.membershipId === 'mem-opted-out')
      ?.suppressionReason,
    'customer_opted_out'
  );
  assert.equal(
    queue.dueItems.find((i) => i.membershipId === 'mem-archived')
      ?.suppressionReason,
    'customer_archived'
  );
  assert.equal(
    queue.dueItems.find((i) => i.membershipId === 'mem-canceled')
      ?.suppressionReason,
    'membership_canceled'
  );
  assert.equal(
    queue.dueItems.find((i) => i.membershipId === 'mem-old-renewed')
      ?.suppressionReason,
    'already_renewed'
  );
  const alreadySentItem = queue.dueItems.find(
    (i) => i.membershipId === 'mem-already-sent'
  );
  assert.ok(alreadySentItem);
  assert.equal(alreadySentItem.alreadySent, true);
  assert.equal(alreadySentItem.eligible, false);

  const nextCycleKey = buildGymRenewalReminderDedupeKey({
    membershipId: 'mem-already-sent',
    endDate: '2027-01-21',
    renewalCount: 1,
    offsetDays: 0,
  });
  assert.notEqual(
    computeNotificationDedupeHash('ten-1', sentKey),
    computeNotificationDedupeHash('ten-1', nextCycleKey)
  );
});

test('distinguishes imported membership starts from verified operational enrollments in analytics', () => {
  const analytics = aggregateGymMembershipAnalytics({
    window: {
      period: 'monthly',
      timeZone: 'Asia/Kolkata',
      from: '2026-12-01',
      to: '2026-12-31',
      previousFrom: '2026-11-01',
      previousTo: '2026-11-30',
      days: 31,
      bucketGranularity: 'day',
    },
    branchId: null,
    branches: [
      {
        branchId: 'br-1',
        name: 'Branch One',
        code: 'BR1',
        currency: 'INR',
        timezone: 'Asia/Kolkata',
      },
    ],
    memberships: [],
    historyEvents: [
      {
        eventId: 'ev-op-1',
        membershipId: 'm-1',
        branchId: 'br-1',
        planId: 'p-1',
        kind: 'enrolled',
        origin: 'operational',
        effectiveDate: '2026-12-05',
        missingDateInLegacy: false,
      },
      {
        eventId: 'ev-imp-1',
        membershipId: 'm-2',
        branchId: 'br-1',
        planId: 'p-1',
        kind: 'enrolled',
        origin: 'historical_imported',
        effectiveDate: '2026-12-06',
        missingDateInLegacy: false,
      },
      {
        eventId: 'ev-imp-missing',
        membershipId: 'm-3',
        branchId: 'br-1',
        planId: 'p-1',
        kind: 'enrolled',
        origin: 'historical_imported',
        effectiveDate: null,
        missingDateInLegacy: true,
      },
    ],
    generatedAt: '2026-12-20T00:00:00.000Z',
  });

  assert.equal(analytics.activity.newEnrollments, 1);
  assert.equal(analytics.activity.importedMembershipStarts, 1);
  assert.equal(analytics.activity.historicalRenewals, 0);
  assert.equal(analytics.dataQuality.excludedMissingStartDateCount, 1);
  assert.match(analytics.dataQuality.note, /Imported membership starts \(1\)/);
});
