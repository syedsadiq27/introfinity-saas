import { normalizePublicHostname } from '../../config/domain-policy';
import type { BranchRecord } from '../branches/branches.types';
import {
  WEBSITE_GALLERY_SLOTS,
  WEBSITE_MEDIA_SLOTS,
  type PublicWebsiteBranch,
  type PublicWebsitePayload,
  type PublicWebsiteProductSection,
  type TenantCustomDomainVerification,
  type TenantWebsiteBranchOverride,
  type TenantWebsiteConfigRecord,
  type WebsiteGallerySlot,
  type WebsiteMediaSlot,
} from './website.types';

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const MEDIA_SLOT_SET = new Set<string>(WEBSITE_MEDIA_SLOTS);
const GALLERY_SLOT_SET = new Set<string>(WEBSITE_GALLERY_SLOTS);

export const DEFAULT_PRIMARY_COLOR = '#0f172a';
export const DEFAULT_ACCENT_COLOR = '#059669';
export const DEFAULT_INQUIRY_CTA_LABEL = 'Request Information';
export const DEFAULT_GALLERY_ORDER: readonly WebsiteGallerySlot[] = [
  ...WEBSITE_GALLERY_SLOTS,
];

export function isWebsiteMediaSlot(value: string): value is WebsiteMediaSlot {
  return MEDIA_SLOT_SET.has(value);
}

export function isWebsiteGallerySlot(
  value: string
): value is WebsiteGallerySlot {
  return GALLERY_SLOT_SET.has(value);
}

export function normalizeGalleryOrder(
  raw: readonly string[] | null | undefined
): WebsiteGallerySlot[] {
  const ordered: WebsiteGallerySlot[] = [];
  const seen = new Set<WebsiteGallerySlot>();
  if (Array.isArray(raw)) {
    for (const slot of raw) {
      if (isWebsiteGallerySlot(slot) && !seen.has(slot)) {
        seen.add(slot);
        ordered.push(slot);
      }
    }
  }
  for (const slot of WEBSITE_GALLERY_SLOTS) {
    if (!seen.has(slot)) {
      seen.add(slot);
      ordered.push(slot);
    }
  }
  return ordered;
}

export function normalizeHexColor(
  value: string | null | undefined,
  fallback: string
): string {
  if (!value) {
    return fallback;
  }
  const trimmed = value.trim();
  return HEX_COLOR_RE.test(trimmed) ? trimmed.toLowerCase() : fallback;
}

