import {
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Timestamp } from 'firebase-admin/firestore';
import type { BranchRecord } from '../../business/branches/branches.types';
import { PublicWebsiteRegistry } from '../../business/websites/public-website-registry.service';
import {
  createDefaultCustomDomainVerification,
  createDefaultWebsiteConfig,
  DEFAULT_ACCENT_COLOR,
  DEFAULT_INQUIRY_CTA_LABEL,
  DEFAULT_PRIMARY_COLOR,
  isWebsiteMediaSlot,
  normalizeCustomDomain,
  normalizeGalleryOrder,
  normalizeHexColor,
  normalizeSafeHttpUrl,
  projectPublicWebsitePayload,
} from '../../business/websites/website-policy';
import type {
  PublicWebsitePayload,
  TenantCustomDomainVerification,
  TenantWebsiteBranchOverride,
  TenantWebsiteConfigRecord,
  TenantWebsiteHighlight,
  WebsiteMediaSlot,
} from '../../business/websites/website.types';
import {
  isValidTenantSlug,
  validateTenantCustomDomain,
} from '../../config/domain-policy';
import type { AppEnv } from '../../config/env';
import { CdnCachePurgeService } from '../cdn/cdn-cache-purge.service';
import { APP_ENV_TOKEN, FirebaseService } from './firebase.service';
import { mapSubscription, mapTenant, toIsoString } from './firestore-helpers';
import { PrivateStorageService } from './private-storage.service';

export type PublicWebsiteSnapshotMediaEntry = {
  assetPath: string;
  version: string;
};

export type PublicWebsiteSnapshotRecord = {
  tenantId: string;
  slug: string;
  customDomain: string | null;
  version: string;
  site: PublicWebsitePayload;
  mediaSlots: Partial<
    Record<WebsiteMediaSlot, PublicWebsiteSnapshotMediaEntry>
  >;
  generatedAt: string;
};

export type PublicDomainResolutionRecord = {
  tenantSlug: string;
  customDomain: string;
};

type CachedEntry<V> = {
  value: V;
  expiresAtMs: number;
};

export class BoundedTtlCache<V> {
  private readonly entries = new Map<string, CachedEntry<V>>();
  private readonly inFlight = new Map<string, Promise<V>>();

  constructor(
    private readonly maxEntries: number,
    private readonly ttlMs: number,
    private readonly nowFn: () => number = () => Date.now()
  ) {}

  get(key: string): { hit: true; value: V } | { hit: false } {
    const entry = this.entries.get(key);
    if (!entry) {
      return { hit: false };
    }
    if (entry.expiresAtMs <= this.nowFn()) {
      this.entries.delete(key);
      return { hit: false };
    }
    this.entries.delete(key);
    this.entries.set(key, entry);
    return { hit: true, value: entry.value };
  }

  set(key: string, value: V): void {
    if (this.entries.has(key)) {
      this.entries.delete(key);
    }
    this.entries.set(key, {
      value,
      expiresAtMs: this.nowFn() + this.ttlMs,
    });
    while (this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      this.entries.delete(oldestKey);
    }
  }

  delete(key: string): void {
    this.entries.delete(key);
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }

  async getOrLoad(key: string, loader: () => Promise<V>): Promise<V> {
    const cached = this.get(key);
    if (cached.hit) {
      return cached.value;
    }
    const pending = this.inFlight.get(key);
    if (pending) {
      return pending;
    }
    const promise = loader()
      .then((value) => {
        this.set(key, value);
        return value;
      })
      .finally(() => {
        if (this.inFlight.get(key) === promise) {
          this.inFlight.delete(key);
        }
      });
    this.inFlight.set(key, promise);
    return promise;
  }
}

type MediaCacheValue = {
  buffer: Buffer;
  contentType: string;
  version: string;
  slug: string;
};

type MediaCacheEntry = {
  value: MediaCacheValue;
  bytes: number;
  expiresAtMs: number;
};

export class BoundedMediaByteCache {
  private readonly entries = new Map<string, MediaCacheEntry>();
  private readonly inFlight = new Map<string, Promise<MediaCacheValue>>();
  private totalBytes = 0;

  constructor(
    private readonly maxBytes: number,
    private readonly ttlMs: number,
    private readonly nowFn: () => number = () => Date.now()
  ) {}

