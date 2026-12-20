import { Inject, Injectable } from '@nestjs/common';
import { Timestamp } from 'firebase-admin/firestore';
import { FirebaseService } from './firebase.service';

export interface GymExportRawSnapshot {
  branchesById: Map<string, string>;
  customersById: Map<
    string,
    { fullName: string; phone: string; email: string }
  >;
  plans: Array<{ id: string; data: Record<string, unknown> }>;
  memberships: Array<{ id: string; data: Record<string, unknown> }>;
  historyEvents: Array<{ id: string; data: Record<string, unknown> }>;
}

function normalizeDocData(
  raw: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v instanceof Timestamp) {
      out[k] = v.toDate().toISOString();
    } else {
      out[k] = v;
    }
  }
  return out;
}

@Injectable()
export class GymExportRepository {
  constructor(
    @Inject(FirebaseService) private readonly firebase: FirebaseService
  ) {}

  async loadTenantGymSnapshot(
    tenantId: string,
    includeHistory: boolean
  ): Promise<GymExportRawSnapshot> {
    const db = this.firebase.firestore;
    const [branchesSnap, customersSnap, plansSnap, membershipsSnap] =
      await Promise.all([
        db.collection(`tenants/${tenantId}/branches`).get(),
        db.collection(`tenants/${tenantId}/customers`).get(),
        db.collection(`tenants/${tenantId}/gymPlans`).get(),
        db.collection(`tenants/${tenantId}/gymMemberships`).get(),
      ]);

    const branchesById = new Map<string, string>();
    for (const doc of branchesSnap.docs) {
      branchesById.set(doc.id, String(doc.get('name') ?? ''));
    }

    const customersById = new Map<
      string,
      { fullName: string; phone: string; email: string }
    >();
    for (const doc of customersSnap.docs) {
      const d = doc.data() as Record<string, unknown>;
      customersById.set(doc.id, {
        fullName: typeof d.fullName === 'string' ? d.fullName : '',
        phone: typeof d.phone === 'string' ? d.phone : '',
        email: typeof d.email === 'string' ? d.email : '',
      });
    }

    const plans = plansSnap.docs.map((doc) => ({
      id: doc.id,
      data: normalizeDocData(doc.data() as Record<string, unknown>),
    }));

    const memberships = membershipsSnap.docs.map((doc) => ({
      id: doc.id,
      data: normalizeDocData(doc.data() as Record<string, unknown>),
    }));

    const historyEvents: Array<{ id: string; data: Record<string, unknown> }> =
      [];
    if (includeHistory) {
      const topLevelSnap = await db
        .collection(`tenants/${tenantId}/gymMembershipHistory`)
        .get();
      for (const doc of topLevelSnap.docs) {
        historyEvents.push({
          id: doc.id,
          data: normalizeDocData(doc.data() as Record<string, unknown>),
        });
      }

      const subEventSnaps = await Promise.all(
        membershipsSnap.docs.map((mDoc) =>
          db
            .collection(`tenants/${tenantId}/gymMemberships/${mDoc.id}/events`)
            .get()
        )
      );
      for (const snap of subEventSnaps) {
        for (const doc of snap.docs) {
          historyEvents.push({
            id: doc.id,
            data: normalizeDocData(doc.data() as Record<string, unknown>),
          });
        }
      }
    }

    return {
      branchesById,
      customersById,
      plans,
      memberships,
      historyEvents,
    };
  }
}
