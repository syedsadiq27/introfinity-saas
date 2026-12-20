import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { PublicWebsiteRegistry } from '../../business/websites/public-website-registry.service';
import type {
  PublicWebsiteProductBuildContext,
  PublicWebsiteProductProvider,
  PublicWebsiteProductSection,
} from '../../business/websites/website.types';
import {
  GymPublicContentRepository,
  type PublicGymPlanSnapshot,
} from '../../infrastructure/firebase/gym-public-content.repository';

type GymWebsiteSectionConfig = {
  showPlans: boolean;
  showPrices: boolean;
  headline: string | null;
  facilities: string[];
  services: string[];
};

function sanitizeStringList(raw: unknown, maxItems: number): string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') {
      continue;
    }
    const trimmed = item.trim().slice(0, 80);
    if (!trimmed) {
      continue;
    }
    const key = trimmed.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(trimmed);
    if (result.length >= maxItems) {
      break;
    }
  }
  return result;
}

function parseGymSectionConfig(
  raw: Record<string, unknown>
): GymWebsiteSectionConfig {
  return {
    showPlans: raw.showPlans !== false,
    showPrices: raw.showPrices !== false,
    headline:
      typeof raw.headline === 'string' && raw.headline.trim()
        ? raw.headline.trim().slice(0, 140)
        : null,
    facilities: sanitizeStringList(raw.facilities, 20),
    services: sanitizeStringList(raw.services, 20),
  };
}

export function filterPublicGymPlans(params: {
  activePlans: readonly PublicGymPlanSnapshot[];
  showBranches: boolean;
  visibleBranchIds: readonly string[];
  priceVisible: boolean;
}): Array<{
  planId: string;
  name: string;
  description: string | null;
  category: string | null;
  durationMonths: number;
  branchId: string | null;
  branchName: string | null;
  priceVisible: boolean;
  priceMinor: number | null;
  currency: string;
  features: string[];
}> {
  const visibleBranchSet = new Set(params.visibleBranchIds);
  return params.activePlans
    .filter((p) => {
      if (p.branchId === null) {
        return true;
      }
      return visibleBranchSet.has(p.branchId);
    })
    .map((p) => ({
      planId: p.planId,
      name: p.name,
      description: p.description,
      category: p.category,
      durationMonths: p.durationMonths,
      branchId: params.showBranches ? p.branchId : null,
      branchName: params.showBranches ? p.branchName : null,
      priceVisible: params.priceVisible,
      priceMinor: params.priceVisible ? p.priceMinor : null,
      currency: p.currency,
      features: p.features,
    }));
}

@Injectable()
export class GymWebsiteContentService
  implements PublicWebsiteProductProvider, OnModuleInit
{
  readonly productKey = 'gym';

  constructor(
    @Inject(GymPublicContentRepository)
    private readonly gymPublicRepo: GymPublicContentRepository,
    @Inject(PublicWebsiteRegistry)
    private readonly registry: PublicWebsiteRegistry
  ) {}

  onModuleInit(): void {
    this.registry.registerProvider(this);
  }

  sanitizeConfig(raw: Record<string, unknown>): Record<string, unknown> {
    const parsed = parseGymSectionConfig(raw);
    return {
      showPlans: parsed.showPlans,
      showPrices: parsed.showPrices,
      headline: parsed.headline,
      facilities: parsed.facilities,
      services: parsed.services,
    };
  }

  async buildPublicSection(
    context: PublicWebsiteProductBuildContext
  ): Promise<PublicWebsiteProductSection | null> {
    const cfg = parseGymSectionConfig(context.sectionConfig);
    const priceVisible = context.showPricing && cfg.showPrices;

    let plans: ReturnType<typeof filterPublicGymPlans> = [];

    if (cfg.showPlans) {
      const activePlans = await this.gymPublicRepo.listActivePlansForPublicSite(
        context.tenantId,
        context.activeBranchNames
      );
      plans = filterPublicGymPlans({
        activePlans,
        showBranches: context.showBranches,
        visibleBranchIds: context.visibleBranchIds,
        priceVisible,
      });
    }

    if (
      plans.length === 0 &&
      cfg.facilities.length === 0 &&
      cfg.services.length === 0
    ) {
      return null;
    }

    return {
      productKey: 'gym',
      title: 'Memberships, Facilities & Services',
      subtitle: cfg.headline,
      data: {
        showPlans: cfg.showPlans,
        priceVisible,
        facilities: cfg.facilities,
        services: cfg.services,
        plans,
      },
    };
  }
}
