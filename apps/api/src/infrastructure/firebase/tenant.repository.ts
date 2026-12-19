import { randomBytes, randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Timestamp } from 'firebase-admin/firestore';
import {
  evaluatePairedDelegation,
  isSystemOwnerRoleId,
} from '../../foundation/access-control/access-policy';
import {
  PLATFORM_PERMISSIONS,
  type PlatformPermission,
  type VerifiedIdentity,
} from '../../foundation/identity/identity.types';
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
  type TenantScope,
  type TenantSettingsRecord,
  type TenantStatus,
  type TenantSubscriptionRecord,
} from '../../foundation/tenants/tenant.types';
import {
  computeCanonicalRequestHash,
  computeIdempotencyScopeHash,
  evaluateTenantAccess,
  hashInvitationToken,
  validateTenantLifecycleTransition,
} from '../../foundation/tenants/tenant-policy';
import { FirebaseService } from './firebase.service';

const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_INVITE_TTL_HOURS = 72;
const INVITATION_ACCEPT_RATE_LIMIT_WINDOW_MS = 60_000;
const INVITATION_ACCEPT_RATE_LIMIT_MAX_ATTEMPTS = 20;
const RATE_LIMIT_RECORD_TTL_MS = 5 * 60_000;
const PLATFORM_PERMISSION_SET = new Set<string>(PLATFORM_PERMISSIONS);

function isActiveIdempotencyRecord(
  snap: FirebaseFirestore.DocumentSnapshot,
  nowMs: number
): boolean {
  if (!snap.exists) {
    return false;
  }
  const expiresAt = snap.get('expiresAt');
  if (expiresAt instanceof Timestamp && expiresAt.toMillis() <= nowMs) {
    return false;
  }
  return true;
}

function toIsoString(value: unknown): string {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (typeof value === 'string') {
    return value;
  }
  return new Date(0).toISOString();
}

function mapTenant(id: string, data: Record<string, unknown>): TenantRecord {
  const rawStatus = data.status;
  const status: TenantStatus =
    rawStatus === 'pending' ||
    rawStatus === 'active' ||
    rawStatus === 'suspended' ||
    rawStatus === 'archived'
      ? rawStatus
      : 'pending';
  return {
    tenantId: id,
    name: typeof data.name === 'string' ? data.name : '',
    slug: typeof data.slug === 'string' ? data.slug : '',
    status,
    activeOwnerCount:
      typeof data.activeOwnerCount === 'number' ? data.activeOwnerCount : 0,
    createdByUid:
      typeof data.createdByUid === 'string' ? data.createdByUid : 'unknown',
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
  };
}

function mapSettings(
  tenantId: string,
  data: Record<string, unknown>
): TenantSettingsRecord {
  return {
    settingId: 'general',
    tenantId,
    displayName: typeof data.displayName === 'string' ? data.displayName : '',
    timezone: typeof data.timezone === 'string' ? data.timezone : 'UTC',
    currency: typeof data.currency === 'string' ? data.currency : 'USD',
    locale: typeof data.locale === 'string' ? data.locale : 'en-US',
    updatedByUid:
      typeof data.updatedByUid === 'string' ? data.updatedByUid : 'unknown',
    updatedAt: toIsoString(data.updatedAt),
  };
}

function mapSubscription(
  tenantId: string,
  data: Record<string, unknown>
): TenantSubscriptionRecord {
  const rawStatus = data.status;
  const status: SubscriptionStatus =
    rawStatus === 'trial' ||
    rawStatus === 'active' ||
    rawStatus === 'past_due' ||
    rawStatus === 'suspended' ||
    rawStatus === 'canceled'
      ? rawStatus
      : 'suspended';
  return {
    subscriptionId: 'current',
    tenantId,
    planCode: typeof data.planCode === 'string' ? data.planCode : 'starter',
    status,
    effectiveFrom: toIsoString(data.effectiveFrom),
    effectiveUntil: data.effectiveUntil
      ? toIsoString(data.effectiveUntil)
      : null,
    updatedByUid:
      typeof data.updatedByUid === 'string' ? data.updatedByUid : 'unknown',
    updatedAt: toIsoString(data.updatedAt),
  };
}

function mapRole(
  tenantId: string,
  roleId: string,
  data: Record<string, unknown>
): TenantRoleRecord {
  const permissions = Array.isArray(data.permissions)
    ? data.permissions.filter((p): p is string => typeof p === 'string')
    : [];
  return {
    roleId,
    tenantId,
    name: typeof data.name === 'string' ? data.name : roleId,
    isSystem: data.isSystem === true,
    permissions,
    catalogVersion:
      typeof data.catalogVersion === 'number'
        ? data.catalogVersion
        : PERMISSION_CATALOG_VERSION,
    status: data.status === 'archived' ? 'archived' : 'active',
  };
}

function mapScope(raw: unknown): TenantScope {
  if (raw && typeof raw === 'object') {
    const record = raw as Record<string, unknown>;
    if (record.type === 'branches' && Array.isArray(record.branchIds)) {
      return {
        type: 'branches',
        branchIds: record.branchIds.filter(
          (id): id is string => typeof id === 'string'
        ),
      };
    }
  }
  return { type: 'tenant' };
}

