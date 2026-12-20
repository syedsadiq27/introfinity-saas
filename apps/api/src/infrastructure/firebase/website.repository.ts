import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Timestamp } from 'firebase-admin/firestore';
import type { BranchRecord } from '../../business/branches/branches.types';
import { PublicWebsiteRegistry } from '../../business/websites/public-website-registry.service';
import {
  createDefaultWebsiteConfig,
  DEFAULT_ACCENT_COLOR,
  DEFAULT_INQUIRY_CTA_LABEL,
  DEFAULT_PRIMARY_COLOR,
  isWebsiteMediaSlot,
  normalizeCustomDomain,
  normalizeHexColor,
  normalizeSafeHttpUrl,
  projectPublicWebsitePayload,
} from '../../business/websites/website-policy';
import type {
  PublicWebsitePayload,
  TenantWebsiteBranchOverride,
  TenantWebsiteConfigRecord,
  TenantWebsiteHighlight,
  WebsiteMediaSlot,
} from '../../business/websites/website.types';
import { FirebaseService } from './firebase.service';
import { mapSubscription, mapTenant, toIsoString } from './firestore-helpers';
import {
  PrivateStorageService,
  validatePrivateImageUpload,
} from './private-storage.service';

function nullableTrim(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function mapBranchRecord(
  tenantId: string,
  branchId: string,
  data: Record<string, unknown>
): BranchRecord {
  return {
    branchId,
    tenantId,
    name: String(data.name ?? ''),
    code: nullableTrim(data.code),
    location: String(data.location ?? ''),
    managerName: nullableTrim(data.managerName),
    phone: nullableTrim(data.phone),
    timezone: String(data.timezone ?? 'UTC'),
    currency: String(data.currency ?? 'USD'),
    locale: String(data.locale ?? 'en-US'),
    logoAssetPath: nullableTrim(data.logoAssetPath),
    status: data.status === 'archived' ? 'archived' : 'active',
    createdByUid: String(data.createdByUid ?? ''),
    updatedByUid: String(data.updatedByUid ?? ''),
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
  };
}

function mapWebsiteConfig(
  tenantId: string,
  tenantName: string,
  raw: Record<string, unknown> | null,
  businessDefaults?: {
    brandTagline?: string | null;
    supportPhone?: string | null;
  }
): TenantWebsiteConfigRecord {
  const defaults = createDefaultWebsiteConfig({
    tenantId,
    tenantName,
    brandTagline: businessDefaults?.brandTagline,
    supportPhone: businessDefaults?.supportPhone,
  });
  if (!raw) {
    return defaults;
  }

  const brandingRaw =
    raw.branding && typeof raw.branding === 'object'
      ? (raw.branding as Record<string, unknown>)
      : {};
  const contactRaw =
    raw.contact && typeof raw.contact === 'object'
      ? (raw.contact as Record<string, unknown>)
      : {};
  const visibilityRaw =
    raw.visibility && typeof raw.visibility === 'object'
      ? (raw.visibility as Record<string, unknown>)
      : {};
  const seoRaw =
    raw.seo && typeof raw.seo === 'object'
      ? (raw.seo as Record<string, unknown>)
      : {};

  const mediaSlots: Partial<Record<WebsiteMediaSlot, string>> = {};
  if (brandingRaw.mediaSlots && typeof brandingRaw.mediaSlots === 'object') {
    for (const [key, val] of Object.entries(
      brandingRaw.mediaSlots as Record<string, unknown>
    )) {
      if (isWebsiteMediaSlot(key) && typeof val === 'string' && val.trim()) {
        mediaSlots[key] = val.trim();
      }
    }
  }

  const highlights: TenantWebsiteHighlight[] = Array.isArray(raw.highlights)
    ? raw.highlights
        .filter(
          (item): item is Record<string, unknown> =>
            Boolean(item) && typeof item === 'object'
        )
        .map((item) => ({
          title: String(item.title ?? '').trim(),
          description: String(item.description ?? '').trim(),
        }))
        .filter((item) => item.title.length > 0 && item.description.length > 0)
        .slice(0, 6)
    : [];

  const branchOverrides: Record<string, TenantWebsiteBranchOverride> = {};
  if (raw.branchOverrides && typeof raw.branchOverrides === 'object') {
    for (const [branchId, overrideVal] of Object.entries(
      raw.branchOverrides as Record<string, unknown>
    )) {
      if (!overrideVal || typeof overrideVal !== 'object') {
        continue;
      }
      const o = overrideVal as Record<string, unknown>;
      branchOverrides[branchId] = {
        visible: o.visible !== false,
        publicDescription: nullableTrim(o.publicDescription),
        businessHours: nullableTrim(o.businessHours),
        publicPhone: nullableTrim(o.publicPhone),
        publicAddress: nullableTrim(o.publicAddress),
        mapUrl: normalizeSafeHttpUrl(nullableTrim(o.mapUrl)),
      };
    }
  }

  const productSections: Record<string, Record<string, unknown>> = {};
  if (raw.productSections && typeof raw.productSections === 'object') {
    for (const [key, val] of Object.entries(
      raw.productSections as Record<string, unknown>
    )) {
      if (val && typeof val === 'object') {
        productSections[key] = val as Record<string, unknown>;
      }
    }
  }

  return {
    tenantId,
    published: raw.published === true,
    publishedAt: raw.publishedAt ? toIsoString(raw.publishedAt) : null,
    unpublishedAt: raw.unpublishedAt ? toIsoString(raw.unpublishedAt) : null,
    customDomain: normalizeCustomDomain(nullableTrim(raw.customDomain)),
    branding: {
      displayName: nullableTrim(brandingRaw.displayName) || tenantName,
      tagline: nullableTrim(brandingRaw.tagline),
      description: nullableTrim(brandingRaw.description),
      primaryColor: normalizeHexColor(
        nullableTrim(brandingRaw.primaryColor),
        DEFAULT_PRIMARY_COLOR
      ),
      accentColor: normalizeHexColor(
        nullableTrim(brandingRaw.accentColor),
        DEFAULT_ACCENT_COLOR
      ),
      mediaSlots,
    },
    contact: {
      showEmail: contactRaw.showEmail === true,
      email: nullableTrim(contactRaw.email),
      showPhone: contactRaw.showPhone === true,
      phone: nullableTrim(contactRaw.phone),
      showWhatsapp: contactRaw.showWhatsapp === true,
      whatsappNumber: nullableTrim(contactRaw.whatsappNumber),
      showAddress: contactRaw.showAddress === true,
      address: nullableTrim(contactRaw.address),
      inquiryCtaLabel:
        nullableTrim(contactRaw.inquiryCtaLabel) || DEFAULT_INQUIRY_CTA_LABEL,
    },
    visibility: {
      showBranches: visibilityRaw.showBranches !== false,
      showBranchPhone: visibilityRaw.showBranchPhone !== false,
      showBranchHours: visibilityRaw.showBranchHours !== false,
      showPricing: visibilityRaw.showPricing !== false,
      showInquiryForm: visibilityRaw.showInquiryForm !== false,
    },
    seo: {
      metaTitle: nullableTrim(seoRaw.metaTitle),
      metaDescription: nullableTrim(seoRaw.metaDescription),
    },
    highlights,
    branchOverrides,
    productSections,
    updatedByUid: nullableTrim(raw.updatedByUid),
    updatedAt: raw.updatedAt ? toIsoString(raw.updatedAt) : null,
  };
}

@Injectable()
export class WebsiteRepository {
  constructor(
    @Inject(FirebaseService) private readonly firebase: FirebaseService,
    @Inject(PrivateStorageService)
    private readonly storage: PrivateStorageService,
    @Inject(PublicWebsiteRegistry)
    private readonly productRegistry: PublicWebsiteRegistry
  ) {}

  private async loadTenantWebsiteState(tenantId: string): Promise<{
    tenantSlug: string;
    tenantName: string;
    tenantStatus: string;
    enabledProducts: string[];
    config: TenantWebsiteConfigRecord;
    branches: BranchRecord[];
  }> {
    const db = this.firebase.firestore;
    const [tenantSnap, subSnap, bizSnap, webSnap, branchesSnap] =
      await Promise.all([
        db.doc(`tenants/${tenantId}`).get(),
        db.doc(`tenants/${tenantId}/subscriptions/current`).get(),
        db.doc(`tenants/${tenantId}/businessSettings/default`).get(),
        db.doc(`tenants/${tenantId}/websiteConfig/default`).get(),
        db
          .collection(`tenants/${tenantId}/branches`)
          .orderBy('createdAt', 'asc')
          .get(),
      ]);

    if (!tenantSnap.exists) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Tenant not found',
      });
    }

    const tenant = mapTenant(
      tenantSnap.id,
      tenantSnap.data() as Record<string, unknown>
    );
    const sub = subSnap.exists
      ? mapSubscription(tenantId, subSnap.data() as Record<string, unknown>)
      : null;
    const bizData = bizSnap.exists
      ? (bizSnap.data() as Record<string, unknown>)
      : {};

    const config = mapWebsiteConfig(
      tenantId,
      tenant.name,
      webSnap.exists ? (webSnap.data() as Record<string, unknown>) : null,
      {
        brandTagline: nullableTrim(bizData.brandTagline),
        supportPhone: nullableTrim(bizData.supportPhone),
      }
    );

    const branches = branchesSnap.docs.map((doc) =>
      mapBranchRecord(tenantId, doc.id, doc.data() as Record<string, unknown>)
    );

    return {
      tenantSlug: tenant.slug,
      tenantName: tenant.name,
      tenantStatus: tenant.status,
      enabledProducts: sub?.enabledProducts ?? [],
      config,
      branches,
    };
  }

  async getTenantWebsiteConfig(tenantId: string): Promise<{
    tenantSlug: string;
    enabledProducts: string[];
    config: TenantWebsiteConfigRecord;
    branches: Array<{
      branchId: string;
      name: string;
      location: string;
      phone: string | null;
      currency: string;
      status: 'active' | 'archived';
    }>;
  }> {
    const state = await this.loadTenantWebsiteState(tenantId);
    return {
      tenantSlug: state.tenantSlug,
      enabledProducts: state.enabledProducts,
      config: state.config,
      branches: state.branches.map((b) => ({
        branchId: b.branchId,
        name: b.name,
        location: b.location,
        phone: b.phone,
        currency: b.currency,
        status: b.status,
      })),
    };
  }

  async updateTenantWebsiteConfig(params: {
    tenantId: string;
    enabledProducts: string[];
    actorUid: string;
    requestId: string;
    input: {
      customDomain?: string | null;
      branding: {
        displayName: string;
        tagline?: string | null;
        description?: string | null;
        primaryColor: string;
        accentColor: string;
      };
      contact: {
        showEmail: boolean;
        email?: string | null;
        showPhone: boolean;
        phone?: string | null;
        showWhatsapp: boolean;
        whatsappNumber?: string | null;
        showAddress: boolean;
        address?: string | null;
        inquiryCtaLabel: string;
      };
      visibility: {
        showBranches: boolean;
        showBranchPhone: boolean;
        showBranchHours: boolean;
        showPricing: boolean;
        showInquiryForm: boolean;
      };
      seo: {
        metaTitle?: string | null;
        metaDescription?: string | null;
      };
      highlights: TenantWebsiteHighlight[];
      branchOverrides: Record<
        string,
        {
          visible: boolean;
          publicDescription?: string | null;
          businessHours?: string | null;
          publicPhone?: string | null;
          publicAddress?: string | null;
          mapUrl?: string | null;
        }
      >;
      productSections: Record<string, Record<string, unknown>>;
    };
  }): Promise<TenantWebsiteConfigRecord> {
    const db = this.firebase.firestore;
    const state = await this.loadTenantWebsiteState(params.tenantId);
    const validBranchIds = new Set(state.branches.map((b) => b.branchId));

    const sanitizedOverrides: Record<string, TenantWebsiteBranchOverride> = {};
    for (const [branchId, override] of Object.entries(
      params.input.branchOverrides
    )) {
      if (!validBranchIds.has(branchId)) {
        continue;
      }
      sanitizedOverrides[branchId] = {
        visible: override.visible,
        publicDescription: nullableTrim(override.publicDescription),
        businessHours: nullableTrim(override.businessHours),
        publicPhone: nullableTrim(override.publicPhone),
        publicAddress: nullableTrim(override.publicAddress),
        mapUrl: normalizeSafeHttpUrl(nullableTrim(override.mapUrl)),
      };
    }

    const sanitizedProductSections =
      this.productRegistry.sanitizeProductSections(
        params.enabledProducts,
        params.input.productSections
      );

    const nextCustomDomain =
      params.input.customDomain !== undefined
        ? normalizeCustomDomain(params.input.customDomain)
        : state.config.customDomain;

    const now = Timestamp.now();
    const configRef = db.doc(
      `tenants/${params.tenantId}/websiteConfig/default`
    );

    const nextRecord = await db.runTransaction(async (tx) => {
      const prevCustomDomain = state.config.customDomain;
      if (nextCustomDomain && nextCustomDomain !== prevCustomDomain) {
        const domainRef = db.doc(`publicWebsiteDomains/${nextCustomDomain}`);
        const domainSnap = await tx.get(domainRef);
        if (
          domainSnap.exists &&
          String((domainSnap.data() as Record<string, unknown>).tenantId) !==
            params.tenantId
        ) {
          throw new ConflictException({
            code: 'CONFLICT',
            message: 'That custom domain is already reserved by another tenant',
          });
        }
        tx.set(domainRef, {
          customDomain: nextCustomDomain,
          tenantId: params.tenantId,
          tenantSlug: state.tenantSlug,
          updatedAt: now,
        });
      }
      if (prevCustomDomain && prevCustomDomain !== nextCustomDomain) {
        const oldRef = db.doc(`publicWebsiteDomains/${prevCustomDomain}`);
        const oldSnap = await tx.get(oldRef);
        if (
          oldSnap.exists &&
          String((oldSnap.data() as Record<string, unknown>).tenantId) ===
            params.tenantId
        ) {
          tx.delete(oldRef);
        }
      }

      const payload: Record<string, unknown> = {
        tenantId: params.tenantId,
        published: state.config.published,
        publishedAt: state.config.publishedAt
          ? Timestamp.fromDate(new Date(state.config.publishedAt))
          : null,
        unpublishedAt: state.config.unpublishedAt
          ? Timestamp.fromDate(new Date(state.config.unpublishedAt))
          : null,
        customDomain: nextCustomDomain,
        branding: {
          displayName: params.input.branding.displayName.trim(),
          tagline: nullableTrim(params.input.branding.tagline),
          description: nullableTrim(params.input.branding.description),
          primaryColor: normalizeHexColor(
            params.input.branding.primaryColor,
            DEFAULT_PRIMARY_COLOR
          ),
          accentColor: normalizeHexColor(
            params.input.branding.accentColor,
            DEFAULT_ACCENT_COLOR
          ),
          mediaSlots: state.config.branding.mediaSlots,
        },
        contact: {
          showEmail: params.input.contact.showEmail,
          email: nullableTrim(params.input.contact.email),
          showPhone: params.input.contact.showPhone,
          phone: nullableTrim(params.input.contact.phone),
          showWhatsapp: params.input.contact.showWhatsapp,
          whatsappNumber: nullableTrim(params.input.contact.whatsappNumber),
          showAddress: params.input.contact.showAddress,
          address: nullableTrim(params.input.contact.address),
          inquiryCtaLabel:
            params.input.contact.inquiryCtaLabel.trim() ||
            DEFAULT_INQUIRY_CTA_LABEL,
        },
        visibility: params.input.visibility,
        seo: {
          metaTitle: nullableTrim(params.input.seo.metaTitle),
          metaDescription: nullableTrim(params.input.seo.metaDescription),
        },
        highlights: params.input.highlights.slice(0, 6),
        branchOverrides: sanitizedOverrides,
        productSections: sanitizedProductSections,
        updatedByUid: params.actorUid,
        updatedAt: now,
      };

      tx.set(configRef, payload);

      const auditId = randomUUID();
      tx.set(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
        eventId: auditId,
        actorUid: params.actorUid,
        action: 'tenant.website.updated',
        targetType: 'website',
        targetId: 'default',
        tenantId: params.tenantId,
        requestId: params.requestId,
        metadata: {
          published: state.config.published,
          showPricing: params.input.visibility.showPricing,
          showBranches: params.input.visibility.showBranches,
          showInquiryForm: params.input.visibility.showInquiryForm,
          customDomain: nextCustomDomain,
        },
        createdAt: now,
      });

      return mapWebsiteConfig(params.tenantId, state.tenantName, payload);
    });

    return nextRecord;
  }

  async setPublishedState(params: {
    tenantId: string;
    publish: boolean;
    actorUid: string;
    requestId: string;
  }): Promise<TenantWebsiteConfigRecord> {
    const db = this.firebase.firestore;
    const state = await this.loadTenantWebsiteState(params.tenantId);

    if (params.publish && !state.config.branding.displayName.trim()) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Display name is required before publishing your website',
      });
    }

    const now = Timestamp.now();
    const configRef = db.doc(
      `tenants/${params.tenantId}/websiteConfig/default`
    );

    const payload: Record<string, unknown> = {
      ...state.config,
      published: params.publish,
      publishedAt: params.publish
        ? now
        : state.config.publishedAt
          ? Timestamp.fromDate(new Date(state.config.publishedAt))
          : null,
      unpublishedAt: params.publish ? null : now,
      updatedByUid: params.actorUid,
      updatedAt: now,
    };

    await db.runTransaction(async (tx) => {
      tx.set(configRef, payload);
      const auditId = randomUUID();
      tx.set(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
        eventId: auditId,
        actorUid: params.actorUid,
        action: params.publish
          ? 'tenant.website.published'
          : 'tenant.website.unpublished',
        targetType: 'website',
        targetId: 'default',
        tenantId: params.tenantId,
        requestId: params.requestId,
        metadata: {
          published: params.publish,
          tenantSlug: state.tenantSlug,
        },
        createdAt: now,
      });
    });

    return mapWebsiteConfig(params.tenantId, state.tenantName, payload);
  }

  async uploadMedia(params: {
    tenantId: string;
    slot: WebsiteMediaSlot;
    rawContentType: string | undefined;
    buffer: unknown;
    actorUid: string;
    requestId: string;
  }): Promise<{
    slot: WebsiteMediaSlot;
    assetPath: string;
    updatedAt: string;
  }> {
    const validated = validatePrivateImageUpload({
      rawContentType: params.rawContentType,
      buffer: params.buffer,
    });
    const state = await this.loadTenantWebsiteState(params.tenantId);
    const assetPath = `tenants/${params.tenantId}/website-media/${params.slot}.${validated.extension}`;

    const previousPath = state.config.branding.mediaSlots[params.slot];
    if (previousPath && previousPath !== assetPath) {
      await this.storage.deletePrivateObjectBestEffort({
        tenantId: params.tenantId,
        objectPath: previousPath,
      });
    }

    await this.storage.putPrivateObject({
      tenantId: params.tenantId,
      objectPath: assetPath,
      contentType: validated.contentType,
      buffer: validated.buffer,
    });

    const db = this.firebase.firestore;
    const now = Timestamp.now();
    const nextMediaSlots = {
      ...state.config.branding.mediaSlots,
      [params.slot]: assetPath,
    };

    await db.runTransaction(async (tx) => {
      tx.set(db.doc(`tenants/${params.tenantId}/websiteConfig/default`), {
        ...state.config,
        publishedAt: state.config.publishedAt
          ? Timestamp.fromDate(new Date(state.config.publishedAt))
          : null,
        unpublishedAt: state.config.unpublishedAt
          ? Timestamp.fromDate(new Date(state.config.unpublishedAt))
          : null,
        branding: {
          ...state.config.branding,
          mediaSlots: nextMediaSlots,
        },
        updatedByUid: params.actorUid,
        updatedAt: now,
      });

      const auditId = randomUUID();
      tx.set(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
        eventId: auditId,
        actorUid: params.actorUid,
        action: 'tenant.website.media_uploaded',
        targetType: 'website',
        targetId: params.slot,
        tenantId: params.tenantId,
        requestId: params.requestId,
        metadata: {
          slot: params.slot,
          contentType: validated.contentType,
        },
        createdAt: now,
      });
    });

    return {
      slot: params.slot,
      assetPath,
      updatedAt: now.toDate().toISOString(),
    };
  }

  async deleteMedia(params: {
    tenantId: string;
    slot: WebsiteMediaSlot;
    actorUid: string;
    requestId: string;
  }): Promise<void> {
    const state = await this.loadTenantWebsiteState(params.tenantId);
    const existingPath = state.config.branding.mediaSlots[params.slot];
    if (existingPath) {
      await this.storage.deletePrivateObjectBestEffort({
        tenantId: params.tenantId,
        objectPath: existingPath,
      });
    }

    const nextMediaSlots = { ...state.config.branding.mediaSlots };
    delete nextMediaSlots[params.slot];

    const db = this.firebase.firestore;
    const now = Timestamp.now();

    await db.runTransaction(async (tx) => {
      tx.set(db.doc(`tenants/${params.tenantId}/websiteConfig/default`), {
        ...state.config,
        publishedAt: state.config.publishedAt
          ? Timestamp.fromDate(new Date(state.config.publishedAt))
          : null,
        unpublishedAt: state.config.unpublishedAt
          ? Timestamp.fromDate(new Date(state.config.unpublishedAt))
          : null,
        branding: {
          ...state.config.branding,
          mediaSlots: nextMediaSlots,
        },
        updatedByUid: params.actorUid,
        updatedAt: now,
      });

      const auditId = randomUUID();
      tx.set(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
        eventId: auditId,
        actorUid: params.actorUid,
        action: 'tenant.website.media_deleted',
        targetType: 'website',
        targetId: params.slot,
        tenantId: params.tenantId,
        requestId: params.requestId,
        metadata: { slot: params.slot },
        createdAt: now,
      });
    });
  }

  async readTenantMedia(
    tenantId: string,
    slot: WebsiteMediaSlot
  ): Promise<{ buffer: Buffer; contentType: string }> {
    const state = await this.loadTenantWebsiteState(tenantId);
    const assetPath = state.config.branding.mediaSlots[slot];
    if (!assetPath) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Website media image not found',
      });
    }
    return this.storage.getPrivateObject({
      tenantId,
      objectPath: assetPath,
    });
  }

  private async buildProjectedSite(params: {
    tenantId: string;
    requirePublished: boolean;
    mediaBasePath: string;
  }): Promise<PublicWebsitePayload> {
    const state = await this.loadTenantWebsiteState(params.tenantId);

    if (params.requirePublished) {
      if (state.tenantStatus !== 'active' || !state.config.published) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Public website not found',
        });
      }
    }

    const activeBranches = state.branches.filter((b) => b.status === 'active');
    const visibleBranchIds = state.config.visibility.showBranches
      ? activeBranches
          .filter((b) => {
            const override = state.config.branchOverrides[b.branchId];
            return !override || override.visible !== false;
          })
          .map((b) => b.branchId)
      : [];

    const productSections = await this.productRegistry.buildProductSections({
      tenantId: params.tenantId,
      enabledProducts: state.enabledProducts,
      visibleBranchIds,
      showPricing: state.config.visibility.showPricing,
      productSections: state.config.productSections,
    });

    return projectPublicWebsitePayload({
      slug: state.tenantSlug,
      config: state.config,
      activeBranches,
      productSections,
      mediaBasePath: params.mediaBasePath,
    });
  }

  async getTenantPreview(tenantId: string): Promise<PublicWebsitePayload> {
    return this.buildProjectedSite({
      tenantId,
      requirePublished: false,
      mediaBasePath: `/v1/tenants/${encodeURIComponent(tenantId)}/website/media`,
    });
  }

  async resolveTenantBySlug(slug: string): Promise<{
    tenantId: string;
    slug: string;
    status: string;
  }> {
    const normalizedSlug = slug.trim().toLowerCase();
    const snap = await this.firebase.firestore
      .collection('tenants')
      .where('slug', '==', normalizedSlug)
      .limit(1)
      .get();

    if (snap.empty) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Public website not found',
      });
    }

    const doc = snap.docs[0]!;
    const data = doc.data() as Record<string, unknown>;
    return {
      tenantId: doc.id,
      slug: String(data.slug ?? normalizedSlug),
      status: String(data.status ?? 'archived'),
    };
  }

  async resolveCustomDomain(host: string): Promise<{
    tenantSlug: string;
    customDomain: string;
  }> {
    const normalized = normalizeCustomDomain(host);
    if (!normalized) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Custom domain not found',
      });
    }
    const snap = await this.firebase.firestore
      .doc(`publicWebsiteDomains/${normalized}`)
      .get();
    if (!snap.exists) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Custom domain not found',
      });
    }
    const data = snap.data() as Record<string, unknown>;
    const tenantId = String(data.tenantId ?? '');
    const state = await this.loadTenantWebsiteState(tenantId);
    if (
      state.tenantStatus !== 'active' ||
      !state.config.published ||
      state.config.customDomain !== normalized
    ) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Custom domain not found',
      });
    }
    return {
      tenantSlug: state.tenantSlug,
      customDomain: normalized,
    };
  }

  async getPublicSiteBySlug(slug: string): Promise<PublicWebsitePayload> {
    const tenant = await this.resolveTenantBySlug(slug);
    return this.buildProjectedSite({
      tenantId: tenant.tenantId,
      requirePublished: true,
      mediaBasePath: `/v1/public/sites/${encodeURIComponent(tenant.slug)}/media`,
    });
  }

  async readPublicMediaBySlug(
    slug: string,
    slot: WebsiteMediaSlot
  ): Promise<{ buffer: Buffer; contentType: string }> {
    const tenant = await this.resolveTenantBySlug(slug);
    const state = await this.loadTenantWebsiteState(tenant.tenantId);
    if (state.tenantStatus !== 'active' || !state.config.published) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Public website media not found',
      });
    }
    const assetPath = state.config.branding.mediaSlots[slot];
    if (!assetPath) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Public website media not found',
      });
    }
    return this.storage.getPrivateObject({
      tenantId: tenant.tenantId,
      objectPath: assetPath,
    });
  }
}
