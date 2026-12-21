import { randomBytes, randomUUID } from 'node:crypto';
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
  createDefaultCustomDomainVerification,
  DEFAULT_ACCENT_COLOR,
  DEFAULT_INQUIRY_CTA_LABEL,
  DEFAULT_PRIMARY_COLOR,
  normalizeGalleryOrder,
  normalizeHexColor,
  normalizeSafeHttpUrl,
} from '../../business/websites/website-policy';
import type {
  PublicWebsitePayload,
  TenantCustomDomainVerification,
  TenantWebsiteBranchOverride,
  TenantWebsiteConfigRecord,
  TenantWebsiteHighlight,
  WebsiteGallerySlot,
  WebsiteMediaSlot,
} from '../../business/websites/website.types';
import { validateTenantCustomDomain } from '../../config/domain-policy';
import type { AppEnv } from '../../config/env';
import {
  buildCustomDomainVerificationChallenge,
  matchesCustomDomainTxtRecords,
} from '../../config/security-policy';
import { DnsTxtResolver } from '../dns/dns-txt-resolver.service';
import { APP_ENV_TOKEN, FirebaseService } from './firebase.service';
import { mapSubscription, mapTenant } from './firestore-helpers';
import {
  PrivateStorageService,
  validatePrivateImageUpload,
} from './private-storage.service';
import {
  mapBranchRecordForWebsite,
  mapWebsiteConfigRecord,
  PublicWebsiteSnapshotService,
} from './public-website-snapshot.service';