function mapMembership(
  tenantId: string,
  uid: string,
  data: Record<string, unknown>
): TenantMembershipRecord {
  const rawStatus = data.status;
  const status: TenantMembershipRecord['status'] =
    rawStatus === 'active' ||
    rawStatus === 'suspended' ||
    rawStatus === 'removed'
      ? rawStatus
      : 'removed';
  return {
    uid,
    tenantId,
    roleId: typeof data.roleId === 'string' ? data.roleId : '',
    status,
    scope: mapScope(data.scope),
    invitedByUid:
      typeof data.invitedByUid === 'string' ? data.invitedByUid : null,
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
  };
}

function mapAuditLog(
  id: string,
  data: Record<string, unknown>
): AuditLogRecord {
  const rawMeta =
    data.metadata && typeof data.metadata === 'object'
      ? (data.metadata as Record<string, unknown>)
      : {};
  const metadata: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(rawMeta)) {
    if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean' ||
      value === null
    ) {
      metadata[key] = value;
    }
  }
  return {
    eventId: id,
    actorUid: typeof data.actorUid === 'string' ? data.actorUid : 'unknown',
    action: typeof data.action === 'string' ? data.action : 'unknown',
    targetType:
      typeof data.targetType === 'string' ? data.targetType : 'unknown',
    targetId: typeof data.targetId === 'string' ? data.targetId : 'unknown',
    tenantId: typeof data.tenantId === 'string' ? data.tenantId : null,
    requestId: typeof data.requestId === 'string' ? data.requestId : 'unknown',
    metadata,
    createdAt: toIsoString(data.createdAt),
  };
}

export type ProvisionTenantResponse = {
  tenant: TenantRecord;
  settings: TenantSettingsRecord;
  subscription: TenantSubscriptionRecord;
  invitation: OwnerInvitationSummary;
};

export type AcceptInvitationResponse = {
  tenantId: string;
  tenantStatus: TenantStatus;
  membership: TenantMembershipRecord;
};

@Injectable()
export class TenantRepository {
  constructor(
    @Inject(FirebaseService) private readonly firebase: FirebaseService
  ) {}

