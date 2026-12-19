export type GymReceiptSettings = {
  prefix: string;
  footerNote: string | null;
};

export type GymSettingsRecord = {
  settingId: 'default';
  tenantId: string;
  receipt: GymReceiptSettings;
  updatedByUid: string | null;
  updatedAt: string | null;
};

export type GymCustomerProfileRecord = {
  customerId: string;
  tenantId: string;
  branchId: string;
  memberCode: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  healthNotes: string | null;
  fitnessGoal: string | null;
  updatedByUid: string | null;
  updatedAt: string | null;
};
