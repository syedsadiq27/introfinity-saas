import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { PublicWebsiteRegistry } from '../../business/websites/public-website-registry.service';
import type {
  PublicWebsiteProductBuildContext,
  PublicWebsiteProductProvider,
  PublicWebsiteProductSection,
} from '../../business/websites/website.types';
import { GymPublicContentRepository } from '../../infrastructure/firebase/gym-public-content.repository';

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

    let plans: Array<{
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
    }> = [];

    if (cfg.showPlans) {
      const visibleBranchSet = new Set(context.visibleBranchIds);
      const activePlans = await this.gymPublicRepo.listActivePlansForPublicSite(
        context.tenantId
      );
      plans = activePlans
        .filter(
          (p) =>
            p.branchId === null ||
            visibleBranchSet.size === 0 ||
            visibleBranchSet.has(p.branchId)
        )
        .map((p) => ({
          planId: p.planId,
          name: p.name,
          description: p.description,
          category: p.category,
          durationMonths: p.durationMonths,
          branchId: p.branchId,
          branchName: p.branchName,
          priceVisible,
          priceMinor: priceVisible ? p.priceMinor : null,
          currency: p.currency,
          features: p.features,
        }));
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
