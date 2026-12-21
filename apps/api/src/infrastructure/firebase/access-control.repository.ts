import { randomUUID } from 'node:crypto';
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
  getEffectiveRolePermissions,
  isPermissionEntitled,
  isSystemOwnerRoleId,
  normalizeScope,
  scopeCovers,
  validateCustomRolePermissions,
} from '../../foundation/access-control/access-policy';
import {
  OWNER_ROLE_ID,
  PERMISSION_CATALOG_VERSION,
  type TenantMembershipRecord,
  type TenantRequestContext,
  type TenantRoleRecord,
  type TenantScope,
} from '../../foundation/tenants/tenant.types';
import { FirebaseService } from './firebase.service';
import {
  loadUserIdentityMap,
  mapMembership,
  mapRole,
  mapScope,
  paginateFilteredFirestoreQuery,
  paginateFirestoreQuery,
  revalidateTenantActorInTransaction,
} from './firestore-helpers';

@Injectable()
export class AccessControlRepository {
  constructor(
    @Inject(FirebaseService) private readonly firebase: FirebaseService
  ) {}

  async listRoles(params: {
    tenantId: string;
    status?: 'active' | 'archived';
    limit: number;
    cursor?: string;
  }): Promise<{ items: TenantRoleRecord[]; nextCursor: string | null }> {
    const collectionPath = `tenants/${params.tenantId}/roles`;
    let query = this.firebase.firestore.collection(collectionPath) as
      FirebaseFirestore.CollectionReference | FirebaseFirestore.Query;
    if (params.status) {
      query = query.where('status', '==', params.status);
    }
    query = query.orderBy('__name__', 'asc');

    return paginateFirestoreQuery({
      firestore: this.firebase.firestore,
      query,
      collectionPath,
      limit: params.limit,
      cursor: params.cursor,
      validateCursor: (snap) =>
        !params.status || snap.get('status') === params.status,
      mapDoc: (id, data) => mapRole(params.tenantId, id, data),
    });
  }

