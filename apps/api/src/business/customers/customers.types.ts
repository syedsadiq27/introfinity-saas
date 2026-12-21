export const CUSTOMER_STATUSES = ['active', 'archived'] as const;

export type CustomerStatus = (typeof CUSTOMER_STATUSES)[number];

export type PhotoCrop = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type CustomerCommunicationPreferences = {
  whatsappOptIn: boolean;
  whatsappOptOutAt: string | null;
  emailOptIn: boolean;
  updatedAt: string | null;
};

export type CustomerRecord = {
  customerId: string;
  tenantId: string;
  branchId: string;
  fullName: string;
  phone: string;
  email: string | null;
  photoAssetPath: string | null;
  photoCrop: PhotoCrop | null;
  dateJoined: string;
  status: CustomerStatus;
  communicationPreferences: CustomerCommunicationPreferences;
  archivedAt: string | null;
  archivedByUid: string | null;
  linkedUid: string | null;
  linkedAt: string | null;
  openReceivableMinor?: number | null;
  openReceivableCurrency?: string | null;
  createdByUid: string;
  updatedByUid: string;
  createdAt: string;
  updatedAt: string;
};

export type CustomerLinkInvitationSummary = {
  invitationId: string;
  tenantId: string;
  customerId: string;
  recipientEmail: string;
  status: 'pending' | 'accepted' | 'revoked' | 'expired';
  expiresAt: string;
  createdAt: string;
};
