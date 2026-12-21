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
  evaluateBranchUpdateAuthority,
  normalizeBranchCode,
} from '../../business/branches/branch-policy';
import type {
  BranchRecord,
  BranchStatus,
} from '../../business/branches/branches.types';
import {
  isValidIsoCurrency,
  isValidLocale,
  isValidTimeZone,
} from '../../common/localization';
import { scopeCovers } from '../../foundation/access-control/access-policy';
import type { TenantScope } from '../../foundation/tenants/tenant.types';
import {
  computeCanonicalRequestHash,
  computeIdempotencyScopeHash,
} from '../../foundation/tenants/tenant-policy';
import { FirebaseService } from './firebase.service';
import { PublicWebsiteSnapshotService } from './public-website-snapshot.service';
import {
  IDEMPOTENCY_TTL_MS,
  isActiveIdempotencyRecord,
  paginateFilteredFirestoreQuery,
  resolveTenantLocalizationDefaults,
  revalidateTenantActorInTransaction,
  toIsoString,
} from './firestore-helpers';

function mapBranch(
  tenantId: string,
  branchId: string,
  data: Record<string, unknown>
): BranchRecord {
  const status = data.status === 'archived' ? 'archived' : 'active';
  return {
    branchId,
    tenantId,
    name: String(data.name ?? ''),
    code: typeof data.code === 'string' && data.code.trim() ? data.code : null,
    location: String(data.location ?? ''),
    managerName:
      typeof data.managerName === 'string' && data.managerName.trim()
        ? data.managerName
        : null,
    phone:
      typeof data.phone === 'string' && data.phone.trim() ? data.phone : null,
    timezone: String(data.timezone ?? 'UTC'),
    currency: String(data.currency ?? 'USD'),
    locale: String(data.locale ?? 'en-US'),
    defaultCountryCallingCode:
      typeof data.defaultCountryCallingCode === 'string' &&
      data.defaultCountryCallingCode.trim()
        ? data.defaultCountryCallingCode.trim()
        : null,
    logoAssetPath:
      typeof data.logoAssetPath === 'string' && data.logoAssetPath.trim()
        ? data.logoAssetPath
        : null,
    status,
    createdByUid: String(data.createdByUid ?? 'system'),
    updatedByUid: String(data.updatedByUid ?? 'system'),
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
  };
}

@Injectable()
export class BranchRepository {
  constructor(
    @Inject(FirebaseService) private readonly firebase: FirebaseService,
    @Inject(PublicWebsiteSnapshotService)
    private readonly publicWebsiteSnapshots: PublicWebsiteSnapshotService
  ) {}

  async listBranches(params: {
    tenantId: string;
    actorScope: TenantScope;
    status?: BranchStatus;
    limit: number;
    cursor?: string;
  }): Promise<{ items: BranchRecord[]; nextCursor: string | null }> {
    const collectionPath = `tenants/${params.tenantId}/branches`;
    let baseQuery: FirebaseFirestore.Query =
      this.firebase.firestore.collection(collectionPath);
    if (params.status) {
      baseQuery = baseQuery.where('status', '==', params.status);
    }
    baseQuery = baseQuery.orderBy('createdAt', 'desc');

    return paginateFilteredFirestoreQuery({
      firestore: this.firebase.firestore,
      collectionPath,
      baseQuery,
      limit: params.limit,
      cursor: params.cursor,
      mapDoc: (id, data) => mapBranch(params.tenantId, id, data),
      isAuthorized: (branch) =>
        scopeCovers(params.actorScope, {
          type: 'branches',
          branchIds: [branch.branchId],
        }),
      matchesFilter: params.status
        ? (branch) => branch.status === params.status
        : undefined,
      getItemId: (branch) => branch.branchId,
    });
  }

