import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  AggregateField,
  type Firestore,
  Timestamp,
} from 'firebase-admin/firestore';
import {
  getOwnerEffectivePermissions,
  getPermissionProductKey,
  isRegisteredTenantPermission,
  normalizeScope,
} from '../../foundation/access-control/access-policy';
import {
  PLATFORM_PERMISSIONS,
  type PlatformAdminRecord,
  type PlatformPermission,
  type UserProfileRecord,
} from '../../foundation/identity/identity.types';
import {
  type AuditLogRecord,
  type OwnerInvitationSummary,
  PERMISSION_CATALOG_VERSION,
  type SubscriptionStatus,
  type TenantMembershipRecord,
  type TenantPermission,
  type TenantRecord,
  type TenantRoleRecord,
  type TenantScope,
  type TenantSettingsRecord,
  type TenantStatus,
  type TenantSubscriptionRecord,
} from '../../foundation/tenants/tenant.types';
import { evaluateTenantAccess } from '../../foundation/tenants/tenant-policy';

export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_INVITE_TTL_HOURS = 72;
export const OWNERSHIP_TRANSFER_TTL_HOURS = 24;

const PLATFORM_PERMISSION_SET = new Set<string>(PLATFORM_PERMISSIONS);

export function toIsoString(value: unknown): string {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (typeof value === 'string') {
    return value;
  }
  return new Date(0).toISOString();
}

