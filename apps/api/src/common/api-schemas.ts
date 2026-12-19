import { z } from 'zod';

export const resourceIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9._-]+$/);

export const idempotencyKeySchema = z
  .string()
  .trim()
  .min(1, 'Idempotency-Key header is required')
  .max(128);

export const cursorPaginationQueryShape = {
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().trim().min(1).optional(),
};

export const pageMetadataSchema = z.object({
  nextCursor: z.string().nullable(),
  limit: z.number().int().min(1).max(100),
});

export const apiErrorEnvelopeSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    requestId: z.string(),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
});
