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
import { buildCustomerBillingAccountKey } from '../../business/billing/billing-policy';
import { todayInTimeZone } from '../../business/branches/branch-policy';
import {
  buildCustomerSearchIndexFields,
  CUSTOMER_SEARCH_INDEX_VERSION,
  DEFAULT_PHOTO_CROP,
  evaluateCustomerMutationAuthority,
  normalizeE164Phone,
  normalizePhotoCrop,
  selectCustomerSearchTrigram,
} from '../../business/customers/customer-policy';
import type {
  CustomerCommunicationPreferences,
  CustomerLinkInvitationSummary,
  CustomerRecord,
  CustomerStatus,
  PhotoCrop,
} from '../../business/customers/customers.types';
import { scopeCovers } from '../../foundation/access-control/access-policy';
import type { VerifiedIdentity } from '../../foundation/identity/identity.types';
import type { InvitationNotification } from '../../foundation/notifications/notification.port';
import type { TenantScope } from '../../foundation/tenants/tenant.types';
import {
  computeCanonicalRequestHash,
  computeIdempotencyScopeHash,
  hashInvitationToken,
} from '../../foundation/tenants/tenant-policy';
import { FirebaseService } from './firebase.service';
import {
  buildBranchScopedQueries,
  countAcrossQueries,
  DEFAULT_INVITE_TTL_HOURS,
  IDEMPOTENCY_TTL_MS,
  isActiveIdempotencyRecord,
  mapSubscription,
  mapTenant,
  paginateFilteredFirestoreQuery,
  revalidateTenantActorInTransaction,
  toIsoString,
} from './firestore-helpers';
import {
  PrivateStorageService,
  validatePrivateImageUpload,
} from './private-storage.service';

const CUSTOMER_LINK_ACCEPT_RATE_LIMIT_WINDOW_MS = 60_000;
const CUSTOMER_LINK_ACCEPT_RATE_LIMIT_MAX_ATTEMPTS = 20;
const RATE_LIMIT_RECORD_TTL_MS = 5 * 60_000;

function mapCommunicationPreferences(
  raw: unknown
): CustomerCommunicationPreferences {
  if (!raw || typeof raw !== 'object') {
    return {
      whatsappOptIn: true,
      whatsappOptOutAt: null,
      emailOptIn: true,
      updatedAt: null,
    };
  }
  const obj = raw as Record<string, unknown>;
  return {
    whatsappOptIn: obj.whatsappOptIn !== false,
    whatsappOptOutAt: obj.whatsappOptOutAt
      ? toIsoString(obj.whatsappOptOutAt)
      : null,
    emailOptIn: obj.emailOptIn !== false,
    updatedAt: obj.updatedAt ? toIsoString(obj.updatedAt) : null,
  };
}

function mapCustomer(
  tenantId: string,
  customerId: string,
  data: Record<string, unknown>
): CustomerRecord {
  const status: CustomerStatus =
    data.status === 'archived' ? 'archived' : 'active';
  return {
    customerId,
    tenantId,
    branchId: String(data.branchId ?? ''),
    fullName: String(data.fullName ?? ''),
    phone: String(data.phone ?? ''),
    email:
      typeof data.email === 'string' && data.email.trim() ? data.email : null,
    photoAssetPath:
      typeof data.photoAssetPath === 'string' && data.photoAssetPath.trim()
        ? data.photoAssetPath
        : null,
    photoCrop: normalizePhotoCrop(data.photoCrop),
    dateJoined:
      typeof data.dateJoined === 'string' && data.dateJoined.trim()
        ? data.dateJoined
        : toIsoString(data.createdAt).slice(0, 10),
    status,
    communicationPreferences: mapCommunicationPreferences(
      data.communicationPreferences
    ),
    archivedAt: data.archivedAt ? toIsoString(data.archivedAt) : null,
    archivedByUid:
      typeof data.archivedByUid === 'string' && data.archivedByUid.trim()
        ? data.archivedByUid
        : null,
    linkedUid:
      typeof data.linkedUid === 'string' && data.linkedUid.trim()
        ? data.linkedUid
        : null,
    linkedAt: data.linkedAt ? toIsoString(data.linkedAt) : null,
    createdByUid: String(data.createdByUid ?? 'system'),
    updatedByUid: String(data.updatedByUid ?? 'system'),
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
  };
}

function revokePendingLinkInvitationsInTx(
  db: FirebaseFirestore.Firestore,
  tx: FirebaseFirestore.Transaction,
  pendingInvitesSnap: FirebaseFirestore.QuerySnapshot,
  now: Timestamp
): number {
  let revokedCount = 0;
  for (const oldInvite of pendingInvitesSnap.docs) {
    tx.update(oldInvite.ref, { status: 'revoked', updatedAt: now });
    const oldHash = oldInvite.get('tokenHash');
    if (typeof oldHash === 'string' && oldHash.length > 0) {
      tx.update(db.doc(`customerLinkTokenIndex/${oldHash}`), {
        status: 'revoked',
        updatedAt: now,
      });
    }
    revokedCount += 1;
  }
  return revokedCount;
}

@Injectable()
export class CustomerRepository {
  constructor(
    @Inject(FirebaseService) private readonly firebase: FirebaseService,
    @Inject(PrivateStorageService)
    private readonly privateStorage: PrivateStorageService
  ) {}

  async enforceCustomerLinkAcceptRateLimit(uid: string): Promise<void> {
    const rateLimitRef = this.firebase.firestore.doc(
      `rateLimits/customer_link_accept:${uid}`
    );
    await this.firebase.firestore.runTransaction(async (tx) => {
      const snap = await tx.get(rateLimitRef);
      const nowMs = Date.now();
      const now = Timestamp.fromMillis(nowMs);
      const cutoff = nowMs - CUSTOMER_LINK_ACCEPT_RATE_LIMIT_WINDOW_MS;
      const rawTimestamps = snap.exists ? snap.get('timestamps') : [];
      const recent = Array.isArray(rawTimestamps)
        ? rawTimestamps.filter(
            (entry): entry is number =>
              typeof entry === 'number' && entry > cutoff
          )
        : [];
      const expiresAt = Timestamp.fromMillis(nowMs + RATE_LIMIT_RECORD_TTL_MS);

      if (recent.length >= CUSTOMER_LINK_ACCEPT_RATE_LIMIT_MAX_ATTEMPTS) {
        throw new HttpException(
          {
            code: 'RATE_LIMITED',
            message: 'Too many customer link acceptance attempts; retry later',
          },
          HttpStatus.TOO_MANY_REQUESTS
        );
      }

      recent.push(nowMs);
      tx.set(rateLimitRef, {
        key: `customer_link_accept:${uid}`,
        timestamps: recent.slice(-CUSTOMER_LINK_ACCEPT_RATE_LIMIT_MAX_ATTEMPTS),
        updatedAt: now,
        expiresAt,
      });
    });
  }

