export const PLATFORM_INQUIRY_KINDS = [
  'demo_request',
  'contact',
  'migration',
] as const;

export type PlatformInquiryKind = (typeof PLATFORM_INQUIRY_KINDS)[number];

export const PLATFORM_INQUIRY_STATUSES = [
  'new',
  'contacted',
  'qualified',
  'archived',
] as const;

export type PlatformInquiryStatus = (typeof PLATFORM_INQUIRY_STATUSES)[number];

export type PlatformInquiryRecord = {
  inquiryId: string;
  kind: PlatformInquiryKind;
  status: PlatformInquiryStatus;
  fullName: string;
  businessName: string;
  email: string;
  phone: string | null;
  branchCount: number | null;
  message: string;
  operatorNotes: string | null;
  updatedByUid: string | null;
  createdAt: string;
  updatedAt: string;
};
