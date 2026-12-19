import { randomUUID } from 'node:crypto';
import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { Timestamp } from 'firebase-admin/firestore';
import type { TenantLocalizationDefaults } from '../../business/branches/branches.types';
import {
  buildDefaultGymSettings,
  DEFAULT_GYM_RECEIPT_PREFIX,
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
      receipt: {
        prefix?: string;
        footerNote?: string | null;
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
    const changedFields = Object.entries(params.patch.receipt)
      .filter(([, value]) => value !== undefined)
      .map(([key]) => `receipt.${key}`)
      .sort();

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

      const now = Timestamp.now();
      const nextDoc = {
        settingId: 'default' as const,
        tenantId: params.tenantId,
        receipt: {
          prefix: params.patch.receipt.prefix ?? base.receipt.prefix,
          footerNote:
            params.patch.receipt.footerNote !== undefined
              ? params.patch.receipt.footerNote
              : base.receipt.footerNote,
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
