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
import { scopeCovers } from '../../foundation/access-control/access-policy';
import type { TenantScope } from '../../foundation/tenants/tenant.types';
import {
  computeCanonicalRequestHash,
  computeIdempotencyScopeHash,
} from '../../foundation/tenants/tenant-policy';
import {
  evaluatePlanMutationAuthority,
  evaluatePlanReadAuthority,
} from '../../products/gym/gym-membership-policy';
import type {
  GymPlanRecord,
  GymPlanStatus,
} from '../../products/gym/gym.types';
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

function mapGymPlan(
  tenantId: string,
  planId: string,
  data: Record<string, unknown>
): GymPlanRecord {
  const status: GymPlanStatus =
    data.status === 'archived' ? 'archived' : 'active';
  const rawFeatures = Array.isArray(data.features)
    ? data.features.filter((item): item is string => typeof item === 'string')
    : [];
  return {
    planId,
    tenantId,
    branchId:
      typeof data.branchId === 'string' && data.branchId.trim()
        ? data.branchId
        : null,
    name: typeof data.name === 'string' ? data.name : '',
    description:
      typeof data.description === 'string' && data.description.trim()
        ? data.description
        : null,
    category:
      typeof data.category === 'string' && data.category.trim()
        ? data.category
        : null,
    durationMonths:
      typeof data.durationMonths === 'number' &&
      Number.isInteger(data.durationMonths) &&
      data.durationMonths >= 1
        ? data.durationMonths
        : 1,
    priceMinor:
      typeof data.priceMinor === 'number' &&
      Number.isInteger(data.priceMinor) &&
      data.priceMinor >= 0
        ? data.priceMinor
        : 0,
    currency: typeof data.currency === 'string' ? data.currency : 'USD',
    features: rawFeatures,
    status,
    archivedAt: data.archivedAt ? toIsoString(data.archivedAt) : null,
    archivedByUid:
      typeof data.archivedByUid === 'string' && data.archivedByUid.trim()
        ? data.archivedByUid
        : null,
    createdByUid:
      typeof data.createdByUid === 'string' ? data.createdByUid : 'unknown',
    updatedByUid:
      typeof data.updatedByUid === 'string' ? data.updatedByUid : 'unknown',
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
  };
}

@Injectable()
export class GymPlanRepository {
  constructor(
    @Inject(FirebaseService) private readonly firebase: FirebaseService,
    @Inject(PublicWebsiteSnapshotService)
    private readonly publicWebsiteSnapshots: PublicWebsiteSnapshotService
  ) {}

