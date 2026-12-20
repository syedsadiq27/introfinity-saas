import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import {
  formatMinorAmountForExport,
  matchesExportDateRange,
} from '../../business/exports/export-policy';
import type {
  ExportDatasetDescriptor,
  ExportDatasetExtractResult,
  ExportDatasetFilter,
  ExportFinancialControlTotal,
  ProductExportDatasetProvider,
} from '../../business/exports/export.types';
import { PlatformExportRegistry } from '../../business/exports/platform-export-registry.service';
import { GymExportRepository } from '../../infrastructure/firebase/gym-export.repository';

const GYM_EXPORT_DESCRIPTORS: ExportDatasetDescriptor[] = [
  {
    key: 'gym_plans_and_memberships',
    label: 'Membership Plans & Memberships',
    description:
      'Gym membership plan catalog and customer membership subscriptions with pricing, dates, and lifecycle status.',
    productKey: 'gym',
    tableNames: ['gym_plans', 'gym_memberships'],
  },
  {
    key: 'gym_membership_history',
    label: 'Membership History',
    description:
      'Append-only membership lifecycle events (enrolled, renewed, frozen, resumed, cancelled, imported).',
    productKey: 'gym',
    tableNames: ['gym_membership_history'],
  },
];

function toStr(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return '';
}

function toInt(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.trunc(value)
    : 0;
}

