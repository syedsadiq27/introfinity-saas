import { z } from 'zod';
import {
  PLATFORM_INQUIRY_KINDS,
  PLATFORM_INQUIRY_STATUSES,
} from './platform-inquiry.types';

export const platformInquiryKindSchema = z.enum(PLATFORM_INQUIRY_KINDS);
export const platformInquiryStatusSchema = z.enum(PLATFORM_INQUIRY_STATUSES);

export const submitPublicPlatformInquiryBodySchema = z
  .object({
    kind: platformInquiryKindSchema.default('demo_request'),
    fullName: z.string().trim().min(2).max(120),
    businessName: z.string().trim().min(2).max(160),
    email: z.string().trim().email().max(254),
    phone: z.string().trim().min(6).max(32).nullable().optional(),
    branchCount: z.number().int().min(1).max(500).nullable().optional(),
    message: z.string().trim().min(10).max(2000),
    websiteTrap: z.string().max(120).optional(),
    submittedAfterMs: z.number().int().min(0).max(86_400_000).optional(),
  })
  .strict();

export const submitPublicPlatformInquiryResponseSchema = z
  .object({
    inquiryId: z.string().min(1),
    status: platformInquiryStatusSchema,
    receivedAt: z.string().datetime(),
  })
  .strict();

export const platformInquiryRecordSchema = z
  .object({
    inquiryId: z.string().min(1),
    kind: platformInquiryKindSchema,
    status: platformInquiryStatusSchema,
    fullName: z.string().min(1),
    businessName: z.string().min(1),
    email: z.string().email(),
    phone: z.string().nullable(),
    branchCount: z.number().int().nullable(),
    message: z.string(),
    operatorNotes: z.string().nullable(),
    updatedByUid: z.string().nullable(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
  })
  .strict();

export const listPlatformInquiriesQuerySchema = z
  .object({
    status: platformInquiryStatusSchema.optional(),
    kind: platformInquiryKindSchema.optional(),
    search: z.string().trim().max(120).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
  })
  .strict();

export const listPlatformInquiriesResponseSchema = z
  .object({
    items: z.array(platformInquiryRecordSchema),
    summary: z
      .object({
        total: z.number().int().nonnegative(),
        newCount: z.number().int().nonnegative(),
        contactedCount: z.number().int().nonnegative(),
        qualifiedCount: z.number().int().nonnegative(),
      })
      .strict(),
  })
  .strict();

export const getPlatformInquiryResponseSchema = z
  .object({
    inquiry: platformInquiryRecordSchema,
  })
  .strict();

export const updatePlatformInquiryBodySchema = z
  .object({
    status: platformInquiryStatusSchema.optional(),
    operatorNotes: z.string().trim().max(2000).nullable().optional(),
  })
  .strict()
  .refine(
    (data) => data.status !== undefined || data.operatorNotes !== undefined,
    { message: 'At least one field (status or operatorNotes) is required' }
  );
