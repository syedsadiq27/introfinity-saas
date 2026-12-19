import { randomUUID } from 'node:crypto';
import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { Timestamp } from 'firebase-admin/firestore';
import type { TenantLocalizationDefaults } from '../../business/branches/branches.types';
import { buildDefaultBusinessSettings } from '../../business/settings/business-settings.policy';
import type { BusinessSettingsRecord } from '../../business/settings/business-settings.types';
import { FirebaseService } from './firebase.service';
import {
  resolveTenantLocalizationDefaults,
  revalidateTenantActorInTransaction,
  toIsoString,
} from './firestore-helpers';

function mapBusinessSettings(
  tenantId: string,
  data: Record<string, unknown>
): BusinessSettingsRecord {
  return {
    settingId: 'default',
    tenantId,
    brandTagline:
      typeof data.brandTagline === 'string' && data.brandTagline.trim()
        ? data.brandTagline
        : null,
    supportPhone:
      typeof data.supportPhone === 'string' && data.supportPhone.trim()
        ? data.supportPhone
        : null,
    supportWebsite:
      typeof data.supportWebsite === 'string' && data.supportWebsite.trim()
        ? data.supportWebsite
        : null,
    updatedByUid:
      typeof data.updatedByUid === 'string' && data.updatedByUid.trim()
        ? data.updatedByUid
        : null,
    updatedAt: data.updatedAt ? toIsoString(data.updatedAt) : null,
  };
}

@Injectable()
export class BusinessSettingsRepository {
  constructor(
    @Inject(FirebaseService) private readonly firebase: FirebaseService
  ) {}

  async getBusinessSettings(params: { tenantId: string }): Promise<{
    settings: BusinessSettingsRecord;
    tenantDefaults: TenantLocalizationDefaults;
  }> {
    const db = this.firebase.firestore;
    const [businessSnap, tenantSettingsSnap] = await Promise.all([
      db.doc(`tenants/${params.tenantId}/businessSettings/default`).get(),
      db.doc(`tenants/${params.tenantId}/settings/general`).get(),
    ]);

    const settings = businessSnap.exists
      ? mapBusinessSettings(
          params.tenantId,
          businessSnap.data() as Record<string, unknown>
        )
      : buildDefaultBusinessSettings(params.tenantId);

    const tenantDefaults = resolveTenantLocalizationDefaults(
      params.tenantId,
      tenantSettingsSnap.exists
        ? (tenantSettingsSnap.data() as Record<string, unknown>)
        : undefined
    );

    return { settings, tenantDefaults };
  }

  async updateBusinessSettings(params: {
    tenantId: string;
    actorUid: string;
    requestId: string;
    patch: {
      brandTagline?: string | null;
      supportPhone?: string | null;
      supportWebsite?: string | null;
    };
  }): Promise<{
    settings: BusinessSettingsRecord;
    tenantDefaults: TenantLocalizationDefaults;
  }> {
    const db = this.firebase.firestore;
    const businessSettingsRef = db.doc(
      `tenants/${params.tenantId}/businessSettings/default`
    );
    const tenantSettingsRef = db.doc(
      `tenants/${params.tenantId}/settings/general`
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
        'tenant:settings:write'
      );

      if (actor.membership.scope.type !== 'tenant') {
        throw new ForbiddenException({
          code: 'FORBIDDEN',
          message: 'Updating business settings requires tenant-wide authority',
        });
      }

      const [businessSnap, tenantSettingsSnap] = await Promise.all([
        tx.get(businessSettingsRef),
        tx.get(tenantSettingsRef),
      ]);

      const base = businessSnap.exists
        ? mapBusinessSettings(
            params.tenantId,
            businessSnap.data() as Record<string, unknown>
          )
        : buildDefaultBusinessSettings(params.tenantId);

      const now = Timestamp.now();
      const nextDoc = {
        settingId: 'default' as const,
        tenantId: params.tenantId,
        brandTagline:
          params.patch.brandTagline !== undefined
            ? params.patch.brandTagline
            : base.brandTagline,
        supportPhone:
          params.patch.supportPhone !== undefined
            ? params.patch.supportPhone
            : base.supportPhone,
        supportWebsite:
          params.patch.supportWebsite !== undefined
            ? params.patch.supportWebsite
            : base.supportWebsite,
        updatedByUid: params.actorUid,
        updatedAt: now,
      };

      const auditId = randomUUID();
      const auditRef = db.doc(
        `tenants/${params.tenantId}/auditLogs/${auditId}`
      );

      tx.set(businessSettingsRef, nextDoc);
      tx.set(auditRef, {
        eventId: auditId,
        tenantId: params.tenantId,
        actorUid: params.actorUid,
        action: 'business_settings.updated',
        targetType: 'businessSettings',
        targetId: 'default',
        requestId: params.requestId,
        metadata: {
          changedFields: changedFields.join(','),
        },
        createdAt: now,
      });

      return {
        settings: mapBusinessSettings(params.tenantId, nextDoc),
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
