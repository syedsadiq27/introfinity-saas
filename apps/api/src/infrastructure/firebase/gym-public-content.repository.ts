import { Inject, Injectable } from '@nestjs/common';
import { FirebaseService } from './firebase.service';

export type PublicGymPlanSnapshot = {
  planId: string;
  branchId: string | null;
  branchName: string | null;
  name: string;
  description: string | null;
  category: string | null;
  durationMonths: number;
  priceMinor: number;
  currency: string;
  features: string[];
};

@Injectable()
export class GymPublicContentRepository {
  constructor(
    @Inject(FirebaseService) private readonly firebase: FirebaseService
  ) {}

  async listActivePlansForPublicSite(
    tenantId: string
  ): Promise<PublicGymPlanSnapshot[]> {
    const db = this.firebase.firestore;
    const [plansSnap, branchesSnap] = await Promise.all([
      db
        .collection(`tenants/${tenantId}/gymPlans`)
        .where('status', '==', 'active')
        .get(),
      db.collection(`tenants/${tenantId}/branches`).get(),
    ]);

    const branchNames = new Map<string, string>();
    for (const doc of branchesSnap.docs) {
      const data = doc.data() as Record<string, unknown>;
      branchNames.set(doc.id, String(data.name ?? ''));
    }

    const plans: PublicGymPlanSnapshot[] = [];
    for (const doc of plansSnap.docs) {
      const d = doc.data() as Record<string, unknown>;
      const branchId =
        typeof d.branchId === 'string' && d.branchId.trim()
          ? d.branchId.trim()
          : null;
      plans.push({
        planId: doc.id,
        branchId,
        branchName: branchId ? (branchNames.get(branchId) ?? null) : null,
        name: String(d.name ?? ''),
        description:
          typeof d.description === 'string' && d.description.trim()
            ? d.description.trim()
            : null,
        category:
          typeof d.category === 'string' && d.category.trim()
            ? d.category.trim()
            : null,
        durationMonths:
          typeof d.durationMonths === 'number' &&
          Number.isFinite(d.durationMonths)
            ? Math.trunc(d.durationMonths)
            : 1,
        priceMinor:
          typeof d.priceMinor === 'number' && Number.isFinite(d.priceMinor)
            ? Math.trunc(d.priceMinor)
            : 0,
        currency: String(d.currency ?? 'USD'),
        features: Array.isArray(d.features)
          ? d.features
              .filter((f): f is string => typeof f === 'string')
              .map((f) => f.trim())
              .filter(Boolean)
          : [],
      });
    }

    plans.sort(
      (a, b) =>
        a.durationMonths - b.durationMonths || a.name.localeCompare(b.name)
    );
    return plans;
  }
}
