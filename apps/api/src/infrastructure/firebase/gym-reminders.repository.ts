import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import type { NotificationDeliveryRecord } from '../../business/notifications/notifications.types';
import { scopeCovers } from '../../foundation/access-control/access-policy';
import type { TenantScope } from '../../foundation/tenants/tenant.types';
import {
  buildGymRenewalReminderDedupeKey,
  evaluateGymRenewalReminders,
  type GymReminderMembershipInput,
  type GymRenewalReminderQueueResponse,
} from '../../products/gym/gym-reminder-policy';
import type { StoredMembershipStatus } from '../../products/gym/gym.types';
import { FirebaseService } from './firebase.service';
import { GymRepository } from './gym.repository';
import { NotificationRepository } from './notification.repository';

function isWithinScope(actorScope: TenantScope, branchId: string): boolean {
  if (!branchId) {
    return actorScope.type === 'tenant';
  }
  return scopeCovers(actorScope, { type: 'branches', branchIds: [branchId] });
}

@Injectable()
export class GymRemindersRepository {
  constructor(
    @Inject(FirebaseService) private readonly firebase: FirebaseService,
    @Inject(GymRepository) private readonly gymRepository: GymRepository,
    @Inject(NotificationRepository)
    private readonly notificationRepository: NotificationRepository
  ) {}

  private async batchGetCustomers(
    tenantId: string,
    customerIds: string[]
  ): Promise<Map<string, Record<string, unknown>>> {
    const result = new Map<string, Record<string, unknown>>();
    const unique = [...new Set(customerIds.filter(Boolean))];
    if (unique.length === 0) {
      return result;
    }
    const db = this.firebase.firestore;
    const chunkSize = 200;
    for (let i = 0; i < unique.length; i += chunkSize) {
      const refs = unique
        .slice(i, i + chunkSize)
        .map((id) => db.doc(`tenants/${tenantId}/customers/${id}`));
      const snaps = await db.getAll(...refs);
      for (const snap of snaps) {
        if (snap.exists) {
          result.set(snap.id, snap.data() as Record<string, unknown>);
        }
      }
    }
    return result;
  }

  async getRenewalReminderQueue(params: {
    tenantId: string;
    actorScope: TenantScope;
    branchId?: string;
    includeSuppressed?: boolean;
    asOfDate?: string;
  }): Promise<GymRenewalReminderQueueResponse> {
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
    let membershipsQuery: FirebaseFirestore.Query = db.collection(
      `tenants/${params.tenantId}/gymMemberships`
    );
    if (params.branchId) {
      membershipsQuery = membershipsQuery.where(
        'branchId',
        '==',
        params.branchId
      );
    }

    const [{ settings }, branchesSnap, membershipsSnap] = await Promise.all([
      this.gymRepository.getGymSettings({ tenantId: params.tenantId }),
      db.collection(`tenants/${params.tenantId}/branches`).get(),
      membershipsQuery.get(),
    ]);

    const branchMeta = new Map<string, { name: string; timezone: string }>();
    for (const doc of branchesSnap.docs) {
      const data = doc.data() as Record<string, unknown>;
      branchMeta.set(doc.id, {
        name:
          typeof data.name === 'string' && data.name.trim()
            ? data.name
            : doc.id,
        timezone:
          typeof data.timezone === 'string' && data.timezone.trim()
            ? data.timezone
            : 'UTC',
      });
    }

    const scopedDocs = membershipsSnap.docs.filter((doc) => {
      const branchId = String(doc.get('branchId') ?? '');
      if (!isWithinScope(params.actorScope, branchId)) {
        return false;
      }
      if (params.branchId && branchId !== params.branchId) {
        return false;
      }
      return true;
    });

    const customerIds = scopedDocs.map((doc) =>
      String(doc.get('customerId') ?? '')
    );
    const customerMap = await this.batchGetCustomers(
      params.tenantId,
      customerIds
    );

    const candidateDedupeKeys: string[] = [];
    const membershipInputs: GymReminderMembershipInput[] = [];

    for (const doc of scopedDocs) {
      const data = doc.data() as Record<string, unknown>;
      const branchId = String(data.branchId ?? '');
      const customerId = String(data.customerId ?? '');
      const customer = customerMap.get(customerId);
      const branch = branchMeta.get(branchId);
      const planSnap =
        data.planSnapshot && typeof data.planSnapshot === 'object'
          ? (data.planSnapshot as Record<string, unknown>)
          : {};
      const status: StoredMembershipStatus =
        data.status === 'scheduled' || data.status === 'canceled'
          ? data.status
          : 'active';
      const endDate = typeof data.endDate === 'string' ? data.endDate : '';
      const renewalCount =
        typeof data.renewalCount === 'number' ? data.renewalCount : 0;

      const prefs =
        customer?.communicationPreferences &&
        typeof customer.communicationPreferences === 'object'
          ? (customer.communicationPreferences as Record<string, unknown>)
          : null;
      const whatsappOptIn = prefs ? prefs.whatsappOptIn !== false : true;
      const customerStatus =
        customer?.status === 'archived' || data.customerArchived === true
          ? 'archived'
          : 'active';

      membershipInputs.push({
        membershipId: doc.id,
        customerId,
        customerFullName:
          typeof customer?.fullName === 'string' && customer.fullName.trim()
            ? customer.fullName
            : typeof data.customerFullName === 'string'
              ? data.customerFullName
              : 'Member',
        customerPhone:
          typeof customer?.phone === 'string'
            ? customer.phone
            : typeof data.customerPhone === 'string'
              ? data.customerPhone
              : '',
        customerStatus,
        whatsappOptIn,
        branchId,
        branchName: branch?.name ?? branchId,
        branchTimeZone:
          typeof data.branchTimeZone === 'string' && data.branchTimeZone.trim()
            ? data.branchTimeZone
            : (branch?.timezone ?? 'UTC'),
        planId: String(data.planId ?? ''),
        planName:
          typeof planSnap.name === 'string' && planSnap.name.trim()
            ? planSnap.name
            : String(data.planId ?? 'Membership'),
        status,
        startDate: typeof data.startDate === 'string' ? data.startDate : '',
        endDate,
        renewalCount,
      });

      if (endDate) {
        for (const offsetDays of settings.reminders.offsetsDays) {
          candidateDedupeKeys.push(
            buildGymRenewalReminderDedupeKey({
              membershipId: doc.id,
              endDate,
              renewalCount,
              offsetDays,
            })
          );
        }
      }
    }

    const sentDedupeKeys =
      await this.notificationRepository.getRecordedDedupeKeys(
        params.tenantId,
        candidateDedupeKeys
      );

    return evaluateGymRenewalReminders({
      memberships: membershipInputs,
      offsetsDays: settings.reminders.offsetsDays,
      remindersEnabled: settings.reminders.enabled,
      automatedDispatchEnabled: settings.reminders.automatedDispatchEnabled,
      sentDedupeKeys,
      includeSuppressed: params.includeSuppressed ?? true,
      asOfDate: params.asOfDate,
      generatedAt: new Date().toISOString(),
    });
  }