  private async revalidatePlatformActorInTransaction(
    tx: FirebaseFirestore.Transaction,
    actorUid: string,
    requiredPermission: PlatformPermission
  ): Promise<void> {
    const [actorUserSnap, actorAdminSnap] = await Promise.all([
      tx.get(this.firebase.firestore.doc(`users/${actorUid}`)),
      tx.get(this.firebase.firestore.doc(`platformAdmins/${actorUid}`)),
    ]);

    if (actorUserSnap.exists && actorUserSnap.get('status') === 'disabled') {
      throw new ForbiddenException({
        code: 'ACCOUNT_DISABLED',
        message: 'User account is disabled',
      });
    }

    if (!actorAdminSnap.exists) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Platform operator access is required',
      });
    }

    const rawPermissions = actorAdminSnap.get('permissions');
    const permissions = Array.isArray(rawPermissions)
      ? rawPermissions.filter(
          (entry): entry is PlatformPermission =>
            typeof entry === 'string' && PLATFORM_PERMISSION_SET.has(entry)
        )
      : [];
    if (
      actorAdminSnap.get('status') !== 'active' ||
      !permissions.includes(requiredPermission)
    ) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Insufficient platform permissions',
      });
    }
  }

  async enforceInvitationAcceptRateLimit(uid: string): Promise<void> {
    const rateLimitRef = this.firebase.firestore.doc(
      `rateLimits/invitation_accept:${uid}`
    );
    await this.firebase.firestore.runTransaction(async (tx) => {
      const snap = await tx.get(rateLimitRef);
      const nowMs = Date.now();
      const now = Timestamp.fromMillis(nowMs);
      const cutoff = nowMs - INVITATION_ACCEPT_RATE_LIMIT_WINDOW_MS;
      const rawTimestamps = snap.exists ? snap.get('timestamps') : [];
      const recent = Array.isArray(rawTimestamps)
        ? rawTimestamps.filter(
            (entry): entry is number =>
              typeof entry === 'number' && entry > cutoff
          )
        : [];
      const expiresAt = Timestamp.fromMillis(nowMs + RATE_LIMIT_RECORD_TTL_MS);

      if (recent.length >= INVITATION_ACCEPT_RATE_LIMIT_MAX_ATTEMPTS) {
        throw new HttpException(
          {
            code: 'RATE_LIMITED',
            message: 'Too many invitation acceptance attempts; retry later',
          },
          HttpStatus.TOO_MANY_REQUESTS
        );
      }

      recent.push(nowMs);
      tx.set(rateLimitRef, {
        key: `invitation_accept:${uid}`,
        timestamps: recent.slice(-INVITATION_ACCEPT_RATE_LIMIT_MAX_ATTEMPTS),
        updatedAt: now,
        expiresAt,
      });
    });
  }

  async provisionTenant(input: {
    name: string;
    slug: string;
    ownerEmail: string;
    timezone: string;
    currency: string;
    locale: string;
    planCode: string;
    subscriptionStatus: 'trial' | 'active';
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
    });

    const idempotencyRef = this.firebase.firestore.doc(
      `idempotencyKeys/${scopeHash}`
    );
    const slugRef = this.firebase.firestore.doc(
      `tenantSlugs/${normalizedSlug}`
    );

    return this.firebase.firestore.runTransaction(async (tx) => {
      await this.revalidatePlatformActorInTransaction(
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
    const cappedLimit = Math.min(Math.max(params.limit, 1), 100);
    let query = this.firebase.firestore.collection('tenants') as
      FirebaseFirestore.CollectionReference | FirebaseFirestore.Query;
    if (params.status) {
      query = query.where('status', '==', params.status);
    }
    query = query.orderBy('createdAt', 'desc').limit(cappedLimit + 1);

    if (params.cursor) {
      const cursorSnap = await this.firebase.firestore
        .doc(`tenants/${params.cursor}`)
        .get();
      if (cursorSnap.exists) {
        query = query.startAfter(cursorSnap);
      }
    }

    const snap = await query.get();
    const hasMore = snap.docs.length > cappedLimit;
    const pageDocs = hasMore ? snap.docs.slice(0, cappedLimit) : snap.docs;
    const lastDoc = pageDocs[pageDocs.length - 1];
    return {
      items: pageDocs.map((doc) =>
        mapTenant(doc.id, doc.data() as Record<string, unknown>)
      ),
      nextCursor: hasMore && lastDoc ? lastDoc.id : null,
    };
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
      await this.revalidatePlatformActorInTransaction(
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
      await this.revalidatePlatformActorInTransaction(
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

      const updatedDoc = {
        subscriptionId: 'current',
        tenantId: input.tenantId,
        planCode: input.planCode,
        status: input.status,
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

  async issueOwnerInvitation(input: {
    tenantId: string;
    kind: 'owner_bootstrap' | 'owner_recovery';
    recipientEmail: string;
    verificationNote: string | null;
    expiresInHours?: number;
    actorUid: string;
    requestId: string;
    idempotencyKey: string;
  }): Promise<{
    replayed: boolean;
    body: { invitation: OwnerInvitationSummary };
    notification?: InvitationNotification;
  }> {
    const normalizedEmail = input.recipientEmail.trim().toLowerCase();
    const scopeHash = computeIdempotencyScopeHash({
      actorUid: input.actorUid,
      routeKey: 'POST:/v1/platform/tenants/:tenantId/invitations/owner',
      scopeId: input.tenantId,
      idempotencyKey: input.idempotencyKey,
    });
    const requestHash = computeCanonicalRequestHash({
      tenantId: input.tenantId,
      kind: input.kind,
      recipientEmail: normalizedEmail,
      verificationNote: input.verificationNote,
    });

    const idempotencyRef = this.firebase.firestore.doc(
      `idempotencyKeys/${scopeHash}`
    );
    const tenantRef = this.firebase.firestore.doc(`tenants/${input.tenantId}`);

    return this.firebase.firestore.runTransaction(async (tx) => {
      await this.revalidatePlatformActorInTransaction(
        tx,
        input.actorUid,
        input.kind === 'owner_recovery'
          ? 'platform:tenants:recover_owner'
          : 'platform:tenants:create'
      );

      const [
        idempotencySnap,
        tenantSnap,
        pendingInvitesSnap,
        activeOwnersSnap,
      ] = await Promise.all([
        tx.get(idempotencyRef),
        tx.get(tenantRef),
        tx.get(
          this.firebase.firestore
            .collection(`tenants/${input.tenantId}/invitations`)
            .where('status', '==', 'pending')
        ),
        tx.get(
          this.firebase.firestore
            .collection(`tenants/${input.tenantId}/memberships`)
            .where('roleId', '==', OWNER_ROLE_ID)
            .where('status', '==', 'active')
        ),
      ]);

      const now = Timestamp.now();
      if (isActiveIdempotencyRecord(idempotencySnap, now.toMillis())) {
        if (idempotencySnap.get('requestHash') !== requestHash) {
          throw new ConflictException({
            code: 'IDEMPOTENCY_CONFLICT',
            message:
              'Idempotency-Key was already used with a different request payload',
          });
        }
        return {
          replayed: true,
          body: idempotencySnap.get('responseBody') as {
            invitation: OwnerInvitationSummary;
          },
        };
      }

      if (!tenantSnap.exists) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Tenant not found',
        });
      }

      const tenant = mapTenant(
        input.tenantId,
        tenantSnap.data() as Record<string, unknown>
      );
      if (input.kind === 'owner_bootstrap' && tenant.status !== 'pending') {
        throw new ConflictException({
          code: 'CONFLICT',
          message:
            'Owner bootstrap invitations can only be re-issued for pending tenants',
        });
      }
      if (input.kind === 'owner_recovery') {
        if (tenant.status !== 'active' && tenant.status !== 'suspended') {
          throw new ConflictException({
            code: 'CONFLICT',
            message:
              'Owner recovery invitations require an active or suspended tenant',
          });
        }
        if (activeOwnersSnap.size > 0) {
          throw new ConflictException({
            code: 'CONFLICT',
            message:
              'Owner recovery is only permitted when no active owner exists',
          });
        }
      }

      const ttlHours = input.expiresInHours ?? DEFAULT_INVITE_TTL_HOURS;
      const expiresAt = Timestamp.fromMillis(
        now.toMillis() + ttlHours * 60 * 60 * 1000
      );
      const idempotencyExpiresAt = Timestamp.fromMillis(
        now.toMillis() + IDEMPOTENCY_TTL_MS
      );

      for (const existingInvite of pendingInvitesSnap.docs) {
        if (existingInvite.get('kind') === input.kind) {
          tx.update(existingInvite.ref, { status: 'revoked' });
          const oldHash = existingInvite.get('tokenHash');
          if (typeof oldHash === 'string' && oldHash.length > 0) {
            tx.update(
              this.firebase.firestore.doc(`invitationTokenIndex/${oldHash}`),
              { status: 'revoked', updatedAt: now }
            );
          }
        }
      }

      const invitationId = randomUUID();
      const rawToken = randomBytes(32).toString('base64url');
      const tokenHash = hashInvitationToken(rawToken);
      const platformAuditId = randomUUID();
      const tenantAuditId = randomUUID();

      tx.set(
        this.firebase.firestore.doc(
          `tenants/${input.tenantId}/invitations/${invitationId}`
        ),
        {
          invitationId,
          tenantId: input.tenantId,
          kind: input.kind,
          recipientEmail: normalizedEmail,
          roleId: OWNER_ROLE_ID,
          scope: { type: 'tenant' as const },
          tokenHash,
          status: 'pending',
          invitedByUid: input.actorUid,
          verificationNote: input.verificationNote,
          expiresAt,
          acceptedByUid: null,
          acceptedAt: null,
          createdAt: now,
        }
      );
      tx.set(this.firebase.firestore.doc(`invitationTokenIndex/${tokenHash}`), {
        tokenHash,
        tenantId: input.tenantId,
        invitationId,
        status: 'pending',
        expiresAt,
        updatedAt: now,
      });

      const metadata = {
        kind: input.kind,
        invitationId,
        hasVerificationNote: Boolean(input.verificationNote),
      };
      const action =
        input.kind === 'owner_recovery'
          ? 'invitation.owner_recovery_issued'
          : 'invitation.owner_bootstrap_reissued';
      tx.set(
        this.firebase.firestore.doc(`platformAuditLogs/${platformAuditId}`),
        {
          eventId: platformAuditId,
          actorUid: input.actorUid,
          action,
          targetType: 'invitation',
          targetId: invitationId,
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
          action,
          targetType: 'invitation',
          targetId: invitationId,
          requestId: input.requestId,
          metadata,
          createdAt: now,
        }
      );

      const responseBody = {
        invitation: {
          invitationId,
          tenantId: input.tenantId,
          kind: input.kind,
          recipientEmail: normalizedEmail,
          roleId: OWNER_ROLE_ID,
          status: 'pending' as const,
          expiresAt: expiresAt.toDate().toISOString(),
          createdAt: now.toDate().toISOString(),
        },
      };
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
          tenantId: input.tenantId,
          tenantName: tenant.name,
          invitationId,
          kind: input.kind,
          rawToken,
          expiresAt: expiresAt.toDate().toISOString(),
        },
      };
    });
  }

  async acceptInvitation(input: {
    rawToken: string;
    identity: VerifiedIdentity;
    requestId: string;
    idempotencyKey: string;
  }): Promise<{ replayed: boolean; body: AcceptInvitationResponse }> {
    if (!input.identity.email || !input.identity.emailVerified) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'A verified email address is required to accept an invitation',
      });
    }

    const callerEmail = input.identity.email.trim().toLowerCase();
    const tokenHash = hashInvitationToken(input.rawToken);
    const scopeHash = computeIdempotencyScopeHash({
      actorUid: input.identity.uid,
      routeKey: 'POST:/v1/invitations/accept',
      scopeId: 'global',
      idempotencyKey: input.idempotencyKey,
    });
    const requestHash = computeCanonicalRequestHash({ tokenHash });

    const idempotencyRef = this.firebase.firestore.doc(
      `idempotencyKeys/${scopeHash}`
    );
    const indexRef = this.firebase.firestore.doc(
      `invitationTokenIndex/${tokenHash}`
    );

    return this.firebase.firestore.runTransaction(async (tx) => {
      const [idempotencySnap, indexSnap] = await Promise.all([
        tx.get(idempotencyRef),
        tx.get(indexRef),
      ]);

      const now = Timestamp.now();
      if (isActiveIdempotencyRecord(idempotencySnap, now.toMillis())) {
        if (idempotencySnap.get('requestHash') !== requestHash) {
          throw new ConflictException({
            code: 'IDEMPOTENCY_CONFLICT',
            message:
              'Idempotency-Key was already used with a different invitation',
          });
        }
        return {
          replayed: true,
          body: idempotencySnap.get('responseBody') as AcceptInvitationResponse,
        };
      }

      const invalidInvitationError = new ForbiddenException({
        code: 'INVITATION_INVALID',
        message:
          'Invitation is invalid, expired, revoked, or not for this user',
      });

      if (!indexSnap.exists || indexSnap.get('status') !== 'pending') {
        throw invalidInvitationError;
      }

      const tenantId = indexSnap.get('tenantId');
      const invitationId = indexSnap.get('invitationId');
      if (typeof tenantId !== 'string' || typeof invitationId !== 'string') {
        throw invalidInvitationError;
      }

      const inviteRef = this.firebase.firestore.doc(
        `tenants/${tenantId}/invitations/${invitationId}`
      );
      const tenantRef = this.firebase.firestore.doc(`tenants/${tenantId}`);
      const membershipRef = this.firebase.firestore.doc(
        `tenants/${tenantId}/memberships/${input.identity.uid}`
      );
      const discoveryRef = this.firebase.firestore.doc(
        `users/${input.identity.uid}/tenantMemberships/${tenantId}`
      );

      const [
        inviteSnap,
        tenantSnap,
        subSnap,
        existingMembershipSnap,
        discoverySnap,
        activeOwnersSnap,
        callerUserSnap,
      ] = await Promise.all([
        tx.get(inviteRef),
        tx.get(tenantRef),
        tx.get(
          this.firebase.firestore.doc(
            `tenants/${tenantId}/subscriptions/current`
          )
        ),
        tx.get(membershipRef),
        tx.get(discoveryRef),
        tx.get(
          this.firebase.firestore
            .collection(`tenants/${tenantId}/memberships`)
            .where('roleId', '==', OWNER_ROLE_ID)
            .where('status', '==', 'active')
        ),
        tx.get(this.firebase.firestore.doc(`users/${input.identity.uid}`)),
      ]);

      if (
        callerUserSnap.exists &&
        callerUserSnap.get('status') === 'disabled'
      ) {
        throw new ForbiddenException({
          code: 'ACCOUNT_DISABLED',
          message: 'User account is disabled',
        });
      }

      if (!inviteSnap.exists || !tenantSnap.exists) {
        throw invalidInvitationError;
      }

      const inviteData = inviteSnap.data() as Record<string, unknown>;
      const roleId =
        typeof inviteData.roleId === 'string' ? inviteData.roleId : '';
      const roleRef = this.firebase.firestore.doc(
        `tenants/${tenantId}/roles/${roleId}`
      );
      const roleSnap = await tx.get(roleRef);

      const expiresAt = inviteData.expiresAt;
      const isExpired =
        !(expiresAt instanceof Timestamp) ||
        expiresAt.toMillis() <= now.toMillis();

      if (
        inviteData.status !== 'pending' ||
        isExpired ||
        inviteData.recipientEmail !== callerEmail ||
        !roleSnap.exists ||
        roleSnap.get('status') !== 'active'
      ) {
        throw invalidInvitationError;
      }

      const tenant = mapTenant(
        tenantId,
        tenantSnap.data() as Record<string, unknown>
      );
      const scope = mapScope(inviteData.scope);
      const invitedByUid =
        typeof inviteData.invitedByUid === 'string'
          ? inviteData.invitedByUid
          : null;
      const kind = inviteData.kind;

      const existingMembershipData = existingMembershipSnap.exists
        ? (existingMembershipSnap.data() as Record<string, unknown>)
        : null;
      const existingMembershipStatus =
        typeof existingMembershipData?.status === 'string'
          ? existingMembershipData.status
          : null;
      const wasAlreadyActiveOwner =
        existingMembershipStatus === 'active' &&
        existingMembershipData?.roleId === OWNER_ROLE_ID;

      if (kind === 'owner_bootstrap') {
        if (tenant.status !== 'pending' || activeOwnersSnap.size > 0) {
          throw invalidInvitationError;
        }
      } else if (kind === 'owner_recovery') {
        if (
          (tenant.status !== 'active' && tenant.status !== 'suspended') ||
          activeOwnersSnap.size > 0
        ) {
          throw invalidInvitationError;
        }
      } else if (kind === 'ownership_transfer') {
        const subStatus = subSnap.exists ? subSnap.get('status') : null;
        const targetUid =
          typeof inviteData.targetUid === 'string'
            ? inviteData.targetUid
            : null;
        const demoteRoleId =
          typeof inviteData.demoteCurrentOwnerToRoleId === 'string'
            ? inviteData.demoteCurrentOwnerToRoleId
            : null;
        const ownerRole = mapRole(
          tenantId,
          roleId,
          roleSnap.data() as Record<string, unknown>
        );

        if (
          tenant.status !== 'active' ||
          !subStatus ||
          subStatus === 'suspended' ||
          subStatus === 'canceled' ||
          roleId !== OWNER_ROLE_ID ||
          !ownerRole.isSystem ||
          !ownerRole.permissions.includes('tenant:ownership:transfer') ||
          !targetUid ||
          targetUid !== input.identity.uid ||
          !invitedByUid ||
          invitedByUid === input.identity.uid ||
          existingMembershipStatus !== 'active'
        ) {
          throw invalidInvitationError;
        }

        const fromRef = this.firebase.firestore.doc(
          `tenants/${tenantId}/memberships/${invitedByUid}`
        );
        const fromDiscoveryRef = this.firebase.firestore.doc(
          `users/${invitedByUid}/tenantMemberships/${tenantId}`
        );
        const [fromSnap, fromDiscoverySnap, fromUserSnap, demoteRoleSnap] =
          await Promise.all([
            tx.get(fromRef),
            tx.get(fromDiscoveryRef),
            tx.get(this.firebase.firestore.doc(`users/${invitedByUid}`)),
            demoteRoleId
              ? tx.get(
                  this.firebase.firestore.doc(
                    `tenants/${tenantId}/roles/${demoteRoleId}`
                  )
                )
              : Promise.resolve(null),
          ]);

        if (
          !fromSnap.exists ||
          fromSnap.get('status') !== 'active' ||
          fromSnap.get('roleId') !== OWNER_ROLE_ID ||
          (fromUserSnap.exists && fromUserSnap.get('status') === 'disabled')
        ) {
          throw invalidInvitationError;
        }
        if (
          demoteRoleId &&
          (!demoteRoleSnap?.exists ||
            demoteRoleSnap.get('status') !== 'active' ||
            demoteRoleSnap.get('isSystem') === true)
        ) {
          throw invalidInvitationError;
        }

        const nextFromStatus: TenantMembershipRecord['status'] = demoteRoleId
          ? 'active'
          : 'removed';
        const nextFromRoleId = demoteRoleId ?? OWNER_ROLE_ID;
        const nextOwnerCount = wasAlreadyActiveOwner
          ? Math.max(1, activeOwnersSnap.size - 1)
          : Math.max(1, activeOwnersSnap.size);

        const membershipCreatedAt =
          existingMembershipSnap.exists &&
          existingMembershipSnap.get('createdAt') instanceof Timestamp
            ? (existingMembershipSnap.get('createdAt') as Timestamp)
            : now;
        const promotedMembershipDoc = {
          uid: input.identity.uid,
          tenantId,
          roleId: OWNER_ROLE_ID,
          status: 'active' as const,
          scope: { type: 'tenant' as const },
          invitedByUid,
          createdAt: membershipCreatedAt,
          updatedAt: now,
        };

        const fromCustomer = fromDiscoverySnap.exists
          ? (fromDiscoverySnap.get('customer') ?? null)
          : null;
        const toCustomer = discoverySnap.exists
          ? (discoverySnap.get('customer') ?? null)
          : null;
        const auditId = randomUUID();
        const idempotencyExpiresAt = Timestamp.fromMillis(
          now.toMillis() + IDEMPOTENCY_TTL_MS
        );

        tx.update(indexRef, { status: 'accepted', updatedAt: now });
        tx.update(inviteRef, {
          status: 'accepted',
          acceptedByUid: input.identity.uid,
          acceptedAt: now,
        });
        tx.update(tenantRef, {
          activeOwnerCount: nextOwnerCount,
          updatedAt: now,
        });
        tx.set(membershipRef, promotedMembershipDoc);
        tx.update(fromRef, {
          roleId: nextFromRoleId,
          status: nextFromStatus,
          updatedAt: now,
        });
        tx.set(discoveryRef, {
          tenantId,
          staff: { status: 'active', roleId: OWNER_ROLE_ID },
          customer: toCustomer,
          updatedAt: now,
        });
        tx.set(fromDiscoveryRef, {
          tenantId,
          staff: { status: nextFromStatus, roleId: nextFromRoleId },
          customer: fromCustomer,
          updatedAt: now,
        });
        tx.set(
          this.firebase.firestore.doc(
            `tenants/${tenantId}/auditLogs/${auditId}`
          ),
          {
            eventId: auditId,
            tenantId,
            actorUid: input.identity.uid,
            action: 'ownership.transferred',
            targetType: 'membership',
            targetId: input.identity.uid,
            requestId: input.requestId,
            metadata: {
              fromUid: invitedByUid,
              toUid: input.identity.uid,
              invitationId,
              previousOwnerNextStatus: nextFromStatus,
            },
            createdAt: now,
          }
        );

        const responseBody: AcceptInvitationResponse = {
          tenantId,
          tenantStatus: tenant.status,
          membership: mapMembership(
            tenantId,
            input.identity.uid,
            promotedMembershipDoc
          ),
        };
        tx.set(idempotencyRef, {
          scopeHash,
          requestHash,
          statusCode: 200,
          responseBody,
          createdAt: now,
          expiresAt: idempotencyExpiresAt,
        });

        return { replayed: false, body: responseBody };
      } else if (kind === 'staff') {
        const subStatus = subSnap.exists ? subSnap.get('status') : null;
        const targetRole = mapRole(
          tenantId,
          roleId,
          roleSnap.data() as Record<string, unknown>
        );
        if (
          tenant.status !== 'active' ||
          !subStatus ||
          subStatus === 'suspended' ||
          subStatus === 'canceled' ||
          isSystemOwnerRoleId(roleId, targetRole.isSystem) ||
          !invitedByUid
        ) {
          throw invalidInvitationError;
        }
        // Never silently overwrite an existing active/suspended membership or ownership.
        if (
          existingMembershipStatus === 'active' ||
          existingMembershipStatus === 'suspended'
        ) {
          throw new ConflictException({
            code: 'CONFLICT',
            message:
              'User already has an existing staff membership in this tenant',
          });
        }

        // Recheck live inviter authority and paired permission-to-scope constraints at acceptance time.
        const [inviterMembershipSnap, inviterUserSnap] = await Promise.all([
          tx.get(
            this.firebase.firestore.doc(
              `tenants/${tenantId}/memberships/${invitedByUid}`
            )
          ),
          tx.get(this.firebase.firestore.doc(`users/${invitedByUid}`)),
        ]);
        if (
          !inviterMembershipSnap.exists ||
          inviterMembershipSnap.get('status') !== 'active' ||
          (inviterUserSnap.exists &&
            inviterUserSnap.get('status') === 'disabled')
        ) {
          throw invalidInvitationError;
        }
        const inviterMembership = mapMembership(
          tenantId,
          invitedByUid,
          inviterMembershipSnap.data() as Record<string, unknown>
        );
        const inviterRoleSnap = await tx.get(
          this.firebase.firestore.doc(
            `tenants/${tenantId}/roles/${inviterMembership.roleId}`
          )
        );
        if (
          !inviterRoleSnap.exists ||
          inviterRoleSnap.get('status') !== 'active'
        ) {
          throw invalidInvitationError;
        }
        const inviterRole = mapRole(
          tenantId,
          inviterMembership.roleId,
          inviterRoleSnap.data() as Record<string, unknown>
        );

        const delegationCheck = evaluatePairedDelegation({
          actorGrants: [
            {
              permissions: inviterRole.permissions,
              scope: inviterMembership.scope,
            },
          ],
          targetPermissions: [
            ...targetRole.permissions,
            'tenant:memberships:invite',
          ],
          targetScope: scope,
        });
        if (!delegationCheck.allowed) {
          throw invalidInvitationError;
        }

        const delegatedSnapshot = Array.isArray(inviteData.delegatedPermissions)
          ? inviteData.delegatedPermissions.filter(
              (entry): entry is string => typeof entry === 'string'
            )
          : null;
        if (
          delegatedSnapshot &&
          targetRole.permissions.some(
            (perm) => !delegatedSnapshot.includes(perm)
          )
        ) {
          throw invalidInvitationError;
        }
      } else {
        throw invalidInvitationError;
      }

      const nextTenantStatus: TenantStatus =
        kind === 'owner_bootstrap' ? 'active' : tenant.status;
      const nextActiveOwnerCount =
        roleId === OWNER_ROLE_ID && !wasAlreadyActiveOwner
          ? activeOwnersSnap.size + 1
          : activeOwnersSnap.size;
      const membershipCreatedAt =
        existingMembershipSnap.exists &&
        existingMembershipSnap.get('createdAt') instanceof Timestamp
          ? (existingMembershipSnap.get('createdAt') as Timestamp)
          : now;
      const membershipDoc = {
        uid: input.identity.uid,
        tenantId,
        roleId,
        status: 'active' as const,
        scope,
        invitedByUid,
        createdAt: membershipCreatedAt,
        updatedAt: now,
      };

      // Preserve existing customer discovery entry independently (ADR-021).
      const existingCustomerDiscovery = discoverySnap.exists
        ? (discoverySnap.get('customer') ?? null)
        : null;

      const auditId = randomUUID();
      const idempotencyExpiresAt = Timestamp.fromMillis(
        now.toMillis() + IDEMPOTENCY_TTL_MS
      );

      tx.update(indexRef, { status: 'accepted', updatedAt: now });
      tx.update(inviteRef, {
        status: 'accepted',
        acceptedByUid: input.identity.uid,
        acceptedAt: now,
      });
      tx.update(tenantRef, {
        status: nextTenantStatus,
        activeOwnerCount: nextActiveOwnerCount,
        updatedAt: now,
      });
      tx.set(membershipRef, membershipDoc);
      tx.set(discoveryRef, {
        tenantId,
        staff: { status: 'active', roleId },
        customer: existingCustomerDiscovery,
        updatedAt: now,
      });
      tx.set(
        this.firebase.firestore.doc(`tenants/${tenantId}/auditLogs/${auditId}`),
        {
          eventId: auditId,
          tenantId,
          actorUid: input.identity.uid,
          action: 'invitation.accepted',
          targetType: 'invitation',
          targetId: invitationId,
          requestId: input.requestId,
          metadata: {
            kind,
            roleId,
            tenantActivated:
              tenant.status === 'pending' && nextTenantStatus === 'active',
          },
          createdAt: now,
        }
      );

      const responseBody: AcceptInvitationResponse = {
        tenantId,
        tenantStatus: nextTenantStatus,
        membership: mapMembership(tenantId, input.identity.uid, membershipDoc),
      };
      tx.set(idempotencyRef, {
        scopeHash,
        requestHash,
        statusCode: 200,
        responseBody,
        createdAt: now,
        expiresAt: idempotencyExpiresAt,
      });

      return { replayed: false, body: responseBody };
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
      const [tenantSnap, subSnap, membershipSnap, userSnap, snap] =
        await Promise.all([
          tx.get(this.firebase.firestore.doc(`tenants/${input.tenantId}`)),
          tx.get(
            this.firebase.firestore.doc(
              `tenants/${input.tenantId}/subscriptions/current`
            )
          ),
          tx.get(
            this.firebase.firestore.doc(
              `tenants/${input.tenantId}/memberships/${input.actorUid}`
            )
          ),
          tx.get(this.firebase.firestore.doc(`users/${input.actorUid}`)),
          tx.get(settingsRef),
        ]);

      if (userSnap.exists && userSnap.get('status') === 'disabled') {
        throw new ForbiddenException({
          code: 'ACCOUNT_DISABLED',
          message: 'User account is disabled',
        });
      }

      const tenant = tenantSnap.exists
        ? mapTenant(
            input.tenantId,
            tenantSnap.data() as Record<string, unknown>
          )
        : null;
      const subscription = subSnap.exists
        ? mapSubscription(
            input.tenantId,
            subSnap.data() as Record<string, unknown>
          )
        : null;
      const membership = membershipSnap.exists
        ? mapMembership(
            input.tenantId,
            input.actorUid,
            membershipSnap.data() as Record<string, unknown>
          )
        : null;
      const roleSnap = membership?.roleId
        ? await tx.get(
            this.firebase.firestore.doc(
              `tenants/${input.tenantId}/roles/${membership.roleId}`
            )
          )
        : null;
      const role =
        membership && roleSnap?.exists
          ? mapRole(
              input.tenantId,
              membership.roleId,
              roleSnap.data() as Record<string, unknown>
            )
          : null;

      const accessDecision = evaluateTenantAccess({
        tenant,
        subscription,
        membership,
        role,
        requiredPermission: 'tenant:settings:write',
      });
      if (!accessDecision.allowed) {
        throw new ForbiddenException({
          code: accessDecision.code,
          message: accessDecision.message,
        });
      }

      const now = Timestamp.now();
      const existing = snap.exists
        ? mapSettings(input.tenantId, snap.data() as Record<string, unknown>)
        : {
            settingId: 'general',
            tenantId: input.tenantId,
            displayName: '',
            timezone: 'UTC',
            currency: 'USD',
            locale: 'en-US',
            updatedByUid: input.actorUid,
            updatedAt: now.toDate().toISOString(),
          };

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
    const cappedLimit = Math.min(Math.max(params.limit, 1), 100);
    let query = this.firebase.firestore.collection('platformAuditLogs') as
      FirebaseFirestore.CollectionReference | FirebaseFirestore.Query;
    if (params.tenantId) {
      query = query.where('tenantId', '==', params.tenantId);
    }
    query = query.orderBy('createdAt', 'desc').limit(cappedLimit + 1);

    if (params.cursor) {
      const cursorSnap = await this.firebase.firestore
        .doc(`platformAuditLogs/${params.cursor}`)
        .get();
      if (cursorSnap.exists) {
        query = query.startAfter(cursorSnap);
      }
    }

    const snap = await query.get();
    const hasMore = snap.docs.length > cappedLimit;
    const pageDocs = hasMore ? snap.docs.slice(0, cappedLimit) : snap.docs;
    const lastDoc = pageDocs[pageDocs.length - 1];
    return {
      items: pageDocs.map((doc) =>
        mapAuditLog(doc.id, doc.data() as Record<string, unknown>)
      ),
      nextCursor: hasMore && lastDoc ? lastDoc.id : null,
    };
  }

  async listTenantAuditLogs(params: {
    tenantId: string;
    action?: string;
    limit: number;
    cursor?: string;
  }): Promise<{ items: AuditLogRecord[]; nextCursor: string | null }> {
    const cappedLimit = Math.min(Math.max(params.limit, 1), 100);
    let query = this.firebase.firestore.collection(
      `tenants/${params.tenantId}/auditLogs`
    ) as FirebaseFirestore.CollectionReference | FirebaseFirestore.Query;
    if (params.action) {
      query = query.where('action', '==', params.action);
    }
    query = query.orderBy('createdAt', 'desc').limit(cappedLimit + 1);

    if (params.cursor) {
      const cursorSnap = await this.firebase.firestore
        .doc(`tenants/${params.tenantId}/auditLogs/${params.cursor}`)
        .get();
      if (cursorSnap.exists) {
        query = query.startAfter(cursorSnap);
      }
    }

    const snap = await query.get();
    const hasMore = snap.docs.length > cappedLimit;
    const pageDocs = hasMore ? snap.docs.slice(0, cappedLimit) : snap.docs;
    const lastDoc = pageDocs[pageDocs.length - 1];
    return {
      items: pageDocs.map((doc) =>
        mapAuditLog(doc.id, doc.data() as Record<string, unknown>)
      ),
      nextCursor: hasMore && lastDoc ? lastDoc.id : null,
    };
  }
}
