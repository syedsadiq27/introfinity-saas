import { z } from 'zod';
import {
  cursorPaginationQueryShape,
  pageMetadataSchema,
  resourceIdSchema,
} from '../../common/api-schemas';
import {
  CATALOG_ITEM_APPLICATIONS,
  CATALOG_ITEM_STATUSES,
  CATALOG_ITEM_TYPES,
} from './catalog.types';

export const catalogItemTypeSchema = z.enum(CATALOG_ITEM_TYPES);
export const catalogItemApplicationSchema = z.enum(CATALOG_ITEM_APPLICATIONS);
export const catalogItemStatusSchema = z.enum(CATALOG_ITEM_STATUSES);

export const catalogItemRecordSchema = z.object({
  itemId: resourceIdSchema,
  tenantId: resourceIdSchema,
  branchId: resourceIdSchema,
  name: z.string(),
  description: z.string().nullable(),
  itemType: catalogItemTypeSchema,
  priceMinor: z.number().int().nonnegative(),
  currency: z.string(),
  taxRateBps: z.number().int().min(0).max(10_000).nullable(),
  taxName: z.string().nullable(),
  application: catalogItemApplicationSchema,
  mandatory: z.boolean(),
  status: catalogItemStatusSchema,
  createdByUid: z.string(),
  updatedByUid: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const createCatalogItemBodySchema = z
  .object({
    branchId: resourceIdSchema,
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().min(1).max(500).nullable().optional(),
    itemType: catalogItemTypeSchema,
    priceMinor: z.number().int().min(0).max(1_000_000_000),
    taxRateBps: z.number().int().min(0).max(10_000).nullable().optional(),
    taxName: z.string().trim().min(1).max(40).nullable().optional(),
    application: catalogItemApplicationSchema.default('manual'),
    mandatory: z.boolean().default(false),
    status: catalogItemStatusSchema.default('active'),
  })
  .strict();

export const updateCatalogItemBodySchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().min(1).max(500).nullable().optional(),
    itemType: catalogItemTypeSchema.optional(),
    priceMinor: z.number().int().min(0).max(1_000_000_000).optional(),
    taxRateBps: z.number().int().min(0).max(10_000).nullable().optional(),
    taxName: z.string().trim().min(1).max(40).nullable().optional(),
    application: catalogItemApplicationSchema.optional(),
    mandatory: z.boolean().optional(),
    status: catalogItemStatusSchema.optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field must be provided for update',
  });

export const listCatalogItemsQuerySchema = z.object({
  branchId: resourceIdSchema.optional(),
  itemType: catalogItemTypeSchema.optional(),
  application: catalogItemApplicationSchema.optional(),
  status: catalogItemStatusSchema.optional(),
  q: z.string().trim().min(1).max(120).optional(),
  ...cursorPaginationQueryShape,
});

export const listCatalogItemsResponseSchema = z.object({
  data: z.array(catalogItemRecordSchema),
  page: pageMetadataSchema,
  subscriptionWarning: z.boolean(),
});

export const catalogItemResponseSchema = z.object({
  item: catalogItemRecordSchema,
  subscriptionWarning: z.boolean(),
});