export function normalizeSafeHttpUrl(
  value: string | null | undefined
): string | null {
  if (!value) {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function normalizeCustomDomain(
  value: string | null | undefined
): string | null {
  if (!value) {
    return null;
  }
  const cleaned = value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '');
  if (!cleaned) {
    return null;
  }
  return normalizePublicHostname(cleaned);
}

export function isValidCustomDomainInput(
  value: string | null | undefined
): boolean {
  if (!value || !value.trim()) {
    return true;
  }
  return normalizeCustomDomain(value) !== null;
}

export function createDefaultCustomDomainVerification(): TenantCustomDomainVerification {
  return {
    status: 'unconfigured',
    txtHost: null,
    txtValue: null,
    verifiedAt: null,
    lastCheckedAt: null,
    lastError: null,
  };
}

export function createDefaultWebsiteConfig(params: {
  tenantId: string;
  tenantName: string;
  brandTagline?: string | null;
  supportPhone?: string | null;
}): TenantWebsiteConfigRecord {
  return {
    tenantId: params.tenantId,
    published: false,
    hasUnpublishedChanges: false,
    publishedAt: null,
    unpublishedAt: null,
    customDomain: null,
    customDomainVerification: createDefaultCustomDomainVerification(),
    branding: {
      displayName: params.tenantName,
      tagline: params.brandTagline ?? null,
      description: null,
      primaryColor: DEFAULT_PRIMARY_COLOR,
      accentColor: DEFAULT_ACCENT_COLOR,
      mediaSlots: {},
      mediaSlotVersions: {},
      galleryOrder: [...WEBSITE_GALLERY_SLOTS],
    },
    contact: {
      showEmail: false,
      email: null,
      showPhone: Boolean(params.supportPhone),
      phone: params.supportPhone ?? null,
      showWhatsapp: false,
      whatsappNumber: null,
      showAddress: false,
      address: null,
      inquiryCtaLabel: DEFAULT_INQUIRY_CTA_LABEL,
    },
    visibility: {
      showBranches: true,
      showBranchPhone: true,
      showBranchHours: true,
      showPricing: true,
      showInquiryForm: true,
    },
    seo: {
      metaTitle: null,
      metaDescription: null,
    },
    highlights: [],
    branchOverrides: {},
    productSections: {},
    updatedByUid: null,
    updatedAt: null,
  };
}

export function projectPublicWebsitePayload(params: {
  slug: string;
  config: TenantWebsiteConfigRecord;
  activeBranches: BranchRecord[];
  productSections: PublicWebsiteProductSection[];
  mediaBasePath: string;
}): PublicWebsitePayload {
  const { slug, config, activeBranches, productSections, mediaBasePath } =
    params;

  const mediaUrl = (slot: WebsiteMediaSlot): string | null => {
    if (!config.branding.mediaSlots[slot]) {
      return null;
    }
    const version = config.branding.mediaSlotVersions?.[slot];
    const base = `${mediaBasePath}/${slot}`;
    return version ? `${base}?v=${encodeURIComponent(version)}` : base;
  };

  const orderedGallerySlots = normalizeGalleryOrder(
    config.branding.galleryOrder
  );
  const galleryImageUrls = orderedGallerySlots
    .map((slot) => mediaUrl(slot))
    .filter((url): url is string => url !== null);

  const publicBranches: PublicWebsiteBranch[] = [];
  if (config.visibility.showBranches) {
    for (const branch of activeBranches) {
      if (branch.status !== 'active') {
        continue;
      }
      const override: TenantWebsiteBranchOverride | undefined =
        config.branchOverrides[branch.branchId];
      if (override && override.visible === false) {
        continue;
      }
      publicBranches.push({
        branchId: branch.branchId,
        name: branch.name,
        location: override?.publicAddress || branch.location || null,
        publicDescription: override?.publicDescription ?? null,
        businessHours: config.visibility.showBranchHours
          ? (override?.businessHours ?? null)
          : null,
        phone: config.visibility.showBranchPhone
          ? (override?.publicPhone ?? branch.phone ?? null)
          : null,
        mapUrl: normalizeSafeHttpUrl(override?.mapUrl),
      });
    }
  }

  const displayName = config.branding.displayName.trim() || slug;
  const fallbackMetaDesc =
    config.branding.tagline?.trim() ||
    config.branding.description?.trim().slice(0, 160) ||
    `Explore ${displayName}, locations, services, and send an inquiry.`;

  return {
    slug,
    published: config.published,
    customDomain: config.customDomain,
    branding: {
      displayName,
      tagline: config.branding.tagline,
      description: config.branding.description,
      primaryColor: normalizeHexColor(
        config.branding.primaryColor,
        DEFAULT_PRIMARY_COLOR
      ),
      accentColor: normalizeHexColor(
        config.branding.accentColor,
        DEFAULT_ACCENT_COLOR
      ),
      logoUrl: mediaUrl('logo'),
      heroImageUrl: mediaUrl('hero'),
      galleryImageUrls,
    },
    contact: {
      email: config.contact.showEmail ? config.contact.email : null,
      phone: config.contact.showPhone ? config.contact.phone : null,
      whatsappNumber: config.contact.showWhatsapp
        ? config.contact.whatsappNumber
        : null,
      address: config.contact.showAddress ? config.contact.address : null,
      inquiryCtaLabel:
        config.contact.inquiryCtaLabel.trim() || DEFAULT_INQUIRY_CTA_LABEL,
    },
    features: {
      showPricing: config.visibility.showPricing,
      showInquiryForm: config.visibility.showInquiryForm,
    },
    seo: {
      metaTitle: config.seo.metaTitle?.trim() || displayName,
      metaDescription: config.seo.metaDescription?.trim() || fallbackMetaDesc,
    },
    highlights: config.highlights.slice(0, 6),
    branches: publicBranches,
    productSections,
    updatedAt: config.updatedAt,
  };
}
