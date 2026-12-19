import { randomUUID } from 'node:crypto';
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Timestamp } from 'firebase-admin/firestore';
import type {
  PlatformAdminRecord,
  PlatformPermission,
  TenantDiscoveryRecord,
  UserProfileRecord,
  VerifiedIdentity,
} from '../../foundation/identity/identity.types';
import { PLATFORM_PERMISSIONS } from '../../foundation/identity/identity.types';
import { FirebaseService } from './firebase.service';

const PLATFORM_PERMISSION_SET = new Set<string>(PLATFORM_PERMISSIONS);

function toIsoString(value: unknown): string {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (typeof value === 'string') {
    return value;
  }
  return new Date(0).toISOString();
}

function mapUserProfile(
  uid: string,
  data: Record<string, unknown>
): UserProfileRecord {
  return {
    uid,
    email: typeof data.email === 'string' ? data.email : null,
    displayName: typeof data.displayName === 'string' ? data.displayName : null,
    status: data.status === 'disabled' ? 'disabled' : 'active',
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
  };
}

function mapPlatformAdmin(
  uid: string,
  data: Record<string, unknown>
): PlatformAdminRecord {
  const rawPermissions = Array.isArray(data.permissions)
    ? data.permissions
    : [];
  const permissions = rawPermissions.filter(
    (entry): entry is PlatformPermission =>
      typeof entry === 'string' && PLATFORM_PERMISSION_SET.has(entry)
  );
  return {
    uid,
    permissions,
    status: data.status === 'active' ? 'active' : 'revoked',
    grantedByUid:
      typeof data.grantedByUid === 'string' ? data.grantedByUid : 'unknown',
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
  };
}

@Injectable()
export class IdentityRepository {
  constructor(
    @Inject(FirebaseService) private readonly firebase: FirebaseService
  ) {}

  async verifyIdToken(
    token: string,
    checkRevoked: boolean
  ): Promise<VerifiedIdentity> {
    try {
      const decoded = await this.firebase.auth.verifyIdToken(
        token,
        checkRevoked
      );
      const firebaseClaim = decoded.firebase as
        { sign_in_second_factor?: unknown } | undefined;
      const secondFactor =
        typeof firebaseClaim?.sign_in_second_factor === 'string'
          ? firebaseClaim.sign_in_second_factor
          : null;

      return {
        uid: decoded.uid,
        email: typeof decoded.email === 'string' ? decoded.email : null,
        emailVerified: decoded.email_verified === true,
        authTime: typeof decoded.auth_time === 'number' ? decoded.auth_time : 0,
        signInSecondFactor: secondFactor,
      };
    } catch {
      throw new UnauthorizedException({
        code: 'UNAUTHENTICATED',
        message: 'Invalid, expired, or revoked authentication credential',
      });
    }
  }

  async getUserStatus(uid: string): Promise<'active' | 'disabled' | null> {
    const snap = await this.firebase.firestore.doc(`users/${uid}`).get();
    if (!snap.exists) {
      return null;
    }
    const data = snap.data() as Record<string, unknown>;
    return data.status === 'disabled' ? 'disabled' : 'active';
  }

