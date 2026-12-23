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
  evaluateCatalogItemMutationAuthority,
  evaluateCatalogItemReadAuthority,
} from '../../business/catalog/catalog-policy';
import type {
  CatalogItemApplication,
  CatalogItemRecord,
  CatalogItemStatus,
  CatalogItemType,
} from '../../business/catalog/catalog.types';
import { scopeCovers } from '../../foundation/access-control/access-policy';
import type { TenantScope } from '../../foundation/tenants/tenant.types';
import {
  computeCanonicalRequestHash,
  computeIdempotencyScopeHash,
} from '../../foundation/tenants/tenant-policy';
import { FirebaseService } from './firebase.service';
import {
  IDEMPOTENCY_TTL_MS,
  isActiveIdempotencyRecord,
  paginateFilteredFirestoreQuery,
  revalidateTenantActorInTransaction,
  toIsoString,
} from './firestore-helpers';

export function mapCatalogItem(
  tenantId: string,
  itemId: string,
  data: Record<string, unknown>
): CatalogItemRecord {
  const itemType: CatalogItemType =
    data.itemType === 'product' ||
    data.itemType === 'service' ||
    data.itemType === 'fee'
      ? data.itemType
      : 'product';
  const application: CatalogItemApplication =
    data.application === 'first_enrollment' ||
    data.application === 'every_enrollment' ||
    data.application === 'renewal'
      ? data.application
      : 'manual';
  const status: CatalogItemStatus =
    data.status === 'inactive' ? 'inactive' : 'active';
  const taxRateBps =
    typeof data.taxRateBps === 'number' &&
    Number.isInteger(data.taxRateBps) &&
    data.taxRateBps >= 0 &&
    data.taxRateBps <= 10_000
      ? data.taxRateBps
      : null;

  return {
    itemId,
    tenantId,
    branchId: typeof data.branchId === 'string' ? data.branchId : '',
    name: typeof data.name === 'string' ? data.name : '',
    description:
      typeof data.description === 'string' && data.description.trim()
        ? data.description
        : null,
    itemType,
    priceMinor:
      typeof data.priceMinor === 'number' &&
      Number.isInteger(data.priceMinor) &&
      data.priceMinor >= 0
        ? data.priceMinor
        : 0,
    currency: typeof data.currency === 'string' ? data.currency : 'INR',
    taxRateBps,
    taxName:
      typeof data.taxName === 'string' && data.taxName.trim()
        ? data.taxName
        : null,
    application,
    mandatory: data.mandatory === true,
    status,
    createdByUid:
      typeof data.createdByUid === 'string' ? data.createdByUid : 'unknown',
    updatedByUid:
      typeof data.updatedByUid === 'string' ? data.updatedByUid : 'unknown',
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
  };
}

@Injectable()
export class CatalogRepository {
  constructor(
    @Inject(FirebaseService) private readonly firebase: FirebaseService
  ) {}

  async listItems(params: {
    tenantId: string;
    actorScope: TenantScope;
    branchId?: string;
    itemType?: CatalogItemType;
    application?: CatalogItemApplication;
    status?: CatalogItemStatus;
    q?: string;
    limit: number;
    cursor?: string;
  }): Promise<{ items: CatalogItemRecord[]; nextCursor: string | null }> {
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
    const collectionPath = `tenants/${params.tenantId}/catalogItems`;
    const collection = db.collection(collectionPath);

    let query: FirebaseFirestore.Query = collection;
    if (params.branchId) {
      query = query.where('branchId', '==', params.branchId);
    }
    if (params.status) {
      query = query.where('status', '==', params.status);
    }
    query = query.orderBy('createdAt', 'desc');

    const normalizedQ = params.q?.trim().toLowerCase() ?? '';

    return paginateFilteredFirestoreQuery({
      firestore: db,
      baseQuery: query,
      collectionPath,
      limit: params.limit,
      cursor: params.cursor,
      mapDoc: (id, data) => mapCatalogItem(params.tenantId, id, data),
      isAuthorized: (item) =>
        evaluateCatalogItemReadAuthority({
          actorScope: params.actorScope,
          branchId: item.branchId,
        }),
      matchesFilter: (item) => {
        if (params.itemType && item.itemType !== params.itemType) {
          return false;
        }
        if (params.application && item.application !== params.application) {
          return false;
        }
        if (normalizedQ) {
          const haystack =
            `${item.name} ${item.description ?? ''} ${item.itemType}`.toLowerCase();
          if (!haystack.includes(normalizedQ)) {
            return false;
          }
        }
        return true;
      },
      getItemId: (item) => item.itemId,
    });
  }

