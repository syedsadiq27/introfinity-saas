export const CATALOG_ITEM_TYPES = ['product', 'service', 'fee'] as const;

export type CatalogItemType = (typeof CATALOG_ITEM_TYPES)[number];

export const CATALOG_ITEM_APPLICATIONS = [
  'manual',
  'first_enrollment',
  'every_enrollment',
  'renewal',
] as const;

export type CatalogItemApplication = (typeof CATALOG_ITEM_APPLICATIONS)[number];

export const CATALOG_ITEM_STATUSES = ['active', 'inactive'] as const;

export type CatalogItemStatus = (typeof CATALOG_ITEM_STATUSES)[number];

export type CatalogItemRecord = {
  itemId: string;
  tenantId: string;
  branchId: string;
  name: string;
  description: string | null;
  itemType: CatalogItemType;
  priceMinor: number;
  currency: string;
  taxRateBps: number | null;
  taxName: string | null;
  application: CatalogItemApplication;
  mandatory: boolean;
  status: CatalogItemStatus;
  createdByUid: string;
  updatedByUid: string;
  createdAt: string;
  updatedAt: string;
};