  async dispatchDueRenewalReminders(params: {
    tenantId: string;
    actorUid: string;
    actorScope: TenantScope;
    requestId: string;
    branchId?: string;
    asOfDate?: string;
    limit?: number;
  }): Promise<{
    summary: {
      processedCount: number;
      deliveredCount: number;
      retryingCount: number;
      failedCount: number;
      skippedDuplicateCount: number;
      suppressedCount: number;
    };
    deliveries: NotificationDeliveryRecord[];
  }> {
    const queue = await this.getRenewalReminderQueue({
      tenantId: params.tenantId,
      actorScope: params.actorScope,
      branchId: params.branchId,
      includeSuppressed: false,
      asOfDate: params.asOfDate,
    });

    if (!queue.remindersEnabled) {
      throw new ConflictException({
        code: 'CONFLICT',
        message: 'Gym renewal reminders are disabled in gym settings',
      });
    }

    const maxItems = params.limit ?? 50;
    const eligibleDue = queue.dueItems
      .filter((item) => item.eligible)
      .slice(0, maxItems);

    const deliveries: NotificationDeliveryRecord[] = [];
    let deliveredCount = 0;
    let retryingCount = 0;
    let failedCount = 0;
    let skippedDuplicateCount = 0;
    let suppressedCount = 0;

    for (const item of eligibleDue) {
      const outcome =
        await this.notificationRepository.sendAutomatedNotification({
          tenantId: params.tenantId,
          actorUid: params.actorUid,
          requestId: params.requestId,
          customerId: item.customerId,
          templateKey: 'membership_renewal_reminder',
          contextKind: 'membership',
          contextId: item.membershipId,
          dedupeKey: item.dedupeKey,
          variables: {
            planName: item.planName,
            endDate: item.endDate,
            timingPhrase: item.timingPhrase,
          },
        });

      deliveries.push(outcome.delivery);
      if (outcome.deduplicated) {
        skippedDuplicateCount += 1;
      } else if (outcome.delivery.status === 'delivered') {
        deliveredCount += 1;
      } else if (outcome.delivery.status === 'retrying') {
        retryingCount += 1;
      } else if (outcome.delivery.status === 'failed') {
        failedCount += 1;
      } else {
        suppressedCount += 1;
      }
    }

    return {
      summary: {
        processedCount: deliveries.length,
        deliveredCount,
        retryingCount,
        failedCount,
        skippedDuplicateCount,
        suppressedCount,
      },
      deliveries,
    };
  }
}