function nullableTrim(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readDraftRevision(raw: Record<string, unknown> | null): number {
  if (
    raw &&
    typeof raw.draftRevision === 'number' &&
    Number.isFinite(raw.draftRevision)
  ) {
    return Math.trunc(raw.draftRevision);
  }
  return 0;
}

function readPublishedRevision(
  raw: Record<string, unknown> | null
): number | null {
  if (
    raw &&
    typeof raw.publishedRevision === 'number' &&
    Number.isFinite(raw.publishedRevision)
  ) {
    return Math.trunc(raw.publishedRevision);
  }
  return null;
}

@Injectable()
export class WebsiteRepository {
  constructor(
    @Inject(FirebaseService) private readonly firebase: FirebaseService,
    @Inject(PrivateStorageService)
    private readonly storage: PrivateStorageService,
    @Inject(PublicWebsiteRegistry)
    private readonly productRegistry: PublicWebsiteRegistry,
    @Inject(PublicWebsiteSnapshotService)
    private readonly snapshots: PublicWebsiteSnapshotService,
    @Inject(DnsTxtResolver)
    private readonly dnsResolver: DnsTxtResolver,
    @Inject(APP_ENV_TOKEN) private readonly env: AppEnv
  ) {}

  private async loadTenantWebsiteState(tenantId: string): Promise<{
    tenantSlug: string;
    tenantName: string;
    tenantStatus: string;
    enabledProducts: string[];
    config: TenantWebsiteConfigRecord;
    rawDraft: Record<string, unknown> | null;
    publishedConfig: TenantWebsiteConfigRecord | null;
    branches: BranchRecord[];
  }> {
    const db = this.firebase.firestore;
    const [tenantSnap, subSnap, bizSnap, webSnap, publishedSnap, branchesSnap] =
      await Promise.all([
        db.doc(`tenants/${tenantId}`).get(),
        db.doc(`tenants/${tenantId}/subscriptions/current`).get(),
        db.doc(`tenants/${tenantId}/businessSettings/default`).get(),
        db.doc(`tenants/${tenantId}/websiteConfig/default`).get(),
        db.doc(`tenants/${tenantId}/websiteConfig/published`).get(),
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
    const rawDraft = webSnap.exists
      ? (webSnap.data() as Record<string, unknown>)
      : null;
    const rawPublished = publishedSnap.exists
      ? (publishedSnap.data() as Record<string, unknown>)
      : null;

    const config = mapWebsiteConfigRecord(tenantId, tenant.name, rawDraft, {
      brandTagline: nullableTrim(bizData.brandTagline),
      supportPhone: nullableTrim(bizData.supportPhone),
    });
    const publishedConfig = rawPublished
      ? mapWebsiteConfigRecord(tenantId, tenant.name, rawPublished)
      : null;

    const branches = branchesSnap.docs.map((doc) =>
      mapBranchRecordForWebsite(
        tenantId,
        doc.id,
        doc.data() as Record<string, unknown>
      )
    );

    return {
      tenantSlug: tenant.slug,
      tenantName: tenant.name,
      tenantStatus: tenant.status,
      enabledProducts: sub?.enabledProducts ?? [],
      config,
      rawDraft,
      publishedConfig,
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
        galleryOrder?: WebsiteGallerySlot[];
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

    let nextCustomDomain = state.config.customDomain;
    if (params.input.customDomain !== undefined) {
      const domainValidation = validateTenantCustomDomain(
        params.input.customDomain,
        this.env.domainConfig
      );
      if (!domainValidation.valid) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: domainValidation.message,
        });
      }
      nextCustomDomain = domainValidation.domain;
    }

    const nextGalleryOrder =
      params.input.branding.galleryOrder !== undefined
        ? normalizeGalleryOrder(params.input.branding.galleryOrder)
        : state.config.branding.galleryOrder;

    const prevDraftDomain = state.config.customDomain;
    const publishedDomain = state.publishedConfig?.customDomain ?? null;
    const nextDraftRevision = readDraftRevision(state.rawDraft) + 1;
    const publishedRevision = readPublishedRevision(state.rawDraft);

    let nextVerification: TenantCustomDomainVerification;
    if (!nextCustomDomain) {
      nextVerification = createDefaultCustomDomainVerification();
    } else if (
      nextCustomDomain !== prevDraftDomain ||
      !state.config.customDomainVerification.txtHost ||
      !state.config.customDomainVerification.txtValue
    ) {
      const challenge = buildCustomDomainVerificationChallenge(
        nextCustomDomain,
        randomBytes(16).toString('hex')
      );
      nextVerification = {
        status: 'pending',
        txtHost: challenge.txtHost,
        txtValue: challenge.txtValue,
        verifiedAt: null,
        lastCheckedAt: null,
        lastError: null,
      };
    } else {
      nextVerification = state.config.customDomainVerification;
    }

    const now = Timestamp.now();
    const configRef = db.doc(
      `tenants/${params.tenantId}/websiteConfig/default`
    );

    const nextRecord = await db.runTransaction(async (tx) => {
      if (nextCustomDomain && nextCustomDomain !== prevDraftDomain) {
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
        const alreadyPublishedOnDomain =
          state.config.published && publishedDomain === nextCustomDomain;
        tx.set(
          domainRef,
          {
            customDomain: nextCustomDomain,
            tenantId: params.tenantId,
            tenantSlug: state.tenantSlug,
            published: alreadyPublishedOnDomain,
            tenantActive: state.tenantStatus === 'active',
            verified: false,
            verifiedAt: null,
            updatedAt: now,
          },
          { merge: true }
        );
      }

      if (
        prevDraftDomain &&
        prevDraftDomain !== nextCustomDomain &&
        prevDraftDomain !== publishedDomain
      ) {
        const oldRef = db.doc(`publicWebsiteDomains/${prevDraftDomain}`);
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
        draftRevision: nextDraftRevision,
        publishedRevision,
        publishedAt: state.config.publishedAt
          ? Timestamp.fromDate(new Date(state.config.publishedAt))
          : null,
        unpublishedAt: state.config.unpublishedAt
          ? Timestamp.fromDate(new Date(state.config.unpublishedAt))
          : null,
        customDomain: nextCustomDomain,
        customDomainVerification: nextVerification,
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
          mediaSlotVersions: state.config.branding.mediaSlotVersions,
          galleryOrder: nextGalleryOrder,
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
          draftRevision: nextDraftRevision,
          showPricing: params.input.visibility.showPricing,
          showBranches: params.input.visibility.showBranches,
          showInquiryForm: params.input.visibility.showInquiryForm,
          customDomain: nextCustomDomain,
        },
        createdAt: now,
      });

      return mapWebsiteConfigRecord(params.tenantId, state.tenantName, payload);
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
    const publishedRef = db.doc(
      `tenants/${params.tenantId}/websiteConfig/published`
    );

    const currentDraftRevision = Math.max(1, readDraftRevision(state.rawDraft));
    const prevPublishedDomain = state.publishedConfig?.customDomain ?? null;
    const nextDomain = state.config.customDomain;

    const payload: Record<string, unknown> = {
      tenantId: params.tenantId,
      published: params.publish,
      draftRevision: currentDraftRevision,
      publishedRevision: params.publish ? currentDraftRevision : null,
      publishedAt: params.publish
        ? now
        : state.config.publishedAt
          ? Timestamp.fromDate(new Date(state.config.publishedAt))
          : null,
      unpublishedAt: params.publish ? null : now,
      customDomain: state.config.customDomain,
      customDomainVerification: state.config.customDomainVerification,
      branding: state.config.branding,
      contact: state.config.contact,
      visibility: state.config.visibility,
      seo: state.config.seo,
      highlights: state.config.highlights,
      branchOverrides: state.config.branchOverrides,
      productSections: state.config.productSections,
      updatedByUid: params.actorUid,
      updatedAt: now,
    };

    const previousPublishedMediaPaths = new Set<string>(
      Object.values(state.publishedConfig?.branding.mediaSlots ?? {}).filter(
        (v): v is string => typeof v === 'string' && v.length > 0
      )
    );
    const nextPublishedMediaPaths = new Set<string>(
      Object.values(state.config.branding.mediaSlots).filter(
        (v): v is string => typeof v === 'string' && v.length > 0
      )
    );

    await db.runTransaction(async (tx) => {
      const oldDomainRef =
        params.publish &&
        prevPublishedDomain &&
        prevPublishedDomain !== nextDomain
          ? db.doc(`publicWebsiteDomains/${prevPublishedDomain}`)
          : null;
      const oldSnap = oldDomainRef ? await tx.get(oldDomainRef) : null;

      tx.set(configRef, payload);
      if (params.publish) {
        tx.set(publishedRef, payload);
      } else {
        tx.delete(publishedRef);
      }

      if (
        oldDomainRef &&
        oldSnap?.exists &&
        String((oldSnap.data() as Record<string, unknown>).tenantId) ===
          params.tenantId
      ) {
        tx.delete(oldDomainRef);
      }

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
          customDomain: nextDomain,
        },
        createdAt: now,
      });
    });

    const mapped = mapWebsiteConfigRecord(
      params.tenantId,
      state.tenantName,
      payload
    );

    if (params.publish && state.tenantStatus === 'active') {
      await this.snapshots.writePublishedSnapshot({
        tenantId: params.tenantId,
        tenantSlug: state.tenantSlug,
        enabledProducts: state.enabledProducts,
        publishedConfig: mapped,
        branches: state.branches,
        previousPublishedDomain: prevPublishedDomain,
      });

      for (const oldPath of previousPublishedMediaPaths) {
        if (!nextPublishedMediaPaths.has(oldPath)) {
          await this.storage.deletePrivateObjectBestEffort({
            tenantId: params.tenantId,
            objectPath: oldPath,
          });
        }
      }
    } else {
      await this.snapshots.deletePublishedSnapshot({
        tenantId: params.tenantId,
        tenantSlug: state.tenantSlug,
        domains: [prevPublishedDomain, nextDomain],
        markTenantInactive: state.tenantStatus !== 'active',
      });
    }

    return mapped;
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
    version: string;
    updatedAt: string;
  }> {
    const validated = validatePrivateImageUpload({
      rawContentType: params.rawContentType,
      buffer: params.buffer,
    });
    const state = await this.loadTenantWebsiteState(params.tenantId);
    const version = randomUUID().slice(0, 12);
    const assetPath = `tenants/${params.tenantId}/website-media/${params.slot}-${version}.${validated.extension}`;

    await this.storage.putPrivateObject({
      tenantId: params.tenantId,
      objectPath: assetPath,
      contentType: validated.contentType,
      buffer: validated.buffer,
    });

    const previousDraftPath = state.config.branding.mediaSlots[params.slot];
    const livePublishedPath =
      state.publishedConfig?.branding.mediaSlots[params.slot];
    if (
      previousDraftPath &&
      previousDraftPath !== assetPath &&
      previousDraftPath !== livePublishedPath
    ) {
      await this.storage.deletePrivateObjectBestEffort({
        tenantId: params.tenantId,
        objectPath: previousDraftPath,
      });
    }

    const db = this.firebase.firestore;
    const now = Timestamp.now();
    const nextDraftRevision = readDraftRevision(state.rawDraft) + 1;
    const publishedRevision = readPublishedRevision(state.rawDraft);
    const nextMediaSlots = {
      ...state.config.branding.mediaSlots,
      [params.slot]: assetPath,
    };
    const nextMediaSlotVersions = {
      ...state.config.branding.mediaSlotVersions,
      [params.slot]: version,
    };

    await db.runTransaction(async (tx) => {
      tx.set(db.doc(`tenants/${params.tenantId}/websiteConfig/default`), {
        tenantId: params.tenantId,
        published: state.config.published,
        draftRevision: nextDraftRevision,
        publishedRevision,
        publishedAt: state.config.publishedAt
          ? Timestamp.fromDate(new Date(state.config.publishedAt))
          : null,
        unpublishedAt: state.config.unpublishedAt
          ? Timestamp.fromDate(new Date(state.config.unpublishedAt))
          : null,
        customDomain: state.config.customDomain,
        customDomainVerification: state.config.customDomainVerification,
        branding: {
          ...state.config.branding,
          mediaSlots: nextMediaSlots,
          mediaSlotVersions: nextMediaSlotVersions,
        },
        contact: state.config.contact,
        visibility: state.config.visibility,
        seo: state.config.seo,
        highlights: state.config.highlights,
        branchOverrides: state.config.branchOverrides,
        productSections: state.config.productSections,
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
          version,
          contentType: validated.contentType,
        },
        createdAt: now,
      });
    });

    return {
      slot: params.slot,
      assetPath,
      version,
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
    const existingDraftPath = state.config.branding.mediaSlots[params.slot];
    const livePublishedPath =
      state.publishedConfig?.branding.mediaSlots[params.slot];

    if (existingDraftPath && existingDraftPath !== livePublishedPath) {
      await this.storage.deletePrivateObjectBestEffort({
        tenantId: params.tenantId,
        objectPath: existingDraftPath,
      });
    }

    const nextMediaSlots = { ...state.config.branding.mediaSlots };
    delete nextMediaSlots[params.slot];
    const nextMediaSlotVersions = {
      ...state.config.branding.mediaSlotVersions,
    };
    delete nextMediaSlotVersions[params.slot];

    const db = this.firebase.firestore;
    const now = Timestamp.now();
    const nextDraftRevision = readDraftRevision(state.rawDraft) + 1;
    const publishedRevision = readPublishedRevision(state.rawDraft);

    await db.runTransaction(async (tx) => {
      tx.set(db.doc(`tenants/${params.tenantId}/websiteConfig/default`), {
        tenantId: params.tenantId,
        published: state.config.published,
        draftRevision: nextDraftRevision,
        publishedRevision,
        publishedAt: state.config.publishedAt
          ? Timestamp.fromDate(new Date(state.config.publishedAt))
          : null,
        unpublishedAt: state.config.unpublishedAt
          ? Timestamp.fromDate(new Date(state.config.unpublishedAt))
          : null,
        customDomain: state.config.customDomain,
        customDomainVerification: state.config.customDomainVerification,
        branding: {
          ...state.config.branding,
          mediaSlots: nextMediaSlots,
          mediaSlotVersions: nextMediaSlotVersions,
        },
        contact: state.config.contact,
        visibility: state.config.visibility,
        seo: state.config.seo,
        highlights: state.config.highlights,
        branchOverrides: state.config.branchOverrides,
        productSections: state.config.productSections,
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

  async getTenantPreview(tenantId: string): Promise<PublicWebsitePayload> {
    const state = await this.loadTenantWebsiteState(tenantId);
    return this.snapshots.buildProjectedPayloadFromConfig({
      tenantId,
      tenantSlug: state.tenantSlug,
      enabledProducts: state.enabledProducts,
      config: state.config,
      branches: state.branches,
      mediaBasePath: `/v1/tenants/${encodeURIComponent(tenantId)}/website/media`,
    });
  }

  async verifyCustomDomainOwnership(params: {
    tenantId: string;
    actorUid: string;
    requestId: string;
  }): Promise<{
    customDomain: string;
    verification: TenantCustomDomainVerification;
  }> {
    const db = this.firebase.firestore;
    const state = await this.loadTenantWebsiteState(params.tenantId);
    const customDomain = state.config.customDomain;
    if (!customDomain) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Configure a custom domain before verifying ownership',
      });
    }

    let txtHost = state.config.customDomainVerification.txtHost;
    let txtValue = state.config.customDomainVerification.txtValue;
    if (!txtHost || !txtValue) {
      const challenge = buildCustomDomainVerificationChallenge(
        customDomain,
        randomBytes(16).toString('hex')
      );
      txtHost = challenge.txtHost;
      txtValue = challenge.txtValue;
    }

    let matched = false;
    let lastError: string | null = null;
    try {
      const records = await this.dnsResolver.resolveTxtRecords(txtHost);
      matched = matchesCustomDomainTxtRecords(records, txtValue);
      if (!matched) {
        lastError =
          'Expected DNS TXT verification record was not found at the verification host';
      }
    } catch {
      matched = false;
      lastError = 'DNS TXT lookup failed for the verification host';
    }

    const now = Timestamp.now();
    const nowIso = now.toDate().toISOString();
    const nextVerification: TenantCustomDomainVerification = matched
      ? {
          status: 'verified',
          txtHost,
          txtValue,
          verifiedAt: nowIso,
          lastCheckedAt: nowIso,
          lastError: null,
        }
      : {
          status: 'pending',
          txtHost,
          txtValue,
          verifiedAt: null,
          lastCheckedAt: nowIso,
          lastError,
        };

    const configRef = db.doc(
      `tenants/${params.tenantId}/websiteConfig/default`
    );
    const publishedRef = db.doc(
      `tenants/${params.tenantId}/websiteConfig/published`
    );
    const domainRef = db.doc(`publicWebsiteDomains/${customDomain}`);

    await db.runTransaction(async (tx) => {
      const [publishedSnap, domainSnap] = await Promise.all([
        tx.get(publishedRef),
        tx.get(domainRef),
      ]);

      tx.set(
        configRef,
        {
          customDomainVerification: nextVerification,
          updatedByUid: params.actorUid,
          updatedAt: now,
        },
        { merge: true }
      );

      if (publishedSnap.exists) {
        const pubData = publishedSnap.data() as Record<string, unknown>;
        if (nullableTrim(pubData.customDomain) === customDomain) {
          tx.set(
            publishedRef,
            {
              customDomainVerification: nextVerification,
              updatedAt: now,
            },
            { merge: true }
          );
        }
      }

      if (
        domainSnap.exists &&
        String((domainSnap.data() as Record<string, unknown>).tenantId) ===
          params.tenantId
      ) {
        tx.set(
          domainRef,
          {
            verified: matched,
            verifiedAt: matched ? now : null,
            updatedAt: now,
          },
          { merge: true }
        );
      }

      const auditId = randomUUID();
      tx.set(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
        eventId: auditId,
        actorUid: params.actorUid,
        action: matched
          ? 'tenant.website.custom_domain_verified'
          : 'tenant.website.custom_domain_verification_failed',
        targetType: 'website',
        targetId: customDomain,
        tenantId: params.tenantId,
        requestId: params.requestId,
        metadata: {
          customDomain,
          status: nextVerification.status,
        },
        createdAt: now,
      });
    });

    this.snapshots.invalidateCache({
      tenantId: params.tenantId,
      domains: [customDomain],
    });

    return {
      customDomain,
      verification: nextVerification,
    };
  }

  async resolveCustomDomain(host: string): Promise<{
    tenantSlug: string;
    customDomain: string;
  }> {
    return this.snapshots.resolvePublishedCustomDomain(host);
  }

  async getPublicSiteBySlug(slug: string): Promise<{
    site: PublicWebsitePayload;
    version: string;
  }> {
    const snapshot = await this.snapshots.getPublishedSnapshotBySlug(slug);
    return {
      site: snapshot.site,
      version: snapshot.version,
    };
  }

  async readPublicMediaBySlug(
    slug: string,
    slot: WebsiteMediaSlot
  ): Promise<{ buffer: Buffer; contentType: string; version: string }> {
    return this.snapshots.readPublishedMediaBySlug(slug, slot);
  }
}
