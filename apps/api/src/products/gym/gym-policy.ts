import type { GymSettingsRecord } from './gym.types';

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
