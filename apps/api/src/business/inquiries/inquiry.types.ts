export const TENANT_INQUIRY_SOURCES = [
  'website',
  'walk_in',
  'phone',
  'whatsapp',
  'instagram',
  'referral',
] as const;

export type TenantInquirySource = (typeof TENANT_INQUIRY_SOURCES)[number];

export const TENANT_INQUIRY_STATUSES = [
  'new',
  'contacted',
  'follow_up',
  'converted',
  'closed',
] as const;

export type TenantInquiryStatus = (typeof TENANT_INQUIRY_STATUSES)[number];

export const INQUIRY_COMMUNICATION_CHANNELS = [
  'note',
  'phone',
  'whatsapp',
  'email',
  'in_person',
] as const;

export type InquiryCommunicationChannel =
  (typeof INQUIRY_COMMUNICATION_CHANNELS)[number];

export type InquiryCommunicationEntry = {
  entryId: string;
  channel: InquiryCommunicationChannel;
  summary: string;
  actorUid: string;
  actorLabel: string | null;
  createdAt: string;
};

export type TenantInquiryRecord = {
  inquiryId: string;
  tenantId: string;
  branchId: string | null;
  branchName: string | null;
  source: TenantInquirySource;
  status: TenantInquiryStatus;
  fullName: string;
  phone: string;
  email: string | null;
  interestedService: string | null;
  message: string | null;
  followUpDate: string | null;
  assignedStaffUid: string | null;
  assignedStaffLabel: string | null;
  notes: string | null;
  communications: InquiryCommunicationEntry[];
  convertedCustomerId: string | null;
  convertedAt: string | null;
  convertedByUid: string | null;
  createdByUid: string | null;
  createdAt: string;
  updatedAt: string;
};
