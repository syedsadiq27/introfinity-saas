import type { BusinessSettingsRecord } from './business-settings.types';

export function buildDefaultBusinessSettings(
  tenantId: string
): BusinessSettingsRecord {
  return {
    settingId: 'default',
    tenantId,
    brandTagline: null,
    supportPhone: null,
    supportWebsite: null,
    updatedByUid: null,
    updatedAt: null,
  };
}
