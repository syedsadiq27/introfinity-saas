import { createHash, randomUUID } from 'node:crypto';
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
  buildCustomerBillingAccountKey,
  buildOpeningBalanceLedgerLines,
  safeAddMinor,
} from '../../business/billing/billing-policy';
import { todayInTimeZone } from '../../business/branches/branch-policy';
import {
  buildCustomerSearchIndexFields,
  DEFAULT_PHOTO_CROP,
} from '../../business/customers/customer-policy';
import {
  CORE_IMPORT_FIELD_SPECS,
  computeImportFileFingerprint,
  computeImportFinancialControlTotals,
  computeImportRowFingerprint,
  extractMappedFields,
  normalizeLookupKey,
  normalizeSourceSystem,
  validateBranchImportRow,
  validateColumnMapping,
  validateCustomerImportRow,
  validateHistoricalPaymentImportRow,
  validateOpeningBalanceImportRow,
  type BranchLookupItem,
  type CustomerLookupItem,
} from '../../business/imports/import-policy';
import type {
  CoreImportType,
  DataMovementActivityRecord,
  ImportColumnMapping,
  ImportFieldError,
  ImportFinancialControlTotal,
  ImportJobRecord,
  ImportOptions,
  ImportRowPreview,
  ImportRowResult,
  ImportSubmittedRow,
  ImportSummary,
  NormalizedBranchRow,
  NormalizedCustomerRow,
  NormalizedHistoricalPaymentRow,
  NormalizedOpeningBalanceRow,
  PlatformTenantBranchOption,
} from '../../business/imports/import.types';
import {
  computeCanonicalRequestHash,
  computeIdempotencyScopeHash,
} from '../../foundation/tenants/tenant-policy';
import {
  GYM_IMPORT_FIELD_SPECS,
  validateGymCombinedRegisterRow,
  validateGymMembershipImportRow,
  validateGymPlanImportRow,
  type GymImportType,
  type GymPlanLookupItem,
  type NormalizedGymCombinedRegisterRow,
  type NormalizedGymMembershipRow,
  type NormalizedGymPlanRow,
} from '../../products/gym/gym-imports-policy';
import { FirebaseService } from './firebase.service';
import {
  IDEMPOTENCY_TTL_MS,
  isActiveIdempotencyRecord,
  paginateFilteredFirestoreQuery,
  revalidatePlatformActorInTransaction,
  toIsoString,
} from './firestore-helpers';

function hashNaturalKey(parts: string[]): string {
  return createHash('sha256').update(parts.join('::')).digest('hex');
}

function timestampOrFallback(
  iso: string | null | undefined,
  fallback: Timestamp
): Timestamp {
  if (!iso) {
    return fallback;
  }
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return fallback;
  }
  return Timestamp.fromDate(parsed);
}

function mapImportJob(
  tenantId: string,
  jobId: string,
  data: Record<string, unknown>
): ImportJobRecord {
  const summaryRaw = (data.summary ?? {}) as Record<string, unknown>;
  const optionsRaw = (data.options ?? {}) as Record<string, unknown>;
  const totalsRaw = Array.isArray(data.financialControlTotals)
    ? (data.financialControlTotals as ImportFinancialControlTotal[])
    : [];
  return {
    jobId,
    tenantId,
    importType: String(data.importType ?? ''),
    fileName: String(data.fileName ?? ''),
    fileFingerprint: String(data.fileFingerprint ?? ''),
    headers: Array.isArray(data.headers) ? (data.headers as string[]) : [],
    status: String(data.status ?? 'validated') as ImportJobRecord['status'],
    options: {
      dateFormat: String(
        optionsRaw.dateFormat ?? 'YYYY-MM-DD'
      ) as ImportOptions['dateFormat'],
      defaultCountryCode:
        typeof optionsRaw.defaultCountryCode === 'string'
          ? optionsRaw.defaultCountryCode
          : null,
      defaultBranchName:
        typeof optionsRaw.defaultBranchName === 'string'
          ? optionsRaw.defaultBranchName
          : null,
      sourceSystem:
        typeof optionsRaw.sourceSystem === 'string'
          ? optionsRaw.sourceSystem
          : null,
    },
    summary: {
      totalRecords: Number(summaryRaw.totalRecords ?? 0),
      readyCount: Number(summaryRaw.readyCount ?? 0),
      importedCount: Number(summaryRaw.importedCount ?? 0),
      alreadyImportedCount: Number(summaryRaw.alreadyImportedCount ?? 0),
      failedCount: Number(summaryRaw.failedCount ?? 0),
      warningCount: Number(summaryRaw.warningCount ?? 0),
    },
    financialControlTotals: totalsRaw,
    reason: typeof data.reason === 'string' ? data.reason : null,
    createdByUid: String(data.createdByUid ?? 'unknown'),
    executedByUid:
      typeof data.executedByUid === 'string' ? data.executedByUid : null,
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
    completedAt: data.completedAt ? toIsoString(data.completedAt) : null,
  };
}

function mapDataMovementActivity(
  tenantId: string,
  eventId: string,
  data: Record<string, unknown>
): DataMovementActivityRecord {
  const scopeRaw = (data.scope ?? {}) as Record<string, unknown>;
  const countsRaw = (data.recordCounts ?? {}) as Record<string, unknown>;
  return {
    eventId,
    tenantId,
    action: data.action === 'export' ? 'export' : 'import',
    actorUid: String(data.actorUid ?? 'unknown'),
    actorEmail: typeof data.actorEmail === 'string' ? data.actorEmail : null,
    datasets: Array.isArray(data.datasets) ? (data.datasets as string[]) : [],
    format: typeof data.format === 'string' ? data.format : null,
    scope: {
      branchId:
        typeof scopeRaw.branchId === 'string' ? scopeRaw.branchId : null,
      dateFrom:
        typeof scopeRaw.dateFrom === 'string' ? scopeRaw.dateFrom : null,
      dateTo: typeof scopeRaw.dateTo === 'string' ? scopeRaw.dateTo : null,
    },
    reason: String(data.reason ?? ''),
    fileName: String(data.fileName ?? ''),
    fileFingerprint: String(data.fileFingerprint ?? ''),
    recordCounts: {
      total: Number(countsRaw.total ?? 0),
      imported: Number(countsRaw.imported ?? 0),
      alreadyImported: Number(countsRaw.alreadyImported ?? 0),
      failed: Number(countsRaw.failed ?? 0),
      exported: Number(countsRaw.exported ?? 0),
    },
    financialControlTotals: Array.isArray(data.financialControlTotals)
      ? (data.financialControlTotals as ImportFinancialControlTotal[])
      : [],
    outcome:
      data.outcome === 'failed'
        ? 'failed'
        : data.outcome === 'completed_with_errors'
          ? 'completed_with_errors'
          : 'completed',
    referenceId: String(data.referenceId ?? ''),
    createdAt: toIsoString(data.createdAt),
  };
}

@Injectable()
export class ImportRepository {
  constructor(
    @Inject(FirebaseService) private readonly firebase: FirebaseService
  ) {}

