import { randomBytes, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Timestamp } from 'firebase-admin/firestore';
import type { CustomerLinkRecord } from '../../foundation/access-control/access-policy';
import type { InvitationNotification } from '../../foundation/notifications/notification.port';
import {
  computePlatformOverview,
  type PlatformOverviewSummary,
  type PlatformOverviewTenantInput,
} from '../../foundation/tenants/platform-overview-policy';
import {
  type AuditLogRecord,
  FOUNDATION_TENANT_PERMISSIONS,
  OWNER_ROLE_ID,
  type OwnerInvitationSummary,
  PERMISSION_CATALOG_VERSION,
  type SubscriptionStatus,
  type TenantMembershipRecord,
  type TenantRecord,
  type TenantRoleRecord,
  type TenantSettingsRecord,
  type TenantStatus,
  type TenantSubscriptionRecord,
} from '../../foundation/tenants/tenant.types';
import {
  computeCanonicalRequestHash,
  computeIdempotencyScopeHash,
  hashInvitationToken,
  validateTenantLifecycleTransition,
} from '../../foundation/tenants/tenant-policy';
import { isValidTenantSlug } from '../../config/domain-policy';
import type { AppEnv } from '../../config/env';
import { APP_ENV_TOKEN, FirebaseService } from './firebase.service';
import { PublicWebsiteSnapshotService } from './public-website-snapshot.service';
import {
  DEFAULT_INVITE_TTL_HOURS,
  IDEMPOTENCY_TTL_MS,
  isActiveIdempotencyRecord,
  loadUserIdentityMap,
  mapAuditLog,
  mapInvitationSummary,
  mapMembership,
  mapProductEntitlementVersions,
  mapRole,
  mapSettings,
  mapSubscription,
  mapTenant,
  paginateFilteredFirestoreQuery,
  paginateFirestoreQuery,
  revalidatePlatformActorInTransaction,
  revalidateTenantActorInTransaction,
} from './firestore-helpers';

export type ProvisionTenantResponse = {
  tenant: TenantRecord;
  settings: TenantSettingsRecord;
  subscription: TenantSubscriptionRecord;
  invitation: OwnerInvitationSummary;
};

@Injectable()
export class TenantRepository {
  constructor(
    @Inject(FirebaseService) private readonly firebase: FirebaseService,
    @Inject(PublicWebsiteSnapshotService)
    private readonly publicWebsiteSnapshots: PublicWebsiteSnapshotService,
    @Inject(APP_ENV_TOKEN) private readonly env: AppEnv
  ) {}