export function isActiveIdempotencyRecord(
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

export function mapUserProfile(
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

export function mapPlatformAdmin(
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

export function mapScope(raw: unknown): TenantScope {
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

export function mapTenant(
  id: string,
  data: Record<string, unknown>
): TenantRecord {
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

export function resolveTenantLocalizationDefaults(
  tenantId: string,
  settingsData: Record<string, unknown> | undefined
): { timezone: string; currency: string; locale: string } {
  if (!settingsData) {
    return { timezone: 'UTC', currency: 'USD', locale: 'en-US' };
  }
  const mapped = mapSettings(tenantId, settingsData);
  return {
    timezone: mapped.timezone || 'UTC',
    currency: mapped.currency || 'USD',
    locale: mapped.locale || 'en-US',
  };
}

export function mapSettings(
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
    defaultCountryCallingCode:
      typeof data.defaultCountryCallingCode === 'string' &&
      data.defaultCountryCallingCode.trim()
        ? data.defaultCountryCallingCode.trim()
        : null,
    updatedByUid:
      typeof data.updatedByUid === 'string' ? data.updatedByUid : 'unknown',
    updatedAt: toIsoString(data.updatedAt),
  };
}

export async function loadUserIdentityMap(
  db: Firestore,
  uids: Iterable<string>
): Promise<Map<string, { displayName: string | null; email: string | null }>> {
  const uniqueUids = Array.from(
    new Set(
      Array.from(uids).filter(
        (uid) =>
          typeof uid === 'string' &&
          uid.trim().length > 0 &&
          uid !== 'system' &&
          uid !== 'unknown' &&
          uid !== 'migration'
      )
    )
  );
  const result = new Map<
    string,
    { displayName: string | null; email: string | null }
  >();
  if (uniqueUids.length === 0) {
    return result;
  }
  const chunkSize = 200;
  for (let i = 0; i < uniqueUids.length; i += chunkSize) {
    const slice = uniqueUids.slice(i, i + chunkSize);
    const refs = slice.map((uid) => db.doc(`users/${uid}`));
    const snaps = await db.getAll(...refs);
    for (let idx = 0; idx < slice.length; idx += 1) {
      const uid = slice[idx]!;
      const snap = snaps[idx];
      if (!snap?.exists) {
        continue;
      }
      const displayName =
        typeof snap.get('displayName') === 'string' &&
        String(snap.get('displayName')).trim()
          ? String(snap.get('displayName')).trim()
          : null;
      const email =
        typeof snap.get('email') === 'string' &&
        String(snap.get('email')).trim()
          ? String(snap.get('email')).trim()
          : null;
      result.set(uid, { displayName, email });
    }
  }
  return result;
}

export async function loadCustomerAndBranchIdentityMap(
  db: Firestore,
  tenantId: string,
  customerIds: Iterable<string | null | undefined>,
  branchIds: Iterable<string | null | undefined>
): Promise<{
  customers: Map<string, { fullName: string | null; phone: string | null }>;
  branches: Map<string, { name: string | null; currency: string | null }>;
}> {
  const uniqueCustomers = Array.from(
    new Set(
      Array.from(customerIds).filter(
        (id): id is string => typeof id === 'string' && id.trim().length > 0
      )
    )
  );
  const uniqueBranches = Array.from(
    new Set(
      Array.from(branchIds).filter(
        (id): id is string => typeof id === 'string' && id.trim().length > 0
      )
    )
  );

  const customers = new Map<
    string,
    { fullName: string | null; phone: string | null }
  >();
  const branches = new Map<
    string,
    { name: string | null; currency: string | null }
  >();

  const [customerSnaps, branchSnaps] = await Promise.all([
    uniqueCustomers.length > 0
      ? db.getAll(
          ...uniqueCustomers.map((id) =>
            db.doc(`tenants/${tenantId}/customers/${id}`)
          )
        )
      : Promise.resolve([]),
    uniqueBranches.length > 0
      ? db.getAll(
          ...uniqueBranches.map((id) =>
            db.doc(`tenants/${tenantId}/branches/${id}`)
          )
        )
      : Promise.resolve([]),
  ]);

  for (const snap of customerSnaps) {
    if (snap.exists) {
      customers.set(snap.id, {
        fullName:
          typeof snap.get('fullName') === 'string' &&
          String(snap.get('fullName')).trim()
            ? String(snap.get('fullName')).trim()
            : null,
        phone:
          typeof snap.get('phone') === 'string' &&
          String(snap.get('phone')).trim()
            ? String(snap.get('phone')).trim()
            : null,
      });
    }
  }

  for (const snap of branchSnaps) {
    if (snap.exists) {
      branches.set(snap.id, {
        name:
          typeof snap.get('name') === 'string' &&
          String(snap.get('name')).trim()
            ? String(snap.get('name')).trim()
            : null,
        currency:
          typeof snap.get('currency') === 'string' &&
          String(snap.get('currency')).trim()
            ? String(snap.get('currency')).trim()
            : null,
      });
    }
  }

  return { customers, branches };
}

export function mapProductEntitlementVersions(
  data: Record<string, unknown> | undefined
): Record<string, number> {
  const raw = data?.productEntitlementVersions;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const result: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (
      typeof key === 'string' &&
      typeof value === 'number' &&
      Number.isInteger(value) &&
      value >= 0
    ) {
      result[key] = value;
    }
  }
  return result;
}

export function mapSubscription(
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
  const enabledProducts = Array.isArray(data.enabledProducts)
    ? [
        ...new Set(
          data.enabledProducts
            .filter((entry): entry is string => typeof entry === 'string')
            .map((entry) => entry.trim().toLowerCase())
            .filter(Boolean)
        ),
      ].sort()
    : [];
  return {
    subscriptionId: 'current',
    tenantId,
    planCode: typeof data.planCode === 'string' ? data.planCode : 'starter',
    status,
    enabledProducts,
    effectiveFrom: toIsoString(data.effectiveFrom),
    effectiveUntil: data.effectiveUntil
      ? toIsoString(data.effectiveUntil)
      : null,
    updatedByUid:
      typeof data.updatedByUid === 'string' ? data.updatedByUid : 'unknown',
    updatedAt: toIsoString(data.updatedAt),
  };
}

export function mapRole(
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

export function mapMembership(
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

export function mapInvitationSummary(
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

export function mapAuditLog(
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

export type VerifiedTxTenantActor = {
  tenant: TenantRecord;
  subscription: TenantSubscriptionRecord | null;
  productEntitlementVersions: Record<string, number>;
  membership: TenantMembershipRecord;
  role: TenantRoleRecord;
};

export async function revalidatePlatformActorInTransaction(
  firestore: Firestore,
  tx: FirebaseFirestore.Transaction,
  actorUid: string,
  requiredPermission: PlatformPermission
): Promise<void> {
  const [actorUserSnap, actorAdminSnap] = await Promise.all([
    tx.get(firestore.doc(`users/${actorUid}`)),
    tx.get(firestore.doc(`platformAdmins/${actorUid}`)),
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

export async function revalidateTenantActorInTransaction(
  firestore: Firestore,
  tx: FirebaseFirestore.Transaction,
  tenantId: string,
  actorUid: string,
  requiredPermission: TenantPermission
): Promise<VerifiedTxTenantActor> {
  const [tenantSnap, subSnap, membershipSnap, userSnap] = await Promise.all([
    tx.get(firestore.doc(`tenants/${tenantId}`)),
    tx.get(firestore.doc(`tenants/${tenantId}/subscriptions/current`)),
    tx.get(firestore.doc(`tenants/${tenantId}/memberships/${actorUid}`)),
    tx.get(firestore.doc(`users/${actorUid}`)),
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
        firestore.doc(`tenants/${tenantId}/roles/${membership.roleId}`)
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
    permissionLookup: {
      isRegistered: isRegisteredTenantPermission,
      getProductKey: getPermissionProductKey,
      getOwnerEffectivePermissions,
    },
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
    productEntitlementVersions: mapProductEntitlementVersions(
      subSnap.exists ? (subSnap.data() as Record<string, unknown>) : undefined
    ),
    membership: membership!,
    role: role!,
  };
}

export async function paginateFirestoreQuery<T>(params: {
  firestore: Firestore;
  query: FirebaseFirestore.Query;
  collectionPath: string;
  limit: number;
  cursor?: string;
  validateCursor?: (snap: FirebaseFirestore.DocumentSnapshot) => boolean;
  mapDoc: (id: string, data: Record<string, unknown>) => T;
}): Promise<{ items: T[]; nextCursor: string | null }> {
  const cappedLimit = Math.min(Math.max(params.limit, 1), 100);
  let query = params.query.limit(cappedLimit + 1);

  if (params.cursor) {
    const cursorSnap = await params.firestore
      .doc(`${params.collectionPath}/${params.cursor}`)
      .get();
    if (
      !cursorSnap.exists ||
      (params.validateCursor && !params.validateCursor(cursorSnap))
    ) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Invalid pagination cursor',
      });
    }
    query = query.startAfter(cursorSnap);
  }

  const snap = await query.get();
  const hasMore = snap.docs.length > cappedLimit;
  const pageDocs = hasMore ? snap.docs.slice(0, cappedLimit) : snap.docs;
  const lastDoc = pageDocs[pageDocs.length - 1];
  return {
    items: pageDocs.map((doc) =>
      params.mapDoc(doc.id, doc.data() as Record<string, unknown>)
    ),
    nextCursor: hasMore && lastDoc ? lastDoc.id : null,
  };
}

export async function paginateFilteredFirestoreQuery<T>(params: {
  firestore: Firestore;
  baseQuery: FirebaseFirestore.Query;
  collectionPath: string;
  limit: number;
  cursor?: string;
  mapDoc: (id: string, data: Record<string, unknown>) => T;
  isAuthorized: (item: T) => boolean;
  matchesFilter?: (item: T) => boolean;
  getItemId: (item: T) => string;
  exactBatchSize?: boolean;
}): Promise<{ items: T[]; nextCursor: string | null }> {
  const cappedLimit = Math.min(Math.max(params.limit, 1), 100);

  let lastSeenSnap: FirebaseFirestore.DocumentSnapshot | undefined;
  if (params.cursor) {
    const cursorSnap = await params.firestore
      .doc(`${params.collectionPath}/${params.cursor}`)
      .get();
    if (!cursorSnap.exists) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Invalid pagination cursor',
      });
    }
    const cursorRecord = params.mapDoc(
      cursorSnap.id,
      cursorSnap.data() as Record<string, unknown>
    );
    if (
      !params.isAuthorized(cursorRecord) ||
      (params.matchesFilter && !params.matchesFilter(cursorRecord))
    ) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Invalid pagination cursor',
      });
    }
    lastSeenSnap = cursorSnap;
  }

  const batchSize = params.exactBatchSize
    ? cappedLimit + 1
    : Math.min(Math.max(cappedLimit * 2, 50), 200);
  const matched: T[] = [];
  while (matched.length <= cappedLimit) {
    let query = params.baseQuery.limit(batchSize);
    if (lastSeenSnap) {
      query = query.startAfter(lastSeenSnap);
    }
    const snap = await query.get();
    if (snap.empty) {
      break;
    }
    for (const doc of snap.docs) {
      const item = params.mapDoc(doc.id, doc.data() as Record<string, unknown>);
      if (
        params.isAuthorized(item) &&
        (!params.matchesFilter || params.matchesFilter(item))
      ) {
        matched.push(item);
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
    nextCursor: hasMore && lastItem ? params.getItemId(lastItem) : null,
  };
}

export function buildBranchScopedQueries(params: {
  baseQuery: FirebaseFirestore.Query;
  actorScope: TenantScope;
  branchId?: string;
  useEqualityPerBranch?: boolean;
}): FirebaseFirestore.Query[] {
  if (params.branchId) {
    return [params.baseQuery.where('branchId', '==', params.branchId)];
  }
  if (params.actorScope.type === 'tenant') {
    return [params.baseQuery];
  }
  const uniqueBranchIds = Array.from(
    new Set(params.actorScope.branchIds.filter((id) => id.trim().length > 0))
  );
  if (uniqueBranchIds.length === 0) {
    return [];
  }
  if (uniqueBranchIds.length === 1) {
    return [params.baseQuery.where('branchId', '==', uniqueBranchIds[0]!)];
  }
  if (params.useEqualityPerBranch) {
    return uniqueBranchIds.map((id) =>
      params.baseQuery.where('branchId', '==', id)
    );
  }
  const chunked: FirebaseFirestore.Query[] = [];
  for (let i = 0; i < uniqueBranchIds.length; i += 30) {
    chunked.push(
      params.baseQuery.where('branchId', 'in', uniqueBranchIds.slice(i, i + 30))
    );
  }
  return chunked;
}

export async function countAcrossQueries(
  queries: FirebaseFirestore.Query[]
): Promise<number> {
  if (queries.length === 0) {
    return 0;
  }
  const snaps = await Promise.all(queries.map((q) => q.count().get()));
  return snaps.reduce((sum, snap) => sum + Number(snap.data().count ?? 0), 0);
}

export async function countAndSumAcrossQueries(
  queries: FirebaseFirestore.Query[],
  sumField: string
): Promise<{ count: number; sum: number }> {
  if (queries.length === 0) {
    return { count: 0, sum: 0 };
  }
  const snaps = await Promise.all(
    queries.map((q) =>
      q
        .aggregate({
          count: AggregateField.count(),
          sum: AggregateField.sum(sumField),
        })
        .get()
    )
  );
  let totalCount = 0;
  let totalSum = 0;
  for (const snap of snaps) {
    const data = snap.data();
    totalCount += Number(data.count ?? 0);
    totalSum += Number(data.sum ?? 0);
  }
  return { count: totalCount, sum: totalSum };
}
