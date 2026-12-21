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
import { FirebaseService } from './firebase.service';
import {
  mapPlatformAdmin,
  mapUserProfile,
  paginateFirestoreQuery,
  revalidatePlatformActorInTransaction,
  toIsoString,
} from './firestore-helpers';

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
    const existingSnap = await ref.get();
    if (existingSnap.exists) {
      const existingProfile = mapUserProfile(
        identity.uid,
        existingSnap.data() as Record<string, unknown>
      );
      if (existingProfile.status === 'disabled') {
        throw new ForbiddenException({
          code: 'ACCOUNT_DISABLED',
          message: 'User account is disabled',
        });
      }
      return existingProfile;
    }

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
    return this.firebase.firestore.runTransaction(async (tx) => {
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
  }

  async listUserTenantDiscoveries(
    uid: string,
    limit = 100
  ): Promise<TenantDiscoveryRecord[]> {
    const snap = await this.firebase.firestore
      .collection(`users/${uid}/tenantMemberships`)
      .orderBy('updatedAt', 'desc')
      .limit(Math.min(Math.max(limit, 1), 100))
      .get();

    if (snap.empty) {
      return [];
    }

    const tenantRefs = snap.docs.map((doc) =>
      this.firebase.firestore.doc(`tenants/${doc.id}`)
    );
    const tenantSnaps = await this.firebase.firestore.getAll(...tenantRefs);
    const tenantMeta = new Map<
      string,
      { slug: string | null; name: string | null }
    >();
    for (const tenantSnap of tenantSnaps) {
      if (!tenantSnap.exists) {
        continue;
      }
      const raw = tenantSnap.data() as Record<string, unknown>;
      tenantMeta.set(tenantSnap.id, {
        slug:
          typeof raw.slug === 'string' && raw.slug.trim()
            ? raw.slug.trim().toLowerCase()
            : null,
        name:
          typeof raw.name === 'string' && raw.name.trim()
            ? raw.name.trim()
            : null,
      });
    }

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
      const meta = tenantMeta.get(doc.id);

      return {
        tenantId: doc.id,
        tenantSlug: meta?.slug ?? null,
        tenantName: meta?.name ?? null,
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

  async resolveUserUidByEmail(email: string): Promise<string> {
    const normalized = email.trim().toLowerCase();
    try {
      const userRecord = await this.firebase.auth.getUserByEmail(normalized);
      return userRecord.uid;
    } catch {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'No existing account found for that email address',
      });
    }
  }

  private async enrichPlatformAdmins(
    admins: PlatformAdminRecord[]
  ): Promise<PlatformAdminRecord[]> {
    if (admins.length === 0) {
      return [];
    }
    const refs = admins.map((a) =>
      this.firebase.firestore.doc(`users/${a.uid}`)
    );
    const snaps = await this.firebase.firestore.getAll(...refs);
    const byUid = new Map<
      string,
      { email: string | null; displayName: string | null }
    >();
    const missingAuthUids: string[] = [];

    for (let idx = 0; idx < admins.length; idx++) {
      const uid = admins[idx]!.uid;
      const snap = snaps[idx];
      if (snap?.exists) {
        const data = snap.data() as Record<string, unknown>;
        byUid.set(uid, {
          email: typeof data.email === 'string' ? data.email : null,
          displayName:
            typeof data.displayName === 'string' ? data.displayName : null,
        });
      } else {
        missingAuthUids.push(uid);
      }
    }

    if (missingAuthUids.length > 0) {
      try {
        const authLookup = await this.firebase.auth.getUsers(
          missingAuthUids.map((uid) => ({ uid }))
        );
        for (const u of authLookup.users) {
          byUid.set(u.uid, {
            email: u.email ?? null,
            displayName: u.displayName ?? null,
          });
        }
      } catch {
        for (const uid of missingAuthUids) {
          byUid.set(uid, { email: null, displayName: null });
        }
      }
    }

    return admins.map((admin) => {
      const meta = byUid.get(admin.uid);
      return {
        ...admin,
        email: meta?.email ?? null,
        displayName: meta?.displayName ?? null,
      };
    });
  }

  async listPlatformAdmins(
    limit: number,
    cursor?: string
  ): Promise<{ items: PlatformAdminRecord[]; nextCursor: string | null }> {
    const query = this.firebase.firestore
      .collection('platformAdmins')
      .orderBy('__name__', 'asc');
    const result = await paginateFirestoreQuery({
      firestore: this.firebase.firestore,
      query,
      collectionPath: 'platformAdmins',
      limit,
      cursor,
      mapDoc: mapPlatformAdmin,
    });
    const enriched = await this.enrichPlatformAdmins(result.items);
    return {
      items: enriched,
      nextCursor: result.nextCursor,
    };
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
      await revalidatePlatformActorInTransaction(
        this.firebase.firestore,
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

    const revoked = await this.firebase.firestore.runTransaction(async (tx) => {
      await revalidatePlatformActorInTransaction(
        this.firebase.firestore,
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
        status: 'revoked' as const,
        updatedAt: now.toDate().toISOString(),
      };
    });

    await this.revokeRefreshTokensBestEffort(input.uid);
    return revoked;
  }

  private async revokeRefreshTokensBestEffort(uid: string): Promise<void> {
    try {
      await this.firebase.auth.revokeRefreshTokens(uid);
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code)
          : '';
      if (code === 'auth/user-not-found') {
        return;
      }
      throw error;
    }
  }

  async getOperatorMfaStatus(uid: string): Promise<string[]> {
    try {
      const userRecord = await this.firebase.auth.getUser(uid);
      const enrolled = userRecord.multiFactor?.enrolledFactors ?? [];
      return enrolled
        .map((factor) => factor.factorId)
        .filter((factorId): factorId is string => typeof factorId === 'string');
    } catch {
      return [];
    }
  }

  async revokeUserSessions(input: {
    targetUid: string;
    actorUid: string;
    requestId: string;
    platformAuditAction?: string;
  }): Promise<{ uid: string; revokedAt: string }> {
    try {
      await this.firebase.auth.revokeRefreshTokens(input.targetUid);
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code)
          : '';
      if (code === 'auth/user-not-found') {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'User account not found',
        });
      }
      throw error;
    }

    const now = Timestamp.now();
    if (input.platformAuditAction) {
      const auditId = randomUUID();
      await this.firebase.firestore.doc(`platformAuditLogs/${auditId}`).set({
        eventId: auditId,
        actorUid: input.actorUid,
        action: input.platformAuditAction,
        targetType: 'user',
        targetId: input.targetUid,
        tenantId: null,
        requestId: input.requestId,
        metadata: {},
        createdAt: now,
      });
    }

    return {
      uid: input.targetUid,
      revokedAt: now.toDate().toISOString(),
    };
  }
}
