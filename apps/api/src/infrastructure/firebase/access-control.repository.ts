import { randomBytes, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Timestamp } from 'firebase-admin/firestore';
import {
  evaluatePairedDelegation,
  isSystemOwnerRoleId,
  normalizeScope,
  scopeCovers,
  validateCustomRolePermissions,
} from '../../foundation/access-control/access-policy';
import type { InvitationNotification } from '../../foundation/notifications/notification.port';
import {
  OWNER_ROLE_ID,
  type OwnerInvitationSummary,
  PERMISSION_CATALOG_VERSION,
  type SubscriptionStatus,
  type TenantMembershipRecord,
  type TenantPermission,
  type TenantRecord,
  type TenantRequestContext,
  type TenantRoleRecord,
  type TenantScope,
  type TenantStatus,
  type TenantSubscriptionRecord,
} from '../../foundation/tenants/tenant.types';
import {
  computeCanonicalRequestHash,
  computeIdempotencyScopeHash,
  evaluateTenantAccess,
  hashInvitationToken,
} from '../../foundation/tenants/tenant-policy';
import { FirebaseService } from './firebase.service';

const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const STAFF_INVITE_TTL_HOURS = 72;
const OWNERSHIP_TRANSFER_TTL_HOURS = 24;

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

function mapScope(raw: unknown): TenantScope {
  if (raw && typeof raw === 'object') {
    const record = raw as Record<string, unknown>;
    if (record.type === 'branches' && Array.isArray(record.branchIds)) {
      return normalizeScope({
        type: 'branches',
        branchIds: record.branchIds.filter(
          (id): id is string => typeof id === 'string'
        ),
      });
    }
  }
  return { type: 'tenant' };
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

function mapInvitationSummary(
  tenantId: string,
  invitationId: string,
  data: Record<string, unknown>
): OwnerInvitationSummary {
  const rawKind = data.kind;
  const kind: OwnerInvitationSummary['kind'] =
    rawKind === 'owner_bootstrap' ||
    rawKind === 'owner_recovery' ||
    rawKind === 'staff' ||
    rawKind === 'ownership_transfer'
      ? rawKind
      : 'staff';
  const rawStatus = data.status;
  const status: OwnerInvitationSummary['status'] =
    rawStatus === 'pending' ||
    rawStatus === 'accepted' ||
    rawStatus === 'revoked' ||
    rawStatus === 'expired'
      ? rawStatus
      : 'expired';
  return {
    invitationId,
    tenantId,
    kind,
    recipientEmail:
      typeof data.recipientEmail === 'string' ? data.recipientEmail : '',
    roleId: typeof data.roleId === 'string' ? data.roleId : '',
    scope: mapScope(data.scope),
    status,
    expiresAt: toIsoString(data.expiresAt),
    createdAt: toIsoString(data.createdAt),
  };
}

type VerifiedTxActor = {
  tenant: TenantRecord;
  subscription: TenantSubscriptionRecord | null;
  membership: TenantMembershipRecord;
  role: TenantRoleRecord;
};

@Injectable()
export class AccessControlRepository {
  constructor(
    @Inject(FirebaseService) private readonly firebase: FirebaseService
  ) {}

  /**
   * Revalidates authoritative tenant, subscription, actor membership, and actor role
   * inside the Firestore transaction so concurrent suspensions, demotions, or role edits
   * can never be bypassed using stale pre-transaction guard state.
   */
  private async revalidateActorInTransaction(
    tx: FirebaseFirestore.Transaction,
    tenantId: string,
    actorUid: string,
    requiredPermission: TenantPermission
  ): Promise<VerifiedTxActor> {
    const [tenantSnap, subSnap, membershipSnap, userSnap] = await Promise.all([
      tx.get(this.firebase.firestore.doc(`tenants/${tenantId}`)),
      tx.get(
        this.firebase.firestore.doc(`tenants/${tenantId}/subscriptions/current`)
      ),
      tx.get(
        this.firebase.firestore.doc(
          `tenants/${tenantId}/memberships/${actorUid}`
        )
      ),
      tx.get(this.firebase.firestore.doc(`users/${actorUid}`)),
    ]);

    if (userSnap.exists && userSnap.get('status') === 'disabled') {
      throw new ForbiddenException({
        code: 'ACCOUNT_DISABLED',
        message: 'User account is disabled',
      });
    }

    const tenant = tenantSnap.exists
      ? mapTenant(tenantId, tenantSnap.data() as Record<string, unknown>)
      : null;
    const subscription = subSnap.exists
      ? mapSubscription(tenantId, subSnap.data() as Record<string, unknown>)
      : null;
    const membership = membershipSnap.exists
      ? mapMembership(
          tenantId,
          actorUid,
          membershipSnap.data() as Record<string, unknown>
        )
      : null;

    const roleSnap = membership?.roleId
      ? await tx.get(
          this.firebase.firestore.doc(
            `tenants/${tenantId}/roles/${membership.roleId}`
          )
        )
      : null;
    const role =
      membership && roleSnap?.exists
        ? mapRole(
            tenantId,
            membership.roleId,
            roleSnap.data() as Record<string, unknown>
          )
        : null;

    const decision = evaluateTenantAccess({
      tenant,
      subscription,
      membership,
      role,
      requiredPermission,
    });
    if (!decision.allowed) {
      throw new ForbiddenException({
        code: decision.code,
        message: decision.message,
      });
    }

    return {
      tenant: tenant!,
      subscription,
      membership: membership!,
      role: role!,
    };
  }

  async listRoles(params: {
    tenantId: string;
    status?: 'active' | 'archived';
    limit: number;
    cursor?: string;
  }): Promise<{ items: TenantRoleRecord[]; nextCursor: string | null }> {
    const cappedLimit = Math.min(Math.max(params.limit, 1), 100);
    let query = this.firebase.firestore.collection(
      `tenants/${params.tenantId}/roles`
    ) as FirebaseFirestore.CollectionReference | FirebaseFirestore.Query;
    if (params.status) {
      query = query.where('status', '==', params.status);
    }
    query = query.orderBy('__name__', 'asc').limit(cappedLimit + 1);
    if (params.cursor) {
      query = query.startAfter(params.cursor);
    }

    const snap = await query.get();
    const hasMore = snap.docs.length > cappedLimit;
    const pageDocs = hasMore ? snap.docs.slice(0, cappedLimit) : snap.docs;
    const lastDoc = pageDocs[pageDocs.length - 1];
    return {
      items: pageDocs.map((doc) =>
        mapRole(params.tenantId, doc.id, doc.data() as Record<string, unknown>)
      ),
      nextCursor: hasMore && lastDoc ? lastDoc.id : null,
    };
  }

  async createCustomRole(input: {
    ctx: TenantRequestContext;
    name: string;
    permissions: string[];
    actorUid: string;
    requestId: string;
  }): Promise<TenantRoleRecord> {
    const validation = validateCustomRolePermissions(input.permissions);
    if (!validation.valid) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Role contains unknown or non-delegable permissions',
        details: { invalidPermissions: validation.invalidKeys },
      });
    }

    const tenantId = input.ctx.tenant.tenantId;
    const roleId = randomUUID();
    const auditId = randomUUID();

    return this.firebase.firestore.runTransaction(async (tx) => {
      const actor = await this.revalidateActorInTransaction(
        tx,
        tenantId,
        input.actorUid,
        'tenant:roles:write'
      );

      const delegation = evaluatePairedDelegation({
        actorGrants: [
          {
            permissions: actor.role.permissions,
            scope: actor.membership.scope,
          },
        ],
        targetPermissions: validation.normalized,
        targetScope: actor.membership.scope,
      });
      if (!delegation.allowed) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: delegation.message,
        });
      }

      const now = Timestamp.now();
      const roleDoc = {
        roleId,
        tenantId,
        name: input.name,
        isSystem: false,
        permissions: validation.normalized,
        catalogVersion: PERMISSION_CATALOG_VERSION,
        status: 'active' as const,
        createdByUid: input.actorUid,
        createdAt: now,
        updatedAt: now,
      };

      tx.set(
        this.firebase.firestore.doc(`tenants/${tenantId}/roles/${roleId}`),
        roleDoc
      );
      tx.set(
        this.firebase.firestore.doc(`tenants/${tenantId}/auditLogs/${auditId}`),
        {
          eventId: auditId,
          tenantId,
          actorUid: input.actorUid,
          action: 'role.created',
          targetType: 'role',
          targetId: roleId,
          requestId: input.requestId,
          metadata: {
            permissionCount: validation.normalized.length,
          },
          createdAt: now,
        }
      );

      return mapRole(tenantId, roleId, roleDoc);
    });
  }

  async updateCustomRole(input: {
    ctx: TenantRequestContext;
    roleId: string;
    name?: string;
    permissions?: string[];
    actorUid: string;
    requestId: string;
  }): Promise<TenantRoleRecord> {
    const tenantId = input.ctx.tenant.tenantId;

    if (input.roleId === OWNER_ROLE_ID) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'System owner role is immutable',
      });
    }

    let normalizedPermissions: string[] | undefined;
    if (input.permissions !== undefined) {
      const validation = validateCustomRolePermissions(input.permissions);
      if (!validation.valid) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Role contains unknown or non-delegable permissions',
          details: { invalidPermissions: validation.invalidKeys },
        });
      }
      normalizedPermissions = validation.normalized;
    }

    const roleRef = this.firebase.firestore.doc(
      `tenants/${tenantId}/roles/${input.roleId}`
    );
    const auditId = randomUUID();

    return this.firebase.firestore.runTransaction(async (tx) => {
      const actor = await this.revalidateActorInTransaction(
        tx,
        tenantId,
        input.actorUid,
        'tenant:roles:write'
      );

      // Re-check against live transactional roleId so concurrent role reassignments cannot allow self-escalation.
      if (input.roleId === actor.membership.roleId) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Actors cannot modify their own assigned role',
        });
      }

      const [roleSnap, assignedMembersSnap] = await Promise.all([
        tx.get(roleRef),
        tx.get(
          this.firebase.firestore
            .collection(`tenants/${tenantId}/memberships`)
            .where('roleId', '==', input.roleId)
        ),
      ]);

      if (!roleSnap.exists) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Role not found',
        });
      }

      const existing = mapRole(
        tenantId,
        input.roleId,
        roleSnap.data() as Record<string, unknown>
      );
      if (isSystemOwnerRoleId(input.roleId, existing.isSystem)) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'System owner role is immutable',
        });
      }
      if (existing.status === 'archived') {
        throw new ConflictException({
          code: 'CONFLICT',
          message: 'Archived roles cannot be modified',
        });
      }

      const nextPermissions = normalizedPermissions ?? existing.permissions;
      const actorGrants = [
        {
          permissions: actor.role.permissions,
          scope: actor.membership.scope,
        },
      ];

      const baseDelegation = evaluatePairedDelegation({
        actorGrants,
        targetPermissions: nextPermissions,
        targetScope: actor.membership.scope,
      });
      if (!baseDelegation.allowed) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: baseDelegation.message,
        });
      }

      for (const memberDoc of assignedMembersSnap.docs) {
        const memberStatus = memberDoc.get('status');
        if (memberStatus === 'removed') {
          continue;
        }
        const memberScope = mapScope(memberDoc.get('scope'));
        const memberDelegation = evaluatePairedDelegation({
          actorGrants,
          targetPermissions: nextPermissions,
          targetScope: memberScope,
        });
        if (!memberDelegation.allowed) {
          throw new ForbiddenException({
            code: 'FORBIDDEN',
            message:
              'Cannot modify role assigned to members outside actor authorized permission-to-scope boundary',
          });
        }
      }

      const now = Timestamp.now();
      const nextName = input.name ?? existing.name;
      tx.update(roleRef, {
        name: nextName,
        permissions: nextPermissions,
        updatedAt: now,
      });
      tx.set(
        this.firebase.firestore.doc(`tenants/${tenantId}/auditLogs/${auditId}`),
        {
          eventId: auditId,
          tenantId,
          actorUid: input.actorUid,
          action: 'role.updated',
          targetType: 'role',
          targetId: input.roleId,
          requestId: input.requestId,
          metadata: {
            permissionCount: nextPermissions.length,
          },
          createdAt: now,
        }
      );

      return {
        ...existing,
        name: nextName,
        permissions: nextPermissions,
      };
    });
  }

  async archiveCustomRole(input: {
    ctx: TenantRequestContext;
    roleId: string;
    actorUid: string;
    requestId: string;
  }): Promise<TenantRoleRecord> {
    const tenantId = input.ctx.tenant.tenantId;
    if (input.roleId === OWNER_ROLE_ID) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'System owner role cannot be archived',
      });
    }

    const roleRef = this.firebase.firestore.doc(
      `tenants/${tenantId}/roles/${input.roleId}`
    );
    const auditId = randomUUID();

    return this.firebase.firestore.runTransaction(async (tx) => {
      const actor = await this.revalidateActorInTransaction(
        tx,
        tenantId,
        input.actorUid,
        'tenant:roles:write'
      );
      if (input.roleId === actor.membership.roleId) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Actors cannot archive their own assigned role',
        });
      }

      const [roleSnap, assignedMembersSnap] = await Promise.all([
        tx.get(roleRef),
        tx.get(
          this.firebase.firestore
            .collection(`tenants/${tenantId}/memberships`)
            .where('roleId', '==', input.roleId)
        ),
      ]);

      if (!roleSnap.exists) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Role not found',
        });
      }

      const existing = mapRole(
        tenantId,
        input.roleId,
        roleSnap.data() as Record<string, unknown>
      );
      if (isSystemOwnerRoleId(input.roleId, existing.isSystem)) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'System owner role cannot be archived',
        });
      }
      if (existing.status === 'archived') {
        throw new ConflictException({
          code: 'CONFLICT',
          message: 'Role is already archived',
        });
      }

      const archiveDelegation = evaluatePairedDelegation({
        actorGrants: [
          {
            permissions: actor.role.permissions,
            scope: actor.membership.scope,
          },
        ],
        targetPermissions: existing.permissions,
        targetScope: actor.membership.scope,
      });
      if (!archiveDelegation.allowed) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message:
            'Actor lacks authority to archive a role with unheld permissions',
        });
      }

      const hasAssignedMembers = assignedMembersSnap.docs.some(
        (doc) => doc.get('status') !== 'removed'
      );
      if (hasAssignedMembers) {
        throw new ConflictException({
          code: 'CONFLICT',
          message:
            'Cannot archive a role assigned to active or suspended staff',
        });
      }

      const now = Timestamp.now();
      tx.update(roleRef, { status: 'archived', updatedAt: now });
      tx.set(
        this.firebase.firestore.doc(`tenants/${tenantId}/auditLogs/${auditId}`),
        {
          eventId: auditId,
          tenantId,
          actorUid: input.actorUid,
          action: 'role.archived',
          targetType: 'role',
          targetId: input.roleId,
          requestId: input.requestId,
          metadata: {},
          createdAt: now,
        }
      );

      return { ...existing, status: 'archived' };
    });
  }

  async listMemberships(params: {
    ctx: TenantRequestContext;
    status?: 'active' | 'suspended' | 'removed';
    limit: number;
    cursor?: string;
  }): Promise<{ items: TenantMembershipRecord[]; nextCursor: string | null }> {
    const tenantId = params.ctx.tenant.tenantId;
    const cappedLimit = Math.min(Math.max(params.limit, 1), 100);
    let baseQuery = this.firebase.firestore.collection(
      `tenants/${tenantId}/memberships`
    ) as FirebaseFirestore.CollectionReference | FirebaseFirestore.Query;
    if (params.status) {
      baseQuery = baseQuery.where('status', '==', params.status);
    }
    baseQuery = baseQuery.orderBy('createdAt', 'desc');

    let lastSeenSnap: FirebaseFirestore.DocumentSnapshot | undefined;
    if (params.cursor) {
      const cursorSnap = await this.firebase.firestore
        .doc(`tenants/${tenantId}/memberships/${params.cursor}`)
        .get();
      if (!cursorSnap.exists) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Invalid pagination cursor',
        });
      }
      const cursorRecord = mapMembership(
        tenantId,
        cursorSnap.id,
        cursorSnap.data() as Record<string, unknown>
      );
      if (
        (params.status && cursorRecord.status !== params.status) ||
        !scopeCovers(params.ctx.membership.scope, cursorRecord.scope)
      ) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Invalid pagination cursor',
        });
      }
      lastSeenSnap = cursorSnap;
    }

    const batchSize = Math.min(Math.max(cappedLimit * 2, 50), 200);
    const matched: TenantMembershipRecord[] = [];
    while (matched.length <= cappedLimit) {
      let query = baseQuery.limit(batchSize);
      if (lastSeenSnap) {
        query = query.startAfter(lastSeenSnap);
      }
      const snap = await query.get();
      if (snap.empty) {
        break;
      }
      for (const doc of snap.docs) {
        const member = mapMembership(
          tenantId,
          doc.id,
          doc.data() as Record<string, unknown>
        );
        if (scopeCovers(params.ctx.membership.scope, member.scope)) {
          matched.push(member);
          if (matched.length > cappedLimit) {
            break;
          }
        }
      }
      lastSeenSnap = snap.docs[snap.docs.length - 1];
      if (snap.docs.length < batchSize) {
        break;
      }
    }

    const hasMore = matched.length > cappedLimit;
    const items = hasMore ? matched.slice(0, cappedLimit) : matched;
    const lastItem = items[items.length - 1];
    return {
      items,
      nextCursor: hasMore && lastItem ? lastItem.uid : null,
    };
  }

  async updateMembership(input: {
    ctx: TenantRequestContext;
    targetUid: string;
    roleId?: string;
    scope?: TenantScope;
    status?: 'active' | 'suspended';
    actorUid: string;
    requestId: string;
  }): Promise<TenantMembershipRecord> {
    if (input.targetUid === input.actorUid) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Staff members cannot modify their own membership',
      });
    }

    const tenantId = input.ctx.tenant.tenantId;
    const tenantRef = this.firebase.firestore.doc(`tenants/${tenantId}`);
    const targetRef = this.firebase.firestore.doc(
      `tenants/${tenantId}/memberships/${input.targetUid}`
    );
    const discoveryRef = this.firebase.firestore.doc(
      `users/${input.targetUid}/tenantMemberships/${tenantId}`
    );
    const auditId = randomUUID();

    return this.firebase.firestore.runTransaction(async (tx) => {
      const actor = await this.revalidateActorInTransaction(
        tx,
        tenantId,
        input.actorUid,
        'tenant:memberships:write'
      );

      const [targetSnap, discoverySnap, activeOwnersSnap] = await Promise.all([
        tx.get(targetRef),
        tx.get(discoveryRef),
        tx.get(
          this.firebase.firestore
            .collection(`tenants/${tenantId}/memberships`)
            .where('roleId', '==', OWNER_ROLE_ID)
            .where('status', '==', 'active')
        ),
      ]);

      if (!targetSnap.exists) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Staff membership not found',
        });
      }

      const existing = mapMembership(
        tenantId,
        input.targetUid,
        targetSnap.data() as Record<string, unknown>
      );
      if (existing.status === 'removed') {
        throw new ConflictException({
          code: 'CONFLICT',
          message: 'Removed memberships must be re-invited rather than updated',
        });
      }

      const nextRoleId = input.roleId ?? existing.roleId;
      const nextScope = normalizeScope(input.scope ?? existing.scope);
      const nextStatus = input.status ?? existing.status;

      if (existing.roleId !== OWNER_ROLE_ID && nextRoleId === OWNER_ROLE_ID) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Ownership must be granted via explicit ownership transfer',
        });
      }

      if (nextRoleId === OWNER_ROLE_ID && nextScope.type !== 'tenant') {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Owner role requires full tenant scope',
        });
      }

      const [existingRoleSnap, nextRoleSnap] = await Promise.all([
        tx.get(
          this.firebase.firestore.doc(
            `tenants/${tenantId}/roles/${existing.roleId}`
          )
        ),
        nextRoleId === existing.roleId
          ? Promise.resolve(null)
          : tx.get(
              this.firebase.firestore.doc(
                `tenants/${tenantId}/roles/${nextRoleId}`
              )
            ),
      ]);

      const resolvedNextRoleSnap = nextRoleSnap ?? existingRoleSnap;
      if (
        !resolvedNextRoleSnap.exists ||
        resolvedNextRoleSnap.get('status') !== 'active'
      ) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Target role does not exist or is archived',
        });
      }

      const existingRole = existingRoleSnap.exists
        ? mapRole(
            tenantId,
            existing.roleId,
            existingRoleSnap.data() as Record<string, unknown>
          )
        : null;
      const nextRole = mapRole(
        tenantId,
        nextRoleId,
        resolvedNextRoleSnap.data() as Record<string, unknown>
      );

      const actorGrants = [
        {
          permissions: actor.role.permissions,
          scope: actor.membership.scope,
        },
      ];

      if (existingRole) {
        const manageCheck = evaluatePairedDelegation({
          actorGrants,
          targetPermissions: existingRole.permissions,
          targetScope: existing.scope,
        });
        if (!manageCheck.allowed) {
          throw new ForbiddenException({
            code: 'FORBIDDEN',
            message:
              'Actor lacks authority over target member current role or scope',
          });
        }
      } else if (!scopeCovers(actor.membership.scope, existing.scope)) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Target member is outside actor authorized scope',
        });
      }

      const grantCheck = evaluatePairedDelegation({
        actorGrants,
        targetPermissions: nextRole.permissions,
        targetScope: nextScope,
      });
      if (!grantCheck.allowed) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: grantCheck.message,
        });
      }

      const wasActiveOwner =
        existing.status === 'active' && existing.roleId === OWNER_ROLE_ID;
      const willBeActiveOwner =
        nextStatus === 'active' && nextRoleId === OWNER_ROLE_ID;

      if (wasActiveOwner && !willBeActiveOwner) {
        const remainingOwners = activeOwnersSnap.docs.filter(
          (doc) => doc.id !== input.targetUid
        );
        if (remainingOwners.length === 0) {
          throw new ConflictException({
            code: 'CONFLICT',
            message: 'Cannot demote or suspend the last active tenant owner',
          });
        }
      }

      const now = Timestamp.now();
      const ownerDelta = (willBeActiveOwner ? 1 : 0) - (wasActiveOwner ? 1 : 0);

      tx.update(targetRef, {
        roleId: nextRoleId,
        scope: nextScope,
        status: nextStatus,
        updatedAt: now,
      });
      if (ownerDelta !== 0) {
        tx.update(tenantRef, {
          activeOwnerCount: Math.max(0, activeOwnersSnap.size + ownerDelta),
          updatedAt: now,
        });
      }

      const existingCustomerDiscovery = discoverySnap.exists
        ? (discoverySnap.get('customer') ?? null)
        : null;
      tx.set(discoveryRef, {
        tenantId,
        staff: { status: nextStatus, roleId: nextRoleId },
        customer: existingCustomerDiscovery,
        updatedAt: now,
      });
      tx.set(
        this.firebase.firestore.doc(`tenants/${tenantId}/auditLogs/${auditId}`),
        {
          eventId: auditId,
          tenantId,
          actorUid: input.actorUid,
          action: 'membership.updated',
          targetType: 'membership',
          targetId: input.targetUid,
          requestId: input.requestId,
          metadata: {
            previousRoleId: existing.roleId,
            newRoleId: nextRoleId,
            previousStatus: existing.status,
            newStatus: nextStatus,
          },
          createdAt: now,
        }
      );

      return {
        ...existing,
        roleId: nextRoleId,
        scope: nextScope,
        status: nextStatus,
        updatedAt: now.toDate().toISOString(),
      };
    });
  }

  async removeMembership(input: {
    ctx: TenantRequestContext;
    targetUid: string;
    actorUid: string;
    requestId: string;
  }): Promise<TenantMembershipRecord> {
    const tenantId = input.ctx.tenant.tenantId;
    const tenantRef = this.firebase.firestore.doc(`tenants/${tenantId}`);
    const targetRef = this.firebase.firestore.doc(
      `tenants/${tenantId}/memberships/${input.targetUid}`
    );
    const discoveryRef = this.firebase.firestore.doc(
      `users/${input.targetUid}/tenantMemberships/${tenantId}`
    );
    const auditId = randomUUID();

    return this.firebase.firestore.runTransaction(async (tx) => {
      const actor = await this.revalidateActorInTransaction(
        tx,
        tenantId,
        input.actorUid,
        'tenant:memberships:write'
      );

      const [targetSnap, discoverySnap, activeOwnersSnap] = await Promise.all([
        tx.get(targetRef),
        tx.get(discoveryRef),
        tx.get(
          this.firebase.firestore
            .collection(`tenants/${tenantId}/memberships`)
            .where('roleId', '==', OWNER_ROLE_ID)
            .where('status', '==', 'active')
        ),
      ]);

      if (!targetSnap.exists) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Staff membership not found',
        });
      }

      const existing = mapMembership(
        tenantId,
        input.targetUid,
        targetSnap.data() as Record<string, unknown>
      );
      if (existing.status === 'removed') {
        throw new ConflictException({
          code: 'CONFLICT',
          message: 'Staff membership is already removed',
        });
      }
      const targetRoleSnap = await tx.get(
        this.firebase.firestore.doc(
          `tenants/${tenantId}/roles/${existing.roleId}`
        )
      );
      const targetRole = targetRoleSnap.exists
        ? mapRole(
            tenantId,
            existing.roleId,
            targetRoleSnap.data() as Record<string, unknown>
          )
        : null;

      if (input.targetUid !== input.actorUid) {
        const manageCheck = evaluatePairedDelegation({
          actorGrants: [
            {
              permissions: actor.role.permissions,
              scope: actor.membership.scope,
            },
          ],
          targetPermissions: targetRole?.permissions ?? [
            'tenant:settings:read',
          ],
          targetScope: existing.scope,
        });
        if (!manageCheck.allowed) {
          throw new ForbiddenException({
            code: 'FORBIDDEN',
            message:
              'Actor lacks authority to remove target member outside actor scope or privilege',
          });
        }
      }

      const wasActiveOwner =
        existing.status === 'active' && existing.roleId === OWNER_ROLE_ID;
      if (wasActiveOwner) {
        const remainingOwners = activeOwnersSnap.docs.filter(
          (doc) => doc.id !== input.targetUid
        );
        if (remainingOwners.length === 0) {
          throw new ConflictException({
            code: 'CONFLICT',
            message: 'Cannot remove the last active tenant owner',
          });
        }
      }

      const now = Timestamp.now();
      tx.update(targetRef, { status: 'removed', updatedAt: now });
      if (wasActiveOwner) {
        tx.update(tenantRef, {
          activeOwnerCount: Math.max(0, activeOwnersSnap.size - 1),
          updatedAt: now,
        });
      }

      const existingCustomerDiscovery = discoverySnap.exists
        ? (discoverySnap.get('customer') ?? null)
        : null;
      tx.set(discoveryRef, {
        tenantId,
        staff: { status: 'removed', roleId: existing.roleId },
        customer: existingCustomerDiscovery,
        updatedAt: now,
      });
      tx.set(
        this.firebase.firestore.doc(`tenants/${tenantId}/auditLogs/${auditId}`),
        {
          eventId: auditId,
          tenantId,
          actorUid: input.actorUid,
          action: 'membership.removed',
          targetType: 'membership',
          targetId: input.targetUid,
          requestId: input.requestId,
          metadata: {
            previousRoleId: existing.roleId,
            previousStatus: existing.status,
          },
          createdAt: now,
        }
      );

      return {
        ...existing,
        status: 'removed',
        updatedAt: now.toDate().toISOString(),
      };
    });
  }

  async initiateOwnershipTransfer(input: {
    ctx: TenantRequestContext;
    fromUid: string;
    toUid: string;
    demoteCurrentOwnerToRoleId?: string;
    requestId: string;
    idempotencyKey: string;
  }): Promise<{
    replayed: boolean;
    body: { invitation: OwnerInvitationSummary };
    notification?: InvitationNotification;
  }> {
    if (input.fromUid === input.toUid) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Cannot transfer ownership to yourself',
      });
    }
    if (input.demoteCurrentOwnerToRoleId === OWNER_ROLE_ID) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message:
          'demoteCurrentOwnerToRoleId must be a non-owner custom role when provided',
      });
    }

    // Resolve recipient's verified email authoritatively from Firebase Auth.
    let recipientEmail: string;
    try {
      const targetUser = await this.firebase.auth.getUser(input.toUid);
      if (
        !targetUser.email ||
        !targetUser.emailVerified ||
        targetUser.disabled
      ) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message:
            'Ownership transfer recipient must be an active user with a verified email',
        });
      }
      recipientEmail = targetUser.email.trim().toLowerCase();
    } catch (error) {
      if (error instanceof BadRequestException) {
        throw error;
      }
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Target staff user not found',
      });
    }

    const tenantId = input.ctx.tenant.tenantId;
    const scopeHash = computeIdempotencyScopeHash({
      actorUid: input.fromUid,
      routeKey: 'POST:/v1/tenants/:tenantId/ownership/transfer',
      scopeId: tenantId,
      idempotencyKey: input.idempotencyKey,
    });
    const requestHash = computeCanonicalRequestHash({
      toUid: input.toUid,
      demoteCurrentOwnerToRoleId: input.demoteCurrentOwnerToRoleId ?? null,
    });
    const idempotencyRef = this.firebase.firestore.doc(
      `idempotencyKeys/${scopeHash}`
    );
    const toRef = this.firebase.firestore.doc(
      `tenants/${tenantId}/memberships/${input.toUid}`
    );

    return this.firebase.firestore.runTransaction(async (tx) => {
      const actor = await this.revalidateActorInTransaction(
        tx,
        tenantId,
        input.fromUid,
        'tenant:ownership:transfer'
      );

      const [idempotencySnap, toSnap, pendingTransfersSnap, demoteRoleSnap] =
        await Promise.all([
          tx.get(idempotencyRef),
          tx.get(toRef),
          tx.get(
            this.firebase.firestore
              .collection(`tenants/${tenantId}/invitations`)
              .where('kind', '==', 'ownership_transfer')
              .where('status', '==', 'pending')
          ),
          input.demoteCurrentOwnerToRoleId
            ? tx.get(
                this.firebase.firestore.doc(
                  `tenants/${tenantId}/roles/${input.demoteCurrentOwnerToRoleId}`
                )
              )
            : Promise.resolve(null),
        ]);

      const now = Timestamp.now();
      if (isActiveIdempotencyRecord(idempotencySnap, now.toMillis())) {
        if (idempotencySnap.get('requestHash') !== requestHash) {
          throw new ConflictException({
            code: 'IDEMPOTENCY_CONFLICT',
            message:
              'Idempotency-Key was already used with a different ownership transfer payload',
          });
        }
        return {
          replayed: true,
          body: idempotencySnap.get('responseBody') as {
            invitation: OwnerInvitationSummary;
          },
        };
      }

      if (!toSnap.exists) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Target staff member not found in tenant',
        });
      }
      const toExisting = mapMembership(
        tenantId,
        input.toUid,
        toSnap.data() as Record<string, unknown>
      );
      if (toExisting.status !== 'active') {
        throw new ConflictException({
          code: 'CONFLICT',
          message: 'Target member must have an active staff membership',
        });
      }

      if (
        input.demoteCurrentOwnerToRoleId &&
        (!demoteRoleSnap?.exists ||
          demoteRoleSnap.get('status') !== 'active' ||
          demoteRoleSnap.get('isSystem') === true)
      ) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message:
            'Fallback role does not exist or is not an active custom role',
        });
      }

      for (const pendingDoc of pendingTransfersSnap.docs) {
        const exp = pendingDoc.get('expiresAt');
        if (exp instanceof Timestamp && exp.toMillis() > now.toMillis()) {
          throw new ConflictException({
            code: 'CONFLICT',
            message:
              'A pending ownership transfer already exists for this tenant',
          });
        }
        tx.update(pendingDoc.ref, { status: 'expired' });
        const oldHash = pendingDoc.get('tokenHash');
        if (typeof oldHash === 'string' && oldHash.length > 0) {
          tx.update(
            this.firebase.firestore.doc(`invitationTokenIndex/${oldHash}`),
            { status: 'expired', updatedAt: now }
          );
        }
      }

      const expiresAt = Timestamp.fromMillis(
        now.toMillis() + OWNERSHIP_TRANSFER_TTL_HOURS * 60 * 60 * 1000
      );
      const idempotencyExpiresAt = Timestamp.fromMillis(
        now.toMillis() + IDEMPOTENCY_TTL_MS
      );
      const invitationId = randomUUID();
      const rawToken = randomBytes(32).toString('base64url');
      const tokenHash = hashInvitationToken(rawToken);
      const auditId = randomUUID();

      tx.set(
        this.firebase.firestore.doc(
          `tenants/${tenantId}/invitations/${invitationId}`
        ),
        {
          invitationId,
          tenantId,
          kind: 'ownership_transfer',
          targetUid: input.toUid,
          recipientEmail,
          roleId: OWNER_ROLE_ID,
          scope: { type: 'tenant' as const },
          demoteCurrentOwnerToRoleId: input.demoteCurrentOwnerToRoleId ?? null,
          tokenHash,
          status: 'pending',
          invitedByUid: input.fromUid,
          verificationNote: null,
          expiresAt,
          acceptedByUid: null,
          acceptedAt: null,
          createdAt: now,
        }
      );
      tx.set(this.firebase.firestore.doc(`invitationTokenIndex/${tokenHash}`), {
        tokenHash,
        tenantId,
        invitationId,
        status: 'pending',
        expiresAt,
        updatedAt: now,
      });
      tx.set(
        this.firebase.firestore.doc(`tenants/${tenantId}/auditLogs/${auditId}`),
        {
          eventId: auditId,
          tenantId,
          actorUid: input.fromUid,
          action: 'ownership.transfer_initiated',
          targetType: 'invitation',
          targetId: invitationId,
          requestId: input.requestId,
          metadata: {
            fromUid: input.fromUid,
            toUid: input.toUid,
          },
          createdAt: now,
        }
      );

      const responseBody = {
        invitation: {
          invitationId,
          tenantId,
          kind: 'ownership_transfer' as const,
          recipientEmail,
          roleId: OWNER_ROLE_ID,
          scope: { type: 'tenant' as const },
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
          recipientEmail,
          tenantId,
          tenantName: actor.tenant.name,
          invitationId,
          kind: 'ownership_transfer',
          rawToken,
          expiresAt: expiresAt.toDate().toISOString(),
        },
      };
    });
  }

  async listInvitations(params: {
    ctx: TenantRequestContext;
    status?: 'pending' | 'accepted' | 'revoked' | 'expired';
    limit: number;
    cursor?: string;
  }): Promise<{ items: OwnerInvitationSummary[]; nextCursor: string | null }> {
    const tenantId = params.ctx.tenant.tenantId;
    const cappedLimit = Math.min(Math.max(params.limit, 1), 100);
    const isOwner =
      params.ctx.role.isSystem && params.ctx.role.roleId === OWNER_ROLE_ID;

    let baseQuery = this.firebase.firestore.collection(
      `tenants/${tenantId}/invitations`
    ) as FirebaseFirestore.CollectionReference | FirebaseFirestore.Query;
    if (!isOwner) {
      baseQuery = baseQuery.where('kind', '==', 'staff');
    }
    if (params.status) {
      baseQuery = baseQuery.where('status', '==', params.status);
    }
    baseQuery = baseQuery.orderBy('createdAt', 'desc');

    let lastSeenSnap: FirebaseFirestore.DocumentSnapshot | undefined;
    if (params.cursor) {
      const cursorSnap = await this.firebase.firestore
        .doc(`tenants/${tenantId}/invitations/${params.cursor}`)
        .get();
      if (!cursorSnap.exists) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Invalid pagination cursor',
        });
      }
      const cursorRecord = mapInvitationSummary(
        tenantId,
        cursorSnap.id,
        cursorSnap.data() as Record<string, unknown>
      );
      if (
        (!isOwner && cursorRecord.kind !== 'staff') ||
        (params.status && cursorRecord.status !== params.status) ||
        !scopeCovers(
          params.ctx.membership.scope,
          cursorRecord.scope ?? { type: 'tenant' }
        )
      ) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Invalid pagination cursor',
        });
      }
      lastSeenSnap = cursorSnap;
    }

    const batchSize = Math.min(Math.max(cappedLimit * 2, 50), 200);
    const matched: OwnerInvitationSummary[] = [];
    while (matched.length <= cappedLimit) {
      let query = baseQuery.limit(batchSize);
      if (lastSeenSnap) {
        query = query.startAfter(lastSeenSnap);
      }
      const snap = await query.get();
      if (snap.empty) {
        break;
      }
      for (const doc of snap.docs) {
        const inv = mapInvitationSummary(
          tenantId,
          doc.id,
          doc.data() as Record<string, unknown>
        );
        if (
          (isOwner || inv.kind === 'staff') &&
          scopeCovers(
            params.ctx.membership.scope,
            inv.scope ?? { type: 'tenant' }
          )
        ) {
          matched.push(inv);
          if (matched.length > cappedLimit) {
            break;
          }
        }
      }
      lastSeenSnap = snap.docs[snap.docs.length - 1];
      if (snap.docs.length < batchSize) {
        break;
      }
    }

    const hasMore = matched.length > cappedLimit;
    const items = hasMore ? matched.slice(0, cappedLimit) : matched;
    const lastItem = items[items.length - 1];
    return {
      items,
      nextCursor: hasMore && lastItem ? lastItem.invitationId : null,
    };
  }

  async createStaffInvitation(input: {
    ctx: TenantRequestContext;
    recipientEmail: string;
    roleId: string;
    scope: TenantScope;
    actorUid: string;
    requestId: string;
    idempotencyKey: string;
  }): Promise<{
    replayed: boolean;
    body: { invitation: OwnerInvitationSummary };
    notification?: InvitationNotification;
  }> {
    const tenantId = input.ctx.tenant.tenantId;
    const normalizedEmail = input.recipientEmail.trim().toLowerCase();
    const normalizedScope = normalizeScope(input.scope);

    if (input.roleId === OWNER_ROLE_ID) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'System owner role cannot be granted via staff invitations',
      });
    }

    const scopeHash = computeIdempotencyScopeHash({
      actorUid: input.actorUid,
      routeKey: 'POST:/v1/tenants/:tenantId/invitations',
      scopeId: tenantId,
      idempotencyKey: input.idempotencyKey,
    });
    const requestHash = computeCanonicalRequestHash({
      recipientEmail: normalizedEmail,
      roleId: input.roleId,
      scope: normalizedScope,
    });
    const idempotencyRef = this.firebase.firestore.doc(
      `idempotencyKeys/${scopeHash}`
    );
    const roleRef = this.firebase.firestore.doc(
      `tenants/${tenantId}/roles/${input.roleId}`
    );

    return this.firebase.firestore.runTransaction(async (tx) => {
      const actor = await this.revalidateActorInTransaction(
        tx,
        tenantId,
        input.actorUid,
        'tenant:memberships:invite'
      );

      const [idempotencySnap, roleSnap, duplicateInvitesSnap] =
        await Promise.all([
          tx.get(idempotencyRef),
          tx.get(roleRef),
          tx.get(
            this.firebase.firestore
              .collection(`tenants/${tenantId}/invitations`)
              .where('recipientEmail', '==', normalizedEmail)
              .where('status', '==', 'pending')
          ),
        ]);

      const now = Timestamp.now();
      if (isActiveIdempotencyRecord(idempotencySnap, now.toMillis())) {
        if (idempotencySnap.get('requestHash') !== requestHash) {
          throw new ConflictException({
            code: 'IDEMPOTENCY_CONFLICT',
            message:
              'Idempotency-Key was already used with a different invitation payload',
          });
        }
        return {
          replayed: true,
          body: idempotencySnap.get('responseBody') as {
            invitation: OwnerInvitationSummary;
          },
        };
      }

      if (!roleSnap.exists || roleSnap.get('status') !== 'active') {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Target role does not exist or is archived',
        });
      }

      const targetRole = mapRole(
        tenantId,
        input.roleId,
        roleSnap.data() as Record<string, unknown>
      );
      if (isSystemOwnerRoleId(input.roleId, targetRole.isSystem)) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'System owner role cannot be granted via staff invitations',
        });
      }

      const delegation = evaluatePairedDelegation({
        actorGrants: [
          {
            permissions: actor.role.permissions,
            scope: actor.membership.scope,
          },
        ],
        targetPermissions: [
          ...targetRole.permissions,
          'tenant:memberships:invite',
        ],
        targetScope: normalizedScope,
      });
      if (!delegation.allowed) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: delegation.message,
        });
      }

      for (const existingDoc of duplicateInvitesSnap.docs) {
        if (existingDoc.get('kind') !== 'staff') {
          continue;
        }
        const exp = existingDoc.get('expiresAt');
        if (exp instanceof Timestamp && exp.toMillis() > now.toMillis()) {
          throw new ConflictException({
            code: 'CONFLICT',
            message:
              'A pending staff invitation already exists for this recipient email; revoke it before issuing a new one',
          });
        }
        tx.update(existingDoc.ref, { status: 'expired' });
        const oldHash = existingDoc.get('tokenHash');
        if (typeof oldHash === 'string' && oldHash.length > 0) {
          tx.update(
            this.firebase.firestore.doc(`invitationTokenIndex/${oldHash}`),
            { status: 'expired', updatedAt: now }
          );
        }
      }

      const expiresAt = Timestamp.fromMillis(
        now.toMillis() + STAFF_INVITE_TTL_HOURS * 60 * 60 * 1000
      );
      const idempotencyExpiresAt = Timestamp.fromMillis(
        now.toMillis() + IDEMPOTENCY_TTL_MS
      );

      const invitationId = randomUUID();
      const rawToken = randomBytes(32).toString('base64url');
      const tokenHash = hashInvitationToken(rawToken);
      const auditId = randomUUID();

      tx.set(
        this.firebase.firestore.doc(
          `tenants/${tenantId}/invitations/${invitationId}`
        ),
        {
          invitationId,
          tenantId,
          kind: 'staff',
          recipientEmail: normalizedEmail,
          roleId: input.roleId,
          scope: normalizedScope,
          delegatedPermissions: targetRole.permissions,
          tokenHash,
          status: 'pending',
          invitedByUid: input.actorUid,
          verificationNote: null,
          expiresAt,
          acceptedByUid: null,
          acceptedAt: null,
          createdAt: now,
        }
      );
      tx.set(this.firebase.firestore.doc(`invitationTokenIndex/${tokenHash}`), {
        tokenHash,
        tenantId,
        invitationId,
        status: 'pending',
        expiresAt,
        updatedAt: now,
      });
      tx.set(
        this.firebase.firestore.doc(`tenants/${tenantId}/auditLogs/${auditId}`),
        {
          eventId: auditId,
          tenantId,
          actorUid: input.actorUid,
          action: 'invitation.staff_created',
          targetType: 'invitation',
          targetId: invitationId,
          requestId: input.requestId,
          metadata: {
            roleId: input.roleId,
            scopeType: normalizedScope.type,
          },
          createdAt: now,
        }
      );

      const responseBody = {
        invitation: {
          invitationId,
          tenantId,
          kind: 'staff' as const,
          recipientEmail: normalizedEmail,
          roleId: input.roleId,
          scope: normalizedScope,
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
          tenantId,
          tenantName: actor.tenant.name,
          invitationId,
          kind: 'staff',
          rawToken,
          expiresAt: expiresAt.toDate().toISOString(),
        },
      };
    });
  }

  async revokeStaffInvitation(input: {
    ctx: TenantRequestContext;
    invitationId: string;
    actorUid: string;
    requestId: string;
  }): Promise<OwnerInvitationSummary> {
    const tenantId = input.ctx.tenant.tenantId;
    const inviteRef = this.firebase.firestore.doc(
      `tenants/${tenantId}/invitations/${input.invitationId}`
    );
    const auditId = randomUUID();

    return this.firebase.firestore.runTransaction(async (tx) => {
      const actor = await this.revalidateActorInTransaction(
        tx,
        tenantId,
        input.actorUid,
        'tenant:memberships:invite'
      );

      const inviteSnap = await tx.get(inviteRef);
      if (!inviteSnap.exists) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Invitation not found',
        });
      }

      const data = inviteSnap.data() as Record<string, unknown>;
      if (data.kind === 'ownership_transfer') {
        if (!isSystemOwnerRoleId(actor.role.roleId, actor.role.isSystem)) {
          throw new ForbiddenException({
            code: 'FORBIDDEN',
            message: 'Only the tenant owner can revoke an ownership transfer',
          });
        }
      } else if (data.kind !== 'staff') {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message:
            'Only staff or ownership transfer invitations can be revoked via tenant endpoints',
        });
      }

      const inviteScope = mapScope(data.scope);
      if (!scopeCovers(actor.membership.scope, inviteScope)) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Invitation is outside actor authorized scope',
        });
      }

      if (data.status !== 'pending') {
        throw new ConflictException({
          code: 'CONFLICT',
          message: 'Only pending invitations can be revoked',
        });
      }

      const now = Timestamp.now();
      tx.update(inviteRef, { status: 'revoked' });
      const tokenHash = data.tokenHash;
      if (typeof tokenHash === 'string' && tokenHash.length > 0) {
        tx.update(
          this.firebase.firestore.doc(`invitationTokenIndex/${tokenHash}`),
          { status: 'revoked', updatedAt: now }
        );
      }
      tx.set(
        this.firebase.firestore.doc(`tenants/${tenantId}/auditLogs/${auditId}`),
        {
          eventId: auditId,
          tenantId,
          actorUid: input.actorUid,
          action:
            data.kind === 'ownership_transfer'
              ? 'ownership.transfer_revoked'
              : 'invitation.staff_revoked',
          targetType: 'invitation',
          targetId: input.invitationId,
          requestId: input.requestId,
          metadata: {},
          createdAt: now,
        }
      );

      return {
        ...mapInvitationSummary(tenantId, input.invitationId, data),
        status: 'revoked',
      };
    });
  }
}