  async getBranch(params: {
    tenantId: string;
    branchId: string;
    actorScope: TenantScope;
  }): Promise<BranchRecord> {
    if (
      !scopeCovers(params.actorScope, {
        type: 'branches',
        branchIds: [params.branchId],
      })
    ) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Branch is outside caller scope',
      });
    }

    const snap = await this.firebase.firestore
      .doc(`tenants/${params.tenantId}/branches/${params.branchId}`)
      .get();
    if (!snap.exists) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Branch not found',
      });
    }

    return mapBranch(
      params.tenantId,
      snap.id,
      snap.data() as Record<string, unknown>
    );
  }

  async createBranch(params: {
    tenantId: string;
    actorUid: string;
    requestId: string;
    idempotencyKey: string;
    input: {
      name: string;
      code?: string | null;
      location: string;
      managerName?: string | null;
      phone?: string | null;
      timezone?: string;
      currency?: string;
      locale?: string;
      defaultCountryCallingCode?: string | null;
    };
  }): Promise<{ branch: BranchRecord; replayed: boolean }> {
    const db = this.firebase.firestore;
    const normalizedCode = normalizeBranchCode(params.input.code ?? null);
    const scopeHash = computeIdempotencyScopeHash({
      actorUid: params.actorUid,
      routeKey: 'POST /v1/tenants/:tenantId/branches',
      scopeId: params.tenantId,
      idempotencyKey: params.idempotencyKey,
    });
    const requestHash = computeCanonicalRequestHash({
      ...params.input,
      code: normalizedCode,
    });
    const idemRef = db.doc(`idempotencyKeys/${scopeHash}`);

    const result = await db.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'tenant:branches:write'
      );

      if (actor.membership.scope.type !== 'tenant') {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Creating a branch requires tenant-wide authority',
        });
      }

      const now = Timestamp.now();
      const idemSnap = await tx.get(idemRef);
      if (isActiveIdempotencyRecord(idemSnap, now.toMillis())) {
        const idemData = idemSnap.data() as Record<string, unknown>;
        if (idemData.requestHash !== requestHash) {
          throw new ConflictException({
            code: 'IDEMPOTENCY_CONFLICT',
            message:
              'Idempotency-Key was already used with a different request payload',
          });
        }
        const stored = idemData.responseBody as { branch: BranchRecord };
        return { branch: stored.branch, replayed: true };
      }

      const settingsRef = db.doc(`tenants/${params.tenantId}/settings/general`);
      const codeRef = normalizedCode
        ? db.doc(`tenants/${params.tenantId}/branchCodes/${normalizedCode}`)
        : null;

      const [settingsSnap, codeSnap] = await Promise.all([
        tx.get(settingsRef),
        codeRef ? tx.get(codeRef) : Promise.resolve(null),
      ]);

      if (codeSnap?.exists) {
        throw new ConflictException({
          code: 'CONFLICT',
          message: `Branch code '${normalizedCode}' is already in use`,
        });
      }

      const defaults = resolveTenantLocalizationDefaults(
        params.tenantId,
        settingsSnap.exists
          ? (settingsSnap.data() as Record<string, unknown>)
          : undefined
      );

      const effectiveTimezone = params.input.timezone ?? defaults.timezone;
      const effectiveCurrency = (
        params.input.currency ?? defaults.currency
      ).toUpperCase();
      const effectiveLocale = params.input.locale ?? defaults.locale;

      if (
        !isValidTimeZone(effectiveTimezone) ||
        !isValidIsoCurrency(effectiveCurrency) ||
        !isValidLocale(effectiveLocale)
      ) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Resolved branch localization settings are invalid',
        });
      }

      const branchId = randomUUID();
      const branchRef = db.doc(
        `tenants/${params.tenantId}/branches/${branchId}`
      );
      const auditId = randomUUID();
      const auditRef = db.doc(
        `tenants/${params.tenantId}/auditLogs/${auditId}`
      );

      const branchDoc = {
        branchId,
        tenantId: params.tenantId,
        name: params.input.name,
        code: normalizedCode,
        location: params.input.location,
        managerName: params.input.managerName ?? null,
        phone: params.input.phone ?? null,
        timezone: effectiveTimezone,
        currency: effectiveCurrency,
        locale: effectiveLocale,
        defaultCountryCallingCode:
          params.input.defaultCountryCallingCode ?? null,
        logoAssetPath: null,
        status: 'active' as const,
        createdByUid: params.actorUid,
        updatedByUid: params.actorUid,
        createdAt: now,
        updatedAt: now,
      };

      const branchRecord = mapBranch(params.tenantId, branchId, branchDoc);

      tx.set(branchRef, branchDoc);
      if (codeRef && normalizedCode) {
        tx.set(codeRef, {
          code: normalizedCode,
          branchId,
          updatedAt: now,
        });
      }
      tx.set(idemRef, {
        scopeHash,
        requestHash,
        statusCode: 201,
        responseBody: { branch: branchRecord },
        createdAt: now,
        expiresAt: Timestamp.fromMillis(now.toMillis() + IDEMPOTENCY_TTL_MS),
      });
      tx.set(auditRef, {
        eventId: auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action: 'branch.created',
        targetType: 'branch',
        targetId: branchId,
        requestId: params.requestId,
        metadata: {
          code: normalizedCode,
          timezone: effectiveTimezone,
          currency: effectiveCurrency,
          locale: effectiveLocale,
        },
        createdAt: now,
      });

      return { branch: branchRecord, replayed: false };
    });

    if (!result.replayed) {
      await this.publicWebsiteSnapshots.rebuildPublishedSnapshotForTenant(
        params.tenantId
      );
    }
    return result;
  }

  async updateBranch(params: {
    tenantId: string;
    branchId: string;
    actorUid: string;
    requestId: string;
    patch: {
      name?: string;
      code?: string | null;
      location?: string;
      managerName?: string | null;
      phone?: string | null;
      timezone?: string;
      currency?: string;
      locale?: string;
      defaultCountryCallingCode?: string | null;
    };
  }): Promise<BranchRecord> {
    const db = this.firebase.firestore;
    const branchRef = db.doc(
      `tenants/${params.tenantId}/branches/${params.branchId}`
    );
    const patchKeys = Object.entries(params.patch)
      .filter(([, value]) => value !== undefined)
      .map(([key]) => key);

    const updated = await db.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'tenant:branches:write'
      );

      if (
        !scopeCovers(actor.membership.scope, {
          type: 'branches',
          branchIds: [params.branchId],
        })
      ) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Branch is outside caller scope',
        });
      }

      const branchSnap = await tx.get(branchRef);
      if (!branchSnap.exists) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Branch not found',
        });
      }

      const existing = mapBranch(
        params.tenantId,
        params.branchId,
        branchSnap.data() as Record<string, unknown>
      );

      const authority = evaluateBranchUpdateAuthority({
        actorScope: actor.membership.scope,
        branchId: params.branchId,
        branchStatus: existing.status,
        patchKeys,
      });
      if (!authority.allowed) {
        if (authority.code === 'CONFLICT') {
          throw new ConflictException({
            code: 'CONFLICT',
            message: authority.message,
          });
        }
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: authority.message,
        });
      }

      const now = Timestamp.now();
      const nextCode =
        params.patch.code !== undefined
          ? normalizeBranchCode(params.patch.code)
          : existing.code;

      let newCodeRef: FirebaseFirestore.DocumentReference | null = null;
      let oldCodeRef: FirebaseFirestore.DocumentReference | null = null;

      if (nextCode !== existing.code) {
        if (nextCode) {
          newCodeRef = db.doc(
            `tenants/${params.tenantId}/branchCodes/${nextCode}`
          );
          const newCodeSnap = await tx.get(newCodeRef);
          if (
            newCodeSnap.exists &&
            newCodeSnap.get('branchId') !== params.branchId
          ) {
            throw new ConflictException({
              code: 'CONFLICT',
              message: `Branch code '${nextCode}' is already in use`,
            });
          }
        }
        if (existing.code) {
          oldCodeRef = db.doc(
            `tenants/${params.tenantId}/branchCodes/${existing.code}`
          );
        }
      }

      const updates: Record<string, unknown> = {
        updatedByUid: params.actorUid,
        updatedAt: now,
      };
      if (params.patch.name !== undefined) {
        updates.name = params.patch.name;
      }
      if (params.patch.code !== undefined) {
        updates.code = nextCode;
      }
      if (params.patch.location !== undefined) {
        updates.location = params.patch.location;
      }
      if (params.patch.managerName !== undefined) {
        updates.managerName = params.patch.managerName;
      }
      if (params.patch.phone !== undefined) {
        updates.phone = params.patch.phone;
      }
      if (params.patch.timezone !== undefined) {
        updates.timezone = params.patch.timezone;
      }
      if (params.patch.currency !== undefined) {
        updates.currency = params.patch.currency.toUpperCase();
      }
      if (params.patch.locale !== undefined) {
        updates.locale = params.patch.locale;
      }
      if (params.patch.defaultCountryCallingCode !== undefined) {
        updates.defaultCountryCallingCode =
          params.patch.defaultCountryCallingCode;
      }

      const auditId = randomUUID();
      const auditRef = db.doc(
        `tenants/${params.tenantId}/auditLogs/${auditId}`
      );
      const auditMetadata: Record<string, string | number | boolean | null> = {
        changedFields: [...patchKeys].sort().join(','),
      };
      if (
        params.patch.currency !== undefined &&
        params.patch.currency.toUpperCase() !== existing.currency
      ) {
        auditMetadata.previousCurrency = existing.currency;
        auditMetadata.nextCurrency = params.patch.currency.toUpperCase();
      }
      if (
        params.patch.timezone !== undefined &&
        params.patch.timezone !== existing.timezone
      ) {
        auditMetadata.previousTimezone = existing.timezone;
        auditMetadata.nextTimezone = params.patch.timezone;
      }

      tx.update(branchRef, updates);
      if (newCodeRef && nextCode) {
        tx.set(newCodeRef, {
          code: nextCode,
          branchId: params.branchId,
          updatedAt: now,
        });
      }
      if (oldCodeRef) {
        tx.delete(oldCodeRef);
      }
      tx.set(auditRef, {
        eventId: auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action: 'branch.updated',
        targetType: 'branch',
        targetId: params.branchId,
        requestId: params.requestId,
        metadata: auditMetadata,
        createdAt: now,
      });

      return mapBranch(params.tenantId, params.branchId, {
        ...(branchSnap.data() as Record<string, unknown>),
        ...updates,
      });
    });

    await this.publicWebsiteSnapshots.rebuildPublishedSnapshotForTenant(
      params.tenantId
    );
    return updated;
  }

  async transitionBranchStatus(params: {
    tenantId: string;
    branchId: string;
    targetStatus: BranchStatus;
    actorUid: string;
    requestId: string;
  }): Promise<BranchRecord> {
    const db = this.firebase.firestore;
    const branchRef = db.doc(
      `tenants/${params.tenantId}/branches/${params.branchId}`
    );

    const updated = await db.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'tenant:branches:write'
      );

      if (actor.membership.scope.type !== 'tenant') {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message:
            params.targetStatus === 'archived'
              ? 'Archiving a branch requires tenant-wide authority'
              : 'Reactivating a branch requires tenant-wide authority',
        });
      }

      const branchSnap = await tx.get(branchRef);
      if (!branchSnap.exists) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Branch not found',
        });
      }

      const existing = mapBranch(
        params.tenantId,
        params.branchId,
        branchSnap.data() as Record<string, unknown>
      );
      if (existing.status === params.targetStatus) {
        throw new ConflictException({
          code: 'CONFLICT',
          message: `Branch is already ${params.targetStatus}`,
        });
      }

      const now = Timestamp.now();
      const updates = {
        status: params.targetStatus,
        updatedByUid: params.actorUid,
        updatedAt: now,
      };
      const auditId = randomUUID();
      const auditRef = db.doc(
        `tenants/${params.tenantId}/auditLogs/${auditId}`
      );

      tx.update(branchRef, updates);
      tx.set(auditRef, {
        eventId: auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action:
          params.targetStatus === 'archived'
            ? 'branch.archived'
            : 'branch.reactivated',
        targetType: 'branch',
        targetId: params.branchId,
        requestId: params.requestId,
        metadata: {
          fromStatus: existing.status,
          toStatus: params.targetStatus,
        },
        createdAt: now,
      });

      return mapBranch(params.tenantId, params.branchId, {
        ...(branchSnap.data() as Record<string, unknown>),
        ...updates,
      });
    });

    await this.publicWebsiteSnapshots.rebuildPublishedSnapshotForTenant(
      params.tenantId
    );
    return updated;
  }
}
