import { randomUUID } from 'node:crypto';
import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { Timestamp } from 'firebase-admin/firestore';
import type { TenantLocalizationDefaults } from '../../business/branches/branches.types';
import {
  buildDefaultGymSettings,
  DEFAULT_GYM_RECEIPT_PREFIX,
  DEFAULT_GYM_REMINDER_OFFSETS_DAYS,
  normalizeReminderOffsetsDays,
} from '../../products/gym/gym-policy';
import type { GymSettingsRecord } from '../../products/gym/gym.types';
import { FirebaseService } from './firebase.service';
import {
  resolveTenantLocalizationDefaults,
  revalidateTenantActorInTransaction,
  toIsoString,
} from './firestore-helpers';

function mapGymSettings(
  tenantId: string,
  data: Record<string, unknown>
): GymSettingsRecord {
  const receiptRaw =
    data.receipt &&
    typeof data.receipt === 'object' &&
    !Array.isArray(data.receipt)
      ? (data.receipt as Record<string, unknown>)
      : undefined;
  const rawPrefix = receiptRaw?.prefix ?? data.receiptPrefix;
  const rawFooterNote = receiptRaw?.footerNote ?? data.receiptFooterNote;

  const remindersRaw =
    data.reminders &&
    typeof data.reminders === 'object' &&
    !Array.isArray(data.reminders)
      ? (data.reminders as Record<string, unknown>)
      : undefined;
  const parsedOffsets = Array.isArray(remindersRaw?.offsetsDays)
    ? normalizeReminderOffsetsDays(
        remindersRaw.offsetsDays.filter(
          (entry): entry is number => typeof entry === 'number'
        )
      )
    : [];

  return {
    settingId: 'default',
    tenantId,
    receipt: {
      prefix:
        typeof rawPrefix === 'string' && rawPrefix.trim()
          ? rawPrefix
          : DEFAULT_GYM_RECEIPT_PREFIX,
      footerNote:
        typeof rawFooterNote === 'string' && rawFooterNote.trim()
          ? rawFooterNote
          : null,
    },
    reminders: {
      enabled:
        typeof remindersRaw?.enabled === 'boolean'
          ? remindersRaw.enabled
          : true,
      offsetsDays:
        parsedOffsets.length > 0
          ? parsedOffsets
          : [...DEFAULT_GYM_REMINDER_OFFSETS_DAYS],
      automatedDispatchEnabled:
        typeof remindersRaw?.automatedDispatchEnabled === 'boolean'
          ? remindersRaw.automatedDispatchEnabled
          : false,
    },
    updatedByUid:
      typeof data.updatedByUid === 'string' && data.updatedByUid.trim()
        ? data.updatedByUid
        : null,
    updatedAt: data.updatedAt ? toIsoString(data.updatedAt) : null,
  };
}

@Injectable()
export class GymRepository {
  constructor(
    @Inject(FirebaseService) private readonly firebase: FirebaseService
  ) {}

  async getGymSettings(params: { tenantId: string }): Promise<{
    settings: GymSettingsRecord;
    tenantDefaults: TenantLocalizationDefaults;
  }> {
    const db = this.firebase.firestore;
    const [gymSnap, tenantSettingsSnap] = await Promise.all([
      db.doc(`tenants/${params.tenantId}/gymSettings/default`).get(),
      db.doc(`tenants/${params.tenantId}/settings/general`).get(),
    ]);

    const settings = gymSnap.exists
      ? mapGymSettings(
          params.tenantId,
          gymSnap.data() as Record<string, unknown>
        )
      : buildDefaultGymSettings(params.tenantId);

    const tenantDefaults = resolveTenantLocalizationDefaults(
      params.tenantId,
      tenantSettingsSnap.exists
        ? (tenantSettingsSnap.data() as Record<string, unknown>)
        : undefined
    );

    return { settings, tenantDefaults };
  }

  async updateGymSettings(params: {
    tenantId: string;
    actorUid: string;
    requestId: string;
    patch: {
      receipt?: {
        prefix?: string;
        footerNote?: string | null;
      };
      reminders?: {
        enabled?: boolean;
        offsetsDays?: number[];
        automatedDispatchEnabled?: boolean;
      };
    };
  }): Promise<{
    settings: GymSettingsRecord;
    tenantDefaults: TenantLocalizationDefaults;
  }> {
    const db = this.firebase.firestore;
    const gymSettingsRef = db.doc(
      `tenants/${params.tenantId}/gymSettings/default`
    );
    const tenantSettingsRef = db.doc(
      `tenants/${params.tenantId}/settings/general`
    );
    const changedFields = [
      ...Object.entries(params.patch.receipt ?? {})
        .filter(([, value]) => value !== undefined)
        .map(([key]) => `receipt.${key}`),
      ...Object.entries(params.patch.reminders ?? {})
        .filter(([, value]) => value !== undefined)
        .map(([key]) => `reminders.${key}`),
    ].sort();

    return db.runTransaction(async (tx) => {
      const actor = await revalidateTenantActorInTransaction(
        db,
        tx,
        params.tenantId,
        params.actorUid,
        'gym:settings:write'
      );

      if (actor.membership.scope.type !== 'tenant') {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Updating gym settings requires tenant-wide authority',
        });
      }

      const [gymSnap, tenantSettingsSnap] = await Promise.all([
        tx.get(gymSettingsRef),
        tx.get(tenantSettingsRef),
      ]);

      const base = gymSnap.exists
        ? mapGymSettings(
            params.tenantId,
            gymSnap.data() as Record<string, unknown>
          )
        : buildDefaultGymSettings(params.tenantId);

      const nextOffsets =
        params.patch.reminders?.offsetsDays !== undefined
          ? normalizeReminderOffsetsDays(params.patch.reminders.offsetsDays)
          : base.reminders.offsetsDays;

      const now = Timestamp.now();
      const nextDoc = {
        settingId: 'default' as const,
        tenantId: params.tenantId,
        receipt: {
          prefix: params.patch.receipt?.prefix ?? base.receipt.prefix,
          footerNote:
            params.patch.receipt?.footerNote !== undefined
              ? params.patch.receipt.footerNote
              : base.receipt.footerNote,
        },
        reminders: {
          enabled: params.patch.reminders?.enabled ?? base.reminders.enabled,
          offsetsDays:
            nextOffsets.length > 0
              ? nextOffsets
              : [...DEFAULT_GYM_REMINDER_OFFSETS_DAYS],
          automatedDispatchEnabled:
            params.patch.reminders?.automatedDispatchEnabled ??
            base.reminders.automatedDispatchEnabled,
        },
        updatedByUid: params.actorUid,
        updatedAt: now,
      };

      const auditId = randomUUID();
      const auditRef = db.doc(
        `tenants/${params.tenantId}/auditLogs/${auditId}`
      );

      tx.set(gymSettingsRef, nextDoc);
      tx.set(auditRef, {
        eventId: auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action: 'gym_settings.updated',
        targetType: 'gymSettings',
        targetId: 'default',
        requestId: params.requestId,
        metadata: {
          changedFields: changedFields.join(','),
        },
        createdAt: now,
      });

      return {
        settings: mapGymSettings(params.tenantId, nextDoc),
        tenantDefaults: resolveTenantLocalizationDefaults(
          params.tenantId,
          tenantSettingsSnap.exists
            ? (tenantSettingsSnap.data() as Record<string, unknown>)
            : undefined
        ),
      };
    });
  }
}
