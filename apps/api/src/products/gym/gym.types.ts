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
