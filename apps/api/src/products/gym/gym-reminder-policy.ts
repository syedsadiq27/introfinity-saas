import { todayInTimeZone } from '../../business/branches/branch-policy';
import { isValidCalendarDateOnly } from '../../business/customers/customer-policy';
import {
  DEFAULT_GYM_REMINDER_OFFSETS_DAYS,
  normalizeReminderOffsetsDays,
} from './gym-policy';
import { resolveMembershipEffectiveState } from './gym-membership-policy';
import type {
  EffectiveMembershipStatus,
  StoredMembershipStatus,
} from './gym.types';

export const REMINDER_SUPPRESSION_REASONS = [
  'membership_canceled',
  'customer_archived',
  'membership_scheduled',
  'already_renewed',
  'customer_opted_out',
  'missing_phone',
] as const;

export type ReminderSuppressionReason =
  (typeof REMINDER_SUPPRESSION_REASONS)[number];

export type GymReminderMembershipInput = {
  membershipId: string;
  customerId: string;
  customerFullName: string;
  customerPhone: string;
  customerStatus: 'active' | 'archived';
  whatsappOptIn: boolean;
  branchId: string;
  branchName: string;
  branchTimeZone: string;
  planId: string;
  planName: string;
  status: StoredMembershipStatus;
  startDate: string;
  endDate: string;
  renewalCount: number;
};

export type GymReminderQueueItem = {
  membershipId: string;
  customerId: string;
  customerFullName: string;
  customerPhone: string;
  branchId: string;
  branchName: string;
  branchTimeZone: string;
  branchToday: string;
  planId: string;
  planName: string;
  effectiveStatus: EffectiveMembershipStatus;
  endDate: string;
  renewalCount: number;
  offsetDays: number;
  scheduledDate: string;
  daysUntilDue: number;
  timingPhrase: string;
  dedupeKey: string;
  alreadySent: boolean;
  eligible: boolean;
  suppressionReason: ReminderSuppressionReason | null;
};

export type GymRenewalReminderQueueResponse = {
  generatedAt: string;
  remindersEnabled: boolean;
  automatedDispatchEnabled: boolean;
  offsetsDays: number[];
  summary: {
    dueCount: number;
    eligibleCount: number;
    alreadySentCount: number;
    suppressedCount: number;
    upcomingCount: number;
  };
  dueItems: GymReminderQueueItem[];
  upcomingItems: GymReminderQueueItem[];
};

const DAY_MS = 86_400_000;

function parseCalendarDayUtcMs(dateOnly: string): number {
  const [y, m, d] = dateOnly.split('-').map(Number);
  return Date.UTC(y!, m! - 1, d!);
}

