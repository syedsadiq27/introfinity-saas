import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import {
  resolveReportDateRange,
  type ReportBranchMeta,
} from '../../business/billing/billing-reporting-policy';
import type { ReportPeriod } from '../../business/billing/billing-reporting.types';
import { formatDateInTimeZone } from '../../business/branches/branch-policy';
import { scopeCovers } from '../../foundation/access-control/access-policy';
import type { TenantScope } from '../../foundation/tenants/tenant.types';
import {
  aggregateGymMembershipAnalytics,
  type AnalyticsMembershipHistoryInput,
  type AnalyticsMembershipInput,
} from '../../products/gym/gym-analytics-policy';
import type { GymMembershipAnalyticsResponse } from '../../products/gym/gym-analytics.types';
import type {
  MembershipEventKind,
  StoredMembershipStatus,
} from '../../products/gym/gym.types';
import { FirebaseService } from './firebase.service';
import { toIsoString } from './firestore-helpers';

function isWithinScope(actorScope: TenantScope, branchId: string): boolean {
  if (!branchId) {
    return actorScope.type === 'tenant';
  }
  return scopeCovers(actorScope, { type: 'branches', branchIds: [branchId] });
}

@Injectable()
export class GymAnalyticsRepository {
  constructor(
    @Inject(FirebaseService) private readonly firebase: FirebaseService
  ) {}

