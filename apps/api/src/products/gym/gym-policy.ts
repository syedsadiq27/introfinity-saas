import type { GymCustomerProfileRecord, GymSettingsRecord } from './gym.types';

export const DEFAULT_GYM_RECEIPT_PREFIX = 'RCP';
export const DEFAULT_GYM_REMINDER_OFFSETS_DAYS: readonly number[] =
  Object.freeze([-7, -3, 0, 3]);

export function normalizeReminderOffsetsDays(offsets: number[]): number[] {
  const unique = new Set<number>();
  for (const offset of offsets) {
    if (Number.isInteger(offset) && offset >= -60 && offset <= 60) {
      unique.add(offset);
    }
  }
  return [...unique].sort((a, b) => a - b);
}

export function buildDefaultGymSettings(tenantId: string): GymSettingsRecord {
  return {
    settingId: 'default',
    tenantId,
    receipt: {
      prefix: DEFAULT_GYM_RECEIPT_PREFIX,
      footerNote: null,
    },
    reminders: {
      enabled: true,
      offsetsDays: [...DEFAULT_GYM_REMINDER_OFFSETS_DAYS],
      automatedDispatchEnabled: false,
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
