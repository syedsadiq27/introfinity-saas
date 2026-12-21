export const WEBSITE_GALLERY_SLOTS = [
  'gallery_1',
  'gallery_2',
  'gallery_3',
] as const;

export type WebsiteGallerySlot = (typeof WEBSITE_GALLERY_SLOTS)[number];

export const WEBSITE_MEDIA_SLOTS = [
  'logo',
  'hero',
  ...WEBSITE_GALLERY_SLOTS,
] as const;

export type WebsiteMediaSlot = (typeof WEBSITE_MEDIA_SLOTS)[number];

export type TenantWebsiteHighlight = {
  title: string;
  description: string;
};

export type TenantWebsiteBranchOverride = {
  visible: boolean;
  publicDescription: string | null;
  businessHours: string | null;
  publicPhone: string | null;
  publicAddress: string | null;
  mapUrl: string | null;
};

export type TenantWebsiteBranding = {
  displayName: string;
  tagline: string | null;
  description: string | null;
  primaryColor: string;
  accentColor: string;
  mediaSlots: Partial<Record<WebsiteMediaSlot, string>>;
  mediaSlotVersions: Partial<Record<WebsiteMediaSlot, string>>;
  galleryOrder: WebsiteGallerySlot[];
};

export type TenantWebsiteContact = {
  showEmail: boolean;
  email: string | null;
  showPhone: boolean;
  phone: string | null;
  showWhatsapp: boolean;
  whatsappNumber: string | null;
  showAddress: boolean;
  address: string | null;
  inquiryCtaLabel: string;
};

export type TenantWebsiteVisibility = {
  showBranches: boolean;
  showBranchPhone: boolean;
  showBranchHours: boolean;
  showPricing: boolean;
  showInquiryForm: boolean;
};

export type TenantWebsiteSeo = {
  metaTitle: string | null;
  metaDescription: string | null;
};

export type CustomDomainVerificationStatus =
  'unconfigured' | 'pending' | 'verified';

export type TenantCustomDomainVerification = {
  status: CustomDomainVerificationStatus;
  txtHost: string | null;
  txtValue: string | null;
  verifiedAt: string | null;
  lastCheckedAt: string | null;
  lastError: string | null;
};

export type TenantWebsiteConfigRecord = {
  tenantId: string;
  published: boolean;
  hasUnpublishedChanges: boolean;
  publishedAt: string | null;
  unpublishedAt: string | null;
  customDomain: string | null;
  customDomainVerification: TenantCustomDomainVerification;
  branding: TenantWebsiteBranding;
  contact: TenantWebsiteContact;
  visibility: TenantWebsiteVisibility;
  seo: TenantWebsiteSeo;
  highlights: TenantWebsiteHighlight[];
  branchOverrides: Record<string, TenantWebsiteBranchOverride>;
  productSections: Record<string, Record<string, unknown>>;
  updatedByUid: string | null;
  updatedAt: string | null;
};

export type PublicWebsiteBranch = {
  branchId: string;
  name: string;
  location: string | null;
  publicDescription: string | null;
  businessHours: string | null;
  phone: string | null;
  mapUrl: string | null;
};

export type PublicWebsiteProductSection = {
  productKey: string;
  title: string;
  subtitle: string | null;
  data: Record<string, unknown>;
};

export type PublicWebsitePayload = {
  slug: string;
  published: boolean;
  customDomain: string | null;
  branding: {
    displayName: string;
    tagline: string | null;
    description: string | null;
    primaryColor: string;
    accentColor: string;
    logoUrl: string | null;
    heroImageUrl: string | null;
    galleryImageUrls: string[];
  };
  contact: {
    email: string | null;
    phone: string | null;
    whatsappNumber: string | null;
    address: string | null;
    inquiryCtaLabel: string;
  };
  features: {
    showPricing: boolean;
    showInquiryForm: boolean;
  };
  seo: {
    metaTitle: string;
    metaDescription: string;
  };
  highlights: TenantWebsiteHighlight[];
  branches: PublicWebsiteBranch[];
  productSections: PublicWebsiteProductSection[];
  updatedAt: string | null;
};

export type PublicWebsiteProductBuildContext = {
  tenantId: string;
  showBranches: boolean;
  visibleBranchIds: string[];
  activeBranchNames: Record<string, string>;
  showPricing: boolean;
  sectionConfig: Record<string, unknown>;
};

export interface PublicWebsiteProductProvider {
  readonly productKey: string;
  sanitizeConfig(raw: Record<string, unknown>): Record<string, unknown>;
  buildPublicSection(
    context: PublicWebsiteProductBuildContext
  ): Promise<PublicWebsiteProductSection | null>;
}
