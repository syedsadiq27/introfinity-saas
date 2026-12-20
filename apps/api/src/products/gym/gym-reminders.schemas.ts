import { z } from 'zod';
import { isValidCalendarDateOnly } from '../../business/customers/customer-policy';
import { notificationDeliveryRecordSchema } from '../../business/notifications/notifications.schemas';
import { resourceIdSchema } from '../../common/api-schemas';
import { REMINDER_SUPPRESSION_REASONS } from './gym-reminder-policy';
import { EFFECTIVE_MEMBERSHIP_STATUSES } from './gym.types';

const dateOnlySchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Must be YYYY-MM-DD')
  .refine(isValidCalendarDateOnly, 'Must be a valid calendar date');

export const gymReminderQueueQuerySchema = z
  .object({
    branchId: resourceIdSchema.optional(),
    includeSuppressed: z
      .enum(['true', 'false'])
      .transform((val) => val === 'true')
      .optional(),
    asOfDate: dateOnlySchema.optional(),
  })
  .strict();

export const gymReminderQueueItemSchema = z.object({
  membershipId: z.string(),
  customerId: z.string(),
  customerFullName: z.string(),
  customerPhone: z.string(),
  branchId: z.string(),
  branchName: z.string(),
  branchTimeZone: z.string(),
  branchToday: dateOnlySchema,
  planId: z.string(),
  planName: z.string(),
  effectiveStatus: z.enum(EFFECTIVE_MEMBERSHIP_STATUSES),
  endDate: dateOnlySchema,
  renewalCount: z.number().int().min(0),
  offsetDays: z.number().int(),
  scheduledDate: dateOnlySchema,
  daysUntilDue: z.number().int(),
  timingPhrase: z.string(),
  dedupeKey: z.string(),
  alreadySent: z.boolean(),
  eligible: z.boolean(),
  suppressionReason: z.enum(REMINDER_SUPPRESSION_REASONS).nullable(),
});

export const gymReminderQueueResponseSchema = z.object({
  queue: z.object({
    generatedAt: z.string().datetime(),
    remindersEnabled: z.boolean(),
    automatedDispatchEnabled: z.boolean(),
    offsetsDays: z.array(z.number().int()),
    summary: z.object({
      dueCount: z.number().int().min(0),
      eligibleCount: z.number().int().min(0),
      alreadySentCount: z.number().int().min(0),
      suppressedCount: z.number().int().min(0),
      upcomingCount: z.number().int().min(0),
    }),
    dueItems: z.array(gymReminderQueueItemSchema),
    upcomingItems: z.array(gymReminderQueueItemSchema),
  }),
  subscriptionWarning: z.boolean(),
});

export const dispatchGymRemindersBodySchema = z
  .object({
    branchId: resourceIdSchema.optional(),
    asOfDate: dateOnlySchema.optional(),
    limit: z.number().int().min(1).max(100).optional(),
  })
  .strict();

export const dispatchGymRemindersResponseSchema = z.object({
  summary: z.object({
    processedCount: z.number().int().min(0),
    deliveredCount: z.number().int().min(0),
    retryingCount: z.number().int().min(0),
    failedCount: z.number().int().min(0),
    skippedDuplicateCount: z.number().int().min(0),
    suppressedCount: z.number().int().min(0),
  }),
  deliveries: z.array(notificationDeliveryRecordSchema),
  subscriptionWarning: z.boolean(),
});
