import { z } from 'zod';
import {
  isValidCustomDomainInput,
  normalizeSafeHttpUrl,
} from './website-policy';
import { WEBSITE_GALLERY_SLOTS, WEBSITE_MEDIA_SLOTS } from './website.types';

const hexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/);

const safeHttpUrlSchema = z
  .string()
  .trim()
  .max(500)
  .refine((val) => !val || normalizeSafeHttpUrl(val) !== null, {
    message: 'Must be a valid http:// or https:// URL',
  });

export const websiteMediaSlotSchema = z.enum(WEBSITE_MEDIA_SLOTS);
export const websiteGallerySlotSchema = z.enum(WEBSITE_GALLERY_SLOTS);

export const websiteHighlightSchema = z
  .object({
    title: z.string().trim().min(2).max(80),
    description: z.string().trim().min(2).max(240),
  })
  .strict();

export const websiteBranchOverrideSchema = z
  .object({
    visible: z.boolean(),
    publicDescription: z.string().trim().max(400).nullable().optional(),
    businessHours: z.string().trim().max(200).nullable().optional(),
    publicPhone: z.string().trim().max(32).nullable().optional(),
    publicAddress: z.string().trim().max(240).nullable().optional(),
    mapUrl: safeHttpUrlSchema.nullable().optional(),
  })
  .strict();

export const customDomainVerificationSchema = z
  .object({
    status: z.enum(['unconfigured', 'pending', 'verified']),
    txtHost: z.string().nullable(),
    txtValue: z.string().nullable(),
    verifiedAt: z.string().datetime().nullable(),
    lastCheckedAt: z.string().datetime().nullable(),
    lastError: z.string().nullable(),
  })
  .strict();

export const tenantWebsiteConfigSchema = z
  .object({
    tenantId: z.string().min(1),
    published: z.boolean(),
    hasUnpublishedChanges: z.boolean(),
    publishedAt: z.string().datetime().nullable(),
    unpublishedAt: z.string().datetime().nullable(),
    customDomain: z.string().nullable(),
    customDomainVerification: customDomainVerificationSchema,
    branding: z
      .object({
        displayName: z.string().min(1),
        tagline: z.string().nullable(),
        description: z.string().nullable(),
        primaryColor: hexColorSchema,
        accentColor: hexColorSchema,
        mediaSlots: z.record(z.string(), z.string()),
        mediaSlotVersions: z.record(z.string(), z.string()),
        galleryOrder: z.array(websiteGallerySlotSchema),
      })
      .strict(),
    contact: z
      .object({
        showEmail: z.boolean(),
        email: z.string().nullable(),
        showPhone: z.boolean(),
        phone: z.string().nullable(),
        showWhatsapp: z.boolean(),
        whatsappNumber: z.string().nullable(),
        showAddress: z.boolean(),
        address: z.string().nullable(),
        inquiryCtaLabel: z.string().min(1),
      })
      .strict(),
    visibility: z
      .object({
        showBranches: z.boolean(),
        showBranchPhone: z.boolean(),
        showBranchHours: z.boolean(),
        showPricing: z.boolean(),
        showInquiryForm: z.boolean(),
      })
      .strict(),
    seo: z
      .object({
        metaTitle: z.string().nullable(),
        metaDescription: z.string().nullable(),
      })
      .strict(),
    highlights: z.array(websiteHighlightSchema),
    branchOverrides: z.record(
      z.string(),
      z
        .object({
          visible: z.boolean(),
          publicDescription: z.string().nullable(),
          businessHours: z.string().nullable(),
          publicPhone: z.string().nullable(),
          publicAddress: z.string().nullable(),
          mapUrl: z.string().nullable(),
        })
        .strict()
    ),
    productSections: z.record(z.string(), z.record(z.string(), z.unknown())),
    updatedByUid: z.string().nullable(),
    updatedAt: z.string().datetime().nullable(),
  })
  .strict();