  async getOrCreateUserProfile(
    identity: VerifiedIdentity
  ): Promise<UserProfileRecord> {
    const ref = this.firebase.firestore.doc(`users/${identity.uid}`);
    const profile = await this.firebase.firestore.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (snap.exists) {
        return mapUserProfile(
          identity.uid,
          snap.data() as Record<string, unknown>
        );
      }
      const now = Timestamp.now();
      const created = {
        uid: identity.uid,
        email: identity.email,
        displayName: null,
        status: 'active' as const,
        createdAt: now,
        updatedAt: now,
      };
      tx.set(ref, created);
      return mapUserProfile(identity.uid, created);
    });

    if (profile.status === 'disabled') {
      throw new ForbiddenException({
        code: 'ACCOUNT_DISABLED',
        message: 'User account is disabled',
      });
    }
    return profile;
  }

  async updateUserProfile(
    identity: VerifiedIdentity,
    displayName: string | null
  ): Promise<UserProfileRecord> {
    const ref = this.firebase.firestore.doc(`users/${identity.uid}`);
    const updated = await this.firebase.firestore.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const now = Timestamp.now();
      if (!snap.exists) {
        const created = {
          uid: identity.uid,
          email: identity.email,
          displayName,
          status: 'active' as const,
          createdAt: now,
          updatedAt: now,
        };
        tx.set(ref, created);
        return mapUserProfile(identity.uid, created);
      }
      const existing = mapUserProfile(
        identity.uid,
        snap.data() as Record<string, unknown>
      );
      if (existing.status === 'disabled') {
        throw new ForbiddenException({
          code: 'ACCOUNT_DISABLED',
          message: 'User account is disabled',
        });
      }
      tx.update(ref, { displayName, updatedAt: now });
      return {
        ...existing,
        displayName,
        updatedAt: now.toDate().toISOString(),
      };
    });

    return updated;
  }

  async listUserTenantDiscoveries(
    uid: string,
    limit = 100
  ): Promise<TenantDiscoveryRecord[]> {
    // Reverse discovery index is bounded and used for tenant listing only, never authorization.
    const snap = await this.firebase.firestore
      .collection(`users/${uid}/tenantMemberships`)
      .orderBy('updatedAt', 'desc')
      .limit(Math.min(Math.max(limit, 1), 100))
      .get();

    return snap.docs.map((doc) => {
      const data = doc.data() as Record<string, unknown>;
      const rawStaff =
        data.staff && typeof data.staff === 'object'
          ? (data.staff as Record<string, unknown>)
          : null;
      const rawCustomer =
        data.customer && typeof data.customer === 'object'
          ? (data.customer as Record<string, unknown>)
          : null;

      return {
        tenantId: doc.id,
        staff:
          rawStaff &&
          typeof rawStaff.roleId === 'string' &&
          (rawStaff.status === 'active' ||
            rawStaff.status === 'suspended' ||
            rawStaff.status === 'removed')
            ? { status: rawStaff.status, roleId: rawStaff.roleId }
            : null,
        customer:
          rawCustomer &&
          typeof rawCustomer.customerId === 'string' &&
          (rawCustomer.status === 'active' || rawCustomer.status === 'unlinked')
            ? { customerId: rawCustomer.customerId, status: rawCustomer.status }
            : null,
        updatedAt: toIsoString(data.updatedAt),
      };
    });
  }

  async getPlatformAdmin(uid: string): Promise<PlatformAdminRecord | null> {
    const snap = await this.firebase.firestore
      .doc(`platformAdmins/${uid}`)
      .get();
    if (!snap.exists) {
      return null;
    }
    return mapPlatformAdmin(uid, snap.data() as Record<string, unknown>);
  }

  async listPlatformAdmins(
    limit: number,
    cursor?: string
  ): Promise<{ items: PlatformAdminRecord[]; nextCursor: string | null }> {
    const cappedLimit = Math.min(Math.max(limit, 1), 100);
    let query = this.firebase.firestore
      .collection('platformAdmins')
      .orderBy('__name__', 'asc')
      .limit(cappedLimit + 1);

    if (cursor) {
      query = query.startAfter(cursor);
    }

    const snap = await query.get();
    const hasMore = snap.docs.length > cappedLimit;
    const pageDocs = hasMore ? snap.docs.slice(0, cappedLimit) : snap.docs;
    const items = pageDocs.map((doc) =>
      mapPlatformAdmin(doc.id, doc.data() as Record<string, unknown>)
    );
    const lastDoc = pageDocs[pageDocs.length - 1];
    return {
      items,
      nextCursor: hasMore && lastDoc ? lastDoc.id : null,
    };
  }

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

    const actorAdmin = mapPlatformAdmin(
      actorUid,
      actorAdminSnap.data() as Record<string, unknown>
    );
    if (
      actorAdmin.status !== 'active' ||
      !actorAdmin.permissions.includes(requiredPermission)
    ) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Insufficient platform permissions',
      });
    }
  }

  async upsertPlatformAdmin(input: {
    uid: string;
    permissions: PlatformPermission[];
    actorUid: string;
    requestId: string;
  }): Promise<PlatformAdminRecord> {
    if (input.uid === input.actorUid) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message:
          'Platform operators cannot modify their own platform permissions',
      });
    }

    const adminRef = this.firebase.firestore.doc(`platformAdmins/${input.uid}`);
    const auditId = randomUUID();
    const auditRef = this.firebase.firestore.doc(
      `platformAuditLogs/${auditId}`
    );

    return this.firebase.firestore.runTransaction(async (tx) => {
      await this.revalidatePlatformActorInTransaction(
        tx,
        input.actorUid,
        'platform:admins:manage'
      );

      const activeAdmins = await tx.get(
        this.firebase.firestore
          .collection('platformAdmins')
          .where('status', '==', 'active')
      );
      const existing = await tx.get(adminRef);
      const deduplicated = [...new Set(input.permissions)].sort();

      const existingData = existing.exists
        ? (existing.data() as Record<string, unknown>)
        : null;
      const wasActiveManager =
        existingData?.status === 'active' &&
        Array.isArray(existingData.permissions) &&
        existingData.permissions.includes('platform:admins:manage');
      const remainsManager = deduplicated.includes('platform:admins:manage');

      if (wasActiveManager && !remainsManager) {
        const remainingManagers = activeAdmins.docs.filter((doc) => {
          if (doc.id === input.uid) {
            return false;
          }
          const perms = doc.get('permissions');
          return (
            Array.isArray(perms) && perms.includes('platform:admins:manage')
          );
        });
        if (remainingManagers.length === 0) {
          throw new ConflictException({
            code: 'CONFLICT',
            message: 'Cannot demote the last active platform admin manager',
          });
        }
      }

      const now = Timestamp.now();
      const createdAt =
        existing.exists && existing.get('createdAt') instanceof Timestamp
          ? (existing.get('createdAt') as Timestamp)
          : now;

      const record = {
        uid: input.uid,
        permissions: deduplicated,
        status: 'active' as const,
        grantedByUid: input.actorUid,
        createdAt,
        updatedAt: now,
      };

      tx.set(adminRef, record);
      tx.set(auditRef, {
        eventId: auditId,
        actorUid: input.actorUid,
        action: existing.exists
          ? 'platform_admin.updated'
          : 'platform_admin.granted',
        targetType: 'platformAdmin',
        targetId: input.uid,
        tenantId: null,
        requestId: input.requestId,
        metadata: {
          permissionCount: deduplicated.length,
        },
        createdAt: now,
      });

      return mapPlatformAdmin(input.uid, record);
    });
  }

  async revokePlatformAdmin(input: {
    uid: string;
    actorUid: string;
    requestId: string;
  }): Promise<PlatformAdminRecord> {
    if (input.uid === input.actorUid) {
      throw new ConflictException({
        code: 'CONFLICT',
        message: 'Platform operators cannot revoke their own admin access',
      });
    }

    const adminRef = this.firebase.firestore.doc(`platformAdmins/${input.uid}`);
    const auditId = randomUUID();
    const auditRef = this.firebase.firestore.doc(
      `platformAuditLogs/${auditId}`
    );

    return this.firebase.firestore.runTransaction(async (tx) => {
      await this.revalidatePlatformActorInTransaction(
        tx,
        input.actorUid,
        'platform:admins:manage'
      );

      const snap = await tx.get(adminRef);
      if (!snap.exists) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Platform operator not found',
        });
      }

      const activeAdmins = await tx.get(
        this.firebase.firestore
          .collection('platformAdmins')
          .where('status', '==', 'active')
      );
      const remainingManagers = activeAdmins.docs.filter((doc) => {
        if (doc.id === input.uid) {
          return false;
        }
        const perms = doc.get('permissions');
        return Array.isArray(perms) && perms.includes('platform:admins:manage');
      });
      if (remainingManagers.length === 0) {
        throw new ConflictException({
          code: 'CONFLICT',
          message: 'Cannot revoke the last active platform admin manager',
        });
      }

      const now = Timestamp.now();
      const existing = mapPlatformAdmin(
        input.uid,
        snap.data() as Record<string, unknown>
      );
      tx.update(adminRef, {
        status: 'revoked',
        updatedAt: now,
      });
      tx.set(auditRef, {
        eventId: auditId,
        actorUid: input.actorUid,
        action: 'platform_admin.revoked',
        targetType: 'platformAdmin',
        targetId: input.uid,
        tenantId: null,
        requestId: input.requestId,
        metadata: {
          previousStatus: existing.status,
        },
        createdAt: now,
      });

      return {
        ...existing,
        status: 'revoked',
        updatedAt: now.toDate().toISOString(),
      };
    });
  }
}