  async listCustomers(params: {
    tenantId: string;
    actorScope: TenantScope;
    branchId?: string;
    status?: CustomerStatus;
    phone?: string;
    q?: string;
    includeBalances?: boolean;
    limit: number;
    cursor?: string;
  }): Promise<{ items: CustomerRecord[]; nextCursor: string | null }> {
    if (
      params.branchId &&
      !scopeCovers(params.actorScope, {
        type: 'branches',
        branchIds: [params.branchId],
      })
    ) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Requested branch is outside caller scope',
      });
    }

    let normalizedPhone: string | undefined;
    if (params.phone !== undefined) {
      const parsed = normalizeE164Phone(params.phone);
      if (!parsed.valid) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: parsed.message,
        });
      }
      normalizedPhone = parsed.e164;
    }

    const searchLower = params.q?.trim().toLowerCase() || '';
    const searchDigits = searchLower.replace(/\D/g, '');

    const collectionPath = `tenants/${params.tenantId}/customers`;
    const collectionRef = this.firebase.firestore.collection(collectionPath);

    let effectiveBranchFilter: string | undefined = params.branchId;
    if (
      !effectiveBranchFilter &&
      params.actorScope.type === 'branches' &&
      params.actorScope.branchIds.length === 1
    ) {
      effectiveBranchFilter = params.actorScope.branchIds[0];
    }

    let useTrigramIndex = false;
    const searchTrigram =
      searchLower && !normalizedPhone
        ? selectCustomerSearchTrigram(searchLower)
        : null;
    if (searchTrigram) {
      let scopeCheckQuery: FirebaseFirestore.Query = collectionRef;
      if (effectiveBranchFilter) {
        scopeCheckQuery = scopeCheckQuery.where(
          'branchId',
          '==',
          effectiveBranchFilter
        );
      }
      const [totalSnap, indexedSnap] = await Promise.all([
        scopeCheckQuery.count().get(),
        scopeCheckQuery
          .where('searchIndexVersion', '==', CUSTOMER_SEARCH_INDEX_VERSION)
          .count()
          .get(),
      ]);
      const totalCount = Number(totalSnap.data().count ?? 0);
      const indexedCount = Number(indexedSnap.data().count ?? 0);
      useTrigramIndex = totalCount > 0 && indexedCount === totalCount;
    }

    let baseQuery: FirebaseFirestore.Query = collectionRef;
    if (effectiveBranchFilter) {
      baseQuery = baseQuery.where('branchId', '==', effectiveBranchFilter);
    }
    if (useTrigramIndex && searchTrigram) {
      baseQuery = baseQuery.where(
        'searchTrigrams',
        'array-contains',
        searchTrigram
      );
    } else {
      if (params.status) {
        baseQuery = baseQuery.where('status', '==', params.status);
      }
      if (normalizedPhone) {
        baseQuery = baseQuery.where('phone', '==', normalizedPhone);
      }
    }
    baseQuery = baseQuery.orderBy('createdAt', 'desc');

    const paged = await paginateFilteredFirestoreQuery({
      firestore: this.firebase.firestore,
      collectionPath,
      baseQuery,
      limit: params.limit,
      cursor: params.cursor,
      mapDoc: (id, data) => mapCustomer(params.tenantId, id, data),
      isAuthorized: (customer) =>
        scopeCovers(params.actorScope, {
          type: 'branches',
          branchIds: [customer.branchId],
        }),
      matchesFilter: (customer) => {
        if (params.branchId && customer.branchId !== params.branchId) {
          return false;
        }
        if (params.status && customer.status !== params.status) {
          return false;
        }
        if (normalizedPhone && customer.phone !== normalizedPhone) {
          return false;
        }
        if (searchLower) {
          const matchesName = customer.fullName
            .toLowerCase()
            .includes(searchLower);
          const matchesEmail =
            customer.email !== null &&
            customer.email.toLowerCase().includes(searchLower);
          const matchesRawPhone = customer.phone
            .toLowerCase()
            .includes(searchLower);
          const matchesPhoneDigits =
            searchDigits.length >= 3 &&
            customer.phone.replace(/\D/g, '').includes(searchDigits);
          if (
            !matchesName &&
            !matchesEmail &&
            !matchesRawPhone &&
            !matchesPhoneDigits
          ) {
            return false;
          }
        }
        return true;
      },
      getItemId: (customer) => customer.customerId,
      exactBatchSize:
        !searchLower &&
        (params.actorScope.type === 'tenant' || Boolean(effectiveBranchFilter)),
    });

    if (!params.includeBalances || paged.items.length === 0) {
      return paged;
    }

    const db = this.firebase.firestore;
    const uniqueBranchIds = Array.from(
      new Set(paged.items.map((item) => item.branchId).filter(Boolean))
    );
    const branchSnaps =
      uniqueBranchIds.length > 0
        ? await db.getAll(
            ...uniqueBranchIds.map((id) =>
              db.doc(`tenants/${params.tenantId}/branches/${id}`)
            )
          )
        : [];
    const branchCurrencyById = new Map<string, string>();
    for (const snap of branchSnaps) {
      if (snap.exists && typeof snap.get('currency') === 'string') {
        branchCurrencyById.set(snap.id, String(snap.get('currency')));
      }
    }

    const accountKeys = paged.items.map((item) => {
      const currency = branchCurrencyById.get(item.branchId) ?? 'USD';
      return {
        customerId: item.customerId,
        currency,
        key: buildCustomerBillingAccountKey(
          item.customerId,
          item.branchId,
          currency
        ),
      };
    });

    const accountSnaps = await db.getAll(
      ...accountKeys.map((entry) =>
        db.doc(
          `tenants/${params.tenantId}/customerBillingAccounts/${entry.key}`
        )
      )
    );

    const receivableByCustomerId = new Map<
      string,
      { minor: number; currency: string }
    >();
    for (let i = 0; i < accountKeys.length; i += 1) {
      const snap = accountSnaps[i];
      const entry = accountKeys[i]!;
      const receivableMinor =
        snap?.exists && typeof snap.get('receivableMinor') === 'number'
          ? Number(snap.get('receivableMinor'))
          : 0;
      receivableByCustomerId.set(entry.customerId, {
        minor: Math.max(0, receivableMinor),
        currency: entry.currency,
      });
    }

    return {
      items: paged.items.map((item) => {
        const rec = receivableByCustomerId.get(item.customerId);
        return {
          ...item,
          openReceivableMinor: rec?.minor ?? 0,
          openReceivableCurrency: rec?.currency ?? null,
        };
      }),
      nextCursor: paged.nextCursor,
    };
  }

  async getCustomersSummary(params: {
    tenantId: string;
    actorScope: TenantScope;
    branchId?: string;
  }): Promise<{
    activeCount: number;
    archivedCount: number;
    linkedCount: number;
    totalCount: number;
  }> {
    if (
      params.branchId &&
      !scopeCovers(params.actorScope, {
        type: 'branches',
        branchIds: [params.branchId],
      })
    ) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Requested branch is outside caller scope',
      });
    }

    const baseCollection = this.firebase.firestore.collection(
      `tenants/${params.tenantId}/customers`
    );
    const scopedQueries = buildBranchScopedQueries({
      baseQuery: baseCollection,
      actorScope: params.actorScope,
      branchId: params.branchId,
    });
    if (scopedQueries.length === 0) {
      return {
        activeCount: 0,
        archivedCount: 0,
        linkedCount: 0,
        totalCount: 0,
      };
    }

    const [totalCount, archivedCount, linkedCount] = await Promise.all([
      countAcrossQueries(scopedQueries),
      countAcrossQueries(
        scopedQueries.map((q) => q.where('status', '==', 'archived'))
      ),
      countAcrossQueries(
        scopedQueries.map((q) => q.where('linkedUid', '>', ''))
      ),
    ]);

    return {
      activeCount: Math.max(0, totalCount - archivedCount),
      archivedCount,
      linkedCount,
      totalCount,
    };
  }

  async getCustomerForStaff(params: {
    tenantId: string;
    customerId: string;
    actorScope: TenantScope;
  }): Promise<CustomerRecord> {
    const snap = await this.firebase.firestore
      .doc(`tenants/${params.tenantId}/customers/${params.customerId}`)
      .get();
    if (!snap.exists) {
      if (params.actorScope.type !== 'tenant') {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Customer is outside caller scope',
        });
      }
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Customer not found',
      });
    }

    const customer = mapCustomer(
      params.tenantId,
      snap.id,
      snap.data() as Record<string, unknown>
    );
    if (
      !scopeCovers(params.actorScope, {
        type: 'branches',
        branchIds: [customer.branchId],
      })
    ) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Customer is outside caller scope',
      });
    }

    return customer;
  }

  async getCustomerById(params: {
    tenantId: string;
    customerId: string;
  }): Promise<CustomerRecord> {
    const snap = await this.firebase.firestore
      .doc(`tenants/${params.tenantId}/customers/${params.customerId}`)
      .get();
    if (!snap.exists) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Customer not found',
      });
    }
    return mapCustomer(
      params.tenantId,
      snap.id,
      snap.data() as Record<string, unknown>
    );
  }

  async createCustomer(params: {
    tenantId: string;
    actorUid: string;
    requestId: string;
    idempotencyKey: string;
    input: {
      branchId: string;
      fullName: string;
      phone: string;
      email?: string | null;
      dateJoined?: string;
      communicationPreferences?: {
        whatsappOptIn?: boolean;
        emailOptIn?: boolean;
      };
    };
  }): Promise<{ customer: CustomerRecord; replayed: boolean }> {
    const phoneResult = normalizeE164Phone(params.input.phone);
    if (!phoneResult.valid) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: phoneResult.message,
      });
    }
    const normalizedEmail =
      params.input.email !== undefined && params.input.email !== null
        ? params.input.email.trim().toLowerCase()
        : null;

    const db = this.firebase.firestore;
    const scopeHash = computeIdempotencyScopeHash({
      actorUid: params.actorUid,
      routeKey: 'POST /v1/tenants/:tenantId/customers',
      scopeId: params.tenantId,
      idempotencyKey: params.idempotencyKey,
    });
    const requestHash = computeCanonicalRequestHash({
      branchId: params.input.branchId,
      fullName: params.input.fullName,
      phone: phoneResult.e164,
      email: normalizedEmail,
      dateJoined: params.input.dateJoined ?? null,
    });
    const idemRef = db.doc(`idempotencyKeys/${scopeHash}`);
    const branchRef = db.doc(
      `tenants/${params.tenantId}/branches/${params.input.branchId}`
    );

    return db.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'tenant:customers:write'
      );

      if (
        !scopeCovers(actor.membership.scope, {
          type: 'branches',
          branchIds: [params.input.branchId],
        })
      ) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Target branch is outside caller scope',
        });
      }

      const now = Timestamp.now();
      const [idemSnap, branchSnap] = await Promise.all([
        tx.get(idemRef),
        tx.get(branchRef),
      ]);

      if (isActiveIdempotencyRecord(idemSnap, now.toMillis())) {
        const idemData = idemSnap.data() as Record<string, unknown>;
        if (idemData.requestHash !== requestHash) {
          throw new ConflictException({
            code: 'IDEMPOTENCY_CONFLICT',
            message:
              'Idempotency-Key was already used with a different request payload',
          });
        }
        const stored = idemData.responseBody as { customer: CustomerRecord };
        return { customer: stored.customer, replayed: true };
      }

      if (!branchSnap.exists) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Target branch does not exist',
        });
      }
      if (branchSnap.get('status') !== 'active') {
        throw new ConflictException({
          code: 'CONFLICT',
          message: 'Cannot create a customer in an archived branch',
        });
      }

      const branchTimeZone =
        typeof branchSnap.get('timezone') === 'string' &&
        String(branchSnap.get('timezone')).trim()
          ? String(branchSnap.get('timezone'))
          : 'UTC';
      const dateJoined =
        params.input.dateJoined ??
        todayInTimeZone(branchTimeZone, now.toDate());

      const customerId = randomUUID();
      const customerRef = db.doc(
        `tenants/${params.tenantId}/customers/${customerId}`
      );
      const auditId = randomUUID();
      const auditRef = db.doc(
        `tenants/${params.tenantId}/auditLogs/${auditId}`
      );

      const initialWhatsappOptIn =
        params.input.communicationPreferences?.whatsappOptIn ?? true;
      const initialEmailOptIn =
        params.input.communicationPreferences?.emailOptIn ?? true;
      const customerDoc = {
        customerId,
        tenantId: params.tenantId,
        branchId: params.input.branchId,
        fullName: params.input.fullName,
        phone: phoneResult.e164,
        email: normalizedEmail,
        ...buildCustomerSearchIndexFields({
          fullName: params.input.fullName,
          phone: phoneResult.e164,
          email: normalizedEmail,
        }),
        photoAssetPath: null,
        photoCrop: null,
        dateJoined,
        status: 'active' as const,
        communicationPreferences: {
          whatsappOptIn: initialWhatsappOptIn,
          whatsappOptOutAt: initialWhatsappOptIn ? null : now,
          emailOptIn: initialEmailOptIn,
          updatedAt: now,
        },
        archivedAt: null,
        archivedByUid: null,
        linkedUid: null,
        linkedAt: null,
        createdByUid: params.actorUid,
        updatedByUid: params.actorUid,
        createdAt: now,
        updatedAt: now,
      };
      const customerRecord = mapCustomer(
        params.tenantId,
        customerId,
        customerDoc
      );

      tx.set(customerRef, customerDoc);
      tx.set(idemRef, {
        scopeHash,
        requestHash,
        statusCode: 201,
        responseBody: { customer: customerRecord },
        createdAt: now,
        expiresAt: Timestamp.fromMillis(now.toMillis() + IDEMPOTENCY_TTL_MS),
      });
      tx.set(auditRef, {
        eventId: auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action: 'customer.created',
        targetType: 'customer',
        targetId: customerId,
        requestId: params.requestId,
        metadata: {
          branchId: params.input.branchId,
          hasEmail: normalizedEmail !== null,
        },
        createdAt: now,
      });

      return { customer: customerRecord, replayed: false };
    });
  }

  async updateCustomer(params: {
    tenantId: string;
    customerId: string;
    actorUid: string;
    requestId: string;
    patch: {
      branchId?: string;
      fullName?: string;
      phone?: string;
      email?: string | null;
      dateJoined?: string;
      photoCrop?: PhotoCrop | null;
      communicationPreferences?: {
        whatsappOptIn?: boolean;
        emailOptIn?: boolean;
      };
    };
  }): Promise<CustomerRecord> {
    let normalizedPhone: string | undefined;
    if (params.patch.phone !== undefined) {
      const phoneResult = normalizeE164Phone(params.patch.phone);
      if (!phoneResult.valid) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: phoneResult.message,
        });
      }
      normalizedPhone = phoneResult.e164;
    }

    const db = this.firebase.firestore;
    const customerRef = db.doc(
      `tenants/${params.tenantId}/customers/${params.customerId}`
    );
    const changedFields = Object.entries(params.patch)
      .filter(([, value]) => value !== undefined)
      .map(([key]) => key)
      .sort();

    return db.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'tenant:customers:write'
      );

      const shouldCheckPendingInvites =
        params.patch.email !== undefined || normalizedPhone !== undefined;
      const [customerSnap, pendingInvitesSnap] = await Promise.all([
        tx.get(customerRef),
        shouldCheckPendingInvites
          ? tx.get(
              db
                .collection(
                  `tenants/${params.tenantId}/customerLinkInvitations`
                )
                .where('customerId', '==', params.customerId)
                .where('status', '==', 'pending')
            )
          : Promise.resolve(null),
      ]);
      if (!customerSnap.exists) {
        if (actor.membership.scope.type !== 'tenant') {
          throw new ForbiddenException({
            code: 'FORBIDDEN',
            message: 'Customer is outside caller scope',
          });
        }
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Customer not found',
        });
      }

      const existing = mapCustomer(
        params.tenantId,
        params.customerId,
        customerSnap.data() as Record<string, unknown>
      );

      const authority = evaluateCustomerMutationAuthority({
        actorScope: actor.membership.scope,
        branchId: existing.branchId,
        targetBranchId: params.patch.branchId,
        customerStatus: existing.status,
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

      if (
        params.patch.branchId &&
        params.patch.branchId !== existing.branchId
      ) {
        const targetBranchSnap = await tx.get(
          db.doc(`tenants/${params.tenantId}/branches/${params.patch.branchId}`)
        );
        if (!targetBranchSnap.exists) {
          throw new BadRequestException({
            code: 'VALIDATION_ERROR',
            message: 'Target branch does not exist',
          });
        }
        if (targetBranchSnap.get('status') !== 'active') {
          throw new ConflictException({
            code: 'CONFLICT',
            message: 'Cannot transfer a customer to an archived branch',
          });
        }
      }

      const now = Timestamp.now();
      const updates: Record<string, unknown> = {
        updatedByUid: params.actorUid,
        updatedAt: now,
      };
      if (params.patch.branchId !== undefined) {
        updates.branchId = params.patch.branchId;
      }
      if (params.patch.fullName !== undefined) {
        updates.fullName = params.patch.fullName;
      }
      const phoneChanged =
        normalizedPhone !== undefined && normalizedPhone !== existing.phone;
      if (normalizedPhone !== undefined) {
        updates.phone = normalizedPhone;
      }
      const nextEmail =
        params.patch.email !== undefined
          ? params.patch.email !== null
            ? params.patch.email.trim().toLowerCase()
            : null
          : existing.email;
      const emailChanged =
        params.patch.email !== undefined && nextEmail !== existing.email;
      if (params.patch.email !== undefined) {
        updates.email = nextEmail;
      }
      const fullNameChanged =
        params.patch.fullName !== undefined &&
        params.patch.fullName !== existing.fullName;
      if (fullNameChanged || phoneChanged || emailChanged) {
        Object.assign(
          updates,
          buildCustomerSearchIndexFields({
            fullName: params.patch.fullName ?? existing.fullName,
            phone: normalizedPhone ?? existing.phone,
            email: nextEmail,
          })
        );
      }
      if (params.patch.dateJoined !== undefined) {
        updates.dateJoined = params.patch.dateJoined;
      }
      if (params.patch.photoCrop !== undefined) {
        updates.photoCrop = params.patch.photoCrop;
      }
      if (params.patch.communicationPreferences !== undefined) {
        const nextWhatsappOptIn =
          params.patch.communicationPreferences.whatsappOptIn ??
          existing.communicationPreferences.whatsappOptIn;
        const nextEmailOptIn =
          params.patch.communicationPreferences.emailOptIn ??
          existing.communicationPreferences.emailOptIn;
        updates.communicationPreferences = {
          whatsappOptIn: nextWhatsappOptIn,
          whatsappOptOutAt: nextWhatsappOptIn
            ? null
            : existing.communicationPreferences.whatsappOptOutAt
              ? existing.communicationPreferences.whatsappOptOutAt
              : now,
          emailOptIn: nextEmailOptIn,
          updatedAt: now,
        };
      }

      let revokedInvitations = 0;
      if ((emailChanged || phoneChanged) && pendingInvitesSnap) {
        revokedInvitations = revokePendingLinkInvitationsInTx(
          db,
          tx,
          pendingInvitesSnap,
          now
        );
      }

      const auditId = randomUUID();
      const auditRef = db.doc(
        `tenants/${params.tenantId}/auditLogs/${auditId}`
      );
      const auditMetadata: Record<string, string | number | boolean | null> = {
        changedFields: changedFields.join(','),
        branchId: params.patch.branchId ?? existing.branchId,
      };
      if (revokedInvitations > 0) {
        auditMetadata.revokedPendingLinkInvitations = revokedInvitations;
      }
      if (
        params.patch.branchId !== undefined &&
        params.patch.branchId !== existing.branchId
      ) {
        auditMetadata.previousBranchId = existing.branchId;
        auditMetadata.nextBranchId = params.patch.branchId;
      }

      tx.update(customerRef, updates);
      tx.set(auditRef, {
        eventId: auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action: 'customer.updated',
        targetType: 'customer',
        targetId: params.customerId,
        requestId: params.requestId,
        metadata: auditMetadata,
        createdAt: now,
      });

      return mapCustomer(params.tenantId, params.customerId, {
        ...(customerSnap.data() as Record<string, unknown>),
        ...updates,
      });
    });
  }

  async transitionCustomerStatus(params: {
    tenantId: string;
    customerId: string;
    targetStatus: CustomerStatus;
    actorUid: string;
    requestId: string;
  }): Promise<CustomerRecord> {
    const db = this.firebase.firestore;
    const customerRef = db.doc(
      `tenants/${params.tenantId}/customers/${params.customerId}`
    );

    return db.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'tenant:customers:write'
      );

      const [customerSnap, pendingInvitesSnap] = await Promise.all([
        tx.get(customerRef),
        params.targetStatus === 'archived'
          ? tx.get(
              db
                .collection(
                  `tenants/${params.tenantId}/customerLinkInvitations`
                )
                .where('customerId', '==', params.customerId)
                .where('status', '==', 'pending')
            )
          : Promise.resolve(null),
      ]);
      if (!customerSnap.exists) {
        if (actor.membership.scope.type !== 'tenant') {
          throw new ForbiddenException({
            code: 'FORBIDDEN',
            message: 'Customer is outside caller scope',
          });
        }
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Customer not found',
        });
      }

      const existing = mapCustomer(
        params.tenantId,
        params.customerId,
        customerSnap.data() as Record<string, unknown>
      );
      const authority = evaluateCustomerMutationAuthority({
        actorScope: actor.membership.scope,
        branchId: existing.branchId,
        customerStatus: existing.status,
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
          message: `Customer is already ${params.targetStatus}`,
        });
      }

      const discoveryRef = existing.linkedUid
        ? db.doc(
            `users/${existing.linkedUid}/tenantMemberships/${params.tenantId}`
          )
        : null;
      const discoverySnap = discoveryRef ? await tx.get(discoveryRef) : null;

      const now = Timestamp.now();
      const updates: Record<string, unknown> =
        params.targetStatus === 'archived'
          ? {
              status: 'archived',
              archivedAt: now,
              archivedByUid: params.actorUid,
              updatedByUid: params.actorUid,
              updatedAt: now,
            }
          : {
              status: 'active',
              archivedAt: null,
              archivedByUid: null,
              updatedByUid: params.actorUid,
              updatedAt: now,
            };

      const auditId = randomUUID();
      const auditRef = db.doc(
        `tenants/${params.tenantId}/auditLogs/${auditId}`
      );

      tx.update(customerRef, updates);

      if (params.targetStatus === 'archived' && pendingInvitesSnap) {
        revokePendingLinkInvitationsInTx(db, tx, pendingInvitesSnap, now);
      }

      if (discoveryRef && existing.linkedUid) {
        const existingStaff = discoverySnap?.exists
          ? (discoverySnap.get('staff') ?? null)
          : null;
        tx.set(discoveryRef, {
          tenantId: params.tenantId,
          staff: existingStaff,
          customer: {
            customerId: params.customerId,
            status: params.targetStatus === 'archived' ? 'unlinked' : 'active',
          },
          updatedAt: now,
        });
      }

      tx.set(auditRef, {
        eventId: auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action:
          params.targetStatus === 'archived'
            ? 'customer.archived'
            : 'customer.restored',
        targetType: 'customer',
        targetId: params.customerId,
        requestId: params.requestId,
        metadata: {
          branchId: existing.branchId,
          fromStatus: existing.status,
          toStatus: params.targetStatus,
        },
        createdAt: now,
      });

      return mapCustomer(params.tenantId, params.customerId, {
        ...(customerSnap.data() as Record<string, unknown>),
        ...updates,
      });
    });
  }

  async uploadCustomerPhoto(params: {
    tenantId: string;
    customerId: string;
    actorUid: string;
    requestId: string;
    rawContentType: string | undefined;
    rawBody: unknown;
  }): Promise<CustomerRecord> {
    const validated = validatePrivateImageUpload({
      rawContentType: params.rawContentType,
      buffer: params.rawBody,
    });

    const db = this.firebase.firestore;
    const customerRef = db.doc(
      `tenants/${params.tenantId}/customers/${params.customerId}`
    );

    const preCheck = await db.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'tenant:customers:write'
      );
      const snap = await tx.get(customerRef);
      if (!snap.exists) {
        if (actor.membership.scope.type !== 'tenant') {
          throw new ForbiddenException({
            code: 'FORBIDDEN',
            message: 'Customer is outside caller scope',
          });
        }
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Customer not found',
        });
      }
      const existing = mapCustomer(
        params.tenantId,
        params.customerId,
        snap.data() as Record<string, unknown>
      );
      const authority = evaluateCustomerMutationAuthority({
        actorScope: actor.membership.scope,
        branchId: existing.branchId,
        customerStatus: existing.status,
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
      return existing;
    });

    const assetId = randomUUID();
    const objectPath = `tenants/${params.tenantId}/customers/${params.customerId}/photos/${assetId}.${validated.extension}`;
    await this.privateStorage.putPrivateObject({
      tenantId: params.tenantId,
      objectPath,
      buffer: validated.buffer,
      contentType: validated.contentType,
    });

    let previousAssetPath: string | null = preCheck.photoAssetPath;
    try {
      const updated = await db.runTransaction(async (tx) => {
        const actor = await revalidateTenantActorInTransaction(
          db,
          tx,
          params.tenantId,
          params.actorUid,
          'tenant:customers:write'
        );
        const snap = await tx.get(customerRef);
        if (!snap.exists) {
          throw new NotFoundException({
            code: 'NOT_FOUND',
            message: 'Customer not found',
          });
        }
        const existing = mapCustomer(
          params.tenantId,
          params.customerId,
          snap.data() as Record<string, unknown>
        );
        const authority = evaluateCustomerMutationAuthority({
          actorScope: actor.membership.scope,
          branchId: existing.branchId,
          customerStatus: existing.status,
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
        previousAssetPath = existing.photoAssetPath;

        const now = Timestamp.now();
        const updates = {
          photoAssetPath: objectPath,
          photoCrop: { ...DEFAULT_PHOTO_CROP },
          updatedByUid: params.actorUid,
          updatedAt: now,
        };
        const auditId = randomUUID();
        tx.update(customerRef, updates);
        tx.set(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
          eventId: auditId,
          tenantId: params.tenantId,
          actorUid: params.actorUid,
          action: 'customer.photo_updated',
          targetType: 'customer',
          targetId: params.customerId,
          requestId: params.requestId,
          metadata: {
            branchId: existing.branchId,
            contentType: validated.contentType,
            byteLength: validated.buffer.byteLength,
          },
          createdAt: now,
        });

        return mapCustomer(params.tenantId, params.customerId, {
          ...(snap.data() as Record<string, unknown>),
          ...updates,
        });
      });

      if (previousAssetPath && previousAssetPath !== objectPath) {
        await this.privateStorage.deletePrivateObjectBestEffort({
          tenantId: params.tenantId,
          objectPath: previousAssetPath,
        });
      }

      return updated;
    } catch (error) {
      await this.privateStorage.deletePrivateObjectBestEffort({
        tenantId: params.tenantId,
        objectPath,
      });
      throw error;
    }
  }

  async downloadCustomerPhotoForStaff(params: {
    tenantId: string;
    customerId: string;
    actorScope: TenantScope;
  }): Promise<{ buffer: Buffer; contentType: string }> {
    const customer = await this.getCustomerForStaff(params);
    if (!customer.photoAssetPath) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Customer does not have a profile photo',
      });
    }
    return this.privateStorage.getPrivateObject({
      tenantId: params.tenantId,
      objectPath: customer.photoAssetPath,
    });
  }

  async downloadCustomerPhotoForSelf(params: {
    tenantId: string;
    customerId: string;
  }): Promise<{ buffer: Buffer; contentType: string }> {
    const customer = await this.getCustomerById(params);
    if (!customer.photoAssetPath) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Customer does not have a profile photo',
      });
    }
    return this.privateStorage.getPrivateObject({
      tenantId: params.tenantId,
      objectPath: customer.photoAssetPath,
    });
  }

  async createCustomerLinkInvitation(params: {
    tenantId: string;
    customerId: string;
    recipientEmail: string;
    expiresInHours?: number;
    actorUid: string;
    requestId: string;
    idempotencyKey: string;
  }): Promise<{
    replayed: boolean;
    invitation: CustomerLinkInvitationSummary;
    notification?: InvitationNotification;
  }> {
    const normalizedEmail = params.recipientEmail.trim().toLowerCase();
    const db = this.firebase.firestore;
    const scopeHash = computeIdempotencyScopeHash({
      actorUid: params.actorUid,
      routeKey:
        'POST /v1/tenants/:tenantId/customers/:customerId/link-invitation',
      scopeId: `${params.tenantId}:${params.customerId}`,
      idempotencyKey: params.idempotencyKey,
    });
    const requestHash = computeCanonicalRequestHash({
      customerId: params.customerId,
      recipientEmail: normalizedEmail,
    });
    const idemRef = db.doc(`idempotencyKeys/${scopeHash}`);
    const customerRef = db.doc(
      `tenants/${params.tenantId}/customers/${params.customerId}`
    );

    return db.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'tenant:customers:write'
      );

      const now = Timestamp.now();
      const [idemSnap, customerSnap, existingInvitesSnap] = await Promise.all([
        tx.get(idemRef),
        tx.get(customerRef),
        tx.get(
          db
            .collection(`tenants/${params.tenantId}/customerLinkInvitations`)
            .where('customerId', '==', params.customerId)
            .where('status', '==', 'pending')
        ),
      ]);

      if (isActiveIdempotencyRecord(idemSnap, now.toMillis())) {
        const idemData = idemSnap.data() as Record<string, unknown>;
        if (idemData.requestHash !== requestHash) {
          throw new ConflictException({
            code: 'IDEMPOTENCY_CONFLICT',
            message:
              'Idempotency-Key was already used with a different request payload',
          });
        }
        const stored = idemData.responseBody as {
          invitation: CustomerLinkInvitationSummary;
        };
        return { replayed: true, invitation: stored.invitation };
      }

      if (!customerSnap.exists) {
        if (actor.membership.scope.type !== 'tenant') {
          throw new ForbiddenException({
            code: 'FORBIDDEN',
            message: 'Customer is outside caller scope',
          });
        }
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Customer not found',
        });
      }

      const customer = mapCustomer(
        params.tenantId,
        params.customerId,
        customerSnap.data() as Record<string, unknown>
      );
      const authority = evaluateCustomerMutationAuthority({
        actorScope: actor.membership.scope,
        branchId: customer.branchId,
        customerStatus: customer.status,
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

      if (customer.linkedUid) {
        throw new ConflictException({
          code: 'CONFLICT',
          message:
            'Customer is already linked to a user identity; unlink before issuing a new link invitation',
        });
      }

      revokePendingLinkInvitationsInTx(db, tx, existingInvitesSnap, now);

      const ttlHours = params.expiresInHours ?? DEFAULT_INVITE_TTL_HOURS;
      const expiresAt = Timestamp.fromMillis(
        now.toMillis() + ttlHours * 60 * 60 * 1000
      );
      const invitationId = randomUUID();
      const rawToken = randomBytes(32).toString('base64url');
      const tokenHash = hashInvitationToken(rawToken);
      const auditId = randomUUID();

      const summary: CustomerLinkInvitationSummary = {
        invitationId,
        tenantId: params.tenantId,
        customerId: params.customerId,
        recipientEmail: normalizedEmail,
        status: 'pending',
        expiresAt: expiresAt.toDate().toISOString(),
        createdAt: now.toDate().toISOString(),
      };

      tx.set(
        db.doc(
          `tenants/${params.tenantId}/customerLinkInvitations/${invitationId}`
        ),
        {
          invitationId,
          tenantId: params.tenantId,
          customerId: params.customerId,
          recipientEmail: normalizedEmail,
          tokenHash,
          status: 'pending',
          invitedByUid: params.actorUid,
          expiresAt,
          acceptedByUid: null,
          acceptedAt: null,
          createdAt: now,
          updatedAt: now,
        }
      );
      tx.set(db.doc(`customerLinkTokenIndex/${tokenHash}`), {
        tokenHash,
        tenantId: params.tenantId,
        customerId: params.customerId,
        invitationId,
        status: 'pending',
        expiresAt,
        updatedAt: now,
      });
      tx.set(idemRef, {
        scopeHash,
        requestHash,
        statusCode: 201,
        responseBody: { invitation: summary },
        createdAt: now,
        expiresAt: Timestamp.fromMillis(now.toMillis() + IDEMPOTENCY_TTL_MS),
      });
      tx.set(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
        eventId: auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action: 'customer.link_invitation_created',
        targetType: 'customer',
        targetId: params.customerId,
        requestId: params.requestId,
        metadata: {
          branchId: customer.branchId,
          invitationId,
        },
        createdAt: now,
      });

      return {
        replayed: false,
        invitation: summary,
        notification: {
          recipientEmail: normalizedEmail,
          tenantId: params.tenantId,
          tenantName: actor.tenant.name,
          invitationId,
          kind: 'customer_link',
          rawToken,
          expiresAt: summary.expiresAt,
        },
      };
    });
  }

  async acceptCustomerLink(params: {
    rawToken: string;
    identity: VerifiedIdentity;
    requestId: string;
    idempotencyKey: string;
  }): Promise<{
    replayed: boolean;
    body: { tenantId: string; customer: CustomerRecord };
  }> {
    if (!params.identity.email || !params.identity.emailVerified) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message:
          'A verified email address is required to link a customer identity',
      });
    }

    const callerEmail = params.identity.email.trim().toLowerCase();
    const tokenHash = hashInvitationToken(params.rawToken);
    const db = this.firebase.firestore;
    const scopeHash = computeIdempotencyScopeHash({
      actorUid: params.identity.uid,
      routeKey: 'POST /v1/customer-links/accept',
      scopeId: 'global',
      idempotencyKey: params.idempotencyKey,
    });
    const requestHash = computeCanonicalRequestHash({ tokenHash });
    const idemRef = db.doc(`idempotencyKeys/${scopeHash}`);
    const tokenIndexRef = db.doc(`customerLinkTokenIndex/${tokenHash}`);

    return db.runTransaction(async (tx) => {
      const [idemSnap, tokenIndexSnap] = await Promise.all([
        tx.get(idemRef),
        tx.get(tokenIndexRef),
      ]);

      const now = Timestamp.now();
      if (isActiveIdempotencyRecord(idemSnap, now.toMillis())) {
        if (idemSnap.get('requestHash') !== requestHash) {
          throw new ConflictException({
            code: 'IDEMPOTENCY_CONFLICT',
            message:
              'Idempotency-Key was already used with a different link token',
          });
        }
        return {
          replayed: true,
          body: idemSnap.get('responseBody') as {
            tenantId: string;
            customer: CustomerRecord;
          },
        };
      }

      const invalidLinkError = new ForbiddenException({
        code: 'INVITATION_INVALID',
        message:
          'Customer link invitation is invalid, expired, revoked, or not for this user',
      });

      if (
        !tokenIndexSnap.exists ||
        tokenIndexSnap.get('status') !== 'pending'
      ) {
        throw invalidLinkError;
      }

      const tenantId = tokenIndexSnap.get('tenantId');
      const customerId = tokenIndexSnap.get('customerId');
      const invitationId = tokenIndexSnap.get('invitationId');
      if (
        typeof tenantId !== 'string' ||
        typeof customerId !== 'string' ||
        typeof invitationId !== 'string'
      ) {
        throw invalidLinkError;
      }

      const inviteRef = db.doc(
        `tenants/${tenantId}/customerLinkInvitations/${invitationId}`
      );
      const tenantRef = db.doc(`tenants/${tenantId}`);
      const subRef = db.doc(`tenants/${tenantId}/subscriptions/current`);
      const customerRef = db.doc(`tenants/${tenantId}/customers/${customerId}`);
      const uidLinkRef = db.doc(
        `tenants/${tenantId}/customerLinksByUid/${params.identity.uid}`
      );
      const discoveryRef = db.doc(
        `users/${params.identity.uid}/tenantMemberships/${tenantId}`
      );
      const userRef = db.doc(`users/${params.identity.uid}`);

      const [
        inviteSnap,
        tenantSnap,
        subSnap,
        customerSnap,
        uidLinkSnap,
        discoverySnap,
        userSnap,
      ] = await Promise.all([
        tx.get(inviteRef),
        tx.get(tenantRef),
        tx.get(subRef),
        tx.get(customerRef),
        tx.get(uidLinkRef),
        tx.get(discoveryRef),
        tx.get(userRef),
      ]);

      if (userSnap.exists && userSnap.get('status') === 'disabled') {
        throw new ForbiddenException({
          code: 'ACCOUNT_DISABLED',
          message: 'User account is disabled',
        });
      }

      if (!inviteSnap.exists || !tenantSnap.exists || !customerSnap.exists) {
        throw invalidLinkError;
      }

      const inviteData = inviteSnap.data() as Record<string, unknown>;
      const expiresAt = inviteData.expiresAt;
      const isExpired =
        !(expiresAt instanceof Timestamp) ||
        expiresAt.toMillis() <= now.toMillis();

      const tenant = mapTenant(
        tenantId,
        tenantSnap.data() as Record<string, unknown>
      );
      const subscription = subSnap.exists
        ? mapSubscription(tenantId, subSnap.data() as Record<string, unknown>)
        : null;
      const subStatus = subscription?.status ?? null;
      const customer = mapCustomer(
        tenantId,
        customerId,
        customerSnap.data() as Record<string, unknown>
      );

      if (
        inviteData.status !== 'pending' ||
        isExpired ||
        inviteData.recipientEmail !== callerEmail ||
        tenant.status !== 'active' ||
        !subStatus ||
        subStatus === 'suspended' ||
        subStatus === 'canceled' ||
        customer.status !== 'active'
      ) {
        throw invalidLinkError;
      }

      if (customer.linkedUid && customer.linkedUid !== params.identity.uid) {
        throw new ConflictException({
          code: 'CONFLICT',
          message: 'Customer record is already linked to another identity',
        });
      }
      if (uidLinkSnap.exists && uidLinkSnap.get('customerId') !== customerId) {
        throw new ConflictException({
          code: 'CONFLICT',
          message:
            'User identity is already linked to another customer record in this tenant',
        });
      }

      const existingStaffDiscovery = discoverySnap.exists
        ? (discoverySnap.get('staff') ?? null)
        : null;

      const customerUpdates = {
        linkedUid: params.identity.uid,
        linkedAt: now,
        updatedByUid: params.identity.uid,
        updatedAt: now,
      };
      const updatedCustomer = mapCustomer(tenantId, customerId, {
        ...(customerSnap.data() as Record<string, unknown>),
        ...customerUpdates,
      });

      const auditId = randomUUID();
      const responseBody = { tenantId, customer: updatedCustomer };

      tx.update(tokenIndexRef, { status: 'accepted', updatedAt: now });
      tx.update(inviteRef, {
        status: 'accepted',
        acceptedByUid: params.identity.uid,
        acceptedAt: now,
        updatedAt: now,
      });
      tx.update(customerRef, customerUpdates);
      tx.set(uidLinkRef, {
        uid: params.identity.uid,
        customerId,
        tenantId,
        linkedAt: now,
        updatedAt: now,
      });
      tx.set(discoveryRef, {
        tenantId,
        staff: existingStaffDiscovery,
        customer: { customerId, status: 'active' as const },
        updatedAt: now,
      });
      tx.set(db.doc(`tenants/${tenantId}/auditLogs/${auditId}`), {
        eventId: auditId,
        tenantId,
        actorUid: params.identity.uid,
        action: 'customer.identity_linked',
        targetType: 'customer',
        targetId: customerId,
        requestId: params.requestId,
        metadata: {
          branchId: customer.branchId,
          invitationId,
        },
        createdAt: now,
      });
      tx.set(idemRef, {
        scopeHash,
        requestHash,
        statusCode: 200,
        responseBody,
        createdAt: now,
        expiresAt: Timestamp.fromMillis(now.toMillis() + IDEMPOTENCY_TTL_MS),
      });

      return { replayed: false, body: responseBody };
    });
  }

  async unlinkCustomerIdentity(params: {
    tenantId: string;
    customerId: string;
    actorUid: string;
    requestId: string;
  }): Promise<CustomerRecord> {
    const db = this.firebase.firestore;
    const customerRef = db.doc(
      `tenants/${params.tenantId}/customers/${params.customerId}`
    );

    return db.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'tenant:customers:write'
      );

      const [customerSnap, pendingInvitesSnap] = await Promise.all([
        tx.get(customerRef),
        tx.get(
          db
            .collection(`tenants/${params.tenantId}/customerLinkInvitations`)
            .where('customerId', '==', params.customerId)
            .where('status', '==', 'pending')
        ),
      ]);
      if (!customerSnap.exists) {
        if (actor.membership.scope.type !== 'tenant') {
          throw new ForbiddenException({
            code: 'FORBIDDEN',
            message: 'Customer is outside caller scope',
          });
        }
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Customer not found',
        });
      }

      const existing = mapCustomer(
        params.tenantId,
        params.customerId,
        customerSnap.data() as Record<string, unknown>
      );
      const authority = evaluateCustomerMutationAuthority({
        actorScope: actor.membership.scope,
        branchId: existing.branchId,
        customerStatus: existing.status,
        allowArchived: true,
      });
      if (!authority.allowed) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: authority.message,
        });
      }

      if (!existing.linkedUid) {
        throw new ConflictException({
          code: 'CONFLICT',
          message: 'Customer is not linked to a user identity',
        });
      }

      const linkedUid = existing.linkedUid;
      const uidLinkRef = db.doc(
        `tenants/${params.tenantId}/customerLinksByUid/${linkedUid}`
      );
      const discoveryRef = db.doc(
        `users/${linkedUid}/tenantMemberships/${params.tenantId}`
      );
      const discoverySnap = await tx.get(discoveryRef);

      const now = Timestamp.now();
      const updates = {
        linkedUid: null,
        linkedAt: null,
        updatedByUid: params.actorUid,
        updatedAt: now,
      };
      const auditId = randomUUID();

      tx.update(customerRef, updates);
      tx.delete(uidLinkRef);
      revokePendingLinkInvitationsInTx(db, tx, pendingInvitesSnap, now);

      const existingStaffDiscovery = discoverySnap.exists
        ? (discoverySnap.get('staff') ?? null)
        : null;
      tx.set(discoveryRef, {
        tenantId: params.tenantId,
        staff: existingStaffDiscovery,
        customer: {
          customerId: params.customerId,
          status: 'unlinked' as const,
        },
        updatedAt: now,
      });

      tx.set(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
        eventId: auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action: 'customer.identity_unlinked',
        targetType: 'customer',
        targetId: params.customerId,
        requestId: params.requestId,
        metadata: {
          branchId: existing.branchId,
        },
        createdAt: now,
      });

      return mapCustomer(params.tenantId, params.customerId, {
        ...(customerSnap.data() as Record<string, unknown>),
        ...updates,
      });
    });
  }
}