  async getItem(params: {
    tenantId: string;
    itemId: string;
    actorScope: TenantScope;
  }): Promise<CatalogItemRecord> {
    const db = this.firebase.firestore;
    const snap = await db
      .doc(`tenants/${params.tenantId}/catalogItems/${params.itemId}`)
      .get();
    if (!snap.exists) {
      if (params.actorScope.type !== 'tenant') {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Catalog item is outside caller branch scope',
        });
      }
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Catalog item not found',
      });
    }
    const item = mapCatalogItem(
      params.tenantId,
      snap.id,
      snap.data() as Record<string, unknown>
    );
    if (
      !evaluateCatalogItemReadAuthority({
        actorScope: params.actorScope,
        branchId: item.branchId,
      })
    ) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Catalog item is outside caller branch scope',
      });
    }
    return item;
  }

  async createItem(params: {
    tenantId: string;
    actorUid: string;
    requestId: string;
    idempotencyKey: string;
    input: {
      branchId: string;
      name: string;
      description?: string | null;
      itemType: CatalogItemType;
      priceMinor: number;
      taxRateBps?: number | null;
      taxName?: string | null;
      application: CatalogItemApplication;
      mandatory: boolean;
      status: CatalogItemStatus;
    };
  }): Promise<{ item: CatalogItemRecord; replayed: boolean }> {
    const db = this.firebase.firestore;
    const nowDate = new Date();
    const now = Timestamp.fromDate(nowDate);
    const scopeHash = computeIdempotencyScopeHash({
      actorUid: params.actorUid,
      routeKey: 'POST /v1/tenants/:tenantId/catalog/items',
      scopeId: params.tenantId,
      idempotencyKey: params.idempotencyKey,
    });
    const requestHash = computeCanonicalRequestHash(params.input);
    const idemRef = db.doc(`idempotencyKeys/${scopeHash}`);

    return db.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'tenant:catalog:write'
      );

      if (
        !evaluateCatalogItemMutationAuthority({
          actorScope: actor.membership.scope,
          branchId: params.input.branchId,
        })
      ) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Target branchId is outside caller branch scope',
        });
      }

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
        const stored = idemData.responseBody as { item: CatalogItemRecord };
        return { item: stored.item, replayed: true };
      }

      const branchRef = db.doc(
        `tenants/${params.tenantId}/branches/${params.input.branchId}`
      );
      const branchSnap = await tx.get(branchRef);
      if (!branchSnap.exists) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Target branch does not exist',
        });
      }
      if (branchSnap.get('status') === 'archived') {
        throw new ConflictException({
          code: 'CONFLICT',
          message: 'Cannot add catalog items to an archived branch',
        });
      }

      const currency = String(
        branchSnap.get('currency') ?? 'INR'
      ).toUpperCase();
      const itemId = randomUUID();
      const mandatory =
        params.input.application === 'manual' ? false : params.input.mandatory;
      const taxRateBps =
        params.input.taxRateBps !== undefined &&
        params.input.taxRateBps !== null &&
        params.input.taxRateBps > 0
          ? params.input.taxRateBps
          : null;
      const taxName =
        taxRateBps !== null ? params.input.taxName?.trim() || 'Tax' : null;

      const docData = {
        itemId,
        tenantId: params.tenantId,
        branchId: params.input.branchId,
        name: params.input.name.trim(),
        description: params.input.description?.trim() || null,
        itemType: params.input.itemType,
        priceMinor: params.input.priceMinor,
        currency,
        taxRateBps,
        taxName,
        application: params.input.application,
        mandatory,
        status: params.input.status,
        createdByUid: params.actorUid,
        updatedByUid: params.actorUid,
        createdAt: now,
        updatedAt: now,
      };

      tx.set(
        db.doc(`tenants/${params.tenantId}/catalogItems/${itemId}`),
        docData
      );

      const item = mapCatalogItem(params.tenantId, itemId, docData);

      const auditId = randomUUID();
      tx.set(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
        auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action: 'catalog.item.created',
        targetType: 'catalog_item',
        targetId: itemId,
        requestId: params.requestId,
        metadata: {
          branchId: item.branchId,
          name: item.name,
          itemType: item.itemType,
          priceMinor: item.priceMinor,
          application: item.application,
          mandatory: item.mandatory,
        },
        createdAt: now,
      });

      tx.set(idemRef, {
        scopeHash,
        requestHash,
        statusCode: 201,
        responseBody: { item },
        createdAt: now,
        expiresAt: Timestamp.fromDate(
          new Date(nowDate.getTime() + IDEMPOTENCY_TTL_MS)
        ),
      });

      return { item, replayed: false };
    });
  }

  async updateItem(params: {
    tenantId: string;
    itemId: string;
    actorUid: string;
    requestId: string;
    input: {
      name?: string;
      description?: string | null;
      itemType?: CatalogItemType;
      priceMinor?: number;
      taxRateBps?: number | null;
      taxName?: string | null;
      application?: CatalogItemApplication;
      mandatory?: boolean;
      status?: CatalogItemStatus;
    };
  }): Promise<CatalogItemRecord> {
    const db = this.firebase.firestore;
    const nowDate = new Date();
    const now = Timestamp.fromDate(nowDate);
    const itemRef = db.doc(
      `tenants/${params.tenantId}/catalogItems/${params.itemId}`
    );

    return db.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'tenant:catalog:write'
      );

      const snap = await tx.get(itemRef);
      if (!snap.exists) {
        if (actor.membership.scope.type !== 'tenant') {
          throw new ForbiddenException({
            code: 'FORBIDDEN',
            message: 'Catalog item is outside caller branch scope',
          });
        }
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Catalog item not found',
        });
      }

      const existing = mapCatalogItem(
        params.tenantId,
        snap.id,
        snap.data() as Record<string, unknown>
      );

      if (
        !evaluateCatalogItemMutationAuthority({
          actorScope: actor.membership.scope,
          branchId: existing.branchId,
        })
      ) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Catalog item is outside caller branch scope',
        });
      }

      const nextApplication = params.input.application ?? existing.application;
      const nextMandatory =
        nextApplication === 'manual'
          ? false
          : (params.input.mandatory ?? existing.mandatory);

      let nextTaxRateBps = existing.taxRateBps;
      if (params.input.taxRateBps !== undefined) {
        nextTaxRateBps =
          params.input.taxRateBps !== null && params.input.taxRateBps > 0
            ? params.input.taxRateBps
            : null;
      }

      let nextTaxName = existing.taxName;
      if (nextTaxRateBps === null) {
        nextTaxName = null;
      } else if (params.input.taxName !== undefined) {
        nextTaxName = params.input.taxName?.trim() || 'Tax';
      } else if (!nextTaxName) {
        nextTaxName = 'Tax';
      }

      const updateFields: Record<string, unknown> = {
        name:
          params.input.name !== undefined
            ? params.input.name.trim()
            : existing.name,
        description:
          params.input.description !== undefined
            ? params.input.description?.trim() || null
            : existing.description,
        itemType: params.input.itemType ?? existing.itemType,
        priceMinor: params.input.priceMinor ?? existing.priceMinor,
        taxRateBps: nextTaxRateBps,
        taxName: nextTaxName,
        application: nextApplication,
        mandatory: nextMandatory,
        status: params.input.status ?? existing.status,
        updatedByUid: params.actorUid,
        updatedAt: now,
      };

      tx.update(itemRef, updateFields);

      const updated = mapCatalogItem(params.tenantId, params.itemId, {
        ...(snap.data() as Record<string, unknown>),
        ...updateFields,
      });

      const auditId = randomUUID();
      tx.set(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
        auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action: 'catalog.item.updated',
        targetType: 'catalog_item',
        targetId: params.itemId,
        requestId: params.requestId,
        metadata: {
          branchId: updated.branchId,
          updatedFields: Object.keys(params.input),
          status: updated.status,
        },
        createdAt: now,
      });

      return updated;
    });
  }
}
