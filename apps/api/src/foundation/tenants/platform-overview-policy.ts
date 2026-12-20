import type {
  SubscriptionStatus,
  TenantRecord,
  TenantStatus,
  TenantSubscriptionRecord,
} from './tenant.types';

export type PlatformOverviewTenantInput = {
  tenant: TenantRecord;
  subscription: TenantSubscriptionRecord | null;
};

export type UpcomingExpirationRecord = {
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  tenantStatus: TenantStatus;
  planCode: string;
  subscriptionStatus: SubscriptionStatus;
  effectiveUntil: string;
  daysRemaining: number;
};

export type ProductAdoptionRecord = {
  productKey: string;
  label: string;
  enabledTenantCount: number;
  activeTenantCount: number;
};

export type PlatformOverviewSummary = {
  generatedAt: string;
  tenantCounts: {
    total: number;
    active: number;
    pending: number;
    suspended: number;
    archived: number;
  };
  subscriptionCounts: {
    trial: number;
    active: number;
    past_due: number;
    suspended: number;
    canceled: number;
    missing: number;
  };
  upcomingExpirations: UpcomingExpirationRecord[];
  productAdoption: ProductAdoptionRecord[];
};

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const EXPIRATION_WINDOW_DAYS = 30;

export function formatProductKeyLabel(productKey: string): string {
  return productKey
    .split(/[-_]+/)
    .filter(Boolean)
    .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1))
    .join(' ');
}

export function computePlatformOverview(params: {
  entries: readonly PlatformOverviewTenantInput[];
  registeredProductKeys: readonly string[];
  now?: Date;
}): PlatformOverviewSummary {
  const now = params.now ?? new Date();
  const nowMs = now.getTime();

  const tenantCounts = {
    total: 0,
    active: 0,
    pending: 0,
    suspended: 0,
    archived: 0,
  };

  const subscriptionCounts = {
    trial: 0,
    active: 0,
    past_due: 0,
    suspended: 0,
    canceled: 0,
    missing: 0,
  };

  const productMap = new Map<
    string,
    { enabledTenantCount: number; activeTenantCount: number }
  >();
  for (const key of params.registeredProductKeys) {
    productMap.set(key, { enabledTenantCount: 0, activeTenantCount: 0 });
  }

  const upcomingExpirations: UpcomingExpirationRecord[] = [];

  for (const { tenant, subscription } of params.entries) {
    tenantCounts.total += 1;
    tenantCounts[tenant.status] += 1;

    if (!subscription) {
      subscriptionCounts.missing += 1;
      continue;
    }

    subscriptionCounts[subscription.status] += 1;

    const isOperational =
      tenant.status === 'active' &&
      (subscription.status === 'active' ||
        subscription.status === 'trial' ||
        subscription.status === 'past_due');

    for (const productKey of subscription.enabledProducts) {
      const bucket = productMap.get(productKey) ?? {
        enabledTenantCount: 0,
        activeTenantCount: 0,
      };
      if (tenant.status !== 'archived') {
        bucket.enabledTenantCount += 1;
      }
      if (isOperational) {
        bucket.activeTenantCount += 1;
      }
      productMap.set(productKey, bucket);
    }

    if (
      subscription.effectiveUntil &&
      tenant.status !== 'archived' &&
      subscription.status !== 'canceled'
    ) {
      const expiryMs = Date.parse(subscription.effectiveUntil);
      if (Number.isFinite(expiryMs)) {
        const daysRemaining = Math.ceil((expiryMs - nowMs) / MS_PER_DAY);
        if (daysRemaining <= EXPIRATION_WINDOW_DAYS) {
          upcomingExpirations.push({
            tenantId: tenant.tenantId,
            tenantName: tenant.name,
            tenantSlug: tenant.slug,
            tenantStatus: tenant.status,
            planCode: subscription.planCode,
            subscriptionStatus: subscription.status,
            effectiveUntil: subscription.effectiveUntil,
            daysRemaining,
          });
        }
      }
    }
  }

  upcomingExpirations.sort((a, b) => a.daysRemaining - b.daysRemaining);

  const productAdoption: ProductAdoptionRecord[] = Array.from(
    productMap.entries()
  )
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([productKey, counts]) => ({
      productKey,
      label: formatProductKeyLabel(productKey),
      enabledTenantCount: counts.enabledTenantCount,
      activeTenantCount: counts.activeTenantCount,
    }));

  return {
    generatedAt: now.toISOString(),
    tenantCounts,
    subscriptionCounts,
    upcomingExpirations,
    productAdoption,
  };
}