  async assertTenantExists(tenantId: string): Promise<{
    tenantId: string;
    enabledProducts: string[];
  }> {
    const db = this.firebase.firestore;
    const [tenantSnap, subSnap] = await Promise.all([
      db.doc(`tenants/${tenantId}`).get(),
      db.doc(`tenants/${tenantId}/subscriptions/current`).get(),
    ]);
    if (!tenantSnap.exists) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Tenant not found.',
      });
    }
    const enabledProducts = Array.isArray(subSnap.get('enabledProducts'))
      ? (subSnap.get('enabledProducts') as string[])
      : [];
    return { tenantId, enabledProducts };
  }

  async listTenantBranchesForDataOps(
    tenantId: string
  ): Promise<PlatformTenantBranchOption[]> {
    await this.assertTenantExists(tenantId);
    const snap = await this.firebase.firestore
      .collection(`tenants/${tenantId}/branches`)
      .get();
    return snap.docs
      .map((doc) => {
        const d = doc.data() as Record<string, unknown>;
        return {
          branchId: doc.id,
          name: String(d.name ?? ''),
          code: String(d.code ?? ''),
          currency: String(d.currency ?? 'USD').toUpperCase(),
          status:
            d.status === 'archived'
              ? ('archived' as const)
              : ('active' as const),
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  private async loadTenantLookups(tenantId: string): Promise<{
    branches: BranchLookupItem[];
    customers: CustomerLookupItem[];
    plans: GymPlanLookupItem[];
    activeMembershipCustomerIds: Set<string>;
    existingReceiptRefKeys: Set<string>;
    existingOpeningBalanceNaturalKeys: Set<string>;
    existingRowLockFingerprints: Set<string>;
    existingExternalIdLocks: Set<string>;
    tenantDefaultCurrency: string;
  }> {
    const db = this.firebase.firestore;
    const [
      branchesSnap,
      customersSnap,
      plansSnap,
      membershipsSnap,
      receiptsSnap,
      openingLocksSnap,
      rowLocksSnap,
      externalIdLocksSnap,
      settingsSnap,
    ] = await Promise.all([
      db.collection(`tenants/${tenantId}/branches`).get(),
      db.collection(`tenants/${tenantId}/customers`).get(),
      db.collection(`tenants/${tenantId}/gymPlans`).get(),
      db.collection(`tenants/${tenantId}/gymMemberships`).get(),
      db.collection(`tenants/${tenantId}/historicalReceipts`).get(),
      db.collection(`tenants/${tenantId}/openingBalanceLocks`).get(),
      db.collection(`tenants/${tenantId}/importRowLocks`).get(),
      db.collection(`tenants/${tenantId}/importExternalIdLocks`).get(),
      db.doc(`tenants/${tenantId}/settings/general`).get(),
    ]);

    const branches: BranchLookupItem[] = branchesSnap.docs.map((doc) => {
      const d = doc.data() as Record<string, unknown>;
      return {
        branchId: doc.id,
        name: String(d.name ?? ''),
        code: String(d.code ?? ''),
        currency: String(d.currency ?? 'USD'),
        timezone: String(d.timezone ?? 'UTC'),
        status: d.status === 'archived' ? 'archived' : 'active',
        externalId:
          typeof d.externalId === 'string' && d.externalId.trim()
            ? d.externalId
            : typeof d.legacyBranchId === 'string' && d.legacyBranchId.trim()
              ? d.legacyBranchId
              : null,
      };
    });

    const customers: CustomerLookupItem[] = customersSnap.docs.map((doc) => {
      const d = doc.data() as Record<string, unknown>;
      return {
        customerId: doc.id,
        branchId: String(d.branchId ?? ''),
        fullName: String(d.fullName ?? ''),
        phone: String(d.phone ?? ''),
        email: typeof d.email === 'string' && d.email.trim() ? d.email : null,
        status: d.status === 'archived' ? 'archived' : 'active',
        externalId:
          typeof d.externalId === 'string' && d.externalId.trim()
            ? d.externalId
            : typeof d.legacyCustomerId === 'string' &&
                d.legacyCustomerId.trim()
              ? d.legacyCustomerId
              : null,
        sourceSystem:
          typeof d.sourceSystem === 'string' && d.sourceSystem.trim()
            ? d.sourceSystem
            : null,
      };
    });

    const plans: GymPlanLookupItem[] = plansSnap.docs.map((doc) => {
      const d = doc.data() as Record<string, unknown>;
      return {
        planId: doc.id,
        branchId:
          typeof d.branchId === 'string' && d.branchId.trim()
            ? d.branchId
            : null,
        name: String(d.name ?? ''),
        category: typeof d.category === 'string' ? d.category : null,
        durationMonths: Number(d.durationMonths ?? 1),
        priceMinor: Number(d.priceMinor ?? 0),
        currency: String(d.currency ?? 'USD'),
        features: Array.isArray(d.features) ? (d.features as string[]) : [],
        status: d.status === 'archived' ? 'archived' : 'active',
        externalId:
          typeof d.externalId === 'string' && d.externalId.trim()
            ? d.externalId
            : typeof d.legacyPlanId === 'string' && d.legacyPlanId.trim()
              ? d.legacyPlanId
              : null,
      };
    });

    const activeMembershipCustomerIds = new Set<string>();
    for (const doc of membershipsSnap.docs) {
      const d = doc.data() as Record<string, unknown>;
      if (d.status !== 'canceled') {
        const branchId = String(d.branchId ?? '');
        const customerId = String(d.customerId ?? '');
        const endDate = String(d.endDate ?? '');
        const tz = String(d.branchTimeZone ?? 'UTC');
        const today = todayInTimeZone(tz);
        if (endDate && endDate >= today) {
          activeMembershipCustomerIds.add(`${branchId}::${customerId}`);
        }
      }
    }

    const existingReceiptRefKeys = new Set<string>();
    for (const doc of receiptsSnap.docs) {
      const d = doc.data() as Record<string, unknown>;
      const branchId = String(d.branchId ?? '');
      const ref = String(d.legacyPaymentId ?? '');
      if (branchId && ref) {
        existingReceiptRefKeys.add(`${branchId}::${normalizeLookupKey(ref)}`);
      }
    }

    const existingOpeningBalanceNaturalKeys = new Set<string>(
      openingLocksSnap.docs.map((doc) => doc.id)
    );
    const existingRowLockFingerprints = new Set<string>(
      rowLocksSnap.docs.map((doc) => doc.id)
    );
    const existingExternalIdLocks = new Set<string>(
      externalIdLocksSnap.docs.map((doc) => doc.id)
    );

    const tenantDefaultCurrency =
      typeof settingsSnap.get('currency') === 'string'
        ? String(settingsSnap.get('currency'))
        : 'USD';

    return {
      branches,
      customers,
      plans,
      activeMembershipCustomerIds,
      existingReceiptRefKeys,
      existingOpeningBalanceNaturalKeys,
      existingRowLockFingerprints,
      existingExternalIdLocks,
      tenantDefaultCurrency,
    };
  }

  private async persistValidatedJob(params: {
    tenantId: string;
    importType: string;
    fileName: string;
    fileFingerprint: string;
    headers: string[];
    options: ImportOptions;
    actorUid: string;
    previewRows: ImportRowPreview[];
    columnErrors: ImportFieldError[];
  }): Promise<ImportJobRecord> {
    const db = this.firebase.firestore;
    const jobId = randomUUID();
    const now = Timestamp.now();

    const readyCount = params.previewRows.filter(
      (row) => row.status === 'ready'
    ).length;
    const alreadyImportedCount = params.previewRows.filter(
      (row) => row.status === 'already_imported'
    ).length;
    const failedCount = params.previewRows.filter(
      (row) => row.status === 'failed'
    ).length;
    const warningCount = params.previewRows.reduce(
      (sum, row) => sum + row.warnings.length,
      0
    );

    const summary: ImportSummary = {
      totalRecords: params.previewRows.length,
      readyCount,
      importedCount: 0,
      alreadyImportedCount,
      failedCount,
      warningCount,
    };

    const financialControlTotals = computeImportFinancialControlTotals(
      params.importType,
      params.previewRows
    );

    const jobData = {
      jobId,
      tenantId: params.tenantId,
      importType: params.importType,
      fileName: params.fileName,
      fileFingerprint: params.fileFingerprint,
      headers: params.headers,
      status: 'validated',
      options: {
        dateFormat: params.options.dateFormat,
        defaultCountryCode: params.options.defaultCountryCode ?? null,
        defaultBranchName: params.options.defaultBranchName ?? null,
        sourceSystem: params.options.sourceSystem
          ? normalizeSourceSystem(params.options.sourceSystem)
          : null,
      },
      summary,
      financialControlTotals,
      reason: null,
      columnErrors: params.columnErrors,
      previewRows: params.previewRows,
      resultRows: [],
      createdByUid: params.actorUid,
      executedByUid: null,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    };

    await db
      .doc(`tenants/${params.tenantId}/importJobs/${jobId}`)
      .create(jobData);

    return mapImportJob(params.tenantId, jobId, jobData);
  }

  async validateCoreImport(params: {
    tenantId: string;
    actorUid: string;
    importType: CoreImportType;
    fileName: string;
    columnMapping: ImportColumnMapping;
    options: ImportOptions;
    rows: ImportSubmittedRow[];
  }): Promise<{
    job: ImportJobRecord;
    columnErrors: ImportFieldError[];
    rows: ImportRowPreview[];
  }> {
    await this.assertTenantExists(params.tenantId);

    const fileFingerprint = computeImportFileFingerprint(
      params.columnMapping.headers,
      params.rows
    );
    const spec = CORE_IMPORT_FIELD_SPECS[params.importType];
    const columnErrors = validateColumnMapping({
      columnMapping: params.columnMapping,
      allowedFields: spec.allowedFields,
    });

    if (columnErrors.length > 0) {
      const failedPreview: ImportRowPreview[] = params.rows.map((row) => ({
        sourceLineNumber: row.sourceLineNumber,
        originalValues: row.values,
        status: 'failed',
        rowFingerprint: null,
        normalized: null,
        errors: columnErrors,
        warnings: [],
      }));
      const job = await this.persistValidatedJob({
        tenantId: params.tenantId,
        importType: params.importType,
        fileName: params.fileName,
        fileFingerprint,
        headers: params.columnMapping.headers,
        options: params.options,
        actorUid: params.actorUid,
        previewRows: failedPreview,
        columnErrors,
      });
      return { job, columnErrors, rows: failedPreview };
    }

    const lookups = await this.loadTenantLookups(params.tenantId);
    const authorizedBranches: Set<string> | null = null;

    const existingBranchCodes = new Set(
      lookups.branches.map((b) => normalizeLookupKey(b.code))
    );
    const existingBranchNames = new Set(
      lookups.branches.map((b) => normalizeLookupKey(b.name))
    );
    const existingCustomerPhonesByBranch = new Set(
      lookups.customers.map((c) => `${c.branchId}::${c.phone}`)
    );

    const sourceSystem = normalizeSourceSystem(params.options.sourceSystem);
    const seenInFileNaturalKeys = new Set<string>();
    const seenInFileCustomerPhones = new Set<string>();
    const previewRows: ImportRowPreview[] = [];

    for (const row of params.rows) {
      const fields = extractMappedFields(row.values, params.columnMapping);
      const errors: ImportFieldError[] = [];
      const warnings: string[] = [];
      let normalized: Record<string, unknown> | null = null;
      let naturalKey = '';
      let duplicateField = '';
      let duplicateMessage = '';

      if (params.importType === 'branches') {
        const res = validateBranchImportRow({
          fields,
          options: params.options,
        });
        errors.push(...res.errors);
        if (res.normalized) {
          normalized = res.normalized as unknown as Record<string, unknown>;
          naturalKey = `branch::${normalizeLookupKey(res.normalized.code)}`;
          duplicateField = 'code';
          if (
            existingBranchCodes.has(normalizeLookupKey(res.normalized.code))
          ) {
            duplicateMessage = `Branch code "${res.normalized.code}" already exists.`;
          } else if (
            existingBranchNames.has(normalizeLookupKey(res.normalized.name))
          ) {
            duplicateField = 'name';
            duplicateMessage = `Branch name "${res.normalized.name}" already exists.`;
          } else if (res.normalized.externalId) {
            const extLockKey = hashNaturalKey([
              'branch',
              sourceSystem,
              res.normalized.externalId,
            ]);
            if (lookups.existingExternalIdLocks.has(extLockKey)) {
              duplicateField = 'externalId';
              duplicateMessage = `Branch externalId "${res.normalized.externalId}" already exists for sourceSystem "${sourceSystem}".`;
            }
          }
        }
      } else if (params.importType === 'customers') {
        const res = validateCustomerImportRow({
          fields,
          options: params.options,
          branches: lookups.branches,
          authorizedBranchIds: authorizedBranches,
        });
        errors.push(...res.errors);
        if (res.normalized) {
          normalized = res.normalized as unknown as Record<string, unknown>;
          const branchPhoneKey = `${res.normalized.branchId}::${res.normalized.phone}`;
          if (res.normalized.externalId) {
            const extLockKey = hashNaturalKey([
              'customer',
              res.normalized.branchId,
              sourceSystem,
              res.normalized.externalId,
            ]);
            naturalKey = `customer_ext::${extLockKey}`;
            duplicateField = 'externalId';
            if (lookups.existingExternalIdLocks.has(extLockKey)) {
              duplicateMessage = `Customer externalId "${res.normalized.externalId}" already exists in branch "${res.normalized.branchName}".`;
            } else if (
              existingCustomerPhonesByBranch.has(branchPhoneKey) ||
              seenInFileCustomerPhones.has(branchPhoneKey)
            ) {
              warnings.push(
                `Phone ${res.normalized.phone} is shared with another customer in "${res.normalized.branchName}"; disambiguated by externalId "${res.normalized.externalId}".`
              );
            }
            seenInFileCustomerPhones.add(branchPhoneKey);
          } else {
            naturalKey = `customer::${branchPhoneKey}`;
            duplicateField = 'phone';
            if (existingCustomerPhonesByBranch.has(branchPhoneKey)) {
              duplicateMessage = `Customer with phone ${res.normalized.phone} already exists in branch "${res.normalized.branchName}".`;
            }
            seenInFileCustomerPhones.add(branchPhoneKey);
          }
        }
      } else if (params.importType === 'historical_payments') {
        const res = validateHistoricalPaymentImportRow({
          fields,
          options: params.options,
          branches: lookups.branches,
          customers: lookups.customers,
          plans: lookups.plans,
          authorizedBranchIds: authorizedBranches,
        });
        errors.push(...res.errors);
        warnings.push(...res.warnings);
        if (res.normalized) {
          normalized = res.normalized as unknown as Record<string, unknown>;
          const uniqueRef =
            res.normalized.externalId ?? res.normalized.externalReference;
          const refKey = `${res.normalized.branchId}::${normalizeLookupKey(uniqueRef)}`;
          naturalKey = `histpay::${refKey}`;
          duplicateField = res.normalized.externalId
            ? 'externalId'
            : 'externalReference';
          if (lookups.existingReceiptRefKeys.has(refKey)) {
            duplicateMessage = `Historical receipt reference "${uniqueRef}" already exists in branch "${res.normalized.branchName}".`;
          }
        }
      } else if (params.importType === 'opening_balances') {
        const res = validateOpeningBalanceImportRow({
          fields,
          options: params.options,
          branches: lookups.branches,
          customers: lookups.customers,
          authorizedBranchIds: authorizedBranches,
        });
        errors.push(...res.errors);
        if (res.normalized) {
          normalized = res.normalized as unknown as Record<string, unknown>;
          const obLockKey = hashNaturalKey([
            res.normalized.branchId,
            res.normalized.customerId,
            res.normalized.currency,
            res.normalized.balanceType,
            normalizeLookupKey(res.normalized.reference),
          ]);
          naturalKey = `ob::${obLockKey}`;
          duplicateField = 'reference';
          if (lookups.existingOpeningBalanceNaturalKeys.has(obLockKey)) {
            duplicateMessage = `Opening balance reference "${res.normalized.reference}" already exists for this customer.`;
          }
        }
      }

      if (errors.length > 0 || !normalized) {
        previewRows.push({
          sourceLineNumber: row.sourceLineNumber,
          originalValues: row.values,
          status: 'failed',
          rowFingerprint: null,
          normalized: null,
          errors,
          warnings,
        });
        continue;
      }

      const fingerprint = computeImportRowFingerprint(
        params.importType,
        normalized
      );

      if (lookups.existingRowLockFingerprints.has(fingerprint)) {
        previewRows.push({
          sourceLineNumber: row.sourceLineNumber,
          originalValues: row.values,
          status: 'already_imported',
          rowFingerprint: fingerprint,
          normalized,
          errors: [],
          warnings: [
            'Exact record was already imported previously and will be skipped on retry.',
          ],
        });
        continue;
      }

      if (duplicateMessage) {
        previewRows.push({
          sourceLineNumber: row.sourceLineNumber,
          originalValues: row.values,
          status: 'failed',
          rowFingerprint: fingerprint,
          normalized,
          errors: [
            {
              field: duplicateField,
              code: 'DUPLICATE_BUSINESS_RECORD',
              message: `${duplicateMessage} Existing records are never silently overwritten.`,
            },
          ],
          warnings,
        });
        continue;
      }

      if (naturalKey && seenInFileNaturalKeys.has(naturalKey)) {
        previewRows.push({
          sourceLineNumber: row.sourceLineNumber,
          originalValues: row.values,
          status: 'failed',
          rowFingerprint: fingerprint,
          normalized,
          errors: [
            {
              field: duplicateField || 'row',
              code: 'DUPLICATE_IN_FILE',
              message: 'Duplicate record within this upload file.',
            },
          ],
          warnings,
        });
        continue;
      }

      if (naturalKey) {
        seenInFileNaturalKeys.add(naturalKey);
      }

      previewRows.push({
        sourceLineNumber: row.sourceLineNumber,
        originalValues: row.values,
        status: 'ready',
        rowFingerprint: fingerprint,
        normalized,
        errors: [],
        warnings,
      });
    }

    const job = await this.persistValidatedJob({
      tenantId: params.tenantId,
      importType: params.importType,
      fileName: params.fileName,
      fileFingerprint,
      headers: params.columnMapping.headers,
      options: params.options,
      actorUid: params.actorUid,
      previewRows,
      columnErrors: [],
    });

    return { job, columnErrors: [], rows: previewRows };
  }

  async validateGymImport(params: {
    tenantId: string;
    actorUid: string;
    importType: GymImportType;
    fileName: string;
    columnMapping: ImportColumnMapping;
    options: ImportOptions;
    rows: ImportSubmittedRow[];
  }): Promise<{
    job: ImportJobRecord;
    columnErrors: ImportFieldError[];
    rows: ImportRowPreview[];
  }> {
    const tenantInfo = await this.assertTenantExists(params.tenantId);
    if (!tenantInfo.enabledProducts.includes('gym')) {
      throw new ForbiddenException({
        code: 'PRODUCT_NOT_ENABLED',
        message: 'Gym product is not enabled for this tenant.',
      });
    }

    const fileFingerprint = computeImportFileFingerprint(
      params.columnMapping.headers,
      params.rows
    );
    const spec = GYM_IMPORT_FIELD_SPECS[params.importType];
    const columnErrors = validateColumnMapping({
      columnMapping: params.columnMapping,
      allowedFields: spec.allowedFields,
    });

    if (columnErrors.length > 0) {
      const failedPreview: ImportRowPreview[] = params.rows.map((row) => ({
        sourceLineNumber: row.sourceLineNumber,
        originalValues: row.values,
        status: 'failed',
        rowFingerprint: null,
        normalized: null,
        errors: columnErrors,
        warnings: [],
      }));
      const job = await this.persistValidatedJob({
        tenantId: params.tenantId,
        importType: params.importType,
        fileName: params.fileName,
        fileFingerprint,
        headers: params.columnMapping.headers,
        options: params.options,
        actorUid: params.actorUid,
        previewRows: failedPreview,
        columnErrors,
      });
      return { job, columnErrors, rows: failedPreview };
    }

    const lookups = await this.loadTenantLookups(params.tenantId);
    const authorizedBranches: Set<string> | null = null;

    const existingPlanKeys = new Set(
      lookups.plans.map(
        (p) => `${p.branchId ?? '__all__'}::${normalizeLookupKey(p.name)}`
      )
    );
    const existingCustomerPhonesByBranch = new Set(
      lookups.customers.map((c) => `${c.branchId}::${c.phone}`)
    );

    const sourceSystem = normalizeSourceSystem(params.options.sourceSystem);
    const seenInFileNaturalKeys = new Set<string>();
    const seenInFileCombinedPhones = new Set<string>();
    const previewRows: ImportRowPreview[] = [];

    for (const row of params.rows) {
      const fields = extractMappedFields(row.values, params.columnMapping);
      const errors: ImportFieldError[] = [];
      const warnings: string[] = [];
      let normalized: Record<string, unknown> | null = null;
      let naturalKey = '';
      let duplicateField = '';
      let duplicateMessage = '';

      if (params.importType === 'gym_plans') {
        const res = validateGymPlanImportRow({
          fields,
          options: params.options,
          branches: lookups.branches,
          authorizedBranchIds: authorizedBranches,
          tenantDefaultCurrency: lookups.tenantDefaultCurrency,
        });
        errors.push(...res.errors);
        if (res.normalized) {
          normalized = res.normalized as unknown as Record<string, unknown>;
          if (res.normalized.externalId) {
            const extLockKey = hashNaturalKey([
              'gym_plan',
              res.normalized.branchId ?? '__all__',
              sourceSystem,
              res.normalized.externalId,
            ]);
            naturalKey = `plan_ext::${extLockKey}`;
            duplicateField = 'externalId';
            if (lookups.existingExternalIdLocks.has(extLockKey)) {
              duplicateMessage = `Membership plan externalId "${res.normalized.externalId}" already exists.`;
            }
          } else {
            const planKey = `${res.normalized.branchId ?? '__all__'}::${normalizeLookupKey(res.normalized.name)}`;
            naturalKey = `plan::${planKey}`;
            duplicateField = 'name';
            if (existingPlanKeys.has(planKey)) {
              duplicateMessage = `Membership plan "${res.normalized.name}" already exists in this scope.`;
            }
          }
        }
      } else if (params.importType === 'gym_memberships') {
        const res = validateGymMembershipImportRow({
          fields,
          options: params.options,
          branches: lookups.branches,
          customers: lookups.customers,
          plans: lookups.plans,
          authorizedBranchIds: authorizedBranches,
        });
        errors.push(...res.errors);
        warnings.push(...res.warnings);
        if (res.normalized) {
          normalized = res.normalized as unknown as Record<string, unknown>;
          const today = todayInTimeZone(res.normalized.branchTimeZone);
          const isUnexpired = res.normalized.endDate >= today;
          const memKey = `${res.normalized.branchId}::${res.normalized.customerId}`;
          if (res.normalized.externalId) {
            const extLockKey = hashNaturalKey([
              'gym_membership',
              res.normalized.branchId,
              sourceSystem,
              res.normalized.externalId,
            ]);
            naturalKey = `mem_ext::${extLockKey}`;
            duplicateField = 'externalId';
            if (lookups.existingExternalIdLocks.has(extLockKey)) {
              duplicateMessage = `Membership externalId "${res.normalized.externalId}" already exists.`;
            } else if (
              isUnexpired &&
              lookups.activeMembershipCustomerIds.has(memKey)
            ) {
              duplicateField = 'customerExternalId';
              duplicateMessage =
                'Customer already has an active unexpired membership in this branch.';
            }
          } else {
            naturalKey = isUnexpired
              ? `mem::${memKey}`
              : `mem_hist::${memKey}::${res.normalized.endDate}::${res.normalized.planId}`;
            duplicateField = 'customerPhone';
            if (
              isUnexpired &&
              lookups.activeMembershipCustomerIds.has(memKey)
            ) {
              duplicateMessage =
                'Customer already has an active unexpired membership in this branch.';
            }
          }
        }
      } else if (params.importType === 'gym_customer_membership_register') {
        const res = validateGymCombinedRegisterRow({
          fields,
          options: params.options,
          branches: lookups.branches,
          plans: lookups.plans,
          authorizedBranchIds: authorizedBranches,
        });
        errors.push(...res.errors);
        warnings.push(...res.warnings);
        if (res.normalized) {
          normalized = res.normalized as unknown as Record<string, unknown>;
          const custKey = `${res.normalized.customer.branchId}::${res.normalized.customer.phone}`;
          if (res.normalized.customer.externalId) {
            const extLockKey = hashNaturalKey([
              'customer',
              res.normalized.customer.branchId,
              sourceSystem,
              res.normalized.customer.externalId,
            ]);
            naturalKey = `combined_ext::${extLockKey}`;
            duplicateField = 'externalId';
            if (lookups.existingExternalIdLocks.has(extLockKey)) {
              duplicateMessage = `Customer externalId "${res.normalized.customer.externalId}" already exists in branch "${res.normalized.customer.branchName}".`;
            } else if (
              existingCustomerPhonesByBranch.has(custKey) ||
              seenInFileCombinedPhones.has(custKey)
            ) {
              warnings.push(
                `Phone ${res.normalized.customer.phone} is shared with another customer in "${res.normalized.customer.branchName}"; disambiguated by externalId "${res.normalized.customer.externalId}".`
              );
            }
            seenInFileCombinedPhones.add(custKey);
          } else {
            naturalKey = `combined::${custKey}`;
            duplicateField = 'phone';
            if (existingCustomerPhonesByBranch.has(custKey)) {
              duplicateMessage = `Customer with phone ${res.normalized.customer.phone} already exists in branch "${res.normalized.customer.branchName}".`;
            }
            seenInFileCombinedPhones.add(custKey);
          }
        }
      }

      if (errors.length > 0 || !normalized) {
        previewRows.push({
          sourceLineNumber: row.sourceLineNumber,
          originalValues: row.values,
          status: 'failed',
          rowFingerprint: null,
          normalized: null,
          errors,
          warnings,
        });
        continue;
      }

      const fingerprint = computeImportRowFingerprint(
        params.importType,
        normalized
      );

      if (lookups.existingRowLockFingerprints.has(fingerprint)) {
        previewRows.push({
          sourceLineNumber: row.sourceLineNumber,
          originalValues: row.values,
          status: 'already_imported',
          rowFingerprint: fingerprint,
          normalized,
          errors: [],
          warnings: [
            'Exact record was already imported previously and will be skipped on retry.',
          ],
        });
        continue;
      }

      if (duplicateMessage) {
        previewRows.push({
          sourceLineNumber: row.sourceLineNumber,
          originalValues: row.values,
          status: 'failed',
          rowFingerprint: fingerprint,
          normalized,
          errors: [
            {
              field: duplicateField,
              code: 'DUPLICATE_BUSINESS_RECORD',
              message: `${duplicateMessage} Existing records are never silently overwritten.`,
            },
          ],
          warnings,
        });
        continue;
      }

      if (naturalKey && seenInFileNaturalKeys.has(naturalKey)) {
        previewRows.push({
          sourceLineNumber: row.sourceLineNumber,
          originalValues: row.values,
          status: 'failed',
          rowFingerprint: fingerprint,
          normalized,
          errors: [
            {
              field: duplicateField || 'row',
              code: 'DUPLICATE_IN_FILE',
              message: 'Duplicate record within this upload file.',
            },
          ],
          warnings,
        });
        continue;
      }

      if (naturalKey) {
        seenInFileNaturalKeys.add(naturalKey);
      }

      previewRows.push({
        sourceLineNumber: row.sourceLineNumber,
        originalValues: row.values,
        status: 'ready',
        rowFingerprint: fingerprint,
        normalized,
        errors: [],
        warnings,
      });
    }

    const job = await this.persistValidatedJob({
      tenantId: params.tenantId,
      importType: params.importType,
      fileName: params.fileName,
      fileFingerprint,
      headers: params.columnMapping.headers,
      options: params.options,
      actorUid: params.actorUid,
      previewRows,
      columnErrors: [],
    });

    return { job, columnErrors: [], rows: previewRows };
  }

  async executeImportJob(params: {
    tenantId: string;
    jobId: string;
    actorUid: string;
    actorEmail: string | null;
    expectedTypes: readonly string[];
    idempotencyKey: string;
    requestId: string;
    proceedWithValidRows: boolean;
    reason: string;
  }): Promise<{ job: ImportJobRecord; rows: ImportRowResult[] }> {
    const tenantInfo = await this.assertTenantExists(params.tenantId);
    const db = this.firebase.firestore;
    const jobRef = db.doc(
      `tenants/${params.tenantId}/importJobs/${params.jobId}`
    );
    const jobSnap = await jobRef.get();
    if (!jobSnap.exists) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Import job not found.',
      });
    }

    const jobData = jobSnap.data() as Record<string, unknown>;
    const importType = String(jobData.importType ?? '');
    if (!params.expectedTypes.includes(importType)) {
      throw new BadRequestException({
        code: 'INVALID_REQUEST',
        message: `Import job type "${importType}" cannot be executed on this endpoint.`,
      });
    }
    if (
      importType.startsWith('gym_') &&
      !tenantInfo.enabledProducts.includes('gym')
    ) {
      throw new ForbiddenException({
        code: 'PRODUCT_NOT_ENABLED',
        message: 'Gym product is not enabled for this tenant.',
      });
    }

    const scopeHash = computeIdempotencyScopeHash({
      actorUid: params.actorUid,
      routeKey:
        'POST /v1/platform/tenants/:tenantId/data/imports/:jobId/execute',
      scopeId: `${params.tenantId}:${params.jobId}`,
      idempotencyKey: params.idempotencyKey,
    });
    const requestHash = computeCanonicalRequestHash({
      jobId: params.jobId,
      proceedWithValidRows: params.proceedWithValidRows,
      reason: params.reason,
    });
    const idemRef = db.doc(`idempotencyKeys/${scopeHash}`);
    const idemSnap = await idemRef.get();
    const nowCheck = Timestamp.now();
    if (isActiveIdempotencyRecord(idemSnap, nowCheck.toMillis())) {
      const storedHash = String(idemSnap.get('requestHash') ?? '');
      if (storedHash !== requestHash) {
        throw new ConflictException({
          code: 'IDEMPOTENCY_CONFLICT',
          message:
            'Idempotency-Key was already used with a different import execution payload.',
        });
      }
      if (String(jobData.status ?? '') === 'completed') {
        const existingResults = Array.isArray(jobData.resultRows)
          ? (jobData.resultRows as ImportRowResult[])
          : [];
        return {
          job: mapImportJob(params.tenantId, params.jobId, jobData),
          rows: existingResults,
        };
      }
    }

    const currentStatus = String(jobData.status ?? '');
    if (currentStatus === 'completed') {
      const existingResults = Array.isArray(jobData.resultRows)
        ? (jobData.resultRows as ImportRowResult[])
        : [];
      return {
        job: mapImportJob(params.tenantId, params.jobId, jobData),
        rows: existingResults,
      };
    }

    const previewRows = Array.isArray(jobData.previewRows)
      ? (jobData.previewRows as ImportRowPreview[])
      : [];
    const columnErrors = Array.isArray(jobData.columnErrors)
      ? (jobData.columnErrors as ImportFieldError[])
      : [];

    if (columnErrors.length > 0) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message:
          'Resolve unmapped or invalid column mappings before executing this import.',
      });
    }

    if (
      !params.proceedWithValidRows &&
      previewRows.some((row) => row.status === 'failed')
    ) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message:
          'Import batch contains invalid rows and proceedWithValidRows is false.',
      });
    }

    await jobRef.update({
      status: 'processing',
      reason: params.reason,
      executedByUid: params.actorUid,
      updatedAt: Timestamp.now(),
    });

    const jobOptions = (jobData.options ?? {}) as Record<string, unknown>;
    const sourceSystem = normalizeSourceSystem(
      typeof jobOptions.sourceSystem === 'string'
        ? jobOptions.sourceSystem
        : null
    );

    const results: ImportRowResult[] = [];
    for (const row of previewRows) {
      if (row.status === 'already_imported') {
        results.push({
          sourceLineNumber: row.sourceLineNumber,
          originalValues: row.originalValues,
          outcome: 'already_imported',
          rowFingerprint: row.rowFingerprint,
          createdIds: {},
          errors: [],
          warnings: row.warnings,
        });
        continue;
      }

      if (row.status === 'failed' || !row.normalized || !row.rowFingerprint) {
        results.push({
          sourceLineNumber: row.sourceLineNumber,
          originalValues: row.originalValues,
          outcome: 'failed',
          rowFingerprint: row.rowFingerprint,
          createdIds: {},
          errors: row.errors,
          warnings: row.warnings,
        });
        continue;
      }

      const rowResult = await this.commitSingleRow({
        tenantId: params.tenantId,
        jobId: params.jobId,
        importType,
        sourceSystem,
        row,
        actorUid: params.actorUid,
        reason: params.reason,
        requestId: params.requestId,
      });
      results.push(rowResult);
    }

    const now = Timestamp.now();
    const summary: ImportSummary = {
      totalRecords: results.length,
      readyCount: 0,
      importedCount: results.filter((r) => r.outcome === 'imported').length,
      alreadyImportedCount: results.filter(
        (r) => r.outcome === 'already_imported'
      ).length,
      failedCount: results.filter((r) => r.outcome === 'failed').length,
      warningCount: results.reduce((sum, r) => sum + r.warnings.length, 0),
    };

    const financialControlTotals = Array.isArray(jobData.financialControlTotals)
      ? (jobData.financialControlTotals as ImportFinancialControlTotal[])
      : [];
    const fileFingerprint = String(jobData.fileFingerprint ?? '');
    const fileName = String(jobData.fileName ?? '');

    await jobRef.update({
      status: 'completed',
      summary,
      resultRows: results,
      reason: params.reason,
      executedByUid: params.actorUid,
      updatedAt: now,
      completedAt: now,
    });

    await idemRef.set({
      requestHash,
      expiresAt: Timestamp.fromMillis(now.toMillis() + IDEMPOTENCY_TTL_MS),
      createdAt: now,
    });

    const outcome: 'completed' | 'completed_with_errors' =
      summary.failedCount > 0 ? 'completed_with_errors' : 'completed';

    const platformAuditId = randomUUID();
    const activityEventId = randomUUID();
    await Promise.all([
      db.doc(`platformAuditLogs/${platformAuditId}`).create({
        auditId: platformAuditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action: 'platform.data.import_executed',
        targetType: 'import_job',
        targetId: params.jobId,
        requestId: params.requestId,
        metadata: {
          importType,
          fileName,
          fileFingerprint,
          reason: params.reason,
          totalRecords: summary.totalRecords,
          importedCount: summary.importedCount,
          alreadyImportedCount: summary.alreadyImportedCount,
          failedCount: summary.failedCount,
          financialControlTotals,
          outcome,
        },
        createdAt: now,
      }),
      db
        .doc(`tenants/${params.tenantId}/dataMovementLogs/${activityEventId}`)
        .create({
          eventId: activityEventId,
          tenantId: params.tenantId,
          action: 'import',
          actorUid: params.actorUid,
          actorEmail: params.actorEmail,
          datasets: [importType],
          format: fileName.toLowerCase().endsWith('.xlsx') ? 'xlsx' : 'csv',
          scope: {
            branchId: null,
            dateFrom: null,
            dateTo: null,
          },
          reason: params.reason,
          fileName,
          fileFingerprint,
          recordCounts: {
            total: summary.totalRecords,
            imported: summary.importedCount,
            alreadyImported: summary.alreadyImportedCount,
            failed: summary.failedCount,
            exported: 0,
          },
          financialControlTotals,
          outcome,
          referenceId: params.jobId,
          createdAt: now,
        }),
    ]);

    const updatedSnap = await jobRef.get();
    return {
      job: mapImportJob(
        params.tenantId,
        params.jobId,
        updatedSnap.data() as Record<string, unknown>
      ),
      rows: results,
    };
  }

  private async commitSingleRow(params: {
    tenantId: string;
    jobId: string;
    importType: string;
    sourceSystem: string;
    row: ImportRowPreview;
    actorUid: string;
    reason: string;
    requestId: string;
  }): Promise<ImportRowResult> {
    const db = this.firebase.firestore;
    const fingerprint = params.row.rowFingerprint!;
    const lockRef = db.doc(
      `tenants/${params.tenantId}/importRowLocks/${fingerprint}`
    );

    try {
      return await db.runTransaction(async (tx) => {
        const now = Timestamp.now();
        await revalidatePlatformActorInTransaction(
          db,
          tx,
          params.actorUid,
          'platform:data:import'
        );

        const existingLock = await tx.get(lockRef);
        if (existingLock.exists) {
          const prevIds = (existingLock.get('createdIds') ?? {}) as Record<
            string,
            string
          >;
          return {
            sourceLineNumber: params.row.sourceLineNumber,
            originalValues: params.row.originalValues,
            outcome: 'already_imported',
            rowFingerprint: fingerprint,
            createdIds: prevIds,
            errors: [],
            warnings: ['Exact record was already imported previously.'],
          };
        }

        if (params.importType === 'branches') {
          const norm = params.row.normalized as unknown as NormalizedBranchRow;
          const codeIndexRef = db.doc(
            `tenants/${params.tenantId}/branchCodes/${norm.code}`
          );
          const extLockRef = norm.externalId
            ? db.doc(
                `tenants/${params.tenantId}/importExternalIdLocks/${hashNaturalKey(
                  ['branch', params.sourceSystem, norm.externalId]
                )}`
              )
            : null;
          const [dupCodeSnap, codeIndexSnap, extLockSnap] = await Promise.all([
            tx.get(
              db
                .collection(`tenants/${params.tenantId}/branches`)
                .where('code', '==', norm.code)
                .limit(1)
            ),
            tx.get(codeIndexRef),
            extLockRef ? tx.get(extLockRef) : Promise.resolve(null),
          ]);
          if (!dupCodeSnap.empty || codeIndexSnap.exists) {
            return {
              sourceLineNumber: params.row.sourceLineNumber,
              originalValues: params.row.originalValues,
              outcome: 'failed',
              rowFingerprint: fingerprint,
              createdIds: {},
              errors: [
                {
                  field: 'code',
                  code: 'DUPLICATE_BUSINESS_RECORD',
                  message: `Branch code "${norm.code}" already exists.`,
                },
              ],
              warnings: [],
            };
          }
          if (extLockSnap && extLockSnap.exists) {
            return {
              sourceLineNumber: params.row.sourceLineNumber,
              originalValues: params.row.originalValues,
              outcome: 'failed',
              rowFingerprint: fingerprint,
              createdIds: {},
              errors: [
                {
                  field: 'externalId',
                  code: 'DUPLICATE_BUSINESS_RECORD',
                  message: `Branch externalId "${norm.externalId}" already exists.`,
                },
              ],
              warnings: [],
            };
          }

          const branchId = randomUUID();
          const createdAtTs = timestampOrFallback(norm.createdAt, now);
          const updatedAtTs = timestampOrFallback(norm.updatedAt, createdAtTs);
          const branchRef = db.doc(
            `tenants/${params.tenantId}/branches/${branchId}`
          );
          tx.create(branchRef, {
            branchId,
            tenantId: params.tenantId,
            name: norm.name,
            code: norm.code,
            location: norm.location,
            managerName: norm.managerName,
            phone: norm.phone,
            timezone: norm.timezone,
            currency: norm.currency,
            locale: norm.locale,
            status: 'active',
            archivedAt: null,
            archivedByUid: null,
            sourceSystem: params.sourceSystem,
            externalId: norm.externalId,
            legacyBranchId: norm.externalId,
            importJobId: params.jobId,
            createdByUid: params.actorUid,
            updatedByUid: params.actorUid,
            createdAt: createdAtTs,
            updatedAt: updatedAtTs,
          });
          tx.create(codeIndexRef, {
            code: norm.code,
            branchId,
            createdAt: createdAtTs,
          });
          if (extLockRef && norm.externalId) {
            tx.create(extLockRef, {
              entityType: 'branch',
              sourceSystem: params.sourceSystem,
              externalId: norm.externalId,
              targetId: branchId,
              jobId: params.jobId,
              createdAt: now,
            });
          }
          const createdIds = { branchId };
          tx.create(lockRef, {
            fingerprint,
            importType: params.importType,
            jobId: params.jobId,
            createdIds,
            createdAt: now,
          });
          return {
            sourceLineNumber: params.row.sourceLineNumber,
            originalValues: params.row.originalValues,
            outcome: 'imported',
            rowFingerprint: fingerprint,
            createdIds,
            errors: [],
            warnings: params.row.warnings,
          };
        }

        if (params.importType === 'customers') {
          const norm = params.row
            .normalized as unknown as NormalizedCustomerRow;

          const extLockRef = norm.externalId
            ? db.doc(
                `tenants/${params.tenantId}/importExternalIdLocks/${hashNaturalKey(
                  [
                    'customer',
                    norm.branchId,
                    params.sourceSystem,
                    norm.externalId,
                  ]
                )}`
              )
            : null;

          if (extLockRef) {
            const existingExt = await tx.get(extLockRef);
            if (existingExt.exists) {
              return {
                sourceLineNumber: params.row.sourceLineNumber,
                originalValues: params.row.originalValues,
                outcome: 'failed',
                rowFingerprint: fingerprint,
                createdIds: {},
                errors: [
                  {
                    field: 'externalId',
                    code: 'DUPLICATE_BUSINESS_RECORD',
                    message: `Customer externalId "${norm.externalId}" already exists in branch "${norm.branchName}".`,
                  },
                ],
                warnings: [],
              };
            }
          } else {
            const dupSnap = await tx.get(
              db
                .collection(`tenants/${params.tenantId}/customers`)
                .where('branchId', '==', norm.branchId)
                .where('phone', '==', norm.phone)
                .limit(1)
            );
            if (!dupSnap.empty) {
              return {
                sourceLineNumber: params.row.sourceLineNumber,
                originalValues: params.row.originalValues,
                outcome: 'failed',
                rowFingerprint: fingerprint,
                createdIds: {},
                errors: [
                  {
                    field: 'phone',
                    code: 'DUPLICATE_BUSINESS_RECORD',
                    message: `Customer with phone ${norm.phone} already exists in branch "${norm.branchName}".`,
                  },
                ],
                warnings: [],
              };
            }
          }

          const customerId = randomUUID();
          const createdAtTs = timestampOrFallback(norm.createdAt, now);
          const updatedAtTs = timestampOrFallback(norm.updatedAt, createdAtTs);
          const archivedAtTs =
            norm.status === 'archived'
              ? timestampOrFallback(norm.archivedAt, updatedAtTs)
              : null;
          const customerRef = db.doc(
            `tenants/${params.tenantId}/customers/${customerId}`
          );
          tx.create(customerRef, {
            customerId,
            tenantId: params.tenantId,
            branchId: norm.branchId,
            fullName: norm.fullName,
            phone: norm.phone,
            email: norm.email,
            ...buildCustomerSearchIndexFields({
              fullName: norm.fullName,
              phone: norm.phone,
              email: norm.email,
            }),
            photoAssetPath: null,
            photoCrop: norm.photoCrop ?? DEFAULT_PHOTO_CROP,
            legacyHasImage: norm.legacyHasImage,
            dateJoined: norm.dateJoined ?? '',
            dateJoinedMissingInLegacy: !norm.dateJoined,
            notes: norm.notes,
            status: norm.status,
            archivedAt: archivedAtTs,
            archivedByUid: norm.status === 'archived' ? params.actorUid : null,
            linkedUserUid: null,
            linkedAt: null,
            sourceSystem: params.sourceSystem,
            externalId: norm.externalId,
            legacyCustomerId: norm.externalId,
            communicationPreferences: {
              whatsappOptIn: true,
              whatsappOptOutAt: null,
              emailOptIn: true,
              updatedAt: now,
            },
            importJobId: params.jobId,
            createdByUid: params.actorUid,
            updatedByUid: params.actorUid,
            createdAt: createdAtTs,
            updatedAt: updatedAtTs,
          });
          if (extLockRef && norm.externalId) {
            tx.create(extLockRef, {
              entityType: 'customer',
              branchId: norm.branchId,
              sourceSystem: params.sourceSystem,
              externalId: norm.externalId,
              targetId: customerId,
              jobId: params.jobId,
              createdAt: now,
            });
          }
          const createdIds = { customerId };
          tx.create(lockRef, {
            fingerprint,
            importType: params.importType,
            jobId: params.jobId,
            createdIds,
            createdAt: now,
          });
          return {
            sourceLineNumber: params.row.sourceLineNumber,
            originalValues: params.row.originalValues,
            outcome: 'imported',
            rowFingerprint: fingerprint,
            createdIds,
            errors: [],
            warnings: params.row.warnings,
          };
        }

        if (params.importType === 'historical_payments') {
          const norm = params.row
            .normalized as unknown as NormalizedHistoricalPaymentRow;

          const uniqueRef = norm.externalId ?? norm.externalReference;
          const refLockId = hashNaturalKey([
            'histpay',
            norm.branchId,
            normalizeLookupKey(uniqueRef),
          ]);
          const refLockRef = db.doc(
            `tenants/${params.tenantId}/historicalReceiptLocks/${refLockId}`
          );
          const existingRefLock = await tx.get(refLockRef);
          if (existingRefLock.exists) {
            return {
              sourceLineNumber: params.row.sourceLineNumber,
              originalValues: params.row.originalValues,
              outcome: 'failed',
              rowFingerprint: fingerprint,
              createdIds: {},
              errors: [
                {
                  field: norm.externalId ? 'externalId' : 'externalReference',
                  code: 'DUPLICATE_BUSINESS_RECORD',
                  message: `Historical receipt reference "${uniqueRef}" already exists in branch "${norm.branchName}".`,
                },
              ],
              warnings: [],
            };
          }

          const receiptId = randomUUID();
          const paidAtTs = norm.paidAt
            ? Timestamp.fromDate(new Date(norm.paidAt))
            : Timestamp.fromDate(new Date(`${norm.paidDate}T00:00:00.000Z`));
          const createdAtTs = timestampOrFallback(norm.createdAt, paidAtTs);
          const receiptRef = db.doc(
            `tenants/${params.tenantId}/historicalReceipts/${receiptId}`
          );
          tx.create(receiptRef, {
            receiptId,
            tenantId: params.tenantId,
            branchId: norm.branchId,
            currency: norm.currency,
            sourceSystem: params.sourceSystem,
            externalId: norm.externalId,
            legacyPaymentId: norm.externalId ?? norm.externalReference,
            legacyTransactionId: norm.externalReference,
            customerId: norm.customerId,
            legacyCustomerId: norm.customerExternalId ?? norm.customerId ?? '',
            resolutionStatus: norm.resolutionStatus,
            planId: norm.planId,
            legacyPlanId: norm.planExternalId ?? norm.planName ?? '',
            legacyMembershipSnapshot:
              norm.planName || norm.planId
                ? {
                    planId: norm.planId,
                    planName: norm.planName ?? '',
                    durationMonths: norm.durationMonths,
                  }
                : null,
            amountMinor: norm.amountMinor,
            amountPaidMinor: norm.amountPaidMinor,
            method: norm.method,
            legacyStatus: 'paid',
            paidAt: paidAtTs,
            effectiveDate: norm.paidDate,
            periodStart: norm.periodStart,
            periodEnd: norm.periodEnd,
            notes: norm.notes,
            readOnly: true,
            importJobId: params.jobId,
            createdAt: createdAtTs,
            importedAt: now,
            importedByUid: params.actorUid,
          });
          tx.create(refLockRef, {
            lockId: refLockId,
            receiptId,
            branchId: norm.branchId,
            externalReference: uniqueRef,
            createdAt: now,
          });
          const createdIds = { receiptId };
          tx.create(lockRef, {
            fingerprint,
            importType: params.importType,
            jobId: params.jobId,
            createdIds,
            createdAt: now,
          });
          return {
            sourceLineNumber: params.row.sourceLineNumber,
            originalValues: params.row.originalValues,
            outcome: 'imported',
            rowFingerprint: fingerprint,
            createdIds,
            errors: [],
            warnings: params.row.warnings,
          };
        }

        if (params.importType === 'gym_plans') {
          const norm = params.row.normalized as unknown as NormalizedGymPlanRow;
          const extLockRef = norm.externalId
            ? db.doc(
                `tenants/${params.tenantId}/importExternalIdLocks/${hashNaturalKey(
                  [
                    'gym_plan',
                    norm.branchId ?? '__all__',
                    params.sourceSystem,
                    norm.externalId,
                  ]
                )}`
              )
            : null;
          const [existingPlans, extLockSnap] = await Promise.all([
            extLockRef
              ? Promise.resolve(null)
              : tx.get(
                  db
                    .collection(`tenants/${params.tenantId}/gymPlans`)
                    .where('branchId', '==', norm.branchId)
                ),
            extLockRef ? tx.get(extLockRef) : Promise.resolve(null),
          ]);
          const normKey = normalizeLookupKey(norm.name);
          const duplicatePlan = existingPlans
            ? existingPlans.docs.some(
                (doc) =>
                  normalizeLookupKey(String(doc.get('name') ?? '')) === normKey
              )
            : false;
          if (duplicatePlan) {
            return {
              sourceLineNumber: params.row.sourceLineNumber,
              originalValues: params.row.originalValues,
              outcome: 'failed',
              rowFingerprint: fingerprint,
              createdIds: {},
              errors: [
                {
                  field: 'name',
                  code: 'DUPLICATE_BUSINESS_RECORD',
                  message: `Membership plan "${norm.name}" already exists in this scope.`,
                },
              ],
              warnings: [],
            };
          }
          if (extLockSnap && extLockSnap.exists) {
            return {
              sourceLineNumber: params.row.sourceLineNumber,
              originalValues: params.row.originalValues,
              outcome: 'failed',
              rowFingerprint: fingerprint,
              createdIds: {},
              errors: [
                {
                  field: 'externalId',
                  code: 'DUPLICATE_BUSINESS_RECORD',
                  message: `Membership plan externalId "${norm.externalId}" already exists.`,
                },
              ],
              warnings: [],
            };
          }

          const planId = randomUUID();
          const createdAtTs = timestampOrFallback(norm.createdAt, now);
          const updatedAtTs = timestampOrFallback(norm.updatedAt, createdAtTs);
          const planRef = db.doc(
            `tenants/${params.tenantId}/gymPlans/${planId}`
          );
          tx.create(planRef, {
            planId,
            tenantId: params.tenantId,
            branchId: norm.branchId,
            name: norm.name,
            description: norm.description,
            category: norm.category,
            durationMonths: norm.durationMonths,
            priceMinor: norm.priceMinor,
            currency: norm.currency,
            features: norm.features,
            status: norm.status,
            archivedAt: norm.status === 'archived' ? updatedAtTs : null,
            archivedByUid: norm.status === 'archived' ? params.actorUid : null,
            sourceSystem: params.sourceSystem,
            externalId: norm.externalId,
            legacyPlanId: norm.externalId,
            importJobId: params.jobId,
            createdByUid: params.actorUid,
            updatedByUid: params.actorUid,
            createdAt: createdAtTs,
            updatedAt: updatedAtTs,
          });
          if (extLockRef && norm.externalId) {
            tx.create(extLockRef, {
              entityType: 'gym_plan',
              branchId: norm.branchId,
              sourceSystem: params.sourceSystem,
              externalId: norm.externalId,
              targetId: planId,
              jobId: params.jobId,
              createdAt: now,
            });
          }
          const createdIds = { planId };
          tx.create(lockRef, {
            fingerprint,
            importType: params.importType,
            jobId: params.jobId,
            createdIds,
            createdAt: now,
          });
          return {
            sourceLineNumber: params.row.sourceLineNumber,
            originalValues: params.row.originalValues,
            outcome: 'imported',
            rowFingerprint: fingerprint,
            createdIds,
            errors: [],
            warnings: params.row.warnings,
          };
        }

        if (params.importType === 'gym_memberships') {
          const norm = params.row
            .normalized as unknown as NormalizedGymMembershipRow;
          const extLockRef = norm.externalId
            ? db.doc(
                `tenants/${params.tenantId}/importExternalIdLocks/${hashNaturalKey(
                  [
                    'gym_membership',
                    norm.branchId,
                    params.sourceSystem,
                    norm.externalId,
                  ]
                )}`
              )
            : null;

          const [planSnap, custSnap, existingMemsSnap, extLockSnap] =
            await Promise.all([
              tx.get(
                db.doc(`tenants/${params.tenantId}/gymPlans/${norm.planId}`)
              ),
              tx.get(
                db.doc(
                  `tenants/${params.tenantId}/customers/${norm.customerId}`
                )
              ),
              tx.get(
                db
                  .collection(`tenants/${params.tenantId}/gymMemberships`)
                  .where('customerId', '==', norm.customerId)
              ),
              extLockRef ? tx.get(extLockRef) : Promise.resolve(null),
            ]);

          if (extLockSnap && extLockSnap.exists) {
            return {
              sourceLineNumber: params.row.sourceLineNumber,
              originalValues: params.row.originalValues,
              outcome: 'failed',
              rowFingerprint: fingerprint,
              createdIds: {},
              errors: [
                {
                  field: 'externalId',
                  code: 'DUPLICATE_BUSINESS_RECORD',
                  message: `Membership externalId "${norm.externalId}" already exists.`,
                },
              ],
              warnings: [],
            };
          }

          if (!planSnap.exists || planSnap.get('status') === 'archived') {
            return {
              sourceLineNumber: params.row.sourceLineNumber,
              originalValues: params.row.originalValues,
              outcome: 'failed',
              rowFingerprint: fingerprint,
              createdIds: {},
              errors: [
                {
                  field: 'planName',
                  code: 'PLAN_NOT_FOUND',
                  message: `Membership plan "${norm.planName}" is no longer active.`,
                },
              ],
              warnings: [],
            };
          }
          if (!custSnap.exists) {
            return {
              sourceLineNumber: params.row.sourceLineNumber,
              originalValues: params.row.originalValues,
              outcome: 'failed',
              rowFingerprint: fingerprint,
              createdIds: {},
              errors: [
                {
                  field: norm.customerExternalId
                    ? 'customerExternalId'
                    : 'customerPhone',
                  code: 'CUSTOMER_NOT_FOUND',
                  message: 'Customer record no longer exists.',
                },
              ],
              warnings: [],
            };
          }

          const today = todayInTimeZone(norm.branchTimeZone);
          const isUnexpired = norm.endDate >= today;
          const hasOverlap =
            isUnexpired &&
            existingMemsSnap.docs.some((doc) => {
              const d = doc.data() as Record<string, unknown>;
              return (
                d.status !== 'canceled' &&
                typeof d.endDate === 'string' &&
                d.endDate >= today
              );
            });
          if (hasOverlap) {
            return {
              sourceLineNumber: params.row.sourceLineNumber,
              originalValues: params.row.originalValues,
              outcome: 'failed',
              rowFingerprint: fingerprint,
              createdIds: {},
              errors: [
                {
                  field: norm.customerExternalId
                    ? 'customerExternalId'
                    : 'customerPhone',
                  code: 'DUPLICATE_BUSINESS_RECORD',
                  message:
                    'Customer already has an active unexpired membership.',
                },
              ],
              warnings: [],
            };
          }

          const membershipId = randomUUID();
          const eventId = randomUUID();
          const createdAtTs = timestampOrFallback(norm.createdAt, now);
          const updatedAtTs = timestampOrFallback(norm.updatedAt, createdAtTs);
          const planData = planSnap.data() as Record<string, unknown>;
          const planSnapshot = {
            planId: norm.planId,
            name: String(planData.name ?? norm.planName),
            category:
              typeof planData.category === 'string' ? planData.category : null,
            durationMonths: Number(planData.durationMonths ?? 1),
            priceMinor: Number(planData.priceMinor ?? 0),
            currency: String(planData.currency ?? 'USD'),
            features: Array.isArray(planData.features)
              ? (planData.features as string[])
              : [],
            capturedAt: createdAtTs.toDate().toISOString(),
          };

          const storedStatus =
            norm.startDate && norm.startDate > today ? 'scheduled' : 'active';

          tx.create(
            db.doc(`tenants/${params.tenantId}/gymMemberships/${membershipId}`),
            {
              membershipId,
              tenantId: params.tenantId,
              customerId: norm.customerId,
              branchId: norm.branchId,
              branchTimeZone: norm.branchTimeZone,
              planId: norm.planId,
              planSnapshot,
              status: storedStatus,
              customerArchived: custSnap.get('status') === 'archived',
              startDate: norm.startDate,
              startDateMissingInImport: norm.startDateMissingInImport,
              startDateMissingInLegacy: norm.startDateMissingInImport,
              endDate: norm.endDate,
              renewalCount: norm.renewalCount,
              eventCount: 1,
              origin: 'historical_imported',
              activationBasis: 'zero_payment_authorized',
              notes: norm.notes,
              sourceSystem: params.sourceSystem,
              externalId: norm.externalId,
              importJobId: params.jobId,
              canceledAt: null,
              canceledByUid: null,
              cancelReason: null,
              createdByUid: params.actorUid,
              updatedByUid: params.actorUid,
              createdAt: createdAtTs,
              updatedAt: updatedAtTs,
            }
          );

          const eventPayload = {
            eventId,
            membershipId,
            tenantId: params.tenantId,
            customerId: norm.customerId,
            branchId: norm.branchId,
            sequence: 1,
            kind: 'enrolled' as const,
            origin: 'historical_imported' as const,
            planSnapshot,
            periodStart: norm.startDate || null,
            periodEnd: norm.endDate,
            effectiveDate: norm.startDate || norm.endDate,
            previousEndDate: null,
            reason: norm.notes ?? 'Imported existing membership record',
            actorUid: params.actorUid,
            sourceSystem: params.sourceSystem,
            importJobId: params.jobId,
            createdAt: createdAtTs,
          };

          tx.create(
            db.doc(
              `tenants/${params.tenantId}/gymMemberships/${membershipId}/events/${eventId}`
            ),
            eventPayload
          );
          tx.create(
            db.doc(
              `tenants/${params.tenantId}/gymMembershipHistory/${eventId}`
            ),
            eventPayload
          );

          if (extLockRef && norm.externalId) {
            tx.create(extLockRef, {
              entityType: 'gym_membership',
              branchId: norm.branchId,
              sourceSystem: params.sourceSystem,
              externalId: norm.externalId,
              targetId: membershipId,
              jobId: params.jobId,
              createdAt: now,
            });
          }

          const createdIds = { membershipId, eventId };
          tx.create(lockRef, {
            fingerprint,
            importType: params.importType,
            jobId: params.jobId,
            createdIds,
            createdAt: now,
          });
          return {
            sourceLineNumber: params.row.sourceLineNumber,
            originalValues: params.row.originalValues,
            outcome: 'imported',
            rowFingerprint: fingerprint,
            createdIds,
            errors: [],
            warnings: params.row.warnings,
          };
        }

        if (params.importType === 'gym_customer_membership_register') {
          const norm = params.row
            .normalized as unknown as NormalizedGymCombinedRegisterRow;
          const custExtLockRef = norm.customer.externalId
            ? db.doc(
                `tenants/${params.tenantId}/importExternalIdLocks/${hashNaturalKey(
                  [
                    'customer',
                    norm.customer.branchId,
                    params.sourceSystem,
                    norm.customer.externalId,
                  ]
                )}`
              )
            : null;
          const memExtLockRef = norm.membershipExternalId
            ? db.doc(
                `tenants/${params.tenantId}/importExternalIdLocks/${hashNaturalKey(
                  [
                    'gym_membership',
                    norm.customer.branchId,
                    params.sourceSystem,
                    norm.membershipExternalId,
                  ]
                )}`
              )
            : null;

          const [planSnap, dupCustSnap, custExtLockSnap, memExtLockSnap] =
            await Promise.all([
              tx.get(
                db.doc(`tenants/${params.tenantId}/gymPlans/${norm.planId}`)
              ),
              custExtLockRef
                ? Promise.resolve(null)
                : tx.get(
                    db
                      .collection(`tenants/${params.tenantId}/customers`)
                      .where('branchId', '==', norm.customer.branchId)
                      .where('phone', '==', norm.customer.phone)
                      .limit(1)
                  ),
              custExtLockRef ? tx.get(custExtLockRef) : Promise.resolve(null),
              memExtLockRef ? tx.get(memExtLockRef) : Promise.resolve(null),
            ]);

          if (!planSnap.exists || planSnap.get('status') === 'archived') {
            return {
              sourceLineNumber: params.row.sourceLineNumber,
              originalValues: params.row.originalValues,
              outcome: 'failed',
              rowFingerprint: fingerprint,
              createdIds: {},
              errors: [
                {
                  field: 'planName',
                  code: 'PLAN_NOT_FOUND',
                  message: `Membership plan "${norm.planName}" is no longer active. Customer was not created.`,
                },
              ],
              warnings: [],
            };
          }

          if (custExtLockSnap && custExtLockSnap.exists) {
            return {
              sourceLineNumber: params.row.sourceLineNumber,
              originalValues: params.row.originalValues,
              outcome: 'failed',
              rowFingerprint: fingerprint,
              createdIds: {},
              errors: [
                {
                  field: 'externalId',
                  code: 'DUPLICATE_BUSINESS_RECORD',
                  message: `Customer externalId "${norm.customer.externalId}" already exists in branch "${norm.customer.branchName}". Neither customer nor membership was modified.`,
                },
              ],
              warnings: [],
            };
          }

          if (memExtLockSnap && memExtLockSnap.exists) {
            return {
              sourceLineNumber: params.row.sourceLineNumber,
              originalValues: params.row.originalValues,
              outcome: 'failed',
              rowFingerprint: fingerprint,
              createdIds: {},
              errors: [
                {
                  field: 'membershipExternalId',
                  code: 'DUPLICATE_BUSINESS_RECORD',
                  message: `Membership externalId "${norm.membershipExternalId}" already exists. Neither customer nor membership was modified.`,
                },
              ],
              warnings: [],
            };
          }

          if (dupCustSnap && !dupCustSnap.empty) {
            return {
              sourceLineNumber: params.row.sourceLineNumber,
              originalValues: params.row.originalValues,
              outcome: 'failed',
              rowFingerprint: fingerprint,
              createdIds: {},
              errors: [
                {
                  field: 'phone',
                  code: 'DUPLICATE_BUSINESS_RECORD',
                  message: `Customer with phone ${norm.customer.phone} already exists in branch "${norm.customer.branchName}". Neither customer nor membership was modified.`,
                },
              ],
              warnings: [],
            };
          }

          const customerId = randomUUID();
          const membershipId = randomUUID();
          const eventId = randomUUID();
          const createdAtTs = timestampOrFallback(norm.customer.createdAt, now);
          const updatedAtTs = timestampOrFallback(
            norm.customer.updatedAt,
            createdAtTs
          );
          const archivedAtTs =
            norm.customer.status === 'archived'
              ? timestampOrFallback(norm.customer.archivedAt, updatedAtTs)
              : null;
          const planData = planSnap.data() as Record<string, unknown>;
          const planSnapshot = {
            planId: norm.planId,
            name: String(planData.name ?? norm.planName),
            category:
              typeof planData.category === 'string' ? planData.category : null,
            durationMonths: Number(planData.durationMonths ?? 1),
            priceMinor: Number(planData.priceMinor ?? 0),
            currency: String(planData.currency ?? 'USD'),
            features: Array.isArray(planData.features)
              ? (planData.features as string[])
              : [],
            capturedAt: createdAtTs.toDate().toISOString(),
          };
          const today = todayInTimeZone(norm.branchTimeZone);
          const storedStatus =
            norm.startDate && norm.startDate > today ? 'scheduled' : 'active';

          tx.create(
            db.doc(`tenants/${params.tenantId}/customers/${customerId}`),
            {
              customerId,
              tenantId: params.tenantId,
              branchId: norm.customer.branchId,
              fullName: norm.customer.fullName,
              phone: norm.customer.phone,
              email: norm.customer.email,
              ...buildCustomerSearchIndexFields({
                fullName: norm.customer.fullName,
                phone: norm.customer.phone,
                email: norm.customer.email,
              }),
              photoAssetPath: null,
              photoCrop: norm.customer.photoCrop ?? DEFAULT_PHOTO_CROP,
              legacyHasImage: norm.customer.legacyHasImage,
              dateJoined: norm.customer.dateJoined ?? '',
              dateJoinedMissingInLegacy: !norm.customer.dateJoined,
              notes: norm.customer.notes,
              status: norm.customer.status,
              archivedAt: archivedAtTs,
              archivedByUid:
                norm.customer.status === 'archived' ? params.actorUid : null,
              linkedUserUid: null,
              linkedAt: null,
              sourceSystem: params.sourceSystem,
              externalId: norm.customer.externalId,
              legacyCustomerId: norm.customer.externalId,
              communicationPreferences: {
                whatsappOptIn: true,
                whatsappOptOutAt: null,
                emailOptIn: true,
                updatedAt: now,
              },
              importJobId: params.jobId,
              createdByUid: params.actorUid,
              updatedByUid: params.actorUid,
              createdAt: createdAtTs,
              updatedAt: updatedAtTs,
            }
          );

          if (
            norm.memberCode ||
            norm.emergencyContactName ||
            norm.emergencyContactPhone
          ) {
            tx.create(
              db.doc(
                `tenants/${params.tenantId}/gymCustomerProfiles/${customerId}`
              ),
              {
                customerId,
                tenantId: params.tenantId,
                branchId: norm.customer.branchId,
                memberCode: norm.memberCode,
                emergencyContactName: norm.emergencyContactName,
                emergencyContactPhone: norm.emergencyContactPhone,
                healthNotes: null,
                fitnessGoal: null,
                importJobId: params.jobId,
                updatedByUid: params.actorUid,
                updatedAt: updatedAtTs,
              }
            );
          }

          tx.create(
            db.doc(`tenants/${params.tenantId}/gymMemberships/${membershipId}`),
            {
              membershipId,
              tenantId: params.tenantId,
              customerId,
              branchId: norm.customer.branchId,
              branchTimeZone: norm.branchTimeZone,
              planId: norm.planId,
              planSnapshot,
              status: storedStatus,
              customerArchived: norm.customer.status === 'archived',
              startDate: norm.startDate,
              startDateMissingInImport: norm.startDateMissingInImport,
              startDateMissingInLegacy: norm.startDateMissingInImport,
              endDate: norm.endDate,
              renewalCount: 0,
              eventCount: 1,
              origin: 'historical_imported',
              activationBasis: 'zero_payment_authorized',
              notes: norm.membershipNotes,
              sourceSystem: params.sourceSystem,
              externalId: norm.membershipExternalId,
              importJobId: params.jobId,
              canceledAt: null,
              canceledByUid: null,
              cancelReason: null,
              createdByUid: params.actorUid,
              updatedByUid: params.actorUid,
              createdAt: createdAtTs,
              updatedAt: updatedAtTs,
            }
          );

          const eventPayload = {
            eventId,
            membershipId,
            tenantId: params.tenantId,
            customerId,
            branchId: norm.customer.branchId,
            sequence: 1,
            kind: 'enrolled' as const,
            origin: 'historical_imported' as const,
            planSnapshot,
            periodStart: norm.startDate || null,
            periodEnd: norm.endDate,
            effectiveDate: norm.startDate || norm.endDate,
            previousEndDate: null,
            reason:
              norm.membershipNotes ??
              'Imported via combined customer and membership register',
            actorUid: params.actorUid,
            sourceSystem: params.sourceSystem,
            importJobId: params.jobId,
            createdAt: createdAtTs,
          };

          tx.create(
            db.doc(
              `tenants/${params.tenantId}/gymMemberships/${membershipId}/events/${eventId}`
            ),
            eventPayload
          );
          tx.create(
            db.doc(
              `tenants/${params.tenantId}/gymMembershipHistory/${eventId}`
            ),
            eventPayload
          );

          if (custExtLockRef && norm.customer.externalId) {
            tx.create(custExtLockRef, {
              entityType: 'customer',
              branchId: norm.customer.branchId,
              sourceSystem: params.sourceSystem,
              externalId: norm.customer.externalId,
              targetId: customerId,
              jobId: params.jobId,
              createdAt: now,
            });
          }
          if (memExtLockRef && norm.membershipExternalId) {
            tx.create(memExtLockRef, {
              entityType: 'gym_membership',
              branchId: norm.customer.branchId,
              sourceSystem: params.sourceSystem,
              externalId: norm.membershipExternalId,
              targetId: membershipId,
              jobId: params.jobId,
              createdAt: now,
            });
          }

          const createdIds = { customerId, membershipId, eventId };
          tx.create(lockRef, {
            fingerprint,
            importType: params.importType,
            jobId: params.jobId,
            createdIds,
            createdAt: now,
          });
          return {
            sourceLineNumber: params.row.sourceLineNumber,
            originalValues: params.row.originalValues,
            outcome: 'imported',
            rowFingerprint: fingerprint,
            createdIds,
            errors: [],
            warnings: params.row.warnings,
          };
        }

        if (params.importType === 'opening_balances') {
          const norm = params.row
            .normalized as unknown as NormalizedOpeningBalanceRow;
          const obLockKey = hashNaturalKey([
            norm.branchId,
            norm.customerId,
            norm.currency,
            norm.balanceType,
            normalizeLookupKey(norm.reference),
          ]);
          const obLockRef = db.doc(
            `tenants/${params.tenantId}/openingBalanceLocks/${obLockKey}`
          );
          const accountKey = buildCustomerBillingAccountKey(
            norm.customerId,
            norm.branchId,
            norm.currency
          );
          const accountRef = db.doc(
            `tenants/${params.tenantId}/customerBillingAccounts/${accountKey}`
          );

          const [existingObLock, customerSnap, branchSnap, accountSnap] =
            await Promise.all([
              tx.get(obLockRef),
              tx.get(
                db.doc(
                  `tenants/${params.tenantId}/customers/${norm.customerId}`
                )
              ),
              tx.get(
                db.doc(`tenants/${params.tenantId}/branches/${norm.branchId}`)
              ),
              tx.get(accountRef),
            ]);

          if (existingObLock.exists) {
            return {
              sourceLineNumber: params.row.sourceLineNumber,
              originalValues: params.row.originalValues,
              outcome: 'failed',
              rowFingerprint: fingerprint,
              createdIds: {},
              errors: [
                {
                  field: 'reference',
                  code: 'DUPLICATE_BUSINESS_RECORD',
                  message: `Opening balance reference "${norm.reference}" already exists for this customer.`,
                },
              ],
              warnings: [],
            };
          }

          if (!customerSnap.exists || !branchSnap.exists) {
            return {
              sourceLineNumber: params.row.sourceLineNumber,
              originalValues: params.row.originalValues,
              outcome: 'failed',
              rowFingerprint: fingerprint,
              createdIds: {},
              errors: [
                {
                  field: 'customerPhone',
                  code: 'CUSTOMER_NOT_FOUND',
                  message: 'Target customer or branch no longer exists.',
                },
              ],
              warnings: [],
            };
          }

          const prevAccount = accountSnap.exists
            ? (accountSnap.data() as Record<string, unknown>)
            : {};
          const prevSequence =
            typeof prevAccount.ledgerSequence === 'number'
              ? prevAccount.ledgerSequence
              : typeof prevAccount.lastLedgerSequence === 'number'
                ? prevAccount.lastLedgerSequence
                : 0;
          const nextSequence = prevSequence + 1;
          const nextVersion =
            (typeof prevAccount.version === 'number'
              ? prevAccount.version
              : 0) + 1;

          const openingBalanceId = randomUUID();
          const entryId = randomUUID();
          const lines = buildOpeningBalanceLedgerLines({
            balanceType: norm.balanceType,
            amountMinor: norm.amountMinor,
          });

          tx.create(
            db.doc(
              `tenants/${params.tenantId}/openingBalances/${openingBalanceId}`
            ),
            {
              openingBalanceId,
              tenantId: params.tenantId,
              branchId: norm.branchId,
              customerId: norm.customerId,
              accountKey,
              currency: norm.currency,
              balanceType: norm.balanceType,
              amountMinor: norm.amountMinor,
              remainingDueMinor:
                norm.balanceType === 'receivable' ? norm.amountMinor : 0,
              settledMinor: 0,
              remainingCreditMinor:
                norm.balanceType === 'customer_credit' ? norm.amountMinor : 0,
              consumedMinor: 0,
              refundedMinor: 0,
              version: 1,
              asOfDate: norm.asOfDate,
              reference: norm.reference,
              notes: norm.notes,
              importJobId: params.jobId,
              approvedByUid: params.actorUid,
              approvalReason: params.reason,
              approvedAt: now,
              createdAt: now,
              updatedAt: now,
            }
          );

          tx.create(
            db.doc(`tenants/${params.tenantId}/ledgerEntries/${entryId}`),
            {
              entryId,
              tenantId: params.tenantId,
              branchId: norm.branchId,
              customerId: norm.customerId,
              accountKey,
              currency: norm.currency,
              sequence: nextSequence,
              sourceType: 'opening_balance_recorded',
              sourceId: openingBalanceId,
              effectiveDate: norm.asOfDate,
              postedAt: now,
              actorUid: params.actorUid,
              requestId: params.requestId,
              description: `Platform-imported opening ${norm.balanceType} (${norm.reference})`,
              lines,
            }
          );

          const prevReceivable =
            typeof prevAccount.receivableMinor === 'number'
              ? prevAccount.receivableMinor
              : 0;
          const prevCredit =
            typeof prevAccount.creditBalanceMinor === 'number'
              ? prevAccount.creditBalanceMinor
              : 0;

          tx.set(accountRef, {
            accountKey,
            tenantId: params.tenantId,
            customerId: norm.customerId,
            branchId: norm.branchId,
            currency: norm.currency,
            receivableMinor:
              norm.balanceType === 'receivable'
                ? safeAddMinor(prevReceivable, norm.amountMinor)
                : prevReceivable,
            creditBalanceMinor:
              norm.balanceType === 'customer_credit'
                ? safeAddMinor(prevCredit, norm.amountMinor)
                : prevCredit,
            deferredRevenueMinor:
              typeof prevAccount.deferredRevenueMinor === 'number'
                ? prevAccount.deferredRevenueMinor
                : 0,
            earnedRevenueMinor:
              typeof prevAccount.earnedRevenueMinor === 'number'
                ? prevAccount.earnedRevenueMinor
                : 0,
            taxLiabilityMinor:
              typeof prevAccount.taxLiabilityMinor === 'number'
                ? prevAccount.taxLiabilityMinor
                : 0,
            cashCollectedMinor:
              typeof prevAccount.cashCollectedMinor === 'number'
                ? prevAccount.cashCollectedMinor
                : 0,
            cashRefundedMinor:
              typeof prevAccount.cashRefundedMinor === 'number'
                ? prevAccount.cashRefundedMinor
                : 0,
            totalInvoicedMinor:
              typeof prevAccount.totalInvoicedMinor === 'number'
                ? prevAccount.totalInvoicedMinor
                : 0,
            totalCreditedMinor:
              typeof prevAccount.totalCreditedMinor === 'number'
                ? prevAccount.totalCreditedMinor
                : 0,
            ledgerSequence: nextSequence,
            version: nextVersion,
            updatedAt: now,
          });

          tx.create(obLockRef, {
            lockId: obLockKey,
            openingBalanceId,
            reference: norm.reference,
            createdAt: now,
          });

          const createdIds = { openingBalanceId, ledgerEntryId: entryId };
          tx.create(lockRef, {
            fingerprint,
            importType: 'opening_balances',
            jobId: params.jobId,
            createdIds,
            createdAt: now,
          });

          return {
            sourceLineNumber: params.row.sourceLineNumber,
            originalValues: params.row.originalValues,
            outcome: 'imported',
            rowFingerprint: fingerprint,
            createdIds,
            errors: [],
            warnings: params.row.warnings,
          };
        }

        throw new BadRequestException({
          code: 'INVALID_REQUEST',
          message: `Unsupported import type "${params.importType}".`,
        });
      });
    } catch (error) {
      return {
        sourceLineNumber: params.row.sourceLineNumber,
        originalValues: params.row.originalValues,
        outcome: 'failed',
        rowFingerprint: fingerprint,
        createdIds: {},
        errors: [
          {
            field: 'row',
            code: 'ROW_IMPORT_FAILED',
            message:
              error instanceof Error
                ? error.message
                : 'Unexpected error importing record.',
          },
        ],
        warnings: [],
      };
    }
  }

  async listImportJobs(params: {
    tenantId: string;
    importType?: string;
    limit: number;
    cursor?: string;
  }): Promise<{ items: ImportJobRecord[]; nextCursor: string | null }> {
    const db = this.firebase.firestore;
    const collectionPath = `tenants/${params.tenantId}/importJobs`;

    return paginateFilteredFirestoreQuery({
      firestore: db,
      collectionPath,
      baseQuery: db.collection(collectionPath).orderBy('createdAt', 'desc'),
      limit: params.limit,
      cursor: params.cursor,
      mapDoc: (id, data) => mapImportJob(params.tenantId, id, data),
      isAuthorized: () => true,
      matchesFilter: (item) =>
        !params.importType || item.importType === params.importType,
      getItemId: (item) => item.jobId,
    });
  }

  async listDataMovementActivity(params: {
    tenantId: string;
    action?: 'import' | 'export';
    limit: number;
    cursor?: string;
  }): Promise<{
    items: DataMovementActivityRecord[];
    nextCursor: string | null;
  }> {
    await this.assertTenantExists(params.tenantId);
    const db = this.firebase.firestore;
    const collectionPath = `tenants/${params.tenantId}/dataMovementLogs`;

    return paginateFilteredFirestoreQuery({
      firestore: db,
      collectionPath,
      baseQuery: db.collection(collectionPath).orderBy('createdAt', 'desc'),
      limit: params.limit,
      cursor: params.cursor,
      mapDoc: (id, data) => mapDataMovementActivity(params.tenantId, id, data),
      isAuthorized: () => true,
      matchesFilter: (item) => !params.action || item.action === params.action,
      getItemId: (item) => item.eventId,
    });
  }

  async getImportJob(params: { tenantId: string; jobId: string }): Promise<{
    job: ImportJobRecord;
    rows: ImportRowResult[];
    previewRows: ImportRowPreview[];
  }> {
    const db = this.firebase.firestore;
    const snap = await db
      .doc(`tenants/${params.tenantId}/importJobs/${params.jobId}`)
      .get();
    if (!snap.exists) {
      throw new NotFoundException({
        code: 'NOT_FOUND',
        message: 'Import job not found.',
      });
    }
    const data = snap.data() as Record<string, unknown>;
    return {
      job: mapImportJob(params.tenantId, params.jobId, data),
      rows: Array.isArray(data.resultRows)
        ? (data.resultRows as ImportRowResult[])
        : [],
      previewRows: Array.isArray(data.previewRows)
        ? (data.previewRows as ImportRowPreview[])
        : [],
    };
  }
}