export const updateTenantWebsiteBodySchema = z
  .object({
    customDomain: z
      .string()
      .trim()
      .max(253)
      .nullable()
      .optional()
      .refine((v) => isValidCustomDomainInput(v), {
        message: 'Must be a valid hostname (e.g. gym.example.com)',
      }),
    branding: z
      .object({
        displayName: z.string().trim().min(2).max(120),
        tagline: z.string().trim().max(180).nullable().optional(),
        description: z.string().trim().max(2500).nullable().optional(),
        primaryColor: hexColorSchema,
        accentColor: hexColorSchema,
        galleryOrder: z.array(websiteGallerySlotSchema).max(3).optional(),
      })
      .strict(),
    contact: z
      .object({
        showEmail: z.boolean(),
        email: z
          .string()
          .trim()
          .email()
          .max(254)
          .or(z.literal(''))
          .nullable()
          .optional(),
        showPhone: z.boolean(),
        phone: z.string().trim().max(32).nullable().optional(),
        showWhatsapp: z.boolean(),
        whatsappNumber: z.string().trim().max(32).nullable().optional(),
        showAddress: z.boolean(),
        address: z.string().trim().max(300).nullable().optional(),
        inquiryCtaLabel: z.string().trim().min(2).max(60),
      })
      .strict(),
    visibility: z
      .object({
        showBranches: z.boolean(),
        showBranchPhone: z.boolean(),
        showBranchHours: z.boolean(),
        showPricing: z.boolean(),
        showInquiryForm: z.boolean(),
      })
      .strict(),
    seo: z
      .object({
        metaTitle: z.string().trim().max(120).nullable().optional(),
        metaDescription: z.string().trim().max(260).nullable().optional(),
      })
      .strict(),
    highlights: z.array(websiteHighlightSchema).max(6).default([]),
    branchOverrides: z
      .record(z.string(), websiteBranchOverrideSchema)
      .default({}),
    productSections: z
      .record(z.string(), z.record(z.string(), z.unknown()))
      .default({}),
  })
  .strict();

export const getTenantWebsiteResponseSchema = z
  .object({
    tenantSlug: z.string().min(1),
    enabledProducts: z.array(z.string()),
    config: tenantWebsiteConfigSchema,
    branches: z.array(
      z
        .object({
          branchId: z.string().min(1),
          name: z.string().min(1),
          location: z.string(),
          phone: z.string().nullable(),
          currency: z.string(),
          status: z.enum(['active', 'archived']),
        })
        .strict()
    ),
  })
  .strict();

export const publicWebsiteBranchSchema = z
  .object({
    branchId: z.string().min(1),
    name: z.string().min(1),
    location: z.string().nullable(),
    publicDescription: z.string().nullable(),
    businessHours: z.string().nullable(),
    phone: z.string().nullable(),
    mapUrl: z.string().nullable(),
  })
  .strict();

export const publicWebsitePayloadSchema = z
  .object({
    slug: z.string().min(1),
    published: z.boolean(),
    customDomain: z.string().nullable(),
    branding: z
      .object({
        displayName: z.string().min(1),
        tagline: z.string().nullable(),
        description: z.string().nullable(),
        primaryColor: hexColorSchema,
        accentColor: hexColorSchema,
        logoUrl: z.string().nullable(),
        heroImageUrl: z.string().nullable(),
        galleryImageUrls: z.array(z.string()),
      })
      .strict(),
    contact: z
      .object({
        email: z.string().nullable(),
        phone: z.string().nullable(),
        whatsappNumber: z.string().nullable(),
        address: z.string().nullable(),
        inquiryCtaLabel: z.string().min(1),
      })
      .strict(),
    features: z
      .object({
        showPricing: z.boolean(),
        showInquiryForm: z.boolean(),
      })
      .strict(),
    seo: z
      .object({
        metaTitle: z.string().min(1),
        metaDescription: z.string(),
      })
      .strict(),
    highlights: z.array(websiteHighlightSchema),
    branches: z.array(publicWebsiteBranchSchema),
    productSections: z.array(
      z
        .object({
          productKey: z.string().min(1),
          title: z.string().min(1),
          subtitle: z.string().nullable(),
          data: z.record(z.string(), z.unknown()),
        })
        .strict()
    ),
    updatedAt: z.string().datetime().nullable(),
  })
  .strict();

export const getPublicWebsiteResponseSchema = z
  .object({
    site: publicWebsitePayloadSchema,
  })
  .strict();

export const resolvePublicDomainQuerySchema = z
  .object({
    host: z.string().trim().min(3).max(253),
  })
  .strict();

export const resolvePublicDomainResponseSchema = z
  .object({
    tenantSlug: z.string().min(1),
    customDomain: z.string().min(1),
  })
  .strict();

export const uploadWebsiteMediaResponseSchema = z
  .object({
    slot: websiteMediaSlotSchema,
    assetPath: z.string().min(1),
    version: z.string().min(1),
    updatedAt: z.string().datetime(),
  })
  .strict();

export const verifyCustomDomainResponseSchema = z
  .object({
    customDomain: z.string().min(1),
    verification: customDomainVerificationSchema,
  })
  .strict();
