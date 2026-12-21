import { z } from 'zod';
import {
  INQUIRY_COMMUNICATION_CHANNELS,
  TENANT_INQUIRY_SOURCES,
  TENANT_INQUIRY_STATUSES,
} from './inquiry.types';

const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;

export const tenantInquirySourceSchema = z.enum(TENANT_INQUIRY_SOURCES);
export const tenantInquiryStatusSchema = z.enum(TENANT_INQUIRY_STATUSES);
export const inquiryCommunicationChannelSchema = z.enum(
  INQUIRY_COMMUNICATION_CHANNELS
);

export const inquiryCommunicationEntrySchema = z
  .object({
    entryId: z.string().min(1),
    channel: inquiryCommunicationChannelSchema,
    summary: z.string().min(1),
    actorUid: z.string().min(1),
    actorLabel: z.string().nullable(),
    createdAt: z.string().datetime(),
  })
  .strict();

export const tenantInquiryRecordSchema = z
  .object({
    inquiryId: z.string().min(1),
    tenantId: z.string().min(1),
    branchId: z.string().nullable(),
    branchName: z.string().nullable(),
    source: tenantInquirySourceSchema,
    status: tenantInquiryStatusSchema,
    fullName: z.string().min(1),
    phone: z.string().min(1),
    email: z.string().nullable(),
    interestedService: z.string().nullable(),
    message: z.string().nullable(),
    followUpDate: z.string().nullable(),
    assignedStaffUid: z.string().nullable(),
    assignedStaffLabel: z.string().nullable(),
    notes: z.string().nullable(),
    communications: z.array(inquiryCommunicationEntrySchema),
    convertedCustomerId: z.string().nullable(),
    convertedAt: z.string().datetime().nullable(),
    convertedByUid: z.string().nullable(),
    createdByUid: z.string().nullable(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

export const submitPublicTenantInquiryBodySchema = z
  .object({
    branchId: z.string().trim().min(1).max(128).nullable().optional(),
    fullName: z.string().trim().min(2).max(120),
    phone: z.string().trim().min(7).max(32),
    email: z
      .string()
      .trim()
      .email()
      .max(254)
      .or(z.literal(''))
      .nullable()
      .optional(),
    interestedService: z.string().trim().max(160).nullable().optional(),
    message: z.string().trim().max(1500).nullable().optional(),
    websiteTrap: z.string().max(120).optional(),
    submittedAfterMs: z.number().int().min(0).max(86_400_000).optional(),
  })
  .strict();

export const submitPublicTenantInquiryResponseSchema = z
  .object({
    inquiryId: z.string().min(1),
    status: tenantInquiryStatusSchema,
    receivedAt: z.string().datetime(),
  })
  .strict();

export const createPortalInquiryBodySchema = z
  .object({
    source: z.enum(['walk_in', 'phone', 'whatsapp', 'instagram', 'referral']),
    branchId: z.string().trim().min(1).max(128).nullable().optional(),
    fullName: z.string().trim().min(2).max(120),
    phone: z.string().trim().min(7).max(32),
    email: z
      .string()
      .trim()
      .email()
      .max(254)
      .or(z.literal(''))
      .nullable()
      .optional(),
    interestedService: z.string().trim().max(160).nullable().optional(),
    message: z.string().trim().max(1500).nullable().optional(),
    followUpDate: z
      .string()
      .regex(isoDateRegex, 'Must be YYYY-MM-DD')
      .nullable()
      .optional(),
    assignedStaffUid: z.string().trim().min(1).max(128).nullable().optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
  })
  .strict();

export const updatePortalInquiryBodySchema = z
  .object({
    status: z.enum(['new', 'contacted', 'follow_up', 'closed']).optional(),
    branchId: z.string().trim().min(1).max(128).nullable().optional(),
    interestedService: z.string().trim().max(160).nullable().optional(),
    followUpDate: z
      .string()
      .regex(isoDateRegex, 'Must be YYYY-MM-DD')
      .nullable()
      .optional(),
    assignedStaffUid: z.string().trim().min(1).max(128).nullable().optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
  })
  .strict();

export const addInquiryCommunicationBodySchema = z
  .object({
    channel: inquiryCommunicationChannelSchema,
    summary: z.string().trim().min(2).max(1500),
    nextFollowUpDate: z
      .string()
      .regex(isoDateRegex, 'Must be YYYY-MM-DD')
      .nullable()
      .optional(),
    nextStatus: z.enum(['contacted', 'follow_up', 'closed']).optional(),
  })
  .strict();

export const convertInquiryBodySchema = z
  .object({
    branchId: z.string().trim().min(1).max(128),
    fullName: z.string().trim().min(2).max(120).optional(),
    phone: z.string().trim().min(7).max(32).optional(),
    email: z
      .string()
      .trim()
      .email()
      .max(254)
      .or(z.literal(''))
      .nullable()
      .optional(),
  })
  .strict();

export const listTenantInquiriesQuerySchema = z
  .object({
    branchId: z.string().trim().min(1).max(128).optional(),
    status: tenantInquiryStatusSchema.optional(),
    source: tenantInquirySourceSchema.optional(),
    assignedStaffUid: z.string().trim().min(1).max(128).optional(),
    dueOnly: z.enum(['true', 'false']).optional(),
    q: z.string().trim().max(120).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
  })
  .strict();

export const listTenantInquiriesResponseSchema = z
  .object({
    items: z.array(tenantInquiryRecordSchema),
    summary: z
      .object({
        total: z.number().int().nonnegative(),
        newCount: z.number().int().nonnegative(),
        followUpDueCount: z.number().int().nonnegative(),
        convertedCount: z.number().int().nonnegative(),
      })
      .strict(),
  })
  .strict();

export const getTenantInquiryResponseSchema = z
  .object({
    inquiry: tenantInquiryRecordSchema,
  })
  .strict();

export const convertInquiryResponseSchema = z
  .object({
    inquiry: tenantInquiryRecordSchema,
    customerId: z.string().min(1),
    branchId: z.string().min(1),
  })
  .strict();