  get(key: string): MediaCacheValue | null {
    const entry = this.entries.get(key);
    if (!entry) {
      return null;
    }
    if (entry.expiresAtMs <= this.nowFn()) {
      this.delete(key);
      return null;
    }
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key: string, value: MediaCacheValue): void {
    const bytes = value.buffer.byteLength;
    if (bytes > this.maxBytes) {
      return;
    }
    if (this.entries.has(key)) {
      this.delete(key);
    }
    while (this.totalBytes + bytes > this.maxBytes && this.entries.size > 0) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      this.delete(oldestKey);
    }
    this.entries.set(key, {
      value,
      bytes,
      expiresAtMs: this.nowFn() + this.ttlMs,
    });
    this.totalBytes += bytes;
  }

  delete(key: string): void {
    const existing = this.entries.get(key);
    if (existing) {
      this.totalBytes -= existing.bytes;
      this.entries.delete(key);
    }
  }

  deleteBySlug(slug: string): void {
    for (const [key, entry] of [...this.entries.entries()]) {
      if (entry.value.slug === slug) {
        this.delete(key);
      }
    }
  }

  clear(): void {
    this.entries.clear();
    this.totalBytes = 0;
  }

  async getOrLoad(
    key: string,
    loader: () => Promise<MediaCacheValue>
  ): Promise<MediaCacheValue> {
    const cached = this.get(key);
    if (cached) {
      return cached;
    }
    const pending = this.inFlight.get(key);
    if (pending) {
      return pending;
    }
    const promise = loader()
      .then((value) => {
        this.set(key, value);
        return value;
      })
      .finally(() => {
        if (this.inFlight.get(key) === promise) {
          this.inFlight.delete(key);
        }
      });
    this.inFlight.set(key, promise);
    return promise;
  }
}