  async createCustomRole(input: {
    ctx: TenantRequestContext;
    name: string;
    permissions: string[];
    actorUid: string;
    requestId: string;
  }): Promise<TenantRoleRecord> {
    const tenantId = input.ctx.tenant.tenantId;
    const roleId = randomUUID();
    const auditId = randomUUID();

    return this.firebase.firestore.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        this.firebase.firestore,
        tx,
        tenantId,
        input.actorUid,
        'tenant:roles:write'
      );
      const enabledProducts = actor.subscription?.enabledProducts ?? [];
      const validation = validateCustomRolePermissions(
        input.permissions,
        enabledProducts
      );
      if (validation.invalidKeys.length > 0) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Role contains unknown or non-delegable permissions',
          details: { invalidPermissions: validation.invalidKeys },
        });
      }
      if (validation.unentitledKeys.length > 0) {
        throw new ForbiddenException({
          code: 'PRODUCT_ENTITLEMENT_REQUIRED',
          message:
            'Role contains permissions for products not enabled for this tenant',
        });
      }
      if (!validation.valid) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Role must include at least one valid permission',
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

    const roleRef = this.firebase.firestore.doc(
      `tenants/${tenantId}/roles/${input.roleId}`
    );
    const auditId = randomUUID();

    return this.firebase.firestore.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        this.firebase.firestore,
        tx,
        tenantId,
        input.actorUid,
        'tenant:roles:write'
      );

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

      const enabledProducts = actor.subscription?.enabledProducts ?? [];
      let normalizedPermissions: string[] | undefined;
      if (input.permissions !== undefined) {
        const validation = validateCustomRolePermissions(
          input.permissions,
          enabledProducts
        );
        if (validation.invalidKeys.length > 0) {
          throw new BadRequestException({
            code: 'VALIDATION_ERROR',
            message: 'Role contains unknown or non-delegable permissions',
            details: { invalidPermissions: validation.invalidKeys },
          });
        }
        if (validation.unentitledKeys.length > 0) {
          throw new ForbiddenException({
            code: 'PRODUCT_ENTITLEMENT_REQUIRED',
            message:
              'Role contains permissions for products not enabled for this tenant',
          });
        }
        if (!validation.valid) {
          throw new BadRequestException({
            code: 'VALIDATION_ERROR',
            message: 'Role must include at least one valid permission',
          });
        }
        normalizedPermissions = validation.normalized;
      }

      const nextPermissions = normalizedPermissions ?? existing.permissions;
      const existingEffectivePermissions = getEffectiveRolePermissions(
        existing,
        enabledProducts
      );
      const actorGrants = [
        {
          permissions: getEffectiveRolePermissions(actor.role, enabledProducts),
          scope: actor.membership.scope,
        },
      ];

      if (existingEffectivePermissions.length > 0) {
        const existingDelegation = evaluatePairedDelegation({
          actorGrants,
          targetPermissions: existingEffectivePermissions,
          targetScope: actor.membership.scope,
        });
        if (!existingDelegation.allowed) {
          throw new ForbiddenException({
            code: 'FORBIDDEN',
            message: existingDelegation.message,
          });
        }
      }

      if (normalizedPermissions !== undefined) {
        const baseDelegation = evaluatePairedDelegation({
          actorGrants,
          targetPermissions: normalizedPermissions,
          targetScope: actor.membership.scope,
        });
        if (!baseDelegation.allowed) {
          throw new ForbiddenException({
            code: 'FORBIDDEN',
            message: baseDelegation.message,
          });
        }
      }

      for (const memberDoc of assignedMembersSnap.docs) {
        const memberStatus = memberDoc.get('status');
        if (memberStatus === 'removed') {
          continue;
        }
        const memberScope = mapScope(memberDoc.get('scope'));
        if (existingEffectivePermissions.length > 0) {
          const existingMemberDelegation = evaluatePairedDelegation({
            actorGrants,
            targetPermissions: existingEffectivePermissions,
            targetScope: memberScope,
          });
          if (!existingMemberDelegation.allowed) {
            throw new ForbiddenException({
              code: 'FORBIDDEN',
              message:
                'Cannot modify role assigned to members outside actor authorized permission-to-scope boundary',
            });
          }
        } else if (!scopeCovers(actor.membership.scope, memberScope)) {
          throw new ForbiddenException({
            code: 'FORBIDDEN',
            message:
              'Cannot modify role assigned to members outside actor authorized scope',
          });
        }

        if (normalizedPermissions !== undefined) {
          const memberDelegation = evaluatePairedDelegation({
            actorGrants,
            targetPermissions: normalizedPermissions,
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
      const actor = await revalidateTenantActorInTransaction(
        this.firebase.firestore,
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

      const enabledProducts = actor.subscription?.enabledProducts ?? [];
      const existingEffectivePermissions = getEffectiveRolePermissions(
        existing,
        enabledProducts
      );
      if (existingEffectivePermissions.length > 0) {
        const archiveDelegation = evaluatePairedDelegation({
          actorGrants: [
            {
              permissions: getEffectiveRolePermissions(
                actor.role,
                enabledProducts
              ),
              scope: actor.membership.scope,
            },
          ],
          targetPermissions: existingEffectivePermissions,
          targetScope: actor.membership.scope,
        });
        if (!archiveDelegation.allowed) {
          throw new ForbiddenException({
            code: 'FORBIDDEN',
            message:
              'Actor lacks authority to archive a role with unheld permissions',
          });
        }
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
    const collectionPath = `tenants/${tenantId}/memberships`;
    let baseQuery = this.firebase.firestore.collection(collectionPath) as
      FirebaseFirestore.CollectionReference | FirebaseFirestore.Query;
    if (params.status) {
      baseQuery = baseQuery.where('status', '==', params.status);
    }
    baseQuery = baseQuery.orderBy('createdAt', 'desc');

    const paged = await paginateFilteredFirestoreQuery({
      firestore: this.firebase.firestore,
      baseQuery,
      collectionPath,
      limit: params.limit,
      cursor: params.cursor,
      mapDoc: (id, data) => mapMembership(tenantId, id, data),
      isAuthorized: (member) =>
        scopeCovers(params.ctx.membership.scope, member.scope),
      matchesFilter: (member) =>
        !params.status || member.status === params.status,
      getItemId: (member) => member.uid,
    });

    if (paged.items.length === 0) {
      return paged;
    }

    const identityMap = await loadUserIdentityMap(
      this.firebase.firestore,
      paged.items.map((member) => member.uid)
    );

    return {
      items: paged.items.map((member) => {
        const identity = identityMap.get(member.uid);
        return {
          ...member,
          displayName: identity?.displayName ?? null,
          email: identity?.email ?? null,
        };
      }),
      nextCursor: paged.nextCursor,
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
      const actor = await revalidateTenantActorInTransaction(
        this.firebase.firestore,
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

      const enabledProducts = actor.subscription?.enabledProducts ?? [];
      const actorGrants = [
        {
          permissions: getEffectiveRolePermissions(actor.role, enabledProducts),
          scope: actor.membership.scope,
        },
      ];

      const existingEffectivePermissions = existingRole
        ? getEffectiveRolePermissions(existingRole, enabledProducts)
        : [];
      if (existingEffectivePermissions.length > 0) {
        const manageCheck = evaluatePairedDelegation({
          actorGrants,
          targetPermissions: existingEffectivePermissions,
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

      const isPureSuspension =
        nextStatus === 'suspended' &&
        nextRoleId === existing.roleId &&
        scopeCovers(existing.scope, nextScope);
      if (!isPureSuspension) {
        const nextPermissionsEntitled = nextRole.permissions.every((perm) =>
          isPermissionEntitled(perm, enabledProducts)
        );
        if (!nextPermissionsEntitled) {
          throw new ForbiddenException({
            code: 'PRODUCT_ENTITLEMENT_REQUIRED',
            message:
              'Target role grants permissions for products not enabled for this tenant',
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
      } else if (!scopeCovers(actor.membership.scope, nextScope)) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Target scope is outside actor authorized scope',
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
      const actor = await revalidateTenantActorInTransaction(
        this.firebase.firestore,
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

      const enabledProducts = actor.subscription?.enabledProducts ?? [];
      if (input.targetUid !== input.actorUid) {
        const targetEffectivePermissions = targetRole
          ? getEffectiveRolePermissions(targetRole, enabledProducts)
          : [];
        if (targetEffectivePermissions.length > 0) {
          const manageCheck = evaluatePairedDelegation({
            actorGrants: [
              {
                permissions: getEffectiveRolePermissions(
                  actor.role,
                  enabledProducts
                ),
                scope: actor.membership.scope,
              },
            ],
            targetPermissions: targetEffectivePermissions,
            targetScope: existing.scope,
          });
          if (!manageCheck.allowed) {
            throw new ForbiddenException({
              code: 'FORBIDDEN',
              message:
                'Actor lacks authority to remove target member outside actor scope or privilege',
            });
          }
        } else if (!scopeCovers(actor.membership.scope, existing.scope)) {
          throw new ForbiddenException({
            code: 'FORBIDDEN',
            message:
              'Actor lacks authority to remove target member outside actor scope',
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
            selfRemoval: input.targetUid === input.actorUid,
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
}
