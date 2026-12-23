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
  buildBillingSourceLockId,
  buildCustomerBillingAccountKey,
  buildExternalReferenceKey,
  buildInvoiceIssuedJournalLines,
  buildPaymentPostedJournalLines,
  calculateInvoiceTotals,
  evaluateEffectiveDatePolicy,
  formatSequentialInvoiceNumber,
  safeAddMinor,
  safeSubMinor,
} from '../../business/billing/billing-policy';
import { computeInvoiceRecognitionEndDate } from '../../business/billing/billing-reporting-policy';
import type {
  InvoiceLineItemInput,
  InvoiceRecord,
  InvoiceStatus,
  PaymentMethod,
  PaymentRecord,
  TaxComponentInput,
  TaxMode,
} from '../../business/billing/billing.types';
import {
  buildCatalogLineItemInput,
  resolveAutomaticCatalogItems,
  type CatalogTriggerEvent,
} from '../../business/catalog/catalog-policy';
import type {
  CatalogItemRecord,
  CatalogItemType,
} from '../../business/catalog/catalog.types';
import { mapCatalogItem } from './catalog.repository';
import { scopeCovers } from '../../foundation/access-control/access-policy';
import {
  computeCanonicalRequestHash,
  computeIdempotencyScopeHash,
} from '../../foundation/tenants/tenant-policy';
import {
  computeEnrollmentPeriod,
  computeForfeitedDaysOnRestart,
  computeRenewalPeriod,
  evaluatePlanEligibilityForBranch,
  hasOverlappingCurrentMembership,
  resolveMembershipEffectiveState,
} from '../../products/gym/gym-membership-policy';
import type {
  GymMembershipAutomaticCatalogItem,
  GymMembershipCheckoutLineItem,
  GymMembershipCheckoutPreview,
  GymMembershipHistoryEvent,
  GymMembershipPlanSnapshot,
  GymMembershipRecord,
  GymPlanStatus,
  MembershipActivationBasis,
  MembershipCorrectionImpactDecision,
  MembershipRenewalMode,
  StoredMembershipStatus,
} from '../../products/gym/gym.types';
import type { TenantScope } from '../../foundation/tenants/tenant.types';
import { FirebaseService } from './firebase.service';
import {
  IDEMPOTENCY_TTL_MS,
  isActiveIdempotencyRecord,
  revalidateTenantActorInTransaction,
  toIsoString,
} from './firestore-helpers';

type CatalogSelectionInput = {
  itemId: string;
  quantity: number;
};

type BillingOptionsInput = {
  effectiveDate?: string;
  backdateReason?: string;
  taxMode?: TaxMode;
  taxComponents?: TaxComponentInput[];
  discountMinor?: number;
  discountReason?: string;
  complimentary?: boolean;
  complimentaryReason?: string;
  unpaidActivationReason?: string;
  initialPayment?: {
    amountMinor: number;
    method: PaymentMethod;
    providerScope?: string;
    externalTransactionId?: string;
    gatewayConfirmed?: boolean;
  };
  additionalCatalogItems?: CatalogSelectionInput[];
  waivedCatalogItemIds?: string[];
};

function mapPlanSnapshot(raw: unknown): GymMembershipPlanSnapshot {
  const data =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    planId: typeof data.planId === 'string' ? data.planId : '',
    name: typeof data.name === 'string' ? data.name : '',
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
    features: Array.isArray(data.features)
      ? data.features.filter((item): item is string => typeof item === 'string')
      : [],
    capturedAt: toIsoString(data.capturedAt),
  };
}

function mapMembership(
  tenantId: string,
  membershipId: string,
  data: Record<string, unknown>,
  now: Date
): GymMembershipRecord {
  const status: StoredMembershipStatus =
    data.status === 'scheduled' || data.status === 'canceled'
      ? data.status
      : 'active';
  const startDate = String(data.startDate ?? '');
  const endDate = String(data.endDate ?? '');
  const branchTimeZone =
    typeof data.branchTimeZone === 'string' && data.branchTimeZone.trim()
      ? data.branchTimeZone
      : 'UTC';
  const effective = resolveMembershipEffectiveState({
    status,
    startDate,
    endDate,
    branchTimeZone,
    now,
  });
  return {
    membershipId,
    tenantId,
    customerId: String(data.customerId ?? ''),
    branchId: String(data.branchId ?? ''),
    branchTimeZone,
    planId: String(data.planId ?? ''),
    planSnapshot: mapPlanSnapshot(data.planSnapshot),
    status,
    effectiveStatus: effective.effectiveStatus,
    startDate,
    endDate,
    daysRemaining: effective.daysRemaining,
    renewalCount: typeof data.renewalCount === 'number' ? data.renewalCount : 0,
    canceledAt: data.canceledAt ? toIsoString(data.canceledAt) : null,
    canceledByUid:
      typeof data.canceledByUid === 'string' ? data.canceledByUid : null,
    cancelReason:
      typeof data.cancelReason === 'string' ? data.cancelReason : null,
    createdByUid: String(data.createdByUid ?? 'unknown'),
    updatedByUid: String(data.updatedByUid ?? 'unknown'),
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
  };
}

function normalizeTaxOptions(options: BillingOptionsInput): {
  taxMode: 'exclusive' | 'inclusive';
  taxComponents: TaxComponentInput[];
} {
  if (!options.taxComponents || options.taxComponents.length === 0) {
    return { taxMode: 'exclusive', taxComponents: [] };
  }
  return {
    taxMode: options.taxMode === 'inclusive' ? 'inclusive' : 'exclusive',
    taxComponents: options.taxComponents,
  };
}

@Injectable()
export class GymBillingRepository {
  constructor(
    @Inject(FirebaseService) private readonly firebase: FirebaseService
  ) {}

  private resolveCheckoutCatalogItems(params: {
    branchCatalogItems: readonly CatalogItemRecord[];
    trigger: CatalogTriggerEvent;
    isFirstEnrollment: boolean;
    complimentary: boolean;
    additionalCatalogItems?: readonly CatalogSelectionInput[];
    waivedCatalogItemIds?: readonly string[];
    strictValidation: boolean;
  }): {
    automaticCatalogItems: GymMembershipAutomaticCatalogItem[];
    catalogLineInputs: InvoiceLineItemInput[];
    catalogLineMeta: Array<{
      source: 'catalog_auto' | 'catalog_manual';
      catalogItemId: string;
      itemType: CatalogItemType;
      mandatory: boolean;
    }>;
    warnings: string[];
  } {
    const activeById = new Map<string, CatalogItemRecord>();
    for (const item of params.branchCatalogItems) {
      if (item.status === 'active') {
        activeById.set(item.itemId, item);
      }
    }

    const warnings: string[] = [];
    const automaticCatalogItems: GymMembershipAutomaticCatalogItem[] = [];
    const catalogLineInputs: InvoiceLineItemInput[] = [];
    const catalogLineMeta: Array<{
      source: 'catalog_auto' | 'catalog_manual';
      catalogItemId: string;
      itemType: CatalogItemType;
      mandatory: boolean;
    }> = [];

    if (params.complimentary) {
      return {
        automaticCatalogItems,
        catalogLineInputs,
        catalogLineMeta,
        warnings,
      };
    }

    const autoEval = resolveAutomaticCatalogItems({
      items: Array.from(activeById.values()),
      trigger: params.trigger,
      isFirstEnrollment: params.isFirstEnrollment,
      waivedCatalogItemIds: params.waivedCatalogItemIds,
    });

    const autoIncludedIds = new Set<string>();
    for (const entry of autoEval) {
      automaticCatalogItems.push({
        itemId: entry.item.itemId,
        name: entry.item.name,
        itemType: entry.item.itemType,
        priceMinor: entry.item.priceMinor,
        taxRateBps: entry.item.taxRateBps,
        taxName: entry.item.taxName,
        application: entry.item.application,
        mandatory: entry.item.mandatory,
        included: entry.included,
      });
      if (entry.included) {
        autoIncludedIds.add(entry.item.itemId);
        catalogLineInputs.push(
          buildCatalogLineItemInput({
            item: entry.item,
            quantity: 1,
            automatic: true,
          })
        );
        catalogLineMeta.push({
          source: 'catalog_auto',
          catalogItemId: entry.item.itemId,
          itemType: entry.item.itemType,
          mandatory: entry.item.mandatory,
        });
      }
    }

    const mergedManual = new Map<string, number>();
    for (const sel of params.additionalCatalogItems ?? []) {
      if (autoIncludedIds.has(sel.itemId)) {
        continue;
      }
      mergedManual.set(
        sel.itemId,
        (mergedManual.get(sel.itemId) ?? 0) + sel.quantity
      );
    }

    for (const [itemId, quantity] of mergedManual.entries()) {
      const item = activeById.get(itemId);
      if (!item) {
        if (params.strictValidation) {
          throw new BadRequestException({
            code: 'VALIDATION_ERROR',
            message: `Selected catalog item ${itemId} is not active in this branch`,
          });
        }
        warnings.push(`Catalog item ${itemId} is unavailable in this branch.`);
        continue;
      }
      catalogLineInputs.push(
        buildCatalogLineItemInput({
          item,
          quantity,
          automatic: false,
        })
      );
      catalogLineMeta.push({
        source: 'catalog_manual',
        catalogItemId: item.itemId,
        itemType: item.itemType,
        mandatory: false,
      });
    }

    return {
      automaticCatalogItems,
      catalogLineInputs,
      catalogLineMeta,
      warnings,
    };
  }

