export const BRANCH_STATUSES = ['active', 'archived'] as const;

export type BranchStatus = (typeof BRANCH_STATUSES)[number];

export type BranchRecord = {
  branchId: string;
  tenantId: string;
  name: string;
  code: string | null;
  location: string;
  managerName: string | null;
  phone: string | null;
  timezone: string;
  currency: string;
  locale: string;
  defaultCountryCallingCode?: string | null;
  logoAssetPath: string | null;
  status: BranchStatus;
  createdByUid: string;
  updatedByUid: string;
  createdAt: string;
  updatedAt: string;
};

export type TenantLocalizationDefaults = {
  timezone: string;
  currency: string;
  locale: string;
};
