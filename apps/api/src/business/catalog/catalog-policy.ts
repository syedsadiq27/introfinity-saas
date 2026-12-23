import { scopeCovers } from '../../foundation/access-control/access-policy';
import type { TenantScope } from '../../foundation/tenants/tenant.types';
import type { InvoiceLineItemInput } from '../billing/billing.types';
import type {
  CatalogItemApplication,
  CatalogItemRecord,
} from './catalog.types';

export type CatalogTriggerEvent = 'enroll' | 'renew';

export type AutomaticCatalogItemEvaluation = {
  item: CatalogItemRecord;
  included: boolean;
};

export function evaluateCatalogItemReadAuthority(params: {
  actorScope: TenantScope;
  branchId: string;
}): boolean {
  return scopeCovers(params.actorScope, {
    type: 'branches',
    branchIds: [params.branchId],
  });
}

export function evaluateCatalogItemMutationAuthority(params: {
  actorScope: TenantScope;
  branchId: string;
}): boolean {
  return scopeCovers(params.actorScope, {
    type: 'branches',
    branchIds: [params.branchId],
  });
}

export function doesApplicationMatchTrigger(params: {
  application: CatalogItemApplication;
  trigger: CatalogTriggerEvent;
  isFirstEnrollment: boolean;
}): boolean {
  const { application, trigger, isFirstEnrollment } = params;
  if (application === 'manual') {
    return false;
  }
  if (trigger === 'enroll') {
    if (application === 'every_enrollment') {
      return true;
    }
    if (application === 'first_enrollment') {
      return isFirstEnrollment;
    }
    return false;
  }
  return application === 'renewal';
}

export function resolveAutomaticCatalogItems(params: {
  items: readonly CatalogItemRecord[];
  trigger: CatalogTriggerEvent;
  isFirstEnrollment: boolean;
  waivedCatalogItemIds?: readonly string[];
}): AutomaticCatalogItemEvaluation[] {
  const waivedSet = new Set(params.waivedCatalogItemIds ?? []);
  const results: AutomaticCatalogItemEvaluation[] = [];

  for (const item of params.items) {
    if (item.status !== 'active') {
      continue;
    }
    if (
      !doesApplicationMatchTrigger({
        application: item.application,
        trigger: params.trigger,
        isFirstEnrollment: params.isFirstEnrollment,
      })
    ) {
      continue;
    }
    const included = item.mandatory || !waivedSet.has(item.itemId);
    results.push({ item, included });
  }

  return results;
}

export function buildCatalogLineItemInput(params: {
  item: CatalogItemRecord;
  quantity: number;
  automatic?: boolean;
}): InvoiceLineItemInput {
  const { item, quantity, automatic } = params;
  const hasTax =
    typeof item.taxRateBps === 'number' &&
    Number.isInteger(item.taxRateBps) &&
    item.taxRateBps > 0;
  return {
    description: automatic ? `${item.name} (automatic)` : item.name,
    quantity,
    unitPriceMinor: item.priceMinor,
    discountMinor: 0,
    taxMode: 'exclusive',
    taxComponents: hasTax
      ? [
          {
            code: (item.taxName?.trim() || 'TAX')
              .toUpperCase()
              .replace(/[^A-Z0-9_]/g, '_')
              .slice(0, 16),
            name: item.taxName?.trim() || 'Tax',
            rateBps: item.taxRateBps as number,
          },
        ]
      : [],
  };
}
