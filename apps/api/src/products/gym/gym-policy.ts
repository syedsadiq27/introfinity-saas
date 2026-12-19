import type { GymCustomerProfileRecord, GymSettingsRecord } from './gym.types';

export const DEFAULT_GYM_RECEIPT_PREFIX = 'RCP';

export function buildDefaultGymSettings(tenantId: string): GymSettingsRecord {
  return {
    settingId: 'default',
    tenantId,
    receipt: {
      prefix: DEFAULT_GYM_RECEIPT_PREFIX,
      footerNote: null,
    },
    updatedByUid: null,
    updatedAt: null,
  };
}

export function buildDefaultGymCustomerProfile(
  tenantId: string,
  customerId: string,
  branchId: string
): GymCustomerProfileRecord {
  return {
    customerId,
    tenantId,
    branchId,
    memberCode: null,
    emergencyContactName: null,
    emergencyContactPhone: null,
    healthNotes: null,
    fitnessGoal: null,
    updatedByUid: null,
    updatedAt: null,
  };
}