function addCalendarDays(dateOnly: string, deltaDays: number): string {
  const ms = parseCalendarDayUtcMs(dateOnly) + deltaDays * DAY_MS;
  const date = new Date(ms);
  const y = String(date.getUTCFullYear()).padStart(4, '0');
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function diffCalendarDays(
  fromDateOnly: string,
  toDateOnly: string
): number {
  return Math.round(
    (parseCalendarDayUtcMs(toDateOnly) - parseCalendarDayUtcMs(fromDateOnly)) /
      DAY_MS
  );
}

export function formatReminderTimingPhrase(offsetDays: number): string {
  if (offsetDays === 0) {
    return 'expires today';
  }
  if (offsetDays < 0) {
    const abs = Math.abs(offsetDays);
    return abs === 1 ? 'expires tomorrow' : `expires in ${abs} days`;
  }
  return offsetDays === 1
    ? 'expired yesterday'
    : `expired ${offsetDays} days ago`;
}

export function buildGymRenewalReminderDedupeKey(params: {
  membershipId: string;
  endDate: string;
  renewalCount: number;
  offsetDays: number;
}): string {
  return `gym_renewal:${params.membershipId}:${params.endDate}:${params.renewalCount}:offset:${params.offsetDays}`;
}

export function evaluateGymRenewalReminders(params: {
  memberships: GymReminderMembershipInput[];
  offsetsDays: number[];
  remindersEnabled: boolean;
  automatedDispatchEnabled: boolean;
  sentDedupeKeys: ReadonlySet<string>;
  includeSuppressed: boolean;
  asOfDate?: string;
  now?: Date;
  upcomingLookaheadDays?: number;
  generatedAt: string;
}): GymRenewalReminderQueueResponse {
  const now = params.now ?? new Date();
  const normalizedOffsets = normalizeReminderOffsetsDays(params.offsetsDays);
  const offsetsDays =
    normalizedOffsets.length > 0
      ? normalizedOffsets
      : [...DEFAULT_GYM_REMINDER_OFFSETS_DAYS];
  const lookaheadDays = params.upcomingLookaheadDays ?? 7;

  const latestEndByCustomerBranch = new Map<string, string>();
  for (const m of params.memberships) {
    if (
      m.status === 'canceled' ||
      m.customerStatus === 'archived' ||
      !isValidCalendarDateOnly(m.endDate)
    ) {
      continue;
    }
    const key = `${m.customerId}::${m.branchId}`;
    const prev = latestEndByCustomerBranch.get(key);
    if (!prev || m.endDate > prev) {
      latestEndByCustomerBranch.set(key, m.endDate);
    }
  }

  const dueItems: GymReminderQueueItem[] = [];
  const upcomingItems: GymReminderQueueItem[] = [];
  let dueCount = 0;
  let eligibleCount = 0;
  let alreadySentCount = 0;
  let suppressedCount = 0;

  for (const m of params.memberships) {
    if (!isValidCalendarDateOnly(m.endDate)) {
      continue;
    }

    const branchToday =
      params.asOfDate && isValidCalendarDateOnly(params.asOfDate)
        ? params.asOfDate
        : todayInTimeZone(m.branchTimeZone, now);
    const refNow =
      params.asOfDate && isValidCalendarDateOnly(params.asOfDate)
        ? new Date(`${params.asOfDate}T12:00:00.000Z`)
        : now;

    const effective = resolveMembershipEffectiveState({
      status: m.status,
      startDate: isValidCalendarDateOnly(m.startDate) ? m.startDate : m.endDate,
      endDate: m.endDate,
      branchTimeZone: params.asOfDate ? 'UTC' : m.branchTimeZone,
      customerArchived: m.customerStatus === 'archived',
      now: refNow,
    });

    const latestEnd = latestEndByCustomerBranch.get(
      `${m.customerId}::${m.branchId}`
    );

    let suppressionReason: ReminderSuppressionReason | null = null;
    if (m.status === 'canceled') {
      suppressionReason = 'membership_canceled';
    } else if (m.customerStatus === 'archived') {
      suppressionReason = 'customer_archived';
    } else if (effective.effectiveStatus === 'scheduled') {
      suppressionReason = 'membership_scheduled';
    } else if (latestEnd && latestEnd > m.endDate) {
      suppressionReason = 'already_renewed';
    } else if (!m.whatsappOptIn) {
      suppressionReason = 'customer_opted_out';
    } else if (m.customerPhone.replace(/\D/g, '').length < 7) {
      suppressionReason = 'missing_phone';
    }

    for (const offsetDays of offsetsDays) {
      const scheduledDate = addCalendarDays(m.endDate, offsetDays);
      const daysUntilDue = diffCalendarDays(branchToday, scheduledDate);
      if (daysUntilDue < 0 || daysUntilDue > lookaheadDays) {
        continue;
      }

      const dedupeKey = buildGymRenewalReminderDedupeKey({
        membershipId: m.membershipId,
        endDate: m.endDate,
        renewalCount: m.renewalCount,
        offsetDays,
      });
      const alreadySent = params.sentDedupeKeys.has(dedupeKey);
      const eligible =
        params.remindersEnabled && suppressionReason === null && !alreadySent;

      const item: GymReminderQueueItem = {
        membershipId: m.membershipId,
        customerId: m.customerId,
        customerFullName: m.customerFullName,
        customerPhone: m.customerPhone,
        branchId: m.branchId,
        branchName: m.branchName,
        branchTimeZone: m.branchTimeZone,
        branchToday,
        planId: m.planId,
        planName: m.planName,
        effectiveStatus: effective.effectiveStatus,
        endDate: m.endDate,
        renewalCount: m.renewalCount,
        offsetDays,
        scheduledDate,
        daysUntilDue,
        timingPhrase: formatReminderTimingPhrase(offsetDays),
        dedupeKey,
        alreadySent,
        eligible,
        suppressionReason,
      };

      if (daysUntilDue === 0) {
        dueCount += 1;
        if (suppressionReason !== null) {
          suppressedCount += 1;
        } else if (alreadySent) {
          alreadySentCount += 1;
        } else if (eligible) {
          eligibleCount += 1;
        }
        if (suppressionReason === null || params.includeSuppressed) {
          dueItems.push(item);
        }
      } else if (suppressionReason === null && !alreadySent) {
        upcomingItems.push(item);
      }
    }
  }

  dueItems.sort((a, b) => {
    if (a.eligible !== b.eligible) {
      return a.eligible ? -1 : 1;
    }
    if (a.offsetDays !== b.offsetDays) {
      return a.offsetDays - b.offsetDays;
    }
    return a.customerFullName.localeCompare(b.customerFullName);
  });

  upcomingItems.sort((a, b) => {
    if (a.scheduledDate !== b.scheduledDate) {
      return a.scheduledDate.localeCompare(b.scheduledDate);
    }
    return a.customerFullName.localeCompare(b.customerFullName);
  });

  return {
    generatedAt: params.generatedAt,
    remindersEnabled: params.remindersEnabled,
    automatedDispatchEnabled: params.automatedDispatchEnabled,
    offsetsDays,
    summary: {
      dueCount,
      eligibleCount,
      alreadySentCount,
      suppressedCount,
      upcomingCount: upcomingItems.length,
    },
    dueItems,
    upcomingItems,
  };
}
