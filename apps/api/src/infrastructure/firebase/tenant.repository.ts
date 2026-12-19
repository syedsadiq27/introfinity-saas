import { randomBytes, randomUUID } from 'node:crypto';
import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Timestamp } from 'firebase-admin/firestore';
import type { CustomerLinkRecord } from '../../foundation/access-control/access-policy';
import type { InvitationNotification } from '../../foundation/notifications/notification.port';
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
import { FirebaseService } from './firebase.service';
import {
  DEFAULT_INVITE_TTL_HOURS,
  IDEMPOTENCY_TTL_MS,
  isActiveIdempotencyRecord,
  mapAuditLog,
  mapMembership,
  mapProductEntitlementVersions,
  mapRole,
  mapSettings,
  mapSubscription,
  mapTenant,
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
    @Inject(FirebaseService) private readonly firebase: FirebaseService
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

  async listTenants(params: {
    status?: TenantStatus;
    limit: number;
    cursor?: string;
  }): Promise<{ items: TenantRecord[]; nextCursor: string | null }> {
    let query = this.firebase.firestore.collection('tenants') as
      FirebaseFirestore.CollectionReference | FirebaseFirestore.Query;
    if (params.status) {
      query = query.where('status', '==', params.status);
    }
    query = query.orderBy('createdAt', 'desc');

    return paginateFirestoreQuery({
      firestore: this.firebase.firestore,
      query,
      collectionPath: 'tenants',
      limit: params.limit,
      cursor: params.cursor,
      validateCursor: (snap) =>
        !params.status || snap.get('status') === params.status,
      mapDoc: mapTenant,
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

    return this.firebase.firestore.runTransaction(async (tx) => {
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
              this.firebase.firestore.doc(`invitationTokenIndex/${tokenHash}`),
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
    });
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

    return this.firebase.firestore.runTransaction(async (tx) => {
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
    });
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
        'displayName' | 'timezone' | 'currency' | 'locale'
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
    limit: number;
    cursor?: string;
  }): Promise<{ items: AuditLogRecord[]; nextCursor: string | null }> {
    let query = this.firebase.firestore.collection('platformAuditLogs') as
      FirebaseFirestore.CollectionReference | FirebaseFirestore.Query;
    if (params.tenantId) {
      query = query.where('tenantId', '==', params.tenantId);
    }
    query = query.orderBy('createdAt', 'desc');

    return paginateFirestoreQuery({
      firestore: this.firebase.firestore,
      query,
      collectionPath: 'platformAuditLogs',
      limit: params.limit,
      cursor: params.cursor,
      validateCursor: (snap) =>
        !params.tenantId || snap.get('tenantId') === params.tenantId,
      mapDoc: mapAuditLog,
    });
  }

  async listTenantAuditLogs(params: {
    tenantId: string;
    action?: string;
    limit: number;
    cursor?: string;
  }): Promise<{ items: AuditLogRecord[]; nextCursor: string | null }> {
    const collectionPath = `tenants/${params.tenantId}/auditLogs`;
    let query = this.firebase.firestore.collection(collectionPath) as
      FirebaseFirestore.CollectionReference | FirebaseFirestore.Query;
    if (params.action) {
      query = query.where('action', '==', params.action);
    }
    query = query.orderBy('createdAt', 'desc');

    return paginateFirestoreQuery({
      firestore: this.firebase.firestore,
      query,
      collectionPath,
      limit: params.limit,
      cursor: params.cursor,
      validateCursor: (snap) =>
        !params.action || snap.get('action') === params.action,
      mapDoc: mapAuditLog,
    });
  }
}