  async getMembershipAnalytics(params: {
    tenantId: string;
    actorScope: TenantScope;
    period: ReportPeriod;
    from?: string;
    to?: string;
    branchId?: string;
  }): Promise<GymMembershipAnalyticsResponse> {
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
    const [tenantSnap, branchesSnap] = await Promise.all([
      db.doc(`tenants/${params.tenantId}`).get(),
      db.collection(`tenants/${params.tenantId}/branches`).get(),
    ]);

    const tenantData = (tenantSnap.data() as Record<string, unknown>) ?? {};
    const tenantDefaultTz =
      typeof tenantData.defaultTimezone === 'string' &&
      tenantData.defaultTimezone.trim()
        ? tenantData.defaultTimezone
        : 'UTC';

    const authorizedBranches: ReportBranchMeta[] = [];
    const branchTzById = new Map<string, string>();
    for (const doc of branchesSnap.docs) {
      const data = doc.data() as Record<string, unknown>;
      const tz =
        typeof data.timezone === 'string' && data.timezone.trim()
          ? data.timezone
          : tenantDefaultTz;
      branchTzById.set(doc.id, tz);
      if (!isWithinScope(params.actorScope, doc.id)) {
        continue;
      }
      if (params.branchId && doc.id !== params.branchId) {
        continue;
      }
      authorizedBranches.push({
        branchId: doc.id,
        name: typeof data.name === 'string' ? data.name : doc.id,
        code:
          typeof data.code === 'string' && data.code.trim() ? data.code : null,
        currency: typeof data.currency === 'string' ? data.currency : 'USD',
        timezone: tz,
      });
    }

    const selectedTimeZone =
      (params.branchId
        ? authorizedBranches.find((b) => b.branchId === params.branchId)
            ?.timezone
        : authorizedBranches.length === 1
          ? authorizedBranches[0]?.timezone
          : tenantDefaultTz) ?? tenantDefaultTz;

    let window;
    try {
      window = resolveReportDateRange({
        period: params.period,
        from: params.from,
        to: params.to,
        timeZone: selectedTimeZone,
      });
    } catch (err) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message:
          err instanceof Error ? err.message : 'Invalid analytics date range',
      });
    }

    let membershipsQuery: FirebaseFirestore.Query = db.collection(
      `tenants/${params.tenantId}/gymMemberships`
    );
    let historyQuery: FirebaseFirestore.Query = db.collection(
      `tenants/${params.tenantId}/gymMembershipHistory`
    );
    if (params.branchId) {
      membershipsQuery = membershipsQuery.where(
        'branchId',
        '==',
        params.branchId
      );
      historyQuery = historyQuery.where('branchId', '==', params.branchId);
    }

    const [membershipsSnap, historySnap] = await Promise.all([
      membershipsQuery.get(),
      historyQuery.get(),
    ]);

    const matchesBranch = (branchId: string): boolean => {
      if (!isWithinScope(params.actorScope, branchId)) {
        return false;
      }
      if (params.branchId && branchId !== params.branchId) {
        return false;
      }
      return true;
    };

    const memberships: AnalyticsMembershipInput[] = [];
    for (const doc of membershipsSnap.docs) {
      const data = doc.data() as Record<string, unknown>;
      const branchId = String(data.branchId ?? '');
      if (!matchesBranch(branchId)) {
        continue;
      }
      const planSnap =
        data.planSnapshot && typeof data.planSnapshot === 'object'
          ? (data.planSnapshot as Record<string, unknown>)
          : {};
      const status: StoredMembershipStatus =
        data.status === 'scheduled' || data.status === 'canceled'
          ? data.status
          : 'active';
      memberships.push({
        membershipId: doc.id,
        branchId,
        branchTimeZone:
          typeof data.branchTimeZone === 'string' && data.branchTimeZone.trim()
            ? data.branchTimeZone
            : (branchTzById.get(branchId) ?? selectedTimeZone),
        planId: String(data.planId ?? ''),
        planName:
          typeof planSnap.name === 'string' && planSnap.name.trim()
            ? planSnap.name
            : String(data.planId ?? ''),
        planCurrency:
          typeof planSnap.currency === 'string' ? planSnap.currency : 'USD',
        planDurationMonths:
          typeof planSnap.durationMonths === 'number' &&
          planSnap.durationMonths >= 1
            ? planSnap.durationMonths
            : 1,
        status,
        customerArchived: data.customerArchived === true,
        startDate: typeof data.startDate === 'string' ? data.startDate : '',
        startDateMissingInLegacy: data.startDateMissingInLegacy === true,
        endDate: typeof data.endDate === 'string' ? data.endDate : '',
      });
    }

    const historyEvents: AnalyticsMembershipHistoryInput[] = [];
    for (const doc of historySnap.docs) {
      const data = doc.data() as Record<string, unknown>;
      const branchId = String(data.branchId ?? '');
      if (!matchesBranch(branchId)) {
        continue;
      }
      const kind: MembershipEventKind =
        data.kind === 'renewed' ||
        data.kind === 'canceled' ||
        data.kind === 'correction_impact_reviewed'
          ? data.kind
          : 'enrolled';
      const planSnap =
        data.planSnapshot && typeof data.planSnapshot === 'object'
          ? (data.planSnapshot as Record<string, unknown>)
          : null;
      const explicitEffective =
        typeof data.effectiveDate === 'string' && data.effectiveDate.trim()
          ? data.effectiveDate.trim()
          : null;
      const periodStart =
        typeof data.periodStart === 'string' && data.periodStart.trim()
          ? data.periodStart.trim()
          : null;
      const isLegacyMigrated =
        data.origin === 'historical_imported' ||
        data.actorUid === 'migration' ||
        (typeof data.reason === 'string' &&
          data.reason.toLowerCase().includes('migrated'));
      const branchTz = branchTzById.get(branchId) ?? selectedTimeZone;

      let effectiveDate: string | null = explicitEffective ?? periodStart;
      let missingDateInLegacy = false;
      if (!effectiveDate) {
        if (kind === 'enrolled' && isLegacyMigrated) {
          missingDateInLegacy = true;
        } else if (kind === 'canceled' && data.createdAt) {
          const iso = toIsoString(data.createdAt);
          effectiveDate = formatDateInTimeZone(new Date(iso), branchTz);
        } else {
          missingDateInLegacy = true;
        }
      }

      historyEvents.push({
        eventId: doc.id,
        membershipId: String(data.membershipId ?? ''),
        branchId,
        planId:
          typeof planSnap?.planId === 'string' && planSnap.planId.trim()
            ? planSnap.planId
            : null,
        kind,
        origin: isLegacyMigrated ? 'historical_imported' : 'operational',
        effectiveDate,
        missingDateInLegacy,
      });
    }

    return aggregateGymMembershipAnalytics({
      window,
      branchId: params.branchId ?? null,
      branches: authorizedBranches,
      memberships,
      historyEvents,
      generatedAt: new Date().toISOString(),
    });
  }
}