  private authorizeActivationAndBilling(params: {
    actorIsOwner: boolean;
    permissions: string[];
    planPriceMinor: number;
    catalogLineInputs?: readonly InvoiceLineItemInput[];
    options: BillingOptionsInput;
    backdated: boolean;
  }): {
    activationBasis: MembershipActivationBasis;
    effectiveDiscountMinor: number;
    complimentaryReason: string | null;
    unpaidActivationReason: string | null;
    discountReason: string | null;
    backdateReason: string | null;
  } {
    const hasPerm = (perm: string) =>
      params.actorIsOwner || params.permissions.includes(perm);

    const backdateReason = params.options.backdateReason?.trim() || null;
    if (params.backdated) {
      if (!hasPerm('tenant:billing_backdate:record')) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message:
            'Backdating billing operations requires tenant:billing_backdate:record permission',
        });
      }
      if (!backdateReason) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'backdateReason is required when effectiveDate is backdated',
        });
      }
    }

    const isComplimentary = params.options.complimentary === true;
    const complimentaryReason =
      params.options.complimentaryReason?.trim() || null;
    const unpaidActivationReason =
      params.options.unpaidActivationReason?.trim() || null;
    const discountReason = params.options.discountReason?.trim() || null;

    if (isComplimentary) {
      if (!hasPerm('gym:memberships:grant_complimentary')) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message:
            'Granting a complimentary membership requires gym:memberships:grant_complimentary permission',
        });
      }
      if (!complimentaryReason) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message:
            'complimentaryReason is required when granting a complimentary membership',
        });
      }
      if (params.options.initialPayment) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Complimentary memberships cannot include an initialPayment',
        });
      }
      return {
        activationBasis: 'complimentary_authorized',
        effectiveDiscountMinor: params.planPriceMinor,
        complimentaryReason,
        unpaidActivationReason: null,
        discountReason: complimentaryReason,
        backdateReason,
      };
    }

    const requestedDiscount = params.options.discountMinor ?? 0;
    if (requestedDiscount > 0) {
      if (!hasPerm('tenant:billing_discounts:apply')) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message:
            'Applying billing discounts requires tenant:billing_discounts:apply permission',
        });
      }
      if (requestedDiscount > params.planPriceMinor) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'discountMinor cannot exceed plan priceMinor',
        });
      }
    }

    const taxOpts = normalizeTaxOptions(params.options);
    const totalsPreview = calculateInvoiceTotals([
      {
        description: 'Plan preview',
        quantity: 1,
        unitPriceMinor: params.planPriceMinor,
        discountMinor: requestedDiscount,
        taxMode: taxOpts.taxMode,
        taxComponents: taxOpts.taxComponents,
      },
      ...(params.catalogLineInputs ?? []),
    ]);

    if (params.options.initialPayment) {
      if (!hasPerm('tenant:payments:record')) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message:
            'Recording an initial payment requires tenant:payments:record permission',
        });
      }
      const basis: MembershipActivationBasis =
        params.options.initialPayment.amountMinor >= totalsPreview.totalMinor
          ? 'full_payment'
          : 'partial_payment';
      return {
        activationBasis: basis,
        effectiveDiscountMinor: requestedDiscount,
        complimentaryReason: null,
        unpaidActivationReason: null,
        discountReason,
        backdateReason,
      };
    }

    if (totalsPreview.totalMinor === 0) {
      if (!hasPerm('gym:memberships:grant_complimentary')) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message:
            'Zero-amount complimentary memberships require gym:memberships:grant_complimentary permission',
        });
      }
      if (!complimentaryReason) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message:
            'complimentaryReason is required for zero-priced or 100%-discounted complimentary memberships',
        });
      }
      return {
        activationBasis: 'complimentary_authorized',
        effectiveDiscountMinor: requestedDiscount,
        complimentaryReason,
        unpaidActivationReason: null,
        discountReason: discountReason ?? complimentaryReason,
        backdateReason,
      };
    }

    if (!hasPerm('gym:memberships:activate_unpaid')) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message:
          'Zero-payment membership activation requires gym:memberships:activate_unpaid permission',
      });
    }
    if (!unpaidActivationReason) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message:
          'unpaidActivationReason is required for zero-payment membership activation',
      });
    }

    return {
      activationBasis: 'zero_payment_authorized',
      effectiveDiscountMinor: requestedDiscount,
      complimentaryReason: null,
      unpaidActivationReason,
      discountReason,
      backdateReason,
    };
  }

  async enrollAndBill(params: {
    tenantId: string;
    actorUid: string;
    requestId: string;
    idempotencyKey: string;
    input: {
      customerId: string;
      planId: string;
      startDate?: string;
    } & BillingOptionsInput;
  }): Promise<{
    membership: GymMembershipRecord;
    invoice: InvoiceRecord;
    payment: PaymentRecord | null;
    activationBasis: MembershipActivationBasis;
    replayed: boolean;
  }> {
    const db = this.firebase.firestore;
    const scopeKey = computeIdempotencyScopeHash({
      actorUid: params.actorUid,
      routeKey: 'POST /v1/tenants/:tenantId/gym/memberships/enroll-and-bill',
      scopeId: params.tenantId,
      idempotencyKey: params.idempotencyKey,
    });
    const requestHash = computeCanonicalRequestHash(params.input);
    const idemRef = db.doc(`idempotencyKeys/${scopeKey}`);

    return db.runTransaction(async (tx) => {
      const now = Timestamp.now();
      const nowDate = now.toDate();
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'gym:memberships:write'
      );

      const actorIsOwner = actor.role.isSystem && actor.role.roleId === 'owner';
      if (
        !actorIsOwner &&
        !actor.role.permissions.includes('tenant:invoices:write')
      ) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message:
            'Coupled enrollment billing requires tenant:invoices:write permission',
        });
      }

      const [idemSnap, customerSnap, planSnap] = await Promise.all([
        tx.get(idemRef),
        tx.get(
          db.doc(
            `tenants/${params.tenantId}/customers/${params.input.customerId}`
          )
        ),
        tx.get(
          db.doc(`tenants/${params.tenantId}/gymPlans/${params.input.planId}`)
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
          membership: GymMembershipRecord;
          invoice: InvoiceRecord;
          payment: PaymentRecord | null;
          activationBasis: MembershipActivationBasis;
        };
        return { ...stored, replayed: true };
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

      const branchId = String(customerSnap.get('branchId') ?? '');
      if (
        !scopeCovers(actor.membership.scope, {
          type: 'branches',
          branchIds: [branchId],
        })
      ) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Customer is outside caller branch scope',
        });
      }
      if (customerSnap.get('status') !== 'active') {
        throw new ConflictException({
          code: 'CONFLICT',
          message: 'Archived customers cannot be enrolled in a gym membership',
        });
      }

      if (!planSnap.exists) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Gym plan not found',
        });
      }

      const branchRef = db.doc(
        `tenants/${params.tenantId}/branches/${branchId}`
      );
      const lockRef = db.doc(
        `tenants/${params.tenantId}/gymCustomerMembershipLocks/${params.input.customerId}`
      );
      const existingQuery = db
        .collection(`tenants/${params.tenantId}/gymMemberships`)
        .where('customerId', '==', params.input.customerId);

      const [branchSnap, lockSnap, existingSnap] = await Promise.all([
        tx.get(branchRef),
        tx.get(lockRef),
        tx.get(existingQuery),
      ]);

      if (!branchSnap.exists || branchSnap.get('status') !== 'active') {
        throw new ConflictException({
          code: 'CONFLICT',
          message: 'Customer branch must be active to enroll a membership',
        });
      }

      const branchTimeZone =
        typeof branchSnap.get('timezone') === 'string' &&
        String(branchSnap.get('timezone')).trim()
          ? String(branchSnap.get('timezone'))
          : 'UTC';
      const branchCode = String(branchSnap.get('code') ?? 'MAIN').toUpperCase();
      const branchName = String(branchSnap.get('name') ?? '');
      const branchLocation =
        typeof branchSnap.get('location') === 'string' &&
        String(branchSnap.get('location')).trim()
          ? String(branchSnap.get('location'))
          : null;
      const currency = String(
        branchSnap.get('currency') ?? 'USD'
      ).toUpperCase();

      const planBranchId =
        typeof planSnap.get('branchId') === 'string' &&
        String(planSnap.get('branchId')).trim()
          ? String(planSnap.get('branchId'))
          : null;
      const planCurrency = String(
        planSnap.get('currency') ?? currency
      ).toUpperCase();
      const planStatus: GymPlanStatus =
        planSnap.get('status') === 'archived' ? 'archived' : 'active';
      const eligibility = evaluatePlanEligibilityForBranch({
        planBranchId,
        planCurrency,
        planStatus,
        targetBranchId: branchId,
        targetBranchCurrency: currency,
      });
      if (!eligibility.eligible) {
        throw new ConflictException({
          code: 'CONFLICT',
          message: eligibility.message,
        });
      }

      const existingMemberships = existingSnap.docs.map((doc) => ({
        status: (doc.get('status') === 'scheduled' ||
        doc.get('status') === 'canceled'
          ? doc.get('status')
          : 'active') as StoredMembershipStatus,
        startDate: String(doc.get('startDate') ?? ''),
        endDate: String(doc.get('endDate') ?? ''),
      }));
      if (
        hasOverlappingCurrentMembership({
          existingMemberships,
          branchTimeZone,
          now: nowDate,
        })
      ) {
        throw new ConflictException({
          code: 'CONFLICT',
          message:
            'Customer already has an active or scheduled gym membership; renew or cancel it first',
        });
      }

      const isFirstEnrollment = !existingMemberships.some(
        (m) => m.status !== 'canceled'
      );
      const branchCatalogSnap = await tx.get(
        db
          .collection(`tenants/${params.tenantId}/catalogItems`)
          .where('branchId', '==', branchId)
      );
      const branchCatalogItems = branchCatalogSnap.docs.map((doc) =>
        mapCatalogItem(
          params.tenantId,
          doc.id,
          doc.data() as Record<string, unknown>
        )
      );
      const catalogResolution = this.resolveCheckoutCatalogItems({
        branchCatalogItems,
        trigger: 'enroll',
        isFirstEnrollment,
        complimentary: params.input.complimentary === true,
        additionalCatalogItems: params.input.additionalCatalogItems,
        waivedCatalogItemIds: params.input.waivedCatalogItemIds,
        strictValidation: true,
      });

      const datePolicy = evaluateEffectiveDatePolicy({
        effectiveDate: params.input.effectiveDate,
        branchTimeZone,
        now: nowDate,
      });
      if (!datePolicy.allowed) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: datePolicy.errorMessage ?? 'Invalid effectiveDate',
        });
      }

      const planPriceMinor = Number(planSnap.get('priceMinor') ?? 0);
      const durationMonths = Number(planSnap.get('durationMonths') ?? 1);
      const auth = this.authorizeActivationAndBilling({
        actorIsOwner,
        permissions: actor.role.permissions,
        planPriceMinor,
        catalogLineInputs: catalogResolution.catalogLineInputs,
        options: params.input,
        backdated: datePolicy.backdated,
      });

      const period = computeEnrollmentPeriod({
        durationMonths,
        branchTimeZone,
        startDate: params.input.startDate,
        now: nowDate,
      });

      const taxOpts = normalizeTaxOptions(params.input);
      const totals = calculateInvoiceTotals([
        {
          description: `${String(planSnap.get('name') ?? 'Gym Membership')} (${period.startDate} to ${period.endDate})`,
          quantity: 1,
          unitPriceMinor: planPriceMinor,
          discountMinor: auth.effectiveDiscountMinor,
          taxMode: taxOpts.taxMode,
          taxComponents: taxOpts.taxComponents,
        },
        ...catalogResolution.catalogLineInputs,
      ]);

      const membershipId = randomUUID();
      const eventId = randomUUID();
      const invoiceId = randomUUID();
      const sourceRef = {
        productKey: 'gym',
        resourceType: 'membership_cycle',
        resourceId: `${membershipId}_cycle_0`,
        membershipId,
        planId: params.input.planId,
        periodStart: period.startDate,
        periodEnd: period.endDate,
      };
      const sourceLockId = buildBillingSourceLockId(sourceRef);
      const sourceLockRef = db.doc(
        `tenants/${params.tenantId}/billingSourceLocks/${sourceLockId}`
      );

      const yearMonth = datePolicy.effectiveDate.slice(0, 7).replace('-', '');
      const sequenceKey = `${branchId}__INV__${yearMonth}`;
      const sequenceRef = db.doc(
        `tenants/${params.tenantId}/billingSequences/${sequenceKey}`
      );
      const accountKey = buildCustomerBillingAccountKey(
        params.input.customerId,
        branchId,
        currency
      );
      const accountRef = db.doc(
        `tenants/${params.tenantId}/customerBillingAccounts/${accountKey}`
      );

      const initialPay = params.input.initialPayment;
      const externalTxId = initialPay?.externalTransactionId?.trim() || null;
      const providerScope =
        initialPay && externalTxId
          ? initialPay.providerScope?.trim() ||
            `${branchId}:${initialPay.method}`
          : null;
      const extRefKey =
        externalTxId && providerScope
          ? buildExternalReferenceKey(providerScope, externalTxId)
          : null;
      const extRefDoc = extRefKey
        ? db.doc(
            `tenants/${params.tenantId}/billingExternalRefIndex/${extRefKey}`
          )
        : null;

      const [sequenceSnap, accountSnap, sourceLockSnap, extRefSnap] =
        await Promise.all([
          tx.get(sequenceRef),
          tx.get(accountRef),
          tx.get(sourceLockRef),
          extRefDoc ? tx.get(extRefDoc) : Promise.resolve(null),
        ]);

      if (sourceLockSnap.exists) {
        throw new ConflictException({
          code: 'DUPLICATE_BILLING_SOURCE',
          message: 'This membership cycle has already been billed',
        });
      }
      if (extRefSnap && extRefSnap.exists) {
        const refStatus = String(extRefSnap.get('status') ?? 'active');
        throw new ConflictException({
          code: 'DUPLICATE_EXTERNAL_REFERENCE',
          message:
            refStatus === 'reversed'
              ? 'External transaction reference belongs to a previously reversed payment and cannot be reused'
              : 'A payment with this providerScope and externalTransactionId has already been recorded',
        });
      }

      const nextSequence =
        (sequenceSnap.exists &&
        typeof sequenceSnap.get('lastSequence') === 'number'
          ? (sequenceSnap.get('lastSequence') as number)
          : 0) + 1;
      const invoiceNumber = formatSequentialInvoiceNumber({
        prefix: 'INV',
        branchCode,
        effectiveDate: datePolicy.effectiveDate,
        sequence: nextSequence,
      });
      const invNumRef = db.doc(
        `tenants/${params.tenantId}/billingInvoiceNumberIndex/${invoiceNumber}`
      );
      const invNumSnap = await tx.get(invNumRef);
      if (invNumSnap.exists) {
        throw new ConflictException({
          code: 'INVOICE_NUMBER_COLLISION',
          message: 'Generated invoice number already exists',
        });
      }

      const capturedAtIso = nowDate.toISOString();
      const planSnapshot: GymMembershipPlanSnapshot = {
        planId: params.input.planId,
        name: String(planSnap.get('name') ?? ''),
        category:
          typeof planSnap.get('category') === 'string' &&
          String(planSnap.get('category')).trim()
            ? String(planSnap.get('category'))
            : null,
        durationMonths,
        priceMinor: planPriceMinor,
        currency,
        features: Array.isArray(planSnap.get('features'))
          ? (planSnap.get('features') as unknown[]).filter(
              (item): item is string => typeof item === 'string'
            )
          : [],
        capturedAt: capturedAtIso,
      };

      const membershipDoc = {
        membershipId,
        tenantId: params.tenantId,
        customerId: params.input.customerId,
        branchId,
        branchTimeZone,
        planId: params.input.planId,
        planSnapshot,
        status: period.storedStatus,
        startDate: period.startDate,
        endDate: period.endDate,
        renewalCount: 0,
        lastEventSequence: 1,
        activationBasis: auth.activationBasis,
        canceledAt: null,
        canceledByUid: null,
        cancelReason: null,
        createdByUid: params.actorUid,
        updatedByUid: params.actorUid,
        createdAt: now,
        updatedAt: now,
      };

      const prevAcc = accountSnap.exists
        ? (accountSnap.data() as Record<string, unknown>)
        : {};
      let ledgerSequence =
        typeof prevAcc.ledgerSequence === 'number' ? prevAcc.ledgerSequence : 0;
      let receivableMinor = Number(prevAcc.receivableMinor ?? 0);
      let creditBalanceMinor = Number(prevAcc.creditBalanceMinor ?? 0);
      let deferredRevenueMinor = Number(prevAcc.deferredRevenueMinor ?? 0);
      let taxLiabilityMinor = Number(prevAcc.taxLiabilityMinor ?? 0);
      let cashCollectedMinor = Number(prevAcc.cashCollectedMinor ?? 0);
      const cashRefundedMinor = Number(prevAcc.cashRefundedMinor ?? 0);
      const earnedRevenueMinor = Number(prevAcc.earnedRevenueMinor ?? 0);
      const totalCreditedMinor = Number(prevAcc.totalCreditedMinor ?? 0);
      const totalInvoicedMinor = safeAddMinor(
        Number(prevAcc.totalInvoicedMinor ?? 0),
        totals.totalMinor
      );

      receivableMinor = safeAddMinor(receivableMinor, totals.totalMinor);
      deferredRevenueMinor = safeAddMinor(
        deferredRevenueMinor,
        totals.taxableTotalMinor
      );
      taxLiabilityMinor = safeAddMinor(taxLiabilityMinor, totals.taxTotalMinor);

      let allocatedToInvoice = 0;
      let unallocatedToCredit = 0;
      let paymentRecord: PaymentRecord | null = null;
      const paymentId = initialPay ? randomUUID() : null;

      if (initialPay && paymentId) {
        allocatedToInvoice = Math.min(
          initialPay.amountMinor,
          totals.totalMinor
        );
        unallocatedToCredit = safeSubMinor(
          initialPay.amountMinor,
          allocatedToInvoice
        );
        receivableMinor = safeSubMinor(receivableMinor, allocatedToInvoice);
        creditBalanceMinor = safeAddMinor(
          creditBalanceMinor,
          unallocatedToCredit
        );
        cashCollectedMinor = safeAddMinor(
          cashCollectedMinor,
          initialPay.amountMinor
        );

        paymentRecord = {
          paymentId,
          tenantId: params.tenantId,
          branchId,
          branchTimeZone,
          customerId: params.input.customerId,
          accountKey,
          currency,
          amountMinor: initialPay.amountMinor,
          method: initialPay.method,
          effectiveDate: datePolicy.effectiveDate,
          providerScope,
          externalTransactionId: externalTxId,
          gatewayConfirmed: initialPay.gatewayConfirmed === true,
          notes: `Initial enrollment payment for gym membership ${membershipId}`,
          backdated: datePolicy.backdated,
          backdateReason: auth.backdateReason,
          recordedByUid: params.actorUid,
          postedAt: nowDate.toISOString(),
          status: 'posted',
          allocatedMinor: allocatedToInvoice,
          refundedMinor: 0,
          unallocatedCreditMinor: unallocatedToCredit,
          version: 1,
          reversedAt: null,
          reversedByUid: null,
          reverseReason: null,
        };
      }

      const invoiceBalanceDue = safeSubMinor(
        totals.totalMinor,
        allocatedToInvoice
      );
      const invoiceStatus: InvoiceStatus =
        invoiceBalanceDue === 0
          ? 'paid'
          : allocatedToInvoice > 0
            ? 'partially_paid'
            : 'issued';

      const invoiceDoc = {
        invoiceId,
        invoiceNumber,
        tenantId: params.tenantId,
        branchId,
        branchTimeZone,
        customerId: params.input.customerId,
        accountKey,
        currency,
        effectiveDate: datePolicy.effectiveDate,
        dueDate: datePolicy.effectiveDate,
        recognitionEndDate: computeInvoiceRecognitionEndDate({
          effectiveDate: datePolicy.effectiveDate,
          sourceRef,
          lineItems: totals.lineItems,
        }),
        hasRecognitionEndDate: true,
        issuerSnapshot: {
          tenantName: actor.tenant.name,
          branchName,
          branchCode,
          branchLocation,
        },
        customerSnapshot: {
          customerId: params.input.customerId,
          fullName: String(customerSnap.get('fullName') ?? ''),
        },
        lineItems: totals.lineItems,
        subtotalMinor: totals.subtotalMinor,
        discountTotalMinor: totals.discountTotalMinor,
        taxableTotalMinor: totals.taxableTotalMinor,
        taxTotalMinor: totals.taxTotalMinor,
        taxSummary: totals.taxSummary,
        totalMinor: totals.totalMinor,
        sourceRef,
        notes:
          auth.complimentaryReason ??
          auth.unpaidActivationReason ??
          auth.discountReason ??
          null,
        backdated: datePolicy.backdated,
        backdateReason: auth.backdateReason,
        issuedByUid: params.actorUid,
        issuedAt: now,
      };

      const invoiceProjectionDoc = {
        invoiceId,
        tenantId: params.tenantId,
        branchId,
        customerId: params.input.customerId,
        accountKey,
        currency,
        effectiveDate: datePolicy.effectiveDate,
        issuedAt: now,
        status: invoiceStatus,
        allocatedMinor: allocatedToInvoice,
        creditedMinor: 0,
        balanceDueMinor: invoiceBalanceDue,
        version: initialPay ? 2 : 1,
        voidedAt: null,
        voidedByUid: null,
        voidReason: null,
        updatedAt: now,
      };

      const invoiceRecord: InvoiceRecord = {
        ...invoiceDoc,
        issuedAt: nowDate.toISOString(),
        status: invoiceStatus,
        allocatedMinor: allocatedToInvoice,
        creditedMinor: 0,
        balanceDueMinor: invoiceBalanceDue,
        version: invoiceProjectionDoc.version,
        voidedAt: null,
        voidedByUid: null,
        voidReason: null,
      };

      const membershipRecord = mapMembership(
        params.tenantId,
        membershipId,
        membershipDoc,
        nowDate
      );

      tx.set(sequenceRef, {
        sequenceKey,
        tenantId: params.tenantId,
        branchId,
        yearMonth,
        lastSequence: nextSequence,
        updatedAt: now,
      });
      tx.create(invNumRef, {
        invoiceNumber,
        invoiceId,
        branchId,
        createdAt: now,
      });
      tx.create(sourceLockRef, {
        lockId: sourceLockId,
        invoiceId,
        sourceRef,
        createdAt: now,
      });
      tx.create(
        db.doc(`tenants/${params.tenantId}/invoices/${invoiceId}`),
        invoiceDoc
      );
      tx.create(
        db.doc(`tenants/${params.tenantId}/invoiceProjections/${invoiceId}`),
        invoiceProjectionDoc
      );

      if (totals.totalMinor > 0) {
        ledgerSequence += 1;
        const entryId = randomUUID();
        tx.create(
          db.doc(`tenants/${params.tenantId}/ledgerEntries/${entryId}`),
          {
            entryId,
            tenantId: params.tenantId,
            branchId,
            customerId: params.input.customerId,
            accountKey,
            currency,
            sequence: ledgerSequence,
            sourceType: 'invoice_issued',
            sourceId: invoiceId,
            effectiveDate: datePolicy.effectiveDate,
            postedAt: now,
            actorUid: params.actorUid,
            requestId: params.requestId,
            description: `Issued invoice ${invoiceNumber} for gym enrollment`,
            lines: buildInvoiceIssuedJournalLines({
              invoiceId,
              taxableTotalMinor: totals.taxableTotalMinor,
              taxSummary: totals.taxSummary,
              totalMinor: totals.totalMinor,
            }),
          }
        );
      }

      if (initialPay && paymentId && paymentRecord) {
        if (extRefDoc && extRefKey && externalTxId && providerScope) {
          tx.create(extRefDoc, {
            extRefKey,
            providerScope,
            externalTransactionId: externalTxId,
            paymentId,
            branchId,
            status: 'active' as const,
            createdAt: now,
          });
        }
        tx.create(db.doc(`tenants/${params.tenantId}/payments/${paymentId}`), {
          paymentId,
          tenantId: params.tenantId,
          branchId,
          branchTimeZone,
          customerId: params.input.customerId,
          accountKey,
          currency,
          amountMinor: initialPay.amountMinor,
          method: initialPay.method,
          providerScope,
          externalTransactionId: externalTxId,
          gatewayConfirmed: initialPay.gatewayConfirmed === true,
          effectiveDate: datePolicy.effectiveDate,
          backdated: datePolicy.backdated,
          backdateReason: auth.backdateReason,
          notes: paymentRecord.notes,
          recordedByUid: params.actorUid,
          postedAt: now,
        });
        tx.create(
          db.doc(`tenants/${params.tenantId}/paymentProjections/${paymentId}`),
          {
            paymentId,
            tenantId: params.tenantId,
            branchId,
            customerId: params.input.customerId,
            accountKey,
            currency,
            effectiveDate: datePolicy.effectiveDate,
            postedAt: now,
            status: 'posted',
            allocatedMinor: allocatedToInvoice,
            unallocatedCreditMinor: unallocatedToCredit,
            remainingCreditMinor: unallocatedToCredit,
            refundedMinor: 0,
            reversedAt: null,
            reversedByUid: null,
            reverseReason: null,
            version: 1,
            updatedAt: now,
          }
        );
        if (allocatedToInvoice > 0) {
          const allocationId = randomUUID();
          tx.create(
            db.doc(
              `tenants/${params.tenantId}/paymentAllocations/${allocationId}`
            ),
            {
              allocationId,
              tenantId: params.tenantId,
              branchId,
              customerId: params.input.customerId,
              accountKey,
              currency,
              invoiceId,
              paymentId,
              kind: 'payment',
              amountMinor: allocatedToInvoice,
              effectiveDate: datePolicy.effectiveDate,
              postedAt: now,
              actorUid: params.actorUid,
            }
          );
        }
        ledgerSequence += 1;
        const payEntryId = randomUUID();
        tx.create(
          db.doc(`tenants/${params.tenantId}/ledgerEntries/${payEntryId}`),
          {
            entryId: payEntryId,
            tenantId: params.tenantId,
            branchId,
            customerId: params.input.customerId,
            accountKey,
            currency,
            sequence: ledgerSequence,
            sourceType: 'payment_posted' as const,
            sourceId: paymentId,
            effectiveDate: datePolicy.effectiveDate,
            postedAt: now,
            actorUid: params.actorUid,
            requestId: params.requestId,
            description: `Initial enrollment payment for invoice ${invoiceNumber}`,
            lines: buildPaymentPostedJournalLines({
              paymentId,
              amountMinor: initialPay.amountMinor,
              allocations:
                allocatedToInvoice > 0
                  ? [{ invoiceId, amountMinor: allocatedToInvoice }]
                  : [],
              unallocatedCreditMinor: unallocatedToCredit,
            }),
          }
        );
      }

      tx.set(accountRef, {
        accountKey,
        tenantId: params.tenantId,
        customerId: params.input.customerId,
        branchId,
        currency,
        receivableMinor,
        creditBalanceMinor,
        deferredRevenueMinor,
        earnedRevenueMinor,
        taxLiabilityMinor,
        cashCollectedMinor,
        cashRefundedMinor,
        totalInvoicedMinor,
        totalCreditedMinor,
        ledgerSequence,
        version:
          (typeof prevAcc.version === 'number' ? prevAcc.version : 0) + 1,
        updatedAt: now,
      });

      tx.set(lockRef, {
        customerId: params.input.customerId,
        activeMembershipId: membershipId,
        version:
          (lockSnap.exists && typeof lockSnap.get('version') === 'number'
            ? (lockSnap.get('version') as number)
            : 0) + 1,
        updatedAt: now,
      });
      tx.create(
        db.doc(`tenants/${params.tenantId}/gymMemberships/${membershipId}`),
        membershipDoc
      );
      const enrollEventPayload = {
        eventId,
        membershipId,
        tenantId: params.tenantId,
        customerId: params.input.customerId,
        branchId,
        sequence: 1,
        kind: 'enrolled' as const,
        planSnapshot,
        periodStart: period.startDate,
        periodEnd: period.endDate,
        effectiveDate: datePolicy.effectiveDate,
        previousEndDate: null,
        reason: auth.complimentaryReason ?? auth.unpaidActivationReason ?? null,
        actorUid: params.actorUid,
        createdAt: now,
      };
      tx.create(
        db.doc(
          `tenants/${params.tenantId}/gymMemberships/${membershipId}/events/${eventId}`
        ),
        enrollEventPayload
      );
      tx.create(
        db.doc(`tenants/${params.tenantId}/gymMembershipHistory/${eventId}`),
        enrollEventPayload
      );

      const auditId = randomUUID();
      tx.create(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
        eventId: auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action: 'gym.membership.enrolled_and_billed',
        targetType: 'gymMembership',
        targetId: membershipId,
        requestId: params.requestId,
        metadata: {
          actorRole: actor.role.roleId,
          branchId,
          customerId: params.input.customerId,
          planId: params.input.planId,
          invoiceId,
          invoiceNumber,
          paymentId,
          currency,
          effectiveDate: datePolicy.effectiveDate,
          activationBasis: auth.activationBasis,
          invoiceTotalMinor: totals.totalMinor,
          initialPaymentMinor: initialPay?.amountMinor ?? 0,
          hasUnpaidReason: Boolean(auth.unpaidActivationReason),
          hasComplimentaryReason: Boolean(auth.complimentaryReason),
        },
        createdAt: now,
      });

      const responseBody = {
        membership: membershipRecord,
        invoice: invoiceRecord,
        payment: paymentRecord,
        activationBasis: auth.activationBasis,
      };
      tx.set(idemRef, {
        scopeKey,
        requestHash,
        responseStatus: 201,
        responseBody,
        createdAt: now,
        expiresAt: Timestamp.fromMillis(now.toMillis() + IDEMPOTENCY_TTL_MS),
      });

      return { ...responseBody, replayed: false };
    });
  }

  async renewAndBill(params: {
    tenantId: string;
    membershipId: string;
    actorUid: string;
    requestId: string;
    idempotencyKey: string;
    input: {
      planId?: string;
      mode?: MembershipRenewalMode;
      reason?: string;
      expectedRenewalCount?: number;
    } & BillingOptionsInput;
  }): Promise<{
    membership: GymMembershipRecord;
    invoice: InvoiceRecord;
    payment: PaymentRecord | null;
    activationBasis: MembershipActivationBasis;
    replayed: boolean;
  }> {
    const db = this.firebase.firestore;
    const scopeKey = computeIdempotencyScopeHash({
      actorUid: params.actorUid,
      routeKey:
        'POST /v1/tenants/:tenantId/gym/memberships/:membershipId/renew-and-bill',
      scopeId: `${params.tenantId}:${params.membershipId}`,
      idempotencyKey: params.idempotencyKey,
    });
    const requestHash = computeCanonicalRequestHash(params.input);
    const idemRef = db.doc(`idempotencyKeys/${scopeKey}`);

    return db.runTransaction(async (tx) => {
      const now = Timestamp.now();
      const nowDate = now.toDate();
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'gym:memberships:write'
      );
      const actorIsOwner = actor.role.isSystem && actor.role.roleId === 'owner';
      if (
        !actorIsOwner &&
        !actor.role.permissions.includes('tenant:invoices:write')
      ) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message:
            'Coupled renewal billing requires tenant:invoices:write permission',
        });
      }

      const membershipRef = db.doc(
        `tenants/${params.tenantId}/gymMemberships/${params.membershipId}`
      );
      const [idemSnap, membershipSnap] = await Promise.all([
        tx.get(idemRef),
        tx.get(membershipRef),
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
          membership: GymMembershipRecord;
          invoice: InvoiceRecord;
          payment: PaymentRecord | null;
          activationBasis: MembershipActivationBasis;
        };
        return { ...stored, replayed: true };
      }

      if (!membershipSnap.exists) {
        if (actor.membership.scope.type !== 'tenant') {
          throw new ForbiddenException({
            code: 'FORBIDDEN',
            message: 'Membership is outside caller scope',
          });
        }
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Gym membership not found',
        });
      }

      const data = membershipSnap.data() as Record<string, unknown>;
      const branchId = String(data.branchId ?? '');
      const customerId = String(data.customerId ?? '');
      if (
        !scopeCovers(actor.membership.scope, {
          type: 'branches',
          branchIds: [branchId],
        })
      ) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Membership is outside caller branch scope',
        });
      }
      if (data.status === 'canceled') {
        throw new ConflictException({
          code: 'CONFLICT',
          message: 'Canceled memberships cannot be renewed',
        });
      }

      const currentRenewalCount = Number(data.renewalCount ?? 0);
      if (
        params.input.expectedRenewalCount !== undefined &&
        params.input.expectedRenewalCount !== currentRenewalCount
      ) {
        throw new ConflictException({
          code: 'CONCURRENCY_CONFLICT',
          message: `Membership renewalCount is ${currentRenewalCount}, expected ${params.input.expectedRenewalCount}`,
        });
      }

      const targetPlanId = params.input.planId ?? String(data.planId ?? '');
      const [customerSnap, branchSnap, planSnap] = await Promise.all([
        tx.get(db.doc(`tenants/${params.tenantId}/customers/${customerId}`)),
        tx.get(db.doc(`tenants/${params.tenantId}/branches/${branchId}`)),
        tx.get(db.doc(`tenants/${params.tenantId}/gymPlans/${targetPlanId}`)),
      ]);

      if (!customerSnap.exists || customerSnap.get('status') !== 'active') {
        throw new ConflictException({
          code: 'CONFLICT',
          message: 'Customer must be active to renew membership',
        });
      }
      if (!branchSnap.exists || branchSnap.get('status') !== 'active') {
        throw new ConflictException({
          code: 'CONFLICT',
          message: 'Branch must be active to renew membership',
        });
      }
      if (!planSnap.exists) {
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Gym plan not found',
        });
      }

      const branchTimeZone =
        typeof branchSnap.get('timezone') === 'string' &&
        String(branchSnap.get('timezone')).trim()
          ? String(branchSnap.get('timezone'))
          : 'UTC';
      const branchCode = String(branchSnap.get('code') ?? 'MAIN').toUpperCase();
      const branchName = String(branchSnap.get('name') ?? '');
      const branchLocation =
        typeof branchSnap.get('location') === 'string' &&
        String(branchSnap.get('location')).trim()
          ? String(branchSnap.get('location'))
          : null;
      const currency = String(
        branchSnap.get('currency') ?? 'USD'
      ).toUpperCase();

      const planBranchId =
        typeof planSnap.get('branchId') === 'string' &&
        String(planSnap.get('branchId')).trim()
          ? String(planSnap.get('branchId'))
          : null;
      const planCurrency = String(
        planSnap.get('currency') ?? currency
      ).toUpperCase();
      const planStatus: GymPlanStatus =
        planSnap.get('status') === 'archived' ? 'archived' : 'active';
      const eligibility = evaluatePlanEligibilityForBranch({
        planBranchId,
        planCurrency,
        planStatus,
        targetBranchId: branchId,
        targetBranchCurrency: currency,
      });
      if (!eligibility.eligible) {
        throw new ConflictException({
          code: 'CONFLICT',
          message: eligibility.message,
        });
      }

      const mode: MembershipRenewalMode = params.input.mode ?? 'extend';
      const currentStartDate = String(data.startDate ?? '');
      const currentEndDate = String(data.endDate ?? '');

      if (mode === 'restart_from_today') {
        const forfeitedDays = computeForfeitedDaysOnRestart({
          currentEndDate,
          branchTimeZone,
          now: nowDate,
        });
        if (forfeitedDays > 0) {
          const canOverride =
            actorIsOwner ||
            actor.role.permissions.includes('gym:memberships:override_restart');
          if (!canOverride) {
            throw new ForbiddenException({
              code: 'FORBIDDEN',
              message:
                'Restarting an unexpired membership from today requires gym:memberships:override_restart permission',
            });
          }
          if (!params.input.reason?.trim()) {
            throw new BadRequestException({
              code: 'VALIDATION_ERROR',
              message:
                'reason is required when restarting an unexpired membership from today',
            });
          }
        }
      }

      const datePolicy = evaluateEffectiveDatePolicy({
        effectiveDate: params.input.effectiveDate,
        branchTimeZone,
        now: nowDate,
      });
      if (!datePolicy.allowed) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: datePolicy.errorMessage ?? 'Invalid effectiveDate',
        });
      }

      const branchCatalogSnap = await tx.get(
        db
          .collection(`tenants/${params.tenantId}/catalogItems`)
          .where('branchId', '==', branchId)
      );
      const branchCatalogItems = branchCatalogSnap.docs.map((doc) =>
        mapCatalogItem(
          params.tenantId,
          doc.id,
          doc.data() as Record<string, unknown>
        )
      );
      const catalogResolution = this.resolveCheckoutCatalogItems({
        branchCatalogItems,
        trigger: 'renew',
        isFirstEnrollment: false,
        complimentary: params.input.complimentary === true,
        additionalCatalogItems: params.input.additionalCatalogItems,
        waivedCatalogItemIds: params.input.waivedCatalogItemIds,
        strictValidation: true,
      });

      const planPriceMinor = Number(planSnap.get('priceMinor') ?? 0);
      const durationMonths = Number(planSnap.get('durationMonths') ?? 1);
      const auth = this.authorizeActivationAndBilling({
        actorIsOwner,
        permissions: actor.role.permissions,
        planPriceMinor,
        catalogLineInputs: catalogResolution.catalogLineInputs,
        options: params.input,
        backdated: datePolicy.backdated,
      });

      const renewalPeriod = computeRenewalPeriod({
        currentStartDate,
        currentEndDate,
        durationMonths,
        branchTimeZone,
        mode,
        now: nowDate,
      });

      const taxOpts = normalizeTaxOptions(params.input);
      const totals = calculateInvoiceTotals([
        {
          description: `${String(planSnap.get('name') ?? 'Gym Renewal')} (${renewalPeriod.periodStart} to ${renewalPeriod.periodEnd})`,
          quantity: 1,
          unitPriceMinor: planPriceMinor,
          discountMinor: auth.effectiveDiscountMinor,
          taxMode: taxOpts.taxMode,
          taxComponents: taxOpts.taxComponents,
        },
        ...catalogResolution.catalogLineInputs,
      ]);

      const nextRenewalCount = currentRenewalCount + 1;
      const nextEventSeq = Number(data.lastEventSequence ?? 1) + 1;
      const eventId = randomUUID();
      const invoiceId = randomUUID();
      const sourceRef = {
        productKey: 'gym',
        resourceType: 'membership_cycle',
        resourceId: `${params.membershipId}_cycle_${nextRenewalCount}`,
        membershipId: params.membershipId,
        planId: targetPlanId,
        periodStart: renewalPeriod.periodStart,
        periodEnd: renewalPeriod.periodEnd,
      };
      const sourceLockId = buildBillingSourceLockId(sourceRef);
      const sourceLockRef = db.doc(
        `tenants/${params.tenantId}/billingSourceLocks/${sourceLockId}`
      );

      const yearMonth = datePolicy.effectiveDate.slice(0, 7).replace('-', '');
      const sequenceKey = `${branchId}__INV__${yearMonth}`;
      const sequenceRef = db.doc(
        `tenants/${params.tenantId}/billingSequences/${sequenceKey}`
      );
      const accountKey = buildCustomerBillingAccountKey(
        customerId,
        branchId,
        currency
      );
      const accountRef = db.doc(
        `tenants/${params.tenantId}/customerBillingAccounts/${accountKey}`
      );

      const initialPay = params.input.initialPayment;
      const externalTxId = initialPay?.externalTransactionId?.trim() || null;
      const providerScope =
        initialPay && externalTxId
          ? initialPay.providerScope?.trim() ||
            `${branchId}:${initialPay.method}`
          : null;
      const extRefKey =
        externalTxId && providerScope
          ? buildExternalReferenceKey(providerScope, externalTxId)
          : null;
      const extRefDoc = extRefKey
        ? db.doc(
            `tenants/${params.tenantId}/billingExternalRefIndex/${extRefKey}`
          )
        : null;

      const [sequenceSnap, accountSnap, sourceLockSnap, extRefSnap] =
        await Promise.all([
          tx.get(sequenceRef),
          tx.get(accountRef),
          tx.get(sourceLockRef),
          extRefDoc ? tx.get(extRefDoc) : Promise.resolve(null),
        ]);

      if (sourceLockSnap.exists) {
        throw new ConflictException({
          code: 'DUPLICATE_BILLING_SOURCE',
          message: 'This membership renewal cycle has already been billed',
        });
      }
      if (extRefSnap && extRefSnap.exists) {
        const refStatus = String(extRefSnap.get('status') ?? 'active');
        throw new ConflictException({
          code: 'DUPLICATE_EXTERNAL_REFERENCE',
          message:
            refStatus === 'reversed'
              ? 'External transaction reference belongs to a previously reversed payment and cannot be reused'
              : 'A payment with this providerScope and externalTransactionId has already been recorded',
        });
      }

      const nextSequence =
        (sequenceSnap.exists &&
        typeof sequenceSnap.get('lastSequence') === 'number'
          ? (sequenceSnap.get('lastSequence') as number)
          : 0) + 1;
      const invoiceNumber = formatSequentialInvoiceNumber({
        prefix: 'INV',
        branchCode,
        effectiveDate: datePolicy.effectiveDate,
        sequence: nextSequence,
      });
      const invNumRef = db.doc(
        `tenants/${params.tenantId}/billingInvoiceNumberIndex/${invoiceNumber}`
      );
      const invNumSnap = await tx.get(invNumRef);
      if (invNumSnap.exists) {
        throw new ConflictException({
          code: 'INVOICE_NUMBER_COLLISION',
          message: 'Generated invoice number already exists',
        });
      }

      const capturedAtIso = nowDate.toISOString();
      const planSnapshot: GymMembershipPlanSnapshot = {
        planId: targetPlanId,
        name: String(planSnap.get('name') ?? ''),
        category:
          typeof planSnap.get('category') === 'string' &&
          String(planSnap.get('category')).trim()
            ? String(planSnap.get('category'))
            : null,
        durationMonths,
        priceMinor: planPriceMinor,
        currency,
        features: Array.isArray(planSnap.get('features'))
          ? (planSnap.get('features') as unknown[]).filter(
              (item): item is string => typeof item === 'string'
            )
          : [],
        capturedAt: capturedAtIso,
      };

      const prevAcc = accountSnap.exists
        ? (accountSnap.data() as Record<string, unknown>)
        : {};
      let ledgerSequence =
        typeof prevAcc.ledgerSequence === 'number' ? prevAcc.ledgerSequence : 0;
      let receivableMinor = safeAddMinor(
        Number(prevAcc.receivableMinor ?? 0),
        totals.totalMinor
      );
      let creditBalanceMinor = Number(prevAcc.creditBalanceMinor ?? 0);
      const deferredRevenueMinor = safeAddMinor(
        Number(prevAcc.deferredRevenueMinor ?? 0),
        totals.taxableTotalMinor
      );
      const taxLiabilityMinor = safeAddMinor(
        Number(prevAcc.taxLiabilityMinor ?? 0),
        totals.taxTotalMinor
      );
      let cashCollectedMinor = Number(prevAcc.cashCollectedMinor ?? 0);
      const cashRefundedMinor = Number(prevAcc.cashRefundedMinor ?? 0);
      const earnedRevenueMinor = Number(prevAcc.earnedRevenueMinor ?? 0);
      const totalCreditedMinor = Number(prevAcc.totalCreditedMinor ?? 0);
      const totalInvoicedMinor = safeAddMinor(
        Number(prevAcc.totalInvoicedMinor ?? 0),
        totals.totalMinor
      );

      let allocatedToInvoice = 0;
      let unallocatedToCredit = 0;
      let paymentRecord: PaymentRecord | null = null;
      const paymentId = initialPay ? randomUUID() : null;

      if (initialPay && paymentId) {
        allocatedToInvoice = Math.min(
          initialPay.amountMinor,
          totals.totalMinor
        );
        unallocatedToCredit = safeSubMinor(
          initialPay.amountMinor,
          allocatedToInvoice
        );
        receivableMinor = safeSubMinor(receivableMinor, allocatedToInvoice);
        creditBalanceMinor = safeAddMinor(
          creditBalanceMinor,
          unallocatedToCredit
        );
        cashCollectedMinor = safeAddMinor(
          cashCollectedMinor,
          initialPay.amountMinor
        );

        paymentRecord = {
          paymentId,
          tenantId: params.tenantId,
          branchId,
          branchTimeZone,
          customerId,
          accountKey,
          currency,
          amountMinor: initialPay.amountMinor,
          method: initialPay.method,
          effectiveDate: datePolicy.effectiveDate,
          providerScope,
          externalTransactionId: externalTxId,
          gatewayConfirmed: initialPay.gatewayConfirmed === true,
          notes: `Renewal payment for gym membership ${params.membershipId} (cycle ${nextRenewalCount})`,
          backdated: datePolicy.backdated,
          backdateReason: auth.backdateReason,
          recordedByUid: params.actorUid,
          postedAt: nowDate.toISOString(),
          status: 'posted',
          allocatedMinor: allocatedToInvoice,
          refundedMinor: 0,
          unallocatedCreditMinor: unallocatedToCredit,
          version: 1,
          reversedAt: null,
          reversedByUid: null,
          reverseReason: null,
        };
      }

      const invoiceBalanceDue = safeSubMinor(
        totals.totalMinor,
        allocatedToInvoice
      );
      const invoiceStatus: InvoiceStatus =
        invoiceBalanceDue === 0
          ? 'paid'
          : allocatedToInvoice > 0
            ? 'partially_paid'
            : 'issued';

      const invoiceDoc = {
        invoiceId,
        invoiceNumber,
        tenantId: params.tenantId,
        branchId,
        branchTimeZone,
        customerId,
        accountKey,
        currency,
        effectiveDate: datePolicy.effectiveDate,
        dueDate: datePolicy.effectiveDate,
        recognitionEndDate: computeInvoiceRecognitionEndDate({
          effectiveDate: datePolicy.effectiveDate,
          sourceRef,
          lineItems: totals.lineItems,
        }),
        hasRecognitionEndDate: true,
        issuerSnapshot: {
          tenantName: actor.tenant.name,
          branchName,
          branchCode,
          branchLocation,
        },
        customerSnapshot: {
          customerId,
          fullName: String(customerSnap.get('fullName') ?? ''),
        },
        lineItems: totals.lineItems,
        subtotalMinor: totals.subtotalMinor,
        discountTotalMinor: totals.discountTotalMinor,
        taxableTotalMinor: totals.taxableTotalMinor,
        taxTotalMinor: totals.taxTotalMinor,
        taxSummary: totals.taxSummary,
        totalMinor: totals.totalMinor,
        sourceRef,
        notes:
          auth.complimentaryReason ??
          auth.unpaidActivationReason ??
          auth.discountReason ??
          null,
        backdated: datePolicy.backdated,
        backdateReason: auth.backdateReason,
        issuedByUid: params.actorUid,
        issuedAt: now,
      };

      const invoiceProjectionDoc = {
        invoiceId,
        tenantId: params.tenantId,
        branchId,
        customerId,
        accountKey,
        currency,
        effectiveDate: datePolicy.effectiveDate,
        issuedAt: now,
        status: invoiceStatus,
        allocatedMinor: allocatedToInvoice,
        creditedMinor: 0,
        balanceDueMinor: invoiceBalanceDue,
        version: initialPay ? 2 : 1,
        voidedAt: null,
        voidedByUid: null,
        voidReason: null,
        updatedAt: now,
      };

      const invoiceRecord: InvoiceRecord = {
        ...invoiceDoc,
        issuedAt: nowDate.toISOString(),
        status: invoiceStatus,
        allocatedMinor: allocatedToInvoice,
        creditedMinor: 0,
        balanceDueMinor: invoiceBalanceDue,
        version: invoiceProjectionDoc.version,
        voidedAt: null,
        voidedByUid: null,
        voidReason: null,
      };

      const updatedMembershipData = {
        ...data,
        planId: targetPlanId,
        planSnapshot,
        status: renewalPeriod.nextStoredStatus,
        startDate: renewalPeriod.nextStartDate,
        endDate: renewalPeriod.nextEndDate,
        renewalCount: nextRenewalCount,
        lastEventSequence: nextEventSeq,
        updatedByUid: params.actorUid,
        updatedAt: now,
      };
      const membershipRecord = mapMembership(
        params.tenantId,
        params.membershipId,
        updatedMembershipData,
        nowDate
      );

      tx.set(sequenceRef, {
        sequenceKey,
        tenantId: params.tenantId,
        branchId,
        yearMonth,
        lastSequence: nextSequence,
        updatedAt: now,
      });
      tx.create(invNumRef, {
        invoiceNumber,
        invoiceId,
        branchId,
        createdAt: now,
      });
      tx.create(sourceLockRef, {
        lockId: sourceLockId,
        invoiceId,
        sourceRef,
        createdAt: now,
      });
      tx.create(
        db.doc(`tenants/${params.tenantId}/invoices/${invoiceId}`),
        invoiceDoc
      );
      tx.create(
        db.doc(`tenants/${params.tenantId}/invoiceProjections/${invoiceId}`),
        invoiceProjectionDoc
      );

      if (totals.totalMinor > 0) {
        ledgerSequence += 1;
        const entryId = randomUUID();
        tx.create(
          db.doc(`tenants/${params.tenantId}/ledgerEntries/${entryId}`),
          {
            entryId,
            tenantId: params.tenantId,
            branchId,
            customerId,
            accountKey,
            currency,
            sequence: ledgerSequence,
            sourceType: 'invoice_issued',
            sourceId: invoiceId,
            effectiveDate: datePolicy.effectiveDate,
            postedAt: now,
            actorUid: params.actorUid,
            requestId: params.requestId,
            description: `Issued invoice ${invoiceNumber} for gym renewal cycle ${nextRenewalCount}`,
            lines: buildInvoiceIssuedJournalLines({
              invoiceId,
              taxableTotalMinor: totals.taxableTotalMinor,
              taxSummary: totals.taxSummary,
              totalMinor: totals.totalMinor,
            }),
          }
        );
      }

      if (initialPay && paymentId && paymentRecord) {
        if (extRefDoc && extRefKey && externalTxId && providerScope) {
          tx.create(extRefDoc, {
            extRefKey,
            providerScope,
            externalTransactionId: externalTxId,
            paymentId,
            branchId,
            status: 'active' as const,
            createdAt: now,
          });
        }
        tx.create(db.doc(`tenants/${params.tenantId}/payments/${paymentId}`), {
          paymentId,
          tenantId: params.tenantId,
          branchId,
          branchTimeZone,
          customerId,
          accountKey,
          currency,
          amountMinor: initialPay.amountMinor,
          method: initialPay.method,
          providerScope,
          externalTransactionId: externalTxId,
          gatewayConfirmed: initialPay.gatewayConfirmed === true,
          effectiveDate: datePolicy.effectiveDate,
          backdated: datePolicy.backdated,
          backdateReason: auth.backdateReason,
          notes: paymentRecord.notes,
          recordedByUid: params.actorUid,
          postedAt: now,
        });
        tx.create(
          db.doc(`tenants/${params.tenantId}/paymentProjections/${paymentId}`),
          {
            paymentId,
            tenantId: params.tenantId,
            branchId,
            customerId,
            accountKey,
            currency,
            effectiveDate: datePolicy.effectiveDate,
            postedAt: now,
            status: 'posted',
            allocatedMinor: allocatedToInvoice,
            unallocatedCreditMinor: unallocatedToCredit,
            remainingCreditMinor: unallocatedToCredit,
            refundedMinor: 0,
            reversedAt: null,
            reversedByUid: null,
            reverseReason: null,
            version: 1,
            updatedAt: now,
          }
        );
        if (allocatedToInvoice > 0) {
          const allocationId = randomUUID();
          tx.create(
            db.doc(
              `tenants/${params.tenantId}/paymentAllocations/${allocationId}`
            ),
            {
              allocationId,
              tenantId: params.tenantId,
              branchId,
              customerId,
              accountKey,
              currency,
              invoiceId,
              paymentId,
              kind: 'payment',
              amountMinor: allocatedToInvoice,
              effectiveDate: datePolicy.effectiveDate,
              postedAt: now,
              actorUid: params.actorUid,
            }
          );
        }
        ledgerSequence += 1;
        const payEntryId = randomUUID();
        tx.create(
          db.doc(`tenants/${params.tenantId}/ledgerEntries/${payEntryId}`),
          {
            entryId: payEntryId,
            tenantId: params.tenantId,
            branchId,
            customerId,
            accountKey,
            currency,
            sequence: ledgerSequence,
            sourceType: 'payment_posted' as const,
            sourceId: paymentId,
            effectiveDate: datePolicy.effectiveDate,
            postedAt: now,
            actorUid: params.actorUid,
            requestId: params.requestId,
            description: `Renewal payment for invoice ${invoiceNumber}`,
            lines: buildPaymentPostedJournalLines({
              paymentId,
              amountMinor: initialPay.amountMinor,
              allocations:
                allocatedToInvoice > 0
                  ? [{ invoiceId, amountMinor: allocatedToInvoice }]
                  : [],
              unallocatedCreditMinor: unallocatedToCredit,
            }),
          }
        );
      }

      tx.set(accountRef, {
        accountKey,
        tenantId: params.tenantId,
        customerId,
        branchId,
        currency,
        receivableMinor,
        creditBalanceMinor,
        deferredRevenueMinor,
        earnedRevenueMinor,
        taxLiabilityMinor,
        cashCollectedMinor,
        cashRefundedMinor,
        totalInvoicedMinor,
        totalCreditedMinor,
        ledgerSequence,
        version:
          (typeof prevAcc.version === 'number' ? prevAcc.version : 0) + 1,
        updatedAt: now,
      });

      tx.update(membershipRef, {
        planId: targetPlanId,
        planSnapshot,
        status: renewalPeriod.nextStoredStatus,
        startDate: renewalPeriod.nextStartDate,
        endDate: renewalPeriod.nextEndDate,
        renewalCount: nextRenewalCount,
        lastEventSequence: nextEventSeq,
        updatedByUid: params.actorUid,
        updatedAt: now,
      });

      const renewBillingEventPayload = {
        eventId,
        membershipId: params.membershipId,
        tenantId: params.tenantId,
        customerId,
        branchId,
        sequence: nextEventSeq,
        kind: 'renewed' as const,
        planSnapshot,
        periodStart: renewalPeriod.periodStart,
        periodEnd: renewalPeriod.periodEnd,
        effectiveDate: datePolicy.effectiveDate,
        previousEndDate: currentEndDate,
        reason:
          params.input.reason?.trim() ??
          auth.complimentaryReason ??
          auth.unpaidActivationReason ??
          null,
        actorUid: params.actorUid,
        createdAt: now,
      };
      tx.create(
        db.doc(
          `tenants/${params.tenantId}/gymMemberships/${params.membershipId}/events/${eventId}`
        ),
        renewBillingEventPayload
      );
      tx.create(
        db.doc(`tenants/${params.tenantId}/gymMembershipHistory/${eventId}`),
        renewBillingEventPayload
      );

      const auditId = randomUUID();
      tx.create(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
        eventId: auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action: 'gym.membership.renewed_and_billed',
        targetType: 'gymMembership',
        targetId: params.membershipId,
        requestId: params.requestId,
        metadata: {
          actorRole: actor.role.roleId,
          branchId,
          customerId,
          planId: targetPlanId,
          renewalCount: nextRenewalCount,
          mode,
          invoiceId,
          invoiceNumber,
          paymentId,
          currency,
          effectiveDate: datePolicy.effectiveDate,
          activationBasis: auth.activationBasis,
          invoiceTotalMinor: totals.totalMinor,
          initialPaymentMinor: initialPay?.amountMinor ?? 0,
        },
        createdAt: now,
      });

      const responseBody = {
        membership: membershipRecord,
        invoice: invoiceRecord,
        payment: paymentRecord,
        activationBasis: auth.activationBasis,
      };
      tx.set(idemRef, {
        scopeKey,
        requestHash,
        responseStatus: 200,
        responseBody,
        createdAt: now,
        expiresAt: Timestamp.fromMillis(now.toMillis() + IDEMPOTENCY_TTL_MS),
      });

      return { ...responseBody, replayed: false };
    });
  }

  async recordCorrectionImpact(params: {
    tenantId: string;
    membershipId: string;
    actorUid: string;
    requestId: string;
    idempotencyKey: string;
    input: {
      decision: MembershipCorrectionImpactDecision;
      reason: string;
      invoiceId?: string;
      paymentId?: string;
      creditNoteId?: string;
      refundId?: string;
    };
  }): Promise<{
    membership: GymMembershipRecord;
    decision: MembershipCorrectionImpactDecision;
    historyEvent: GymMembershipHistoryEvent;
    replayed: boolean;
  }> {
    const db = this.firebase.firestore;
    const scopeKey = computeIdempotencyScopeHash({
      actorUid: params.actorUid,
      routeKey:
        'POST /v1/tenants/:tenantId/gym/memberships/:membershipId/correction-impact',
      scopeId: `${params.tenantId}:${params.membershipId}`,
      idempotencyKey: params.idempotencyKey,
    });
    const requestHash = computeCanonicalRequestHash(params.input);
    const idemRef = db.doc(`idempotencyKeys/${scopeKey}`);

    return db.runTransaction(async (tx) => {
      const now = Timestamp.now();
      const nowDate = now.toDate();
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'gym:memberships:write'
      );

      const membershipRef = db.doc(
        `tenants/${params.tenantId}/gymMemberships/${params.membershipId}`
      );
      const [idemSnap, membershipSnap] = await Promise.all([
        tx.get(idemRef),
        tx.get(membershipRef),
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
          membership: GymMembershipRecord;
          decision: MembershipCorrectionImpactDecision;
          historyEvent: GymMembershipHistoryEvent;
        };
        return { ...stored, replayed: true };
      }

      if (!membershipSnap.exists) {
        if (actor.membership.scope.type !== 'tenant') {
          throw new ForbiddenException({
            code: 'FORBIDDEN',
            message: 'Membership is outside caller scope',
          });
        }
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Gym membership not found',
        });
      }

      const data = membershipSnap.data() as Record<string, unknown>;
      const branchId = String(data.branchId ?? '');
      const customerId = String(data.customerId ?? '');
      if (
        !scopeCovers(actor.membership.scope, {
          type: 'branches',
          branchIds: [branchId],
        })
      ) {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Membership is outside caller branch scope',
        });
      }

      const refsToVerify: Array<{
        label: string;
        ref: FirebaseFirestore.DocumentReference;
      }> = [];
      if (params.input.invoiceId) {
        refsToVerify.push({
          label: 'invoice',
          ref: db.doc(
            `tenants/${params.tenantId}/invoices/${params.input.invoiceId}`
          ),
        });
      }
      if (params.input.paymentId) {
        refsToVerify.push({
          label: 'payment',
          ref: db.doc(
            `tenants/${params.tenantId}/payments/${params.input.paymentId}`
          ),
        });
      }
      if (params.input.creditNoteId) {
        refsToVerify.push({
          label: 'creditNote',
          ref: db.doc(
            `tenants/${params.tenantId}/creditNotes/${params.input.creditNoteId}`
          ),
        });
      }
      if (params.input.refundId) {
        refsToVerify.push({
          label: 'refund',
          ref: db.doc(
            `tenants/${params.tenantId}/refunds/${params.input.refundId}`
          ),
        });
      }

      const verifiedSnaps = await Promise.all(
        refsToVerify.map((item) => tx.get(item.ref))
      );
      for (let i = 0; i < verifiedSnaps.length; i += 1) {
        const snap = verifiedSnaps[i];
        const target = refsToVerify[i];
        if (
          !snap ||
          !target ||
          !snap.exists ||
          String(snap.get('customerId') ?? '') !== customerId
        ) {
          throw new NotFoundException({
            code: 'NOT_FOUND',
            message: `Referenced ${target?.label ?? 'financial record'} was not found for this customer`,
          });
        }
      }

      const nextEventSeq = Number(data.lastEventSequence ?? 1) + 1;
      const eventId = randomUUID();
      const updatedData: Record<string, unknown> = {
        ...data,
        lastEventSequence: nextEventSeq,
        updatedByUid: params.actorUid,
        updatedAt: now,
      };

      if (params.input.decision === 'cancel_membership') {
        if (data.status === 'canceled') {
          throw new ConflictException({
            code: 'CONFLICT',
            message: 'Membership is already canceled',
          });
        }
        updatedData.status = 'canceled';
        updatedData.canceledAt = now;
        updatedData.canceledByUid = params.actorUid;
        updatedData.cancelReason = params.input.reason;
      }

      const membershipRecord = mapMembership(
        params.tenantId,
        params.membershipId,
        updatedData,
        nowDate
      );

      const historyEvent: GymMembershipHistoryEvent = {
        eventId,
        membershipId: params.membershipId,
        tenantId: params.tenantId,
        customerId,
        branchId,
        sequence: nextEventSeq,
        kind: 'correction_impact_reviewed',
        planSnapshot: null,
        periodStart: null,
        periodEnd: null,
        previousEndDate: String(data.endDate ?? ''),
        reason: `[${params.input.decision}] ${params.input.reason}`,
        actorUid: params.actorUid,
        createdAt: nowDate.toISOString(),
      };

      tx.update(membershipRef, {
        status: updatedData.status,
        canceledAt: updatedData.canceledAt ?? null,
        canceledByUid: updatedData.canceledByUid ?? null,
        cancelReason: updatedData.cancelReason ?? null,
        lastEventSequence: nextEventSeq,
        updatedByUid: params.actorUid,
        updatedAt: now,
      });

      tx.create(
        db.doc(
          `tenants/${params.tenantId}/gymMemberships/${params.membershipId}/events/${eventId}`
        ),
        {
          eventId,
          membershipId: params.membershipId,
          tenantId: params.tenantId,
          customerId,
          branchId,
          sequence: nextEventSeq,
          kind: 'correction_impact_reviewed',
          planSnapshot: null,
          periodStart: null,
          periodEnd: null,
          previousEndDate: String(data.endDate ?? ''),
          reason: historyEvent.reason,
          actorUid: params.actorUid,
          createdAt: now,
        }
      );

      const auditId = randomUUID();
      tx.create(db.doc(`tenants/${params.tenantId}/auditLogs/${auditId}`), {
        eventId: auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action: 'gym.membership.correction_impact_recorded',
        targetType: 'gymMembership',
        targetId: params.membershipId,
        requestId: params.requestId,
        metadata: {
          actorRole: actor.role.roleId,
          branchId,
          customerId,
          decision: params.input.decision,
          invoiceId: params.input.invoiceId ?? null,
          paymentId: params.input.paymentId ?? null,
          creditNoteId: params.input.creditNoteId ?? null,
          refundId: params.input.refundId ?? null,
          hasReason: true,
        },
        createdAt: now,
      });

      const responseBody = {
        membership: membershipRecord,
        decision: params.input.decision,
        historyEvent,
      };
      tx.set(idemRef, {
        scopeKey,
        requestHash,
        responseStatus: 200,
        responseBody,
        createdAt: now,
        expiresAt: Timestamp.fromMillis(now.toMillis() + IDEMPOTENCY_TTL_MS),
      });

      return { ...responseBody, replayed: false };
    });
  }

  async previewCheckout(params: {
    tenantId: string;
    actorScope: TenantScope;
    input: {
      mode: 'enroll' | 'renew';
      customerId?: string;
      membershipId?: string;
      planId?: string;
      startDate?: string;
      renewalMode?: MembershipRenewalMode;
      effectiveDate?: string;
      taxMode?: TaxMode;
      taxComponents?: TaxComponentInput[];
      discountMinor?: number;
      complimentary?: boolean;
      initialPaymentAmountMinor?: number;
      additionalCatalogItems?: CatalogSelectionInput[];
      waivedCatalogItemIds?: string[];
    };
  }): Promise<GymMembershipCheckoutPreview> {
    const db = this.firebase.firestore;
    const nowDate = new Date();
    const warnings: string[] = [];
    let allowed = true;

    let customerId = params.input.customerId ?? '';
    let branchId = '';
    let targetPlanId = params.input.planId ?? '';
    let currentMembershipData: Record<string, unknown> | null = null;

    if (params.input.mode === 'renew') {
      if (!params.input.membershipId) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'membershipId is required for renewal checkout preview',
        });
      }
      const memSnap = await db
        .doc(
          `tenants/${params.tenantId}/gymMemberships/${params.input.membershipId}`
        )
        .get();
      if (!memSnap.exists) {
        if (params.actorScope.type !== 'tenant') {
          throw new ForbiddenException({
            code: 'FORBIDDEN',
            message: 'Membership is outside caller scope',
          });
        }
        throw new NotFoundException({
          code: 'NOT_FOUND',
          message: 'Gym membership not found',
        });
      }
      currentMembershipData = memSnap.data() as Record<string, unknown>;
      customerId = String(currentMembershipData.customerId ?? '');
      branchId = String(currentMembershipData.branchId ?? '');
      if (!targetPlanId) {
        targetPlanId = String(currentMembershipData.planId ?? '');
      }
    } else {
      if (!customerId) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'customerId is required for enrollment checkout preview',
        });
      }
      if (!targetPlanId) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'planId is required for enrollment checkout preview',
        });
      }
    }

    const [customerSnap, planSnap] = await Promise.all([
      db.doc(`tenants/${params.tenantId}/customers/${customerId}`).get(),
      db.doc(`tenants/${params.tenantId}/gymPlans/${targetPlanId}`).get(),
    ]);

    if (!customerSnap.exists) {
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

    if (!branchId) {
      branchId = String(customerSnap.get('branchId') ?? '');
    }
    if (
      !scopeCovers(params.actorScope, {
        type: 'branches',
        branchIds: [branchId],
      })
    ) {
      throw new ForbiddenException({
        code: 'FORBIDDEN',
        message: 'Customer is outside caller branch scope',
      });
    }

    if (!planSnap.exists) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Gym plan not found',
      });
    }

    const branchSnap = await db
      .doc(`tenants/${params.tenantId}/branches/${branchId}`)
      .get();
    if (!branchSnap.exists) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Branch not found',
      });
    }

    const branchTimeZone =
      typeof branchSnap.get('timezone') === 'string' &&
      String(branchSnap.get('timezone')).trim()
        ? String(branchSnap.get('timezone'))
        : 'UTC';
    const currency = String(branchSnap.get('currency') ?? 'USD').toUpperCase();

    if (customerSnap.get('status') !== 'active') {
      allowed = false;
      warnings.push('Archived customers cannot be enrolled or renewed.');
    }
    if (branchSnap.get('status') !== 'active') {
      allowed = false;
      warnings.push('Customer branch must be active.');
    }

    const planBranchId =
      typeof planSnap.get('branchId') === 'string' &&
      String(planSnap.get('branchId')).trim()
        ? String(planSnap.get('branchId'))
        : null;
    const planCurrency = String(
      planSnap.get('currency') ?? currency
    ).toUpperCase();
    const planStatus: GymPlanStatus =
      planSnap.get('status') === 'archived' ? 'archived' : 'active';
    const eligibility = evaluatePlanEligibilityForBranch({
      planBranchId,
      planCurrency,
      planStatus,
      targetBranchId: branchId,
      targetBranchCurrency: currency,
    });
    if (!eligibility.eligible) {
      allowed = false;
      warnings.push(eligibility.message ?? 'Plan is not eligible for branch.');
    }

    const planPriceMinor = Number(planSnap.get('priceMinor') ?? 0);
    const durationMonths = Number(planSnap.get('durationMonths') ?? 1);
    const planName = String(planSnap.get('name') ?? '');

    let startDate = '';
    let endDate = '';
    let forfeitedDays = 0;

    let isFirstEnrollment = false;
    if (params.input.mode === 'enroll') {
      const existingSnap = await db
        .collection(`tenants/${params.tenantId}/gymMemberships`)
        .where('customerId', '==', customerId)
        .get();
      const existingMemberships = existingSnap.docs.map((doc) => ({
        status: (doc.get('status') === 'scheduled' ||
        doc.get('status') === 'canceled'
          ? doc.get('status')
          : 'active') as StoredMembershipStatus,
        startDate: String(doc.get('startDate') ?? ''),
        endDate: String(doc.get('endDate') ?? ''),
      }));
      isFirstEnrollment = !existingMemberships.some(
        (m) => m.status !== 'canceled'
      );
      if (
        hasOverlappingCurrentMembership({
          existingMemberships,
          branchTimeZone,
          now: nowDate,
        })
      ) {
        allowed = false;
        warnings.push(
          'Customer already has an active or scheduled membership. Renew or cancel it instead.'
        );
      }

      const period = computeEnrollmentPeriod({
        durationMonths,
        branchTimeZone,
        startDate: params.input.startDate,
        now: nowDate,
      });
      startDate = period.startDate;
      endDate = period.endDate;
    } else if (currentMembershipData) {
      const currentStatus = String(currentMembershipData.status ?? 'active');
      if (currentStatus === 'canceled') {
        allowed = false;
        warnings.push('Canceled memberships cannot be renewed.');
      }
      const renewalMode: MembershipRenewalMode =
        params.input.renewalMode ?? 'extend';
      const currentStartDate = String(currentMembershipData.startDate ?? '');
      const currentEndDate = String(currentMembershipData.endDate ?? '');
      const period = computeRenewalPeriod({
        currentStartDate,
        currentEndDate,
        durationMonths,
        branchTimeZone,
        mode: renewalMode,
        now: nowDate,
      });
      startDate = period.periodStart;
      endDate = period.periodEnd;
      if (renewalMode === 'restart_from_today') {
        forfeitedDays = computeForfeitedDaysOnRestart({
          currentEndDate,
          branchTimeZone,
          now: nowDate,
        });
        if (forfeitedDays > 0) {
          warnings.push(
            `Restarting from today forfeits ${forfeitedDays} remaining ${forfeitedDays === 1 ? 'day' : 'days'} from the current cycle.`
          );
        }
      }
    }

    const isComplimentary = params.input.complimentary === true;
    const rawDiscountMinor = isComplimentary
      ? planPriceMinor
      : Math.min(params.input.discountMinor ?? 0, planPriceMinor);

    if (
      !isComplimentary &&
      params.input.discountMinor !== undefined &&
      params.input.discountMinor > planPriceMinor
    ) {
      allowed = false;
      warnings.push('Discount cannot exceed plan price.');
    }

    const branchCatalogSnap = await db
      .collection(`tenants/${params.tenantId}/catalogItems`)
      .where('branchId', '==', branchId)
      .get();
    const branchCatalogItems = branchCatalogSnap.docs.map((doc) =>
      mapCatalogItem(
        params.tenantId,
        doc.id,
        doc.data() as Record<string, unknown>
      )
    );
    const catalogResolution = this.resolveCheckoutCatalogItems({
      branchCatalogItems,
      trigger: params.input.mode,
      isFirstEnrollment,
      complimentary: isComplimentary,
      additionalCatalogItems: params.input.additionalCatalogItems,
      waivedCatalogItemIds: params.input.waivedCatalogItemIds,
      strictValidation: false,
    });
    warnings.push(...catalogResolution.warnings);

    const taxOpts = normalizeTaxOptions(params.input);
    const totals = calculateInvoiceTotals([
      {
        description: `${planName} (${startDate} to ${endDate})`,
        quantity: 1,
        unitPriceMinor: planPriceMinor,
        discountMinor: rawDiscountMinor,
        taxMode: taxOpts.taxMode,
        taxComponents: taxOpts.taxComponents,
      },
      ...catalogResolution.catalogLineInputs,
    ]);

    const previewLineItems: GymMembershipCheckoutLineItem[] =
      totals.lineItems.map((line, index) => {
        if (index === 0) {
          return {
            description: line.description,
            quantity: line.quantity,
            unitPriceMinor: line.unitPriceMinor,
            discountMinor: line.discountMinor,
            taxMinor: line.taxMinor,
            totalMinor: line.totalMinor,
            source: 'membership_plan',
            catalogItemId: null,
            itemType: null,
            mandatory: true,
          };
        }
        const meta = catalogResolution.catalogLineMeta[index - 1];
        return {
          description: line.description,
          quantity: line.quantity,
          unitPriceMinor: line.unitPriceMinor,
          discountMinor: line.discountMinor,
          taxMinor: line.taxMinor,
          totalMinor: line.totalMinor,
          source: meta?.source ?? 'catalog_manual',
          catalogItemId: meta?.catalogItemId ?? null,
          itemType: meta?.itemType ?? null,
          mandatory: meta?.mandatory ?? false,
        };
      });

    const payableMinor = isComplimentary ? 0 : totals.totalMinor;
    const initialPaymentMinor = isComplimentary
      ? 0
      : (params.input.initialPaymentAmountMinor ?? 0);
    const remainingBalanceMinor =
      initialPaymentMinor >= payableMinor
        ? 0
        : safeSubMinor(payableMinor, initialPaymentMinor);
    const overpaymentCreditMinor =
      initialPaymentMinor > payableMinor
        ? safeSubMinor(initialPaymentMinor, payableMinor)
        : 0;

    if (overpaymentCreditMinor > 0) {
      warnings.push(
        'Payment exceeds invoice total; the excess will be recorded as customer account credit.'
      );
    }

    const accountKey = buildCustomerBillingAccountKey(
      customerId,
      branchId,
      currency
    );
    const accountSnap = await db
      .doc(`tenants/${params.tenantId}/customerBillingAccounts/${accountKey}`)
      .get();
    const customerCreditBalanceMinor = accountSnap.exists
      ? Math.max(0, Number(accountSnap.get('creditBalanceMinor') ?? 0))
      : 0;

    return {
      mode: params.input.mode,
      branchId,
      branchTimeZone,
      currency,
      isFirstEnrollment,
      plan: {
        planId: targetPlanId,
        name: planName,
        durationMonths,
        priceMinor: planPriceMinor,
      },
      period: {
        startDate,
        endDate,
        forfeitedDays,
      },
      lineItems: previewLineItems,
      automaticCatalogItems: catalogResolution.automaticCatalogItems,
      pricing: {
        subtotalMinor: totals.subtotalMinor,
        discountMinor: totals.discountTotalMinor,
        taxableMinor: totals.taxableTotalMinor,
        taxTotalMinor: totals.taxTotalMinor,
        taxMode: taxOpts.taxMode,
        taxSummary: totals.taxSummary,
        totalMinor: totals.totalMinor,
        payableMinor,
        initialPaymentMinor,
        remainingBalanceMinor,
        overpaymentCreditMinor,
      },
      customerCreditBalanceMinor,
      eligibility: {
        allowed,
        warnings,
      },
    };
  }
}
