import { Injectable } from '@nestjs/common';
import type {
  ExportDatasetDescriptor,
  ProductExportDatasetProvider,
} from './export.types';

@Injectable()
export class PlatformExportRegistry {
  private readonly providers = new Map<string, ProductExportDatasetProvider>();
  private readonly datasetToProvider = new Map<
    string,
    ProductExportDatasetProvider
  >();

  registerProvider(provider: ProductExportDatasetProvider): void {
    this.providers.set(provider.productKey, provider);
    for (const descriptor of provider.descriptors) {
      this.datasetToProvider.set(descriptor.key, provider);
    }
  }

  getDescriptorsForProducts(
    enabledProducts: readonly string[]
  ): ExportDatasetDescriptor[] {
    const result: ExportDatasetDescriptor[] = [];
    for (const productKey of enabledProducts) {
      const provider = this.providers.get(productKey);
      if (provider) {
        result.push(...provider.descriptors);
      }
    }
    return result;
  }

  findProviderForDataset(
    datasetKey: string
  ): ProductExportDatasetProvider | null {
    return this.datasetToProvider.get(datasetKey) ?? null;
  }
}
