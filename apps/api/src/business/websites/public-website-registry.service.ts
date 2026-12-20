import { Injectable } from '@nestjs/common';
import type {
  PublicWebsiteProductBuildContext,
  PublicWebsiteProductProvider,
  PublicWebsiteProductSection,
} from './website.types';

@Injectable()
export class PublicWebsiteRegistry {
  private readonly providers = new Map<string, PublicWebsiteProductProvider>();

  registerProvider(provider: PublicWebsiteProductProvider): void {
    this.providers.set(provider.productKey, provider);
  }

  sanitizeProductSections(
    enabledProducts: readonly string[],
    rawSections: Record<string, Record<string, unknown>>
  ): Record<string, Record<string, unknown>> {
    const result: Record<string, Record<string, unknown>> = {};
    for (const productKey of enabledProducts) {
      const provider = this.providers.get(productKey);
      const raw = rawSections[productKey];
      if (provider && raw && typeof raw === 'object') {
        result[productKey] = provider.sanitizeConfig(raw);
      }
    }
    return result;
  }

  async buildProductSections(params: {
    tenantId: string;
    enabledProducts: readonly string[];
    showBranches: boolean;
    visibleBranchIds: string[];
    activeBranchNames: Record<string, string>;
    showPricing: boolean;
    productSections: Record<string, Record<string, unknown>>;
  }): Promise<PublicWebsiteProductSection[]> {
    const sections: PublicWebsiteProductSection[] = [];
    for (const productKey of params.enabledProducts) {
      const provider = this.providers.get(productKey);
      if (!provider) {
        continue;
      }
      const context: PublicWebsiteProductBuildContext = {
        tenantId: params.tenantId,
        showBranches: params.showBranches,
        visibleBranchIds: params.visibleBranchIds,
        activeBranchNames: params.activeBranchNames,
        showPricing: params.showPricing,
        sectionConfig: params.productSections[productKey] ?? {},
      };
      const built = await provider.buildPublicSection(context);
      if (built) {
        sections.push(built);
      }
    }
    return sections;
  }
}