function nullableTrim(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function mapBranchRecordForWebsite(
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

export function mapWebsiteConfigRecord(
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

  const mediaSlotVersions: Partial<Record<WebsiteMediaSlot, string>> = {};
  if (
    brandingRaw.mediaSlotVersions &&
    typeof brandingRaw.mediaSlotVersions === 'object'
  ) {
    for (const [key, val] of Object.entries(
      brandingRaw.mediaSlotVersions as Record<string, unknown>
    )) {
      if (
        isWebsiteMediaSlot(key) &&
        mediaSlots[key] &&
        typeof val === 'string' &&
        val.trim()
      ) {
        mediaSlotVersions[key] = val.trim();
      }
    }
  }

  const galleryOrder = normalizeGalleryOrder(
    Array.isArray(brandingRaw.galleryOrder)
      ? (brandingRaw.galleryOrder as string[])
      : undefined
  );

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

  const published = raw.published === true;
  const draftRevision =
    typeof raw.draftRevision === 'number' && Number.isFinite(raw.draftRevision)
      ? Math.trunc(raw.draftRevision)
      : 0;
  const publishedRevision =
    typeof raw.publishedRevision === 'number' &&
    Number.isFinite(raw.publishedRevision)
      ? Math.trunc(raw.publishedRevision)
      : null;

  const customDomain = normalizeCustomDomain(nullableTrim(raw.customDomain));
  const rawVerification =
    raw.customDomainVerification &&
    typeof raw.customDomainVerification === 'object'
      ? (raw.customDomainVerification as Record<string, unknown>)
      : null;

  let customDomainVerification: TenantCustomDomainVerification;
  if (!customDomain) {
    customDomainVerification = createDefaultCustomDomainVerification();
  } else if (rawVerification) {
    const rawStatus = rawVerification.status;
    const status =
      rawStatus === 'verified' || rawStatus === 'pending'
        ? rawStatus
        : 'pending';
    customDomainVerification = {
      status,
      txtHost: nullableTrim(rawVerification.txtHost),
      txtValue: nullableTrim(rawVerification.txtValue),
      verifiedAt: rawVerification.verifiedAt
        ? toIsoString(rawVerification.verifiedAt)
        : null,
      lastCheckedAt: rawVerification.lastCheckedAt
        ? toIsoString(rawVerification.lastCheckedAt)
        : null,
      lastError: nullableTrim(rawVerification.lastError),
    };
  } else {
    customDomainVerification = {
      status: 'pending',
      txtHost: null,
      txtValue: null,
      verifiedAt: null,
      lastCheckedAt: null,
      lastError: null,
    };
  }

  return {
    tenantId,
    published,
    hasUnpublishedChanges:
      published &&
      publishedRevision !== null &&
      draftRevision > publishedRevision,
    publishedAt: raw.publishedAt ? toIsoString(raw.publishedAt) : null,
    unpublishedAt: raw.unpublishedAt ? toIsoString(raw.unpublishedAt) : null,
    customDomain,
    customDomainVerification,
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
      mediaSlotVersions,
      galleryOrder,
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

const SNAPSHOT_CACHE_MAX_ENTRIES = 500;
const SNAPSHOT_CACHE_TTL_MS = 30_000;
const DOMAIN_CACHE_MAX_ENTRIES = 500;
const DOMAIN_CACHE_TTL_MS = 15_000;
const MEDIA_CACHE_MAX_BYTES = 32 * 1024 * 1024;
const MEDIA_CACHE_TTL_MS = 30_000;

@Injectable()
export class PublicWebsiteSnapshotService {
  private readonly snapshotCache =
    new BoundedTtlCache<PublicWebsiteSnapshotRecord | null>(
      SNAPSHOT_CACHE_MAX_ENTRIES,
      SNAPSHOT_CACHE_TTL_MS
    );
  private readonly domainCache =
    new BoundedTtlCache<PublicDomainResolutionRecord | null>(
      DOMAIN_CACHE_MAX_ENTRIES,
      DOMAIN_CACHE_TTL_MS
    );
  private readonly mediaCache = new BoundedMediaByteCache(
    MEDIA_CACHE_MAX_BYTES,
    MEDIA_CACHE_TTL_MS
  );
  private readonly tenantIndex = new Map<
    string,
    { slug: string; domains: Set<string> }
  >();

  constructor(
    @Inject(FirebaseService) private readonly firebase: FirebaseService,
    @Inject(PrivateStorageService)
    private readonly storage: PrivateStorageService,
    @Inject(PublicWebsiteRegistry)
    private readonly productRegistry: PublicWebsiteRegistry,
    @Inject(APP_ENV_TOKEN) private readonly env: AppEnv,
    @Optional()
    @Inject(CdnCachePurgeService)
    private readonly cdnPurge?: CdnCachePurgeService
  ) {}

  private trackTenantIndex(
    tenantId: string,
    slug: string,
    domain: string | null
  ): void {
    const existing = this.tenantIndex.get(tenantId);
    if (existing) {
      existing.slug = slug;
      if (domain) {
        existing.domains.add(domain);
      }
      return;
    }
    const domains = new Set<string>();
    if (domain) {
      domains.add(domain);
    }
    this.tenantIndex.set(tenantId, { slug, domains });
  }

  invalidateCache(params: {
    tenantId?: string;
    slug?: string | null;
    domains?: ReadonlyArray<string | null | undefined>;
  }): void {
    const slugs = new Set<string>();
    const domains = new Set<string>();

    if (params.slug) {
      slugs.add(params.slug.trim().toLowerCase());
    }
    for (const d of params.domains ?? []) {
      const normalized = normalizeCustomDomain(d);
      if (normalized) {
        domains.add(normalized);
      }
    }
    if (params.tenantId) {
      const tracked = this.tenantIndex.get(params.tenantId);
      if (tracked) {
        slugs.add(tracked.slug);
        for (const d of tracked.domains) {
          domains.add(d);
        }
      }
    }

    for (const slug of slugs) {
      this.snapshotCache.delete(slug);
      this.mediaCache.deleteBySlug(slug);
    }
    for (const domain of domains) {
      this.domainCache.delete(domain);
    }
  }

  async buildProjectedPayloadFromConfig(params: {
    tenantId: string;
    tenantSlug: string;
    enabledProducts: readonly string[];
    config: TenantWebsiteConfigRecord;
    branches: readonly BranchRecord[];
    mediaBasePath: string;
  }): Promise<PublicWebsitePayload> {
    const activeBranches = params.branches.filter((b) => b.status === 'active');
    const activeBranchNames: Record<string, string> = {};
    for (const branch of activeBranches) {
      activeBranchNames[branch.branchId] = branch.name;
    }

    const visibleBranchIds = activeBranches
      .filter((b) => {
        const override = params.config.branchOverrides[b.branchId];
        return !override || override.visible !== false;
      })
      .map((b) => b.branchId);

    const productSections = await this.productRegistry.buildProductSections({
      tenantId: params.tenantId,
      enabledProducts: params.enabledProducts,
      showBranches: params.config.visibility.showBranches,
      visibleBranchIds,
      activeBranchNames,
      showPricing: params.config.visibility.showPricing,
      productSections: params.config.productSections,
    });

    return projectPublicWebsitePayload({
      slug: params.tenantSlug,
      config: params.config,
      activeBranches,
      productSections,
      mediaBasePath: params.mediaBasePath,
    });
  }

  async writePublishedSnapshot(params: {
    tenantId: string;
    tenantSlug: string;
    enabledProducts: readonly string[];
    publishedConfig: TenantWebsiteConfigRecord;
    branches: readonly BranchRecord[];
    previousPublishedDomain?: string | null;
  }): Promise<PublicWebsiteSnapshotRecord> {
    const db = this.firebase.firestore;
    const normalizedSlug = params.tenantSlug.trim().toLowerCase();
    const mediaBasePath = `/v1/public/sites/${encodeURIComponent(normalizedSlug)}/media`;

    const site = await this.buildProjectedPayloadFromConfig({
      tenantId: params.tenantId,
      tenantSlug: normalizedSlug,
      enabledProducts: params.enabledProducts,
      config: { ...params.publishedConfig, published: true },
      branches: params.branches,
      mediaBasePath,
    });

    const mediaSlots: Partial<
      Record<WebsiteMediaSlot, PublicWebsiteSnapshotMediaEntry>
    > = {};
    for (const [slot, assetPath] of Object.entries(
      params.publishedConfig.branding.mediaSlots
    )) {
      if (
        isWebsiteMediaSlot(slot) &&
        typeof assetPath === 'string' &&
        assetPath
      ) {
        mediaSlots[slot] = {
          assetPath,
          version:
            params.publishedConfig.branding.mediaSlotVersions[slot] || 'v1',
        };
      }
    }

    const now = Timestamp.now();
    const version = `${now.toMillis()}`;
    const snapshot: PublicWebsiteSnapshotRecord = {
      tenantId: params.tenantId,
      slug: normalizedSlug,
      customDomain: params.publishedConfig.customDomain,
      version,
      site,
      mediaSlots,
      generatedAt: now.toDate().toISOString(),
    };

    const batch = db.batch();
    batch.set(db.doc(`publicWebsiteSnapshots/${normalizedSlug}`), snapshot);

    const prevDomain = normalizeCustomDomain(params.previousPublishedDomain);
    const nextDomain = normalizeCustomDomain(
      params.publishedConfig.customDomain
    );

    if (nextDomain) {
      batch.set(
        db.doc(`publicWebsiteDomains/${nextDomain}`),
        {
          customDomain: nextDomain,
          tenantId: params.tenantId,
          tenantSlug: normalizedSlug,
          published: true,
          tenantActive: true,
          verified:
            params.publishedConfig.customDomainVerification.status ===
            'verified',
          updatedAt: now,
        },
        { merge: true }
      );
    }

    if (prevDomain && prevDomain !== nextDomain) {
      const prevDomainSnap = await db
        .doc(`publicWebsiteDomains/${prevDomain}`)
        .get();
      if (
        prevDomainSnap.exists &&
        String((prevDomainSnap.data() as Record<string, unknown>).tenantId) ===
          params.tenantId
      ) {
        batch.set(
          db.doc(`publicWebsiteDomains/${prevDomain}`),
          {
            published: false,
            updatedAt: now,
          },
          { merge: true }
        );
      }
    }

    await batch.commit();
    this.trackTenantIndex(params.tenantId, normalizedSlug, nextDomain);
    this.invalidateCache({
      tenantId: params.tenantId,
      slug: normalizedSlug,
      domains: [prevDomain, nextDomain],
    });
    await this.cdnPurge?.purgeTenantPublicWebsite({
      slug: normalizedSlug,
      domains: [prevDomain, nextDomain],
    });
    return snapshot;
  }

  async deletePublishedSnapshot(params: {
    tenantId: string;
    tenantSlug: string;
    domains?: ReadonlyArray<string | null | undefined>;
    markTenantInactive?: boolean;
  }): Promise<void> {
    const db = this.firebase.firestore;
    const normalizedSlug = params.tenantSlug.trim().toLowerCase();
    const now = Timestamp.now();

    const batch = db.batch();
    batch.delete(db.doc(`publicWebsiteSnapshots/${normalizedSlug}`));

    const uniqueDomains = new Set<string>();
    for (const d of params.domains ?? []) {
      const normalized = normalizeCustomDomain(d);
      if (normalized) {
        uniqueDomains.add(normalized);
      }
    }

    for (const domain of uniqueDomains) {
      const ref = db.doc(`publicWebsiteDomains/${domain}`);
      const snap = await ref.get();
      if (
        snap.exists &&
        String((snap.data() as Record<string, unknown>).tenantId) ===
          params.tenantId
      ) {
        batch.set(
          ref,
          {
            ...(params.markTenantInactive
              ? { tenantActive: false }
              : { published: false }),
            updatedAt: now,
          },
          { merge: true }
        );
      }
    }

    await batch.commit();
    this.invalidateCache({
      tenantId: params.tenantId,
      slug: normalizedSlug,
      domains: [...uniqueDomains],
    });
    await this.cdnPurge?.purgeTenantPublicWebsite({
      slug: normalizedSlug,
      domains: [...uniqueDomains],
    });
  }

  async rebuildPublishedSnapshotForTenant(tenantId: string): Promise<void> {
    const db = this.firebase.firestore;
    const [tenantSnap, subSnap, publishedSnap, draftSnap, branchesSnap] =
      await Promise.all([
        db.doc(`tenants/${tenantId}`).get(),
        db.doc(`tenants/${tenantId}/subscriptions/current`).get(),
        db.doc(`tenants/${tenantId}/websiteConfig/published`).get(),
        db.doc(`tenants/${tenantId}/websiteConfig/default`).get(),
        db
          .collection(`tenants/${tenantId}/branches`)
          .orderBy('createdAt', 'asc')
          .get(),
      ]);

    if (!tenantSnap.exists) {
      this.invalidateCache({ tenantId });
      return;
    }

    const tenant = mapTenant(
      tenantSnap.id,
      tenantSnap.data() as Record<string, unknown>
    );
    const publishedData = publishedSnap.exists
      ? (publishedSnap.data() as Record<string, unknown>)
      : null;
    const draftData = draftSnap.exists
      ? (draftSnap.data() as Record<string, unknown>)
      : null;

    const draftDomain = draftData
      ? normalizeCustomDomain(nullableTrim(draftData.customDomain))
      : null;
    const publishedDomain = publishedData
      ? normalizeCustomDomain(nullableTrim(publishedData.customDomain))
      : null;

    if (tenant.status !== 'active') {
      await this.deletePublishedSnapshot({
        tenantId,
        tenantSlug: tenant.slug,
        domains: [publishedDomain, draftDomain],
        markTenantInactive: true,
      });
      return;
    }

    if (!publishedData || publishedData.published !== true) {
      await this.deletePublishedSnapshot({
        tenantId,
        tenantSlug: tenant.slug,
        domains: [publishedDomain, draftDomain],
      });
      return;
    }

    const sub = subSnap.exists
      ? mapSubscription(tenantId, subSnap.data() as Record<string, unknown>)
      : null;
    const publishedConfig = mapWebsiteConfigRecord(
      tenantId,
      tenant.name,
      publishedData
    );
    const branches = branchesSnap.docs.map((doc) =>
      mapBranchRecordForWebsite(
        tenantId,
        doc.id,
        doc.data() as Record<string, unknown>
      )
    );

    await this.writePublishedSnapshot({
      tenantId,
      tenantSlug: tenant.slug,
      enabledProducts: sub?.enabledProducts ?? [],
      publishedConfig,
      branches,
    });
  }

  async revokePublishedSnapshotForTenant(tenantId: string): Promise<void> {
    const db = this.firebase.firestore;
    const [tenantSnap, publishedSnap, draftSnap] = await Promise.all([
      db.doc(`tenants/${tenantId}`).get(),
      db.doc(`tenants/${tenantId}/websiteConfig/published`).get(),
      db.doc(`tenants/${tenantId}/websiteConfig/default`).get(),
    ]);

    if (!tenantSnap.exists) {
      this.invalidateCache({ tenantId });
      return;
    }

    const tenant = mapTenant(
      tenantSnap.id,
      tenantSnap.data() as Record<string, unknown>
    );
    const publishedDomain = publishedSnap.exists
      ? normalizeCustomDomain(
          nullableTrim(
            (publishedSnap.data() as Record<string, unknown>).customDomain
          )
        )
      : null;
    const draftDomain = draftSnap.exists
      ? normalizeCustomDomain(
          nullableTrim(
            (draftSnap.data() as Record<string, unknown>).customDomain
          )
        )
      : null;

    await this.deletePublishedSnapshot({
      tenantId,
      tenantSlug: tenant.slug,
      domains: [publishedDomain, draftDomain],
      markTenantInactive: true,
    });
  }

  async getPublishedSnapshotBySlug(
    slug: string
  ): Promise<PublicWebsiteSnapshotRecord> {
    const normalizedSlug = slug.trim().toLowerCase();
    if (
      !normalizedSlug ||
      !isValidTenantSlug(
        normalizedSlug,
        this.env.domainConfig.reservedSubdomains
      )
    ) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Public website not found',
      });
    }

    const record = await this.snapshotCache.getOrLoad(
      normalizedSlug,
      async () => {
        const snap = await this.firebase.firestore
          .doc(`publicWebsiteSnapshots/${normalizedSlug}`)
          .get();
        if (!snap.exists) {
          return null;
        }
        const data = snap.data() as PublicWebsiteSnapshotRecord;
        this.trackTenantIndex(data.tenantId, normalizedSlug, data.customDomain);
        return data;
      }
    );

    if (!record) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Public website not found',
      });
    }
    return record;
  }

  private async loadPublishedDomainResolution(
    normalized: string
  ): Promise<PublicDomainResolutionRecord | null> {
    return this.domainCache.getOrLoad(normalized, async () => {
      const snap = await this.firebase.firestore
        .doc(`publicWebsiteDomains/${normalized}`)
        .get();
      if (!snap.exists) {
        return null;
      }
      const data = snap.data() as Record<string, unknown>;
      const tenantId = String(data.tenantId ?? '');
      const tenantSlug = String(data.tenantSlug ?? '')
        .trim()
        .toLowerCase();
      const isPublished = data.published === true;
      const isTenantActive = data.tenantActive === true;
      const isVerified =
        !this.env.customDomainSecurity.verificationRequired ||
        data.verified === true;
      if (
        !tenantId ||
        !tenantSlug ||
        !isPublished ||
        !isTenantActive ||
        !isVerified
      ) {
        return null;
      }
      this.trackTenantIndex(tenantId, tenantSlug, normalized);
      return {
        tenantSlug,
        customDomain: normalized,
      };
    });
  }

  async resolvePublishedCustomDomain(
    host: string
  ): Promise<PublicDomainResolutionRecord> {
    const validated = validateTenantCustomDomain(host, this.env.domainConfig);
    if (!validated.valid || !validated.domain) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Custom domain not found',
      });
    }

    const resolution = await this.loadPublishedDomainResolution(
      validated.domain
    );

    if (!resolution) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Custom domain not found',
      });
    }
    return resolution;
  }

  async isPublishedCustomDomain(host: string): Promise<boolean> {
    const validated = validateTenantCustomDomain(host, this.env.domainConfig);
    if (!validated.valid || !validated.domain) {
      return false;
    }
    const resolution = await this.loadPublishedDomainResolution(
      validated.domain
    );
    return resolution !== null;
  }

  async readPublishedMediaBySlug(
    slug: string,
    slot: WebsiteMediaSlot
  ): Promise<{ buffer: Buffer; contentType: string; version: string }> {
    const snapshot = await this.getPublishedSnapshotBySlug(slug);
    const mediaEntry = snapshot.mediaSlots?.[slot];
    if (!mediaEntry?.assetPath) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Public website media not found',
      });
    }

    const cacheKey = `${snapshot.slug}:${slot}:${mediaEntry.version}`;
    const result = await this.mediaCache.getOrLoad(cacheKey, async () => {
      const obj = await this.storage.getPrivateObject({
        tenantId: snapshot.tenantId,
        objectPath: mediaEntry.assetPath,
      });
      return {
        buffer: obj.buffer,
        contentType: obj.contentType,
        version: mediaEntry.version,
        slug: snapshot.slug,
      };
    });

    return {
      buffer: result.buffer,
      contentType: result.contentType,
      version: result.version,
    };
  }
}