  async listPlans(params: {
    tenantId: string;
    actorScope: TenantScope;
    branchId?: string;
    status?: GymPlanStatus;
    limit: number;
    cursor?: string;
  }): Promise<{ items: GymPlanRecord[]; nextCursor: string | null }> {
    if (
      params.branchId &&
      !scopeCovers(params.actorScope, {
        type: 'branches',
        branchIds: [params.branchId],
      })
    ) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Requested branchId is outside caller scope',
      });
    }

    const db = this.firebase.firestore;
    const collectionPath = `tenants/${params.tenantId}/gymPlans`;
    let query: FirebaseFirestore.Query = db.collection(collectionPath);

    if (params.branchId) {
      query = query.where('branchId', '==', params.branchId);
    }
    if (params.status) {
      query = query.where('status', '==', params.status);
    }
    query = query.orderBy('createdAt', 'desc');

    return paginateFilteredFirestoreQuery({
      firestore: db,
      baseQuery: query,
      collectionPath,
      limit: params.limit,
      cursor: params.cursor,
      mapDoc: (id, data) => mapGymPlan(params.tenantId, id, data),
      isAuthorized: (plan) =>
        evaluatePlanReadAuthority({
          actorScope: params.actorScope,
          planBranchId: plan.branchId,
        }),
      matchesFilter: (plan) => {
        if (params.branchId && plan.branchId !== params.branchId) {
          return false;
        }
        if (params.status && plan.status !== params.status) {
          return false;
        }
        return true;
      },
      getItemId: (plan) => plan.planId,
    });
  }

  async getPlan(params: {
    tenantId: string;
    planId: string;
    actorScope: TenantScope;
  }): Promise<GymPlanRecord> {
    const snap = await this.firebase.firestore
      .doc(`tenants/${params.tenantId}/gymPlans/${params.planId}`)
      .get();

    if (!snap.exists) {
      if (params.actorScope.type !== 'tenant') {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Plan is outside caller scope',
        });
      }
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Plan not found',
      });
    }

    const plan = mapGymPlan(
      params.tenantId,
      snap.id,
      snap.data() as Record<string, unknown>
    );
    if (
      !evaluatePlanReadAuthority({
        actorScope: params.actorScope,
        planBranchId: plan.branchId,
      })
    ) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Plan is outside caller scope',
      });
    }
    return plan;
  }

  async createPlan(params: {
    tenantId: string;
    actorUid: string;
    requestId: string;
    idempotencyKey: string;
    input: {
      branchId?: string | null;
      name: string;
      description?: string | null;
      category?: string | null;
      durationMonths: number;
      priceMinor: number;
      features?: string[];
    };
  }): Promise<{ plan: GymPlanRecord; replayed: boolean }> {
    const targetBranchId = params.input.branchId ?? null;
    const features = params.input.features ?? [];
    const db = this.firebase.firestore;
    const scopeHash = computeIdempotencyScopeHash({
      actorUid: params.actorUid,
      routeKey: 'POST /v1/tenants/:tenantId/gym/plans',
      scopeId: params.tenantId,
      idempotencyKey: params.idempotencyKey,
    });
    const requestHash = computeCanonicalRequestHash({
      branchId: targetBranchId,
      name: params.input.name,
      description: params.input.description ?? null,
      category: params.input.category ?? null,
      durationMonths: params.input.durationMonths,
      priceMinor: params.input.priceMinor,
      features,
    });
    const idemRef = db.doc(`idempotencyKeys/${scopeHash}`);

    const result = await db.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'gym:plans:write'
      );

      const authority = evaluatePlanMutationAuthority({
        actorScope: actor.membership.scope,
        planBranchId: targetBranchId,
        planStatus: 'active',
      });
      if (!authority.allowed) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: authority.message,
        });
      }

      const [idemSnap, branchSnap, tenantSettingsSnap] = await Promise.all([
        tx.get(idemRef),
        targetBranchId
          ? tx.get(
              db.doc(`tenants/${params.tenantId}/branches/${targetBranchId}`)
            )
          : Promise.resolve(null),
        targetBranchId
          ? Promise.resolve(null)
          : tx.get(db.doc(`tenants/${params.tenantId}/settings/general`)),
      ]);

      const now = Timestamp.now();
      if (isActiveIdempotencyRecord(idemSnap, now.toMillis())) {
        const idemData = idemSnap.data() as Record<string, unknown>;
        if (idemData.requestHash !== requestHash) {
          throw new ConflictException({
            code: 'IDEMPOTENCY_CONFLICT',
            message:
              'Idempotency-Key was already used with a different request payload',
          });
        }
        const stored = idemData.responseBody as { plan: GymPlanRecord };
        return { plan: stored.plan, replayed: true };
      }

      let currency: string;
      if (targetBranchId) {
        if (!branchSnap?.exists) {
          throw new BadRequestException({
            code: 'VALIDATION_ERROR',
            message: 'Target branch does not exist',
          });
        }
        if (branchSnap.get('status') !== 'active') {
          throw new ConflictException({
            code: 'CONFLICT',
            message: 'Cannot create a plan for an archived branch',
          });
        }
        currency = String(branchSnap.get('currency') ?? 'USD').toUpperCase();
      } else {
        currency = resolveTenantLocalizationDefaults(
          params.tenantId,
          tenantSettingsSnap?.exists
            ? (tenantSettingsSnap.data() as Record<string, unknown>)
            : undefined
        ).currency.toUpperCase();
      }

      const planId = randomUUID();
      const planRef = db.doc(`tenants/${params.tenantId}/gymPlans/${planId}`);
      const auditId = randomUUID();

      const planDoc = {
        planId,
        tenantId: params.tenantId,
        branchId: targetBranchId,
        name: params.input.name,
        description: params.input.description ?? null,
        category: params.input.category ?? null,
        durationMonths: params.input.durationMonths,
        priceMinor: params.input.priceMinor,
        currency,
        features,
        status: 'active' as const,
        archivedAt: null,
        archivedByUid: null,
        createdByUid: params.actorUid,
        updatedByUid: params.actorUid,
        createdAt: now,
        updatedAt: now,
      };
      const planRecord = mapGymPlan(params.tenantId, planId, planDoc);

      tx.set(planRef, planDoc);
      tx.set(idemRef, {
        scopeHash,
        requestHash,
        statusCode: 201,
        responseBody: { plan: planRecord },
        createdAt: now,
        expiresAt: Timestamp.fromMillis(now.toMillis() + IDEMPOTENCY_TTL_MS),
      });
      tx.set(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
        eventId: auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action: 'gym_plan.created',
        targetType: 'gymPlan',
        targetId: planId,
        requestId: params.requestId,
        metadata: {
          branchId: targetBranchId,
          durationMonths: params.input.durationMonths,
          priceMinor: params.input.priceMinor,
          currency,
        },
        createdAt: now,
      });

      return { plan: planRecord, replayed: false };
    });

    if (!result.replayed) {
      await this.publicWebsiteSnapshots.rebuildPublishedSnapshotForTenant(
        params.tenantId
      );
    }
    return result;
  }

  async updatePlan(params: {
    tenantId: string;
    planId: string;
    actorUid: string;
    requestId: string;
    patch: {
      name?: string;
      description?: string | null;
      category?: string | null;
      durationMonths?: number;
      priceMinor?: number;
      features?: string[];
    };
  }): Promise<GymPlanRecord> {
    const db = this.firebase.firestore;
    const planRef = db.doc(
      `tenants/${params.tenantId}/gymPlans/${params.planId}`
    );
    const changedFields = Object.entries(params.patch)
      .filter(([, value]) => value !== undefined)
      .map(([key]) => key)
      .sort();

    const updated = await db.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'gym:plans:write'
      );

      const planSnap = await tx.get(planRef);
      if (!planSnap.exists) {
        if (actor.membership.scope.type !== 'tenant') {
          throw new ForbiddenException({
            code: 'FORBIDDEN',
            message: 'Plan is outside caller scope',
          });
        }
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Plan not found',
        });
      }

      const existing = mapGymPlan(
        params.tenantId,
        params.planId,
        planSnap.data() as Record<string, unknown>
      );
      const authority = evaluatePlanMutationAuthority({
        actorScope: actor.membership.scope,
        planBranchId: existing.branchId,
        planStatus: existing.status,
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
      const updates: Record<string, unknown> = {
        updatedByUid: params.actorUid,
        updatedAt: now,
      };
      if (params.patch.name !== undefined) {
        updates.name = params.patch.name;
      }
      if (params.patch.description !== undefined) {
        updates.description = params.patch.description;
      }
      if (params.patch.category !== undefined) {
        updates.category = params.patch.category;
      }
      if (params.patch.durationMonths !== undefined) {
        updates.durationMonths = params.patch.durationMonths;
      }
      if (params.patch.priceMinor !== undefined) {
        updates.priceMinor = params.patch.priceMinor;
      }
      if (params.patch.features !== undefined) {
        updates.features = params.patch.features;
      }

      const auditId = randomUUID();
      tx.update(planRef, updates);
      tx.set(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
        eventId: auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action: 'gym_plan.updated',
        targetType: 'gymPlan',
        targetId: params.planId,
        requestId: params.requestId,
        metadata: {
          branchId: existing.branchId,
          changedFields: changedFields.join(','),
        },
        createdAt: now,
      });

      return mapGymPlan(params.tenantId, params.planId, {
        ...(planSnap.data() as Record<string, unknown>),
        ...updates,
      });
    });

    await this.publicWebsiteSnapshots.rebuildPublishedSnapshotForTenant(
      params.tenantId
    );
    return updated;
  }

  async transitionPlanStatus(params: {
    tenantId: string;
    planId: string;
    targetStatus: GymPlanStatus;
    actorUid: string;
    requestId: string;
  }): Promise<GymPlanRecord> {
    const db = this.firebase.firestore;
    const planRef = db.doc(
      `tenants/${params.tenantId}/gymPlans/${params.planId}`
    );

    const updated = await db.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'gym:plans:write'
      );

      const planSnap = await tx.get(planRef);
      if (!planSnap.exists) {
        if (actor.membership.scope.type !== 'tenant') {
          throw new ForbiddenException({
            code: 'FORBIDDEN',
            message: 'Plan is outside caller scope',
          });
        }
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Plan not found',
        });
      }

      const existing = mapGymPlan(
        params.tenantId,
        params.planId,
        planSnap.data() as Record<string, unknown>
      );
      const authority = evaluatePlanMutationAuthority({
        actorScope: actor.membership.scope,
        planBranchId: existing.branchId,
        planStatus: existing.status,
        allowArchived: true,
      });
      if (!authority.allowed) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: authority.message,
        });
      }

      if (existing.status === params.targetStatus) {
        throw new ConflictException({
          code: 'CONFLICT',
          message: `Plan is already ${params.targetStatus}`,
        });
      }

      const now = Timestamp.now();
      const updates =
        params.targetStatus === 'archived'
          ? {
              status: 'archived' as const,
              archivedAt: now,
              archivedByUid: params.actorUid,
              updatedByUid: params.actorUid,
              updatedAt: now,
            }
          : {
              status: 'active' as const,
              archivedAt: null,
              archivedByUid: null,
              updatedByUid: params.actorUid,
              updatedAt: now,
            };

      const auditId = randomUUID();
      tx.update(planRef, updates);
      tx.set(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
        eventId: auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action:
          params.targetStatus === 'archived'
            ? 'gym_plan.archived'
            : 'gym_plan.reactivated',
        targetType: 'gymPlan',
        targetId: params.planId,
        requestId: params.requestId,
        metadata: {
          branchId: existing.branchId,
          fromStatus: existing.status,
          toStatus: params.targetStatus,
        },
        createdAt: now,
      });

      return mapGymPlan(params.tenantId, params.planId, {
        ...(planSnap.data() as Record<string, unknown>),
        ...updates,
      });
    });

    await this.publicWebsiteSnapshots.rebuildPublishedSnapshotForTenant(
      params.tenantId
    );
    return updated;
  }
}
