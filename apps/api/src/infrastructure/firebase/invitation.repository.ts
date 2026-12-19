import { randomBytes, randomUUID } from 'node:crypto';
import {
  BadRequestException,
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
  getEffectiveRolePermissions,
  getRequiredProductsForPermissions,
  isPermissionEntitled,
  isSystemOwnerRoleId,
  normalizeScope,
  scopeCovers,
} from '../../foundation/access-control/access-policy';
import type { VerifiedIdentity } from '../../foundation/identity/identity.types';
import type { InvitationNotification } from '../../foundation/notifications/notification.port';
import {
  OWNER_ROLE_ID,
  type OwnerInvitationSummary,
  type TenantMembershipRecord,
  type TenantRequestContext,
  type TenantScope,
  type TenantStatus,
} from '../../foundation/tenants/tenant.types';
import {
  computeCanonicalRequestHash,
  computeIdempotencyScopeHash,
  hashInvitationToken,
} from '../../foundation/tenants/tenant-policy';
import { FirebaseService } from './firebase.service';
import {
  DEFAULT_INVITE_TTL_HOURS,
  IDEMPOTENCY_TTL_MS,
  isActiveIdempotencyRecord,
  mapInvitationSummary,
  mapMembership,
  mapProductEntitlementVersions,
  mapRole,
  mapScope,
  mapSubscription,
  mapTenant,
  OWNERSHIP_TRANSFER_TTL_HOURS,
  paginateFilteredFirestoreQuery,
  revalidatePlatformActorInTransaction,
  revalidateTenantActorInTransaction,
} from './firestore-helpers';

const INVITATION_ACCEPT_RATE_LIMIT_WINDOW_MS = 60_000;
const INVITATION_ACCEPT_RATE_LIMIT_MAX_ATTEMPTS = 20;
const RATE_LIMIT_RECORD_TTL_MS = 5 * 60_000;

export type AcceptInvitationResponse = {
  tenantId: string;
  tenantStatus: TenantStatus;
  membership: TenantMembershipRecord;
};

@Injectable()
export class InvitationRepository {
  constructor(
    @Inject(FirebaseService) private readonly firebase: FirebaseService
  ) {}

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
      await revalidatePlatformActorInTransaction(
        this.firebase.firestore,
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
      const actor = await revalidateTenantActorInTransaction(
        this.firebase.firestore,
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

    return paginateFilteredFirestoreQuery({
      firestore: this.firebase.firestore,
      baseQuery,
      collectionPath: `tenants/${tenantId}/invitations`,
      limit: params.limit,
      cursor: params.cursor,
      mapDoc: (id, data) => mapInvitationSummary(tenantId, id, data),
      isAuthorized: (inv) =>
        (isOwner || inv.kind === 'staff') &&
        scopeCovers(
          params.ctx.membership.scope,
          inv.scope ?? { type: 'tenant' }
        ),
      matchesFilter: (inv) => !params.status || inv.status === params.status,
      getItemId: (inv) => inv.invitationId,
    });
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
      const actor = await revalidateTenantActorInTransaction(
        this.firebase.firestore,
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

      const enabledProducts = actor.subscription?.enabledProducts ?? [];
      const allTargetPermissionsEntitled = targetRole.permissions.every(
        (perm) => isPermissionEntitled(perm, enabledProducts)
      );
      if (!allTargetPermissionsEntitled) {
        throw new ForbiddenException({
          code: 'PRODUCT_ENTITLEMENT_REQUIRED',
          message:
            'Target role grants permissions for products not enabled for this tenant',
        });
      }

      const delegation = evaluatePairedDelegation({
        actorGrants: [
          {
            permissions: getEffectiveRolePermissions(
              actor.role,
              enabledProducts
            ),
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

      const requiredProducts = getRequiredProductsForPermissions(
        targetRole.permissions
      );
      const entitlementVersions: Record<string, number> = {};
      for (const productKey of requiredProducts) {
        entitlementVersions[productKey] =
          actor.productEntitlementVersions[productKey] ?? 0;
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
        now.toMillis() + DEFAULT_INVITE_TTL_HOURS * 60 * 60 * 1000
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
          delegatedPermissions: [...targetRole.permissions],
          entitlementVersions,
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
            branchCount:
              normalizedScope.type === 'branches'
                ? normalizedScope.branchIds.length
                : 0,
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
      const actor = await revalidateTenantActorInTransaction(
        this.firebase.firestore,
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
        const subData = subSnap.exists
          ? (subSnap.data() as Record<string, unknown>)
          : undefined;
        const subscription = subData
          ? mapSubscription(tenantId, subData)
          : null;
        const enabledProducts = subscription?.enabledProducts ?? [];
        const currentEntitlementVersions =
          mapProductEntitlementVersions(subData);
        const subStatus = subscription?.status ?? null;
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

        const delegatedSnapshot = Array.isArray(inviteData.delegatedPermissions)
          ? inviteData.delegatedPermissions.filter(
              (entry): entry is string => typeof entry === 'string'
            )
          : null;
        if (
          !targetRole.permissions.every((perm) =>
            isPermissionEntitled(perm, enabledProducts)
          ) ||
          (delegatedSnapshot &&
            !delegatedSnapshot.every((perm) =>
              isPermissionEntitled(perm, enabledProducts)
            ))
        ) {
          throw invalidInvitationError;
        }

        const rawIssuedVersions = inviteData.entitlementVersions;
        const issuedVersions: Record<string, number> = {};
        if (
          rawIssuedVersions &&
          typeof rawIssuedVersions === 'object' &&
          !Array.isArray(rawIssuedVersions)
        ) {
          for (const [productKey, version] of Object.entries(
            rawIssuedVersions as Record<string, unknown>
          )) {
            if (typeof version !== 'number' || !Number.isInteger(version)) {
              throw invalidInvitationError;
            }
            issuedVersions[productKey] = version;
            if ((currentEntitlementVersions[productKey] ?? 0) !== version) {
              throw invalidInvitationError;
            }
          }
        }
        const requiredProducts = getRequiredProductsForPermissions([
          ...targetRole.permissions,
          ...(delegatedSnapshot ?? []),
        ]);
        for (const productKey of requiredProducts) {
          const expectedVersion = issuedVersions[productKey] ?? 0;
          if (
            (currentEntitlementVersions[productKey] ?? 0) !== expectedVersion
          ) {
            throw invalidInvitationError;
          }
        }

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
              permissions: getEffectiveRolePermissions(
                inviterRole,
                enabledProducts
              ),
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
}