  async provisionTenant(input: {
    name: string;
    slug: string;
    ownerEmail: string;
    timezone: string;
    currency: string;
    locale: string;
    planCode: string;
    subscriptionStatus: 'trial' | 'active';
    enabledProducts?: string[];
    expiresInHours?: number;
    actorUid: string;
    requestId: string;
    idempotencyKey: string;
  }): Promise<{
    replayed: boolean;
    body: ProvisionTenantResponse;
    notification?: InvitationNotification;
  }> {
    const normalizedEmail = input.ownerEmail.trim().toLowerCase();
    const normalizedSlug = input.slug.trim().toLowerCase();
    if (
      !isValidTenantSlug(
        normalizedSlug,
        this.env.domainConfig.reservedSubdomains
      )
    ) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Tenant slug is reserved and cannot be used',
      });
    }
    const normalizedProducts = [
      ...new Set(
        (input.enabledProducts ?? [])
          .map((p) => p.trim().toLowerCase())
          .filter(Boolean)
      ),
    ].sort();
    const scopeHash = computeIdempotencyScopeHash({
      actorUid: input.actorUid,
      routeKey: 'POST:/v1/platform/tenants',
      scopeId: 'platform',
      idempotencyKey: input.idempotencyKey,
    });
    const requestHash = computeCanonicalRequestHash({
      name: input.name,
      slug: normalizedSlug,
      ownerEmail: normalizedEmail,
      timezone: input.timezone,
      currency: input.currency,
      locale: input.locale,
      planCode: input.planCode,
      subscriptionStatus: input.subscriptionStatus,
      enabledProducts: normalizedProducts,
    });

    const idempotencyRef = this.firebase.firestore.doc(
      `idempotencyKeys/${scopeHash}`
    );
    const slugRef = this.firebase.firestore.doc(
      `tenantSlugs/${normalizedSlug}`
    );

    return this.firebase.firestore.runTransaction(async (tx) => {
      await revalidatePlatformActorInTransaction(
        this.firebase.firestore,
        tx,
        input.actorUid,
        'platform:tenants:create'
      );

      const [idempotencySnap, slugSnap] = await Promise.all([
        tx.get(idempotencyRef),
        tx.get(slugRef),
      ]);

      const now = Timestamp.now();
      if (isActiveIdempotencyRecord(idempotencySnap, now.toMillis())) {
        const storedHash = idempotencySnap.get('requestHash');
        if (storedHash !== requestHash) {
          throw new ConflictException({
            code: 'IDEMPOTENCY_CONFLICT',
            message:
              'Idempotency-Key was already used with a different request payload',
          });
        }
        return {
          replayed: true,
          body: idempotencySnap.get('responseBody') as ProvisionTenantResponse,
        };
      }

      if (slugSnap.exists) {
        throw new ConflictException({
          code: 'CONFLICT',
          message: 'Tenant slug is already in use',
        });
      }

      const ttlHours = input.expiresInHours ?? DEFAULT_INVITE_TTL_HOURS;
      const expiresAt = Timestamp.fromMillis(
        now.toMillis() + ttlHours * 60 * 60 * 1000
      );
      const idempotencyExpiresAt = Timestamp.fromMillis(
        now.toMillis() + IDEMPOTENCY_TTL_MS
      );

      const tenantId = randomUUID();
      const invitationId = randomUUID();
      const rawToken = randomBytes(32).toString('base64url');
      const tokenHash = hashInvitationToken(rawToken);
      const auditId = randomUUID();

      const tenantDoc = {
        tenantId,
        name: input.name,
        slug: normalizedSlug,
        status: 'pending' as const,
        activeOwnerCount: 0,
        createdByUid: input.actorUid,
        createdAt: now,
        updatedAt: now,
      };
      const ownerRoleDoc = {
        roleId: OWNER_ROLE_ID,
        tenantId,
        name: 'Owner',
        isSystem: true,
        permissions: [...FOUNDATION_TENANT_PERMISSIONS],
        catalogVersion: PERMISSION_CATALOG_VERSION,
        status: 'active' as const,
        createdByUid: input.actorUid,
        createdAt: now,
        updatedAt: now,
      };
      const subscriptionDoc = {
        subscriptionId: 'current',
        tenantId,
        planCode: input.planCode,
        status: input.subscriptionStatus,
        enabledProducts: normalizedProducts,
        productEntitlementVersions: {},
        effectiveFrom: now,
        effectiveUntil: null,
        updatedByUid: input.actorUid,
        updatedAt: now,
      };
      const settingsDoc = {
        settingId: 'general',
        tenantId,
        displayName: input.name,
        timezone: input.timezone,
        currency: input.currency,
        locale: input.locale,
        updatedByUid: input.actorUid,
        updatedAt: now,
      };
      const invitationDoc = {
        invitationId,
        tenantId,
        kind: 'owner_bootstrap' as const,
        recipientEmail: normalizedEmail,
        roleId: OWNER_ROLE_ID,
        scope: { type: 'tenant' as const },
        tokenHash,
        status: 'pending' as const,
        invitedByUid: input.actorUid,
        verificationNote: null,
        expiresAt,
        acceptedByUid: null,
        acceptedAt: null,
        createdAt: now,
      };

      const responseBody: ProvisionTenantResponse = {
        tenant: mapTenant(tenantId, tenantDoc),
        settings: mapSettings(tenantId, settingsDoc),
        subscription: mapSubscription(tenantId, subscriptionDoc),
        invitation: {
          invitationId,
          tenantId,
          kind: 'owner_bootstrap',
          recipientEmail: normalizedEmail,
          roleId: OWNER_ROLE_ID,
          status: 'pending',
          expiresAt: expiresAt.toDate().toISOString(),
          createdAt: now.toDate().toISOString(),
        },
      };

      tx.set(this.firebase.firestore.doc(`tenants/${tenantId}`), tenantDoc);
      tx.set(slugRef, { slug: normalizedSlug, tenantId, createdAt: now });
      tx.set(
        this.firebase.firestore.doc(`tenants/${tenantId}/roles/owner`),
        ownerRoleDoc
      );
      tx.set(
        this.firebase.firestore.doc(
          `tenants/${tenantId}/subscriptions/current`
        ),
        subscriptionDoc
      );
      tx.set(
        this.firebase.firestore.doc(`tenants/${tenantId}/settings/general`),
        settingsDoc
      );
      tx.set(
        this.firebase.firestore.doc(
          `tenants/${tenantId}/invitations/${invitationId}`
        ),
        invitationDoc
      );
      tx.set(this.firebase.firestore.doc(`invitationTokenIndex/${tokenHash}`), {
        tokenHash,
        tenantId,
        invitationId,
        status: 'pending',
        expiresAt,
        updatedAt: now,
      });
      tx.set(this.firebase.firestore.doc(`platformAuditLogs/${auditId}`), {
        eventId: auditId,
        actorUid: input.actorUid,
        action: 'tenant.provisioned',
        targetType: 'tenant',
        targetId: tenantId,
        tenantId,
        requestId: input.requestId,
        metadata: {
          planCode: input.planCode,
          subscriptionStatus: input.subscriptionStatus,
          invitationId,
        },
        createdAt: now,
      });
      tx.set(idempotencyRef, {
        scopeHash,
        requestHash,
        statusCode: 201,
        responseBody,
        createdAt: now,
        expiresAt: idempotencyExpiresAt,
      });

      return {
        replayed: false,
        body: responseBody,
        notification: {
          recipientEmail: normalizedEmail,
          tenantId,
          tenantName: input.name,
          invitationId,
          kind: 'owner_bootstrap',
          rawToken,
          expiresAt: expiresAt.toDate().toISOString(),
        },
      };
    });
  }

  private async hydrateTenantSubscriptions(
    tenants: TenantRecord[]
  ): Promise<TenantRecord[]> {
    if (tenants.length === 0) {
      return tenants;
    }
    const db = this.firebase.firestore;
    const refs = tenants.map((tenant) =>
      db.doc(`tenants/${tenant.tenantId}/subscriptions/current`)
    );
    const snaps = await db.getAll(...refs);
    return tenants.map((tenant, idx) => {
      const snap = snaps[idx];
      return {
        ...tenant,
        subscription: snap?.exists
          ? mapSubscription(
              tenant.tenantId,
              snap.data() as Record<string, unknown>
            )
          : null,
      };
    });
  }

  private async hydrateAuditLogIdentities(
    logs: AuditLogRecord[],
    includeTenantNames: boolean
  ): Promise<AuditLogRecord[]> {
    if (logs.length === 0) {
      return logs;
    }
    const db = this.firebase.firestore;
    const [userMap, tenantNameMap] = await Promise.all([
      loadUserIdentityMap(
        db,
        logs.map((log) => log.actorUid)
      ),
      includeTenantNames
        ? (async () => {
            const uniqueTenantIds = Array.from(
              new Set(
                logs
                  .map((log) => log.tenantId)
                  .filter((id): id is string => Boolean(id))
              )
            );
            const map = new Map<string, string>();
            if (uniqueTenantIds.length === 0) {
              return map;
            }
            const snaps = await db.getAll(
              ...uniqueTenantIds.map((id) => db.doc(`tenants/${id}`))
            );
            for (let i = 0; i < uniqueTenantIds.length; i += 1) {
              const snap = snaps[i];
              const id = uniqueTenantIds[i]!;
              if (snap?.exists && typeof snap.get('name') === 'string') {
                map.set(id, String(snap.get('name')));
              }
            }
            return map;
          })()
        : Promise.resolve(new Map<string, string>()),
    ]);

    return logs.map((log) => {
      const identity = userMap.get(log.actorUid);
      return {
        ...log,
        actorDisplayName: identity?.displayName ?? null,
        actorEmail: identity?.email ?? null,
        ...(includeTenantNames
          ? {
              tenantName: log.tenantId
                ? (tenantNameMap.get(log.tenantId) ?? null)
                : null,
            }
          : {}),
      };
    });
  }

  async listTenants(params: {
    status?: TenantStatus;
    subscriptionStatus?: SubscriptionStatus;
    planCode?: string;
    search?: string;
    limit: number;
    cursor?: string;
  }): Promise<{ items: TenantRecord[]; nextCursor: string | null }> {
    let query = this.firebase.firestore.collection('tenants') as
      FirebaseFirestore.CollectionReference | FirebaseFirestore.Query;
    if (params.status) {
      query = query.where('status', '==', params.status);
    }
    query = query.orderBy('createdAt', 'desc');

    const normalizedSearch = params.search?.trim().toLowerCase() ?? '';
    const normalizedPlan = params.planCode?.trim().toLowerCase() ?? '';
    const hasSubFilter = Boolean(params.subscriptionStatus || normalizedPlan);

    if (hasSubFilter) {
      const allSnap = await query.get();
      const allMapped = allSnap.docs.map((doc) =>
        mapTenant(doc.id, doc.data() as Record<string, unknown>)
      );
      const hydratedAll = await this.hydrateTenantSubscriptions(allMapped);
      const filtered = hydratedAll.filter((tenant) => {
        if (
          normalizedSearch.length > 0 &&
          !tenant.name.toLowerCase().includes(normalizedSearch) &&
          !tenant.slug.toLowerCase().includes(normalizedSearch) &&
          !tenant.tenantId.toLowerCase().includes(normalizedSearch)
        ) {
          return false;
        }
        if (
          params.subscriptionStatus &&
          tenant.subscription?.status !== params.subscriptionStatus
        ) {
          return false;
        }
        if (
          normalizedPlan &&
          (tenant.subscription?.planCode ?? '').toLowerCase() !== normalizedPlan
        ) {
          return false;
        }
        return true;
      });

      const startIndex = params.cursor
        ? Math.max(
            0,
            filtered.findIndex((t) => t.tenantId === params.cursor) + 1
          )
        : 0;
      const slice = filtered.slice(startIndex, startIndex + params.limit);
      const hasMore = startIndex + params.limit < filtered.length;
      return {
        items: slice,
        nextCursor: hasMore
          ? (slice[slice.length - 1]?.tenantId ?? null)
          : null,
      };
    }

    if (normalizedSearch.length > 0) {
      const paged = await paginateFilteredFirestoreQuery({
        firestore: this.firebase.firestore,
        baseQuery: query,
        collectionPath: 'tenants',
        limit: params.limit,
        cursor: params.cursor,
        mapDoc: mapTenant,
        isAuthorized: (tenant) =>
          !params.status || tenant.status === params.status,
        matchesFilter: (tenant) =>
          tenant.name.toLowerCase().includes(normalizedSearch) ||
          tenant.slug.toLowerCase().includes(normalizedSearch) ||
          tenant.tenantId.toLowerCase().includes(normalizedSearch),
        getItemId: (tenant) => tenant.tenantId,
      });
      return {
        items: await this.hydrateTenantSubscriptions(paged.items),
        nextCursor: paged.nextCursor,
      };
    }

    const paged = await paginateFirestoreQuery({
      firestore: this.firebase.firestore,
      query,
      collectionPath: 'tenants',
      limit: params.limit,
      cursor: params.cursor,
      validateCursor: (snap) =>
        !params.status || snap.get('status') === params.status,
      mapDoc: mapTenant,
    });
    return {
      items: await this.hydrateTenantSubscriptions(paged.items),
      nextCursor: paged.nextCursor,
    };
  }

  async getPlatformOverview(
    registeredProductKeys: readonly string[]
  ): Promise<PlatformOverviewSummary> {
    const tenantsSnap = await this.firebase.firestore
      .collection('tenants')
      .orderBy('createdAt', 'desc')
      .get();

    const tenants = tenantsSnap.docs.map((doc) =>
      mapTenant(doc.id, doc.data() as Record<string, unknown>)
    );
    const subByTenantId = new Map<string, TenantSubscriptionRecord | null>();

    const chunkSize = 200;
    for (let i = 0; i < tenants.length; i += chunkSize) {
      const slice = tenants.slice(i, i + chunkSize);
      const refs = slice.map((tenant) =>
        this.firebase.firestore.doc(
          `tenants/${tenant.tenantId}/subscriptions/current`
        )
      );
      const snaps =
        refs.length > 0 ? await this.firebase.firestore.getAll(...refs) : [];
      for (let idx = 0; idx < slice.length; idx++) {
        const tenant = slice[idx]!;
        const snap = snaps[idx];
        subByTenantId.set(
          tenant.tenantId,
          snap?.exists
            ? mapSubscription(
                tenant.tenantId,
                snap.data() as Record<string, unknown>
              )
            : null
        );
      }
    }

    const entries: PlatformOverviewTenantInput[] = tenants.map((tenant) => ({
      tenant,
      subscription: subByTenantId.get(tenant.tenantId) ?? null,
    }));

    return computePlatformOverview({
      entries,
      registeredProductKeys,
    });
  }

  async listTenantOwnerInvitations(
    tenantId: string
  ): Promise<OwnerInvitationSummary[]> {
    const tenantSnap = await this.firebase.firestore
      .doc(`tenants/${tenantId}`)
      .get();
    if (!tenantSnap.exists) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Tenant not found',
      });
    }

    const snap = await this.firebase.firestore
      .collection(`tenants/${tenantId}/invitations`)
      .orderBy('createdAt', 'desc')
      .limit(100)
      .get();

    const results: OwnerInvitationSummary[] = [];
    for (const doc of snap.docs) {
      const mapped = mapInvitationSummary(
        tenantId,
        doc.id,
        doc.data() as Record<string, unknown>
      );
      if (
        mapped.kind === 'owner_bootstrap' ||
        mapped.kind === 'owner_recovery'
      ) {
        results.push(mapped);
        if (results.length >= 50) {
          break;
        }
      }
    }
    return results;
  }

  async listTenantSubscriptionHistory(params: {
    tenantId: string;
    limit: number;
    cursor?: string;
  }): Promise<{ items: AuditLogRecord[]; nextCursor: string | null }> {
    const tenantSnap = await this.firebase.firestore
      .doc(`tenants/${params.tenantId}`)
      .get();
    if (!tenantSnap.exists) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Tenant not found',
      });
    }

    const baseQuery = this.firebase.firestore
      .collection('platformAuditLogs')
      .where('tenantId', '==', params.tenantId)
      .orderBy('createdAt', 'desc');

    return paginateFilteredFirestoreQuery({
      firestore: this.firebase.firestore,
      baseQuery,
      collectionPath: 'platformAuditLogs',
      limit: params.limit,
      cursor: params.cursor,
      mapDoc: mapAuditLog,
      isAuthorized: (log) => log.tenantId === params.tenantId,
      matchesFilter: (log) =>
        log.action === 'subscription.updated' ||
        log.action === 'tenant.provisioned',
      getItemId: (log) => log.eventId,
    });
  }

  async getTenantSummary(tenantId: string): Promise<{
    tenant: TenantRecord;
    settings: TenantSettingsRecord | null;
    subscription: TenantSubscriptionRecord | null;
  }> {
    const [tenantSnap, settingsSnap, subSnap] = await Promise.all([
      this.firebase.firestore.doc(`tenants/${tenantId}`).get(),
      this.firebase.firestore.doc(`tenants/${tenantId}/settings/general`).get(),
      this.firebase.firestore
        .doc(`tenants/${tenantId}/subscriptions/current`)
        .get(),
    ]);
    if (!tenantSnap.exists) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Tenant not found',
      });
    }
    return {
      tenant: mapTenant(tenantId, tenantSnap.data() as Record<string, unknown>),
      settings: settingsSnap.exists
        ? mapSettings(tenantId, settingsSnap.data() as Record<string, unknown>)
        : null,
      subscription: subSnap.exists
        ? mapSubscription(tenantId, subSnap.data() as Record<string, unknown>)
        : null,
    };
  }

  async transitionTenantLifecycle(input: {
    tenantId: string;
    targetStatus: TenantStatus;
    reason?: string;
    actorUid: string;
    requestId: string;
  }): Promise<TenantRecord> {
    const tenantRef = this.firebase.firestore.doc(`tenants/${input.tenantId}`);
    const platformAuditId = randomUUID();
    const tenantAuditId = randomUUID();

    const updatedTenant = await this.firebase.firestore.runTransaction(
      async (tx) => {
        await revalidatePlatformActorInTransaction(
          this.firebase.firestore,
          tx,
          input.actorUid,
          'platform:tenants:lifecycle'
        );

        const tenantSnap = await tx.get(tenantRef);
        if (!tenantSnap.exists) {
          throw new NotFoundException({
            code: 'NOT_FOUND',
            message: 'Tenant not found',
          });
        }

        const current = mapTenant(
          input.tenantId,
          tenantSnap.data() as Record<string, unknown>
        );
        const activeOwnersSnap =
          input.targetStatus === 'active'
            ? await tx.get(
                this.firebase.firestore
                  .collection(`tenants/${input.tenantId}/memberships`)
                  .where('roleId', '==', OWNER_ROLE_ID)
                  .where('status', '==', 'active')
              )
            : null;
        const effectiveOwnerCount =
          activeOwnersSnap !== null
            ? activeOwnersSnap.size
            : current.activeOwnerCount;

        const validation = validateTenantLifecycleTransition(
          current.status,
          input.targetStatus,
          input.reason,
          effectiveOwnerCount
        );
        if (!validation.valid) {
          throw new ConflictException({
            code: 'CONFLICT',
            message: validation.message,
          });
        }

        const pendingInvites =
          current.status === 'pending' && input.targetStatus === 'archived'
            ? await tx.get(
                this.firebase.firestore
                  .collection(`tenants/${input.tenantId}/invitations`)
                  .where('status', '==', 'pending')
              )
            : null;

        const now = Timestamp.now();
        tx.update(tenantRef, {
          status: input.targetStatus,
          updatedAt: now,
        });

        if (pendingInvites) {
          for (const inviteDoc of pendingInvites.docs) {
            tx.update(inviteDoc.ref, { status: 'revoked' });
            const tokenHash = inviteDoc.get('tokenHash');
            if (typeof tokenHash === 'string' && tokenHash.length > 0) {
              tx.update(
                this.firebase.firestore.doc(
                  `invitationTokenIndex/${tokenHash}`
                ),
                { status: 'revoked', updatedAt: now }
              );
            }
          }
        }

        const metadata = {
          fromStatus: current.status,
          toStatus: input.targetStatus,
          hasReason: Boolean(input.reason?.trim()),
        };
        tx.set(
          this.firebase.firestore.doc(`platformAuditLogs/${platformAuditId}`),
          {
            eventId: platformAuditId,
            actorUid: input.actorUid,
            action: 'tenant.lifecycle_changed',
            targetType: 'tenant',
            targetId: input.tenantId,
            tenantId: input.tenantId,
            requestId: input.requestId,
            metadata,
            createdAt: now,
          }
        );
        tx.set(
          this.firebase.firestore.doc(
            `tenants/${input.tenantId}/auditLogs/${tenantAuditId}`
          ),
          {
            eventId: tenantAuditId,
            tenantId: input.tenantId,
            actorUid: input.actorUid,
            action: 'tenant.lifecycle_changed',
            targetType: 'tenant',
            targetId: input.tenantId,
            requestId: input.requestId,
            metadata,
            createdAt: now,
          }
        );

        return {
          ...current,
          status: input.targetStatus,
          updatedAt: now.toDate().toISOString(),
        };
      }
    );

    if (
      input.targetStatus === 'suspended' ||
      input.targetStatus === 'archived'
    ) {
      await this.publicWebsiteSnapshots.revokePublishedSnapshotForTenant(
        input.tenantId
      );
    } else if (input.targetStatus === 'active') {
      await this.publicWebsiteSnapshots.rebuildPublishedSnapshotForTenant(
        input.tenantId
      );
    }

    return updatedTenant;
  }

  async setTenantSubscription(input: {
    tenantId: string;
    planCode: string;
    status: SubscriptionStatus;
    enabledProducts?: string[];
    effectiveUntil?: string | null;
    actorUid: string;
    requestId: string;
  }): Promise<TenantSubscriptionRecord> {
    const tenantRef = this.firebase.firestore.doc(`tenants/${input.tenantId}`);
    const subRef = this.firebase.firestore.doc(
      `tenants/${input.tenantId}/subscriptions/current`
    );
    const platformAuditId = randomUUID();
    const tenantAuditId = randomUUID();

    const updatedSub = await this.firebase.firestore.runTransaction(
      async (tx) => {
        await revalidatePlatformActorInTransaction(
          this.firebase.firestore,
          tx,
          input.actorUid,
          'platform:subscriptions:write'
        );

        const [tenantSnap, existingSubSnap] = await Promise.all([
          tx.get(tenantRef),
          tx.get(subRef),
        ]);
        if (!tenantSnap.exists) {
          throw new NotFoundException({
            code: 'NOT_FOUND',
            message: 'Tenant not found',
          });
        }

        const now = Timestamp.now();
        const effectiveFrom =
          existingSubSnap.exists &&
          existingSubSnap.get('effectiveFrom') instanceof Timestamp
            ? (existingSubSnap.get('effectiveFrom') as Timestamp)
            : now;
        const effectiveUntil = input.effectiveUntil
          ? Timestamp.fromDate(new Date(input.effectiveUntil))
          : null;

        const existingSubData = existingSubSnap.exists
          ? (existingSubSnap.data() as Record<string, unknown>)
          : undefined;
        const previousEnabledProducts = existingSubData
          ? mapSubscription(input.tenantId, existingSubData).enabledProducts
          : [];
        const nextEnabledProducts =
          input.enabledProducts !== undefined
            ? [
                ...new Set(
                  input.enabledProducts
                    .map((p) => p.trim().toLowerCase())
                    .filter(Boolean)
                ),
              ].sort()
            : previousEnabledProducts;

        const nextVersions = {
          ...mapProductEntitlementVersions(existingSubData),
        };
        const disabledProducts: string[] = [];
        for (const prevProduct of previousEnabledProducts) {
          if (!nextEnabledProducts.includes(prevProduct)) {
            nextVersions[prevProduct] = (nextVersions[prevProduct] ?? 0) + 1;
            disabledProducts.push(prevProduct);
          }
        }

        const updatedDoc = {
          subscriptionId: 'current',
          tenantId: input.tenantId,
          planCode: input.planCode,
          status: input.status,
          enabledProducts: nextEnabledProducts,
          productEntitlementVersions: nextVersions,
          effectiveFrom,
          effectiveUntil,
          updatedByUid: input.actorUid,
          updatedAt: now,
        };
        tx.set(subRef, updatedDoc);

        const metadata = {
          planCode: input.planCode,
          previousStatus: existingSubSnap.exists
            ? String(existingSubSnap.get('status') ?? 'none')
            : 'none',
          newStatus: input.status,
          enabledProducts: nextEnabledProducts.join(','),
          disabledProducts:
            disabledProducts.length > 0 ? disabledProducts.join(',') : null,
        };
        tx.set(
          this.firebase.firestore.doc(`platformAuditLogs/${platformAuditId}`),
          {
            eventId: platformAuditId,
            actorUid: input.actorUid,
            action: 'subscription.updated',
            targetType: 'subscription',
            targetId: 'current',
            tenantId: input.tenantId,
            requestId: input.requestId,
            metadata,
            createdAt: now,
          }
        );
        tx.set(
          this.firebase.firestore.doc(
            `tenants/${input.tenantId}/auditLogs/${tenantAuditId}`
          ),
          {
            eventId: tenantAuditId,
            tenantId: input.tenantId,
            actorUid: input.actorUid,
            action: 'subscription.updated',
            targetType: 'subscription',
            targetId: 'current',
            requestId: input.requestId,
            metadata,
            createdAt: now,
          }
        );

        return mapSubscription(input.tenantId, updatedDoc);
      }
    );

    await this.publicWebsiteSnapshots.rebuildPublishedSnapshotForTenant(
      input.tenantId
    );
    return updatedSub;
  }

  async loadTenantContext(
    tenantId: string,
    uid: string
  ): Promise<{
    tenant: TenantRecord | null;
    subscription: TenantSubscriptionRecord | null;
    membership: TenantMembershipRecord | null;
    role: TenantRoleRecord | null;
  }> {
    const [tenantSnap, subSnap, membershipSnap] = await Promise.all([
      this.firebase.firestore.doc(`tenants/${tenantId}`).get(),
      this.firebase.firestore
        .doc(`tenants/${tenantId}/subscriptions/current`)
        .get(),
      this.firebase.firestore
        .doc(`tenants/${tenantId}/memberships/${uid}`)
        .get(),
    ]);

    if (!tenantSnap.exists || !membershipSnap.exists) {
      return {
        tenant: tenantSnap.exists
          ? mapTenant(tenantId, tenantSnap.data() as Record<string, unknown>)
          : null,
        subscription: subSnap.exists
          ? mapSubscription(tenantId, subSnap.data() as Record<string, unknown>)
          : null,
        membership: null,
        role: null,
      };
    }

    const membership = mapMembership(
      tenantId,
      uid,
      membershipSnap.data() as Record<string, unknown>
    );
    const roleSnap = membership.roleId
      ? await this.firebase.firestore
          .doc(`tenants/${tenantId}/roles/${membership.roleId}`)
          .get()
      : null;

    return {
      tenant: mapTenant(tenantId, tenantSnap.data() as Record<string, unknown>),
      subscription: subSnap.exists
        ? mapSubscription(tenantId, subSnap.data() as Record<string, unknown>)
        : null,
      membership,
      role: roleSnap?.exists
        ? mapRole(
            tenantId,
            membership.roleId,
            roleSnap.data() as Record<string, unknown>
          )
        : null,
    };
  }

  async loadCustomerSelfContext(
    tenantId: string,
    uid: string
  ): Promise<{
    tenant: TenantRecord | null;
    subscription: TenantSubscriptionRecord | null;
    customerLink: CustomerLinkRecord | null;
  }> {
    const db = this.firebase.firestore;
    const [tenantSnap, subSnap, linkIndexSnap] = await Promise.all([
      db.doc(`tenants/${tenantId}`).get(),
      db.doc(`tenants/${tenantId}/subscriptions/current`).get(),
      db.doc(`tenants/${tenantId}/customerLinksByUid/${uid}`).get(),
    ]);

    const tenant = tenantSnap.exists
      ? mapTenant(tenantId, tenantSnap.data() as Record<string, unknown>)
      : null;
    const subscription = subSnap.exists
      ? mapSubscription(tenantId, subSnap.data() as Record<string, unknown>)
      : null;

    let customerLink: CustomerLinkRecord | null = null;
    if (linkIndexSnap.exists) {
      const customerId = linkIndexSnap.get('customerId');
      if (typeof customerId === 'string' && customerId.length > 0) {
        const customerSnap = await db
          .doc(`tenants/${tenantId}/customers/${customerId}`)
          .get();
        if (customerSnap.exists) {
          const data = customerSnap.data() as Record<string, unknown>;
          const linkedUid =
            typeof data.linkedUid === 'string' && data.linkedUid.length > 0
              ? data.linkedUid
              : null;
          const isActiveCustomer = data.status === 'active';
          customerLink = {
            customerId,
            tenantId,
            linkedUid,
            status:
              isActiveCustomer && linkedUid === uid ? 'active' : 'unlinked',
          };
        }
      }
    }

    return { tenant, subscription, customerLink };
  }

  async getTenantSettings(
    tenantId: string
  ): Promise<TenantSettingsRecord | null> {
    const snap = await this.firebase.firestore
      .doc(`tenants/${tenantId}/settings/general`)
      .get();
    if (!snap.exists) {
      return null;
    }
    return mapSettings(tenantId, snap.data() as Record<string, unknown>);
  }

  async updateTenantSettings(input: {
    tenantId: string;
    patch: Partial<
      Pick<
        TenantSettingsRecord,
        | 'displayName'
        | 'timezone'
        | 'currency'
        | 'locale'
        | 'defaultCountryCallingCode'
      >
    >;
    actorUid: string;
    requestId: string;
  }): Promise<TenantSettingsRecord> {
    const settingsRef = this.firebase.firestore.doc(
      `tenants/${input.tenantId}/settings/general`
    );
    const auditId = randomUUID();

    return this.firebase.firestore.runTransaction(async (tx) => {
      await revalidateTenantActorInTransaction(
        this.firebase.firestore,
        tx,
        input.tenantId,
        input.actorUid,
        'tenant:settings:write'
      );

      const snap = await tx.get(settingsRef);
      if (!snap.exists) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Tenant settings not found',
        });
      }
      const existing = mapSettings(
        input.tenantId,
        snap.data() as Record<string, unknown>
      );
      const now = Timestamp.now();
      const updatedDoc = {
        settingId: 'general',
        tenantId: input.tenantId,
        displayName: input.patch.displayName ?? existing.displayName,
        timezone: input.patch.timezone ?? existing.timezone,
        currency: input.patch.currency ?? existing.currency,
        locale: input.patch.locale ?? existing.locale,
        defaultCountryCallingCode:
          input.patch.defaultCountryCallingCode !== undefined
            ? input.patch.defaultCountryCallingCode
            : (existing.defaultCountryCallingCode ?? null),
        updatedByUid: input.actorUid,
        updatedAt: now,
      };
      tx.set(settingsRef, updatedDoc);
      tx.set(
        this.firebase.firestore.doc(
          `tenants/${input.tenantId}/auditLogs/${auditId}`
        ),
        {
          eventId: auditId,
          tenantId: input.tenantId,
          actorUid: input.actorUid,
          action: 'tenant.settings_updated',
          targetType: 'settings',
          targetId: 'general',
          requestId: input.requestId,
          metadata: {
            fieldsChanged: Object.keys(input.patch).sort().join(','),
          },
          createdAt: now,
        }
      );

      return mapSettings(input.tenantId, updatedDoc);
    });
  }

  async listPlatformAuditLogs(params: {
    tenantId?: string;
    actorUid?: string;
    action?: string;
    from?: string;
    to?: string;
    search?: string;
    limit: number;
    cursor?: string;
  }): Promise<{ items: AuditLogRecord[]; nextCursor: string | null }> {
    let fromMs: number | null = null;
    if (params.from) {
      const normalizedFrom = /^\d{4}-\d{2}-\d{2}$/.test(params.from)
        ? `${params.from}T00:00:00.000Z`
        : params.from;
      const parsed = Date.parse(normalizedFrom);
      if (!Number.isFinite(parsed)) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Invalid from date filter',
        });
      }
      fromMs = parsed;
    }

    let toMs: number | null = null;
    if (params.to) {
      const normalizedTo = /^\d{4}-\d{2}-\d{2}$/.test(params.to)
        ? `${params.to}T23:59:59.999Z`
        : params.to;
      const parsed = Date.parse(normalizedTo);
      if (!Number.isFinite(parsed)) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Invalid to date filter',
        });
      }
      toMs = parsed;
    }

    if (fromMs !== null && toMs !== null && fromMs > toMs) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'from date must not be after to date',
      });
    }

    let query = this.firebase.firestore.collection('platformAuditLogs') as
      FirebaseFirestore.CollectionReference | FirebaseFirestore.Query;
    if (params.tenantId) {
      query = query.where('tenantId', '==', params.tenantId);
    }
    query = query.orderBy('createdAt', 'desc');

    const normalizedSearch = params.search?.trim().toLowerCase() ?? '';
    const hasExtraFilters = Boolean(
      params.actorUid ||
      params.action ||
      fromMs !== null ||
      toMs !== null ||
      normalizedSearch.length > 0
    );

    if (hasExtraFilters) {
      const paged = await paginateFilteredFirestoreQuery({
        firestore: this.firebase.firestore,
        baseQuery: query,
        collectionPath: 'platformAuditLogs',
        limit: params.limit,
        cursor: params.cursor,
        mapDoc: mapAuditLog,
        isAuthorized: (log) =>
          !params.tenantId || log.tenantId === params.tenantId,
        matchesFilter: (log) => {
          if (params.actorUid && log.actorUid !== params.actorUid) {
            return false;
          }
          if (params.action && log.action !== params.action) {
            return false;
          }
          const createdMs = Date.parse(log.createdAt);
          if (fromMs !== null && createdMs < fromMs) {
            return false;
          }
          if (toMs !== null && createdMs > toMs) {
            return false;
          }
          if (normalizedSearch.length > 0) {
            const haystack = [
              log.action,
              log.actorUid,
              log.targetType,
              log.targetId,
              log.tenantId ?? '',
              log.requestId,
            ]
              .join(' ')
              .toLowerCase();
            if (!haystack.includes(normalizedSearch)) {
              return false;
            }
          }
          return true;
        },
        getItemId: (log) => log.eventId,
      });
      return {
        items: await this.hydrateAuditLogIdentities(paged.items, true),
        nextCursor: paged.nextCursor,
      };
    }

    const paged = await paginateFirestoreQuery({
      firestore: this.firebase.firestore,
      query,
      collectionPath: 'platformAuditLogs',
      limit: params.limit,
      cursor: params.cursor,
      validateCursor: (snap) =>
        !params.tenantId || snap.get('tenantId') === params.tenantId,
      mapDoc: mapAuditLog,
    });
    return {
      items: await this.hydrateAuditLogIdentities(paged.items, true),
      nextCursor: paged.nextCursor,
    };
  }

  async listTenantAuditLogs(params: {
    tenantId: string;
    action?: string;
    actorUid?: string;
    from?: string;
    to?: string;
    search?: string;
    limit: number;
    cursor?: string;
  }): Promise<{ items: AuditLogRecord[]; nextCursor: string | null }> {
    let fromMs: number | null = null;
    if (params.from) {
      const normalizedFrom = /^\d{4}-\d{2}-\d{2}$/.test(params.from)
        ? `${params.from}T00:00:00.000Z`
        : params.from;
      const parsed = Date.parse(normalizedFrom);
      if (!Number.isFinite(parsed)) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Invalid from date filter',
        });
      }
      fromMs = parsed;
    }

    let toMs: number | null = null;
    if (params.to) {
      const normalizedTo = /^\d{4}-\d{2}-\d{2}$/.test(params.to)
        ? `${params.to}T23:59:59.999Z`
        : params.to;
      const parsed = Date.parse(normalizedTo);
      if (!Number.isFinite(parsed)) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Invalid to date filter',
        });
      }
      toMs = parsed;
    }

    if (fromMs !== null && toMs !== null && fromMs > toMs) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'from date must not be after to date',
      });
    }

    const collectionPath = `tenants/${params.tenantId}/auditLogs`;
    let query = this.firebase.firestore.collection(collectionPath) as
      FirebaseFirestore.CollectionReference | FirebaseFirestore.Query;
    if (params.action) {
      query = query.where('action', '==', params.action);
    }
    query = query.orderBy('createdAt', 'desc');

    const normalizedSearch = params.search?.trim().toLowerCase() ?? '';
    const hasExtraFilters = Boolean(
      params.actorUid ||
      fromMs !== null ||
      toMs !== null ||
      normalizedSearch.length > 0
    );

    if (hasExtraFilters) {
      const paged = await paginateFilteredFirestoreQuery({
        firestore: this.firebase.firestore,
        baseQuery: query,
        collectionPath,
        limit: params.limit,
        cursor: params.cursor,
        mapDoc: mapAuditLog,
        isAuthorized: () => true,
        matchesFilter: (log) => {
          if (params.actorUid && log.actorUid !== params.actorUid) {
            return false;
          }
          const createdMs = Date.parse(log.createdAt);
          if (fromMs !== null && createdMs < fromMs) {
            return false;
          }
          if (toMs !== null && createdMs > toMs) {
            return false;
          }
          if (normalizedSearch.length > 0) {
            const haystack = [
              log.action,
              log.actorUid,
              log.targetType,
              log.targetId,
              log.requestId,
            ]
              .join(' ')
              .toLowerCase();
            if (!haystack.includes(normalizedSearch)) {
              return false;
            }
          }
          return true;
        },
        getItemId: (log) => log.eventId,
      });
      return {
        items: await this.hydrateAuditLogIdentities(paged.items, false),
        nextCursor: paged.nextCursor,
      };
    }

    const paged = await paginateFirestoreQuery({
      firestore: this.firebase.firestore,
      query,
      collectionPath,
      limit: params.limit,
      cursor: params.cursor,
      validateCursor: (snap) =>
        !params.action || snap.get('action') === params.action,
      mapDoc: mapAuditLog,
    });
    return {
      items: await this.hydrateAuditLogIdentities(paged.items, false),
      nextCursor: paged.nextCursor,
    };
  }
}