@Injectable()
export class GymExportDatasetsService
  implements ProductExportDatasetProvider, OnModuleInit
{
  readonly productKey = 'gym';
  readonly descriptors = GYM_EXPORT_DESCRIPTORS;

  constructor(
    @Inject(GymExportRepository)
    private readonly gymExportRepo: GymExportRepository,
    @Inject(PlatformExportRegistry)
    private readonly registry: PlatformExportRegistry
  ) {}

  onModuleInit(): void {
    this.registry.registerProvider(this);
  }

  async extractDataset(
    datasetKey: string,
    filter: ExportDatasetFilter
  ): Promise<ExportDatasetExtractResult> {
    const { tenantId, branchId, dateFrom, dateTo } = filter;
    const includeHistory = datasetKey === 'gym_membership_history';
    const snap = await this.gymExportRepo.loadTenantGymSnapshot(
      tenantId,
      includeHistory
    );

    const plansById = new Map<string, string>();
    for (const plan of snap.plans) {
      plansById.set(plan.id, toStr(plan.data.name));
    }

    if (datasetKey === 'gym_plans_and_memberships') {
      const totals = new Map<string, ExportFinancialControlTotal>();
      const planRows: string[][] = [];

      for (const plan of snap.plans) {
        const d = plan.data;
        const recBranchId = toStr(d.branchId);
        if (branchId && recBranchId && recBranchId !== branchId) {
          continue;
        }
        const createdIso = toStr(d.createdAt);
        if (!matchesExportDateRange(createdIso, dateFrom, dateTo)) {
          continue;
        }
        const currency = toStr(d.currency);
        const priceMinor = toInt(d.priceMinor);
        planRows.push([
          plan.id,
          toStr(d.name),
          String(toInt(d.durationMonths || d.durationDays)),
          formatMinorAmountForExport(priceMinor, currency),
          String(priceMinor),
          currency,
          recBranchId,
          snap.branchesById.get(recBranchId) ?? '',
          toStr(d.status || 'active'),
          toStr(d.description),
          createdIso,
          toStr(d.updatedAt),
        ]);
      }

      const membershipRows: string[][] = [];
      for (const m of snap.memberships) {
        const d = m.data;
        const recBranchId = toStr(d.branchId);
        if (branchId && recBranchId !== branchId) {
          continue;
        }
        const startDate = toStr(d.startDate) || toStr(d.createdAt).slice(0, 10);
        if (!matchesExportDateRange(startDate, dateFrom, dateTo)) {
          continue;
        }
        const planSnapshot =
          d.planSnapshot && typeof d.planSnapshot === 'object'
            ? (d.planSnapshot as Record<string, unknown>)
            : {};
        const currency = toStr(d.currency || planSnapshot.currency);
        const priceMinor = toInt(d.pricePaidMinor ?? planSnapshot.priceMinor);
        const customerId = toStr(d.customerId);
        const planId = toStr(d.planId);
        const cust = snap.customersById.get(customerId);
        const status = toStr(d.status);

        if (status !== 'canceled' && status !== 'cancelled' && currency) {
          const key = `${currency}::membership_plan_value`;
          const prev = totals.get(key);
          if (prev) {
            prev.recordCount += 1;
            prev.totalMinor += priceMinor;
          } else {
            totals.set(key, {
              currency,
              metric: 'membership_plan_value',
              recordCount: 1,
              totalMinor: priceMinor,
            });
          }
        }

        membershipRows.push([
          m.id,
          recBranchId,
          snap.branchesById.get(recBranchId) ?? '',
          customerId,
          cust?.fullName ?? '',
          cust?.phone ?? '',
          cust?.email ?? '',
          planId,
          toStr(
            planSnapshot.name || d.planNameSnapshot || plansById.get(planId)
          ),
          toStr(d.startDate),
          toStr(d.endDate),
          status,
          currency ? formatMinorAmountForExport(priceMinor, currency) : '0',
          String(priceMinor),
          currency,
          toStr(d.origin || 'operational'),
          String(toInt(d.renewalCount)),
          toStr(d.notes),
          toStr(d.createdAt),
          toStr(d.updatedAt),
        ]);
      }

      return {
        key: datasetKey,
        label: 'Membership Plans & Memberships',
        recordCount: planRows.length + membershipRows.length,
        financialControlTotals: [...totals.values()],
        tables: [
          {
            tableName: 'gym_plans',
            sheetName: 'Membership Plans',
            headers: [
              'planId',
              'name',
              'durationMonths',
              'price',
              'priceMinor',
              'currency',
              'branchId',
              'branchName',
              'status',
              'description',
              'createdAt',
              'updatedAt',
            ],
            rows: planRows,
          },
          {
            tableName: 'gym_memberships',
            sheetName: 'Memberships',
            headers: [
              'membershipId',
              'branchId',
              'branchName',
              'customerId',
              'customerName',
              'customerPhone',
              'customerEmail',
              'planId',
              'planName',
              'startDate',
              'endDate',
              'status',
              'planPrice',
              'planPriceMinor',
              'currency',
              'origin',
              'renewalCount',
              'notes',
              'createdAt',
              'updatedAt',
            ],
            rows: membershipRows,
          },
        ],
      };
    }

    const historyRows: string[][] = [];
    for (const ev of snap.historyEvents) {
      const d = ev.data;
      const recBranchId = toStr(d.branchId);
      if (branchId && recBranchId !== branchId) {
        continue;
      }
      const createdIso = toStr(d.createdAt);
      if (!matchesExportDateRange(createdIso, dateFrom, dateTo)) {
        continue;
      }
      const customerId = toStr(d.customerId);
      const cust = snap.customersById.get(customerId);
      historyRows.push([
        ev.id,
        toStr(d.membershipId),
        recBranchId,
        snap.branchesById.get(recBranchId) ?? '',
        customerId,
        cust?.fullName ?? '',
        cust?.phone ?? '',
        toStr(d.kind || d.eventType),
        toStr(d.origin || 'operational'),
        toStr(d.periodStart),
        toStr(d.periodEnd || d.nextEndDate),
        toStr(d.previousEndDate),
        toStr(d.reason),
        toStr(d.actorUid),
        createdIso,
      ]);
    }

    return {
      key: 'gym_membership_history',
      label: 'Membership History',
      recordCount: historyRows.length,
      financialControlTotals: [],
      tables: [
        {
          tableName: 'gym_membership_history',
          sheetName: 'Membership History',
          headers: [
            'eventId',
            'membershipId',
            'branchId',
            'branchName',
            'customerId',
            'customerName',
            'customerPhone',
            'eventType',
            'origin',
            'periodStart',
            'periodEnd',
            'previousEndDate',
            'reason',
            'actorUid',
            'createdAt',
          ],
          rows: historyRows,
        },
      ],
    };
  }
}
