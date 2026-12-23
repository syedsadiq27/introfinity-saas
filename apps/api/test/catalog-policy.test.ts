import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCatalogLineItemInput,
  doesApplicationMatchTrigger,
  resolveAutomaticCatalogItems,
} from '../src/business/catalog/catalog-policy';
import type { CatalogItemRecord } from '../src/business/catalog/catalog.types';

function makeItem(
  overrides: Partial<CatalogItemRecord> = {}
): CatalogItemRecord {
  return {
    itemId: 'item-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    name: 'Registration Fee',
    description: null,
    itemType: 'fee',
    priceMinor: 20_000,
    currency: 'INR',
    taxRateBps: null,
    taxName: null,
    application: 'first_enrollment',
    mandatory: true,
    status: 'active',
    createdByUid: 'u1',
    updatedByUid: 'u1',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

test('doesApplicationMatchTrigger handles all application rules', () => {
  assert.equal(
    doesApplicationMatchTrigger({
      application: 'manual',
      trigger: 'enroll',
      isFirstEnrollment: true,
    }),
    false
  );
  assert.equal(
    doesApplicationMatchTrigger({
      application: 'first_enrollment',
      trigger: 'enroll',
      isFirstEnrollment: true,
    }),
    true
  );
  assert.equal(
    doesApplicationMatchTrigger({
      application: 'first_enrollment',
      trigger: 'enroll',
      isFirstEnrollment: false,
    }),
    false
  );
  assert.equal(
    doesApplicationMatchTrigger({
      application: 'every_enrollment',
      trigger: 'enroll',
      isFirstEnrollment: false,
    }),
    true
  );
  assert.equal(
    doesApplicationMatchTrigger({
      application: 'renewal',
      trigger: 'renew',
      isFirstEnrollment: false,
    }),
    true
  );
  assert.equal(
    doesApplicationMatchTrigger({
      application: 'renewal',
      trigger: 'enroll',
      isFirstEnrollment: true,
    }),
    false
  );
});

test('resolveAutomaticCatalogItems enforces mandatory fees and allows waiving optional fees', () => {
  const mandatoryReg = makeItem({
    itemId: 'reg-mandatory',
    name: 'Registration Fee',
    application: 'first_enrollment',
    mandatory: true,
  });
  const optionalKit = makeItem({
    itemId: 'kit-optional',
    name: 'Welcome Kit',
    itemType: 'product',
    application: 'first_enrollment',
    mandatory: false,
    priceMinor: 50_000,
  });
  const inactiveFee = makeItem({
    itemId: 'inactive-fee',
    status: 'inactive',
  });
  const manualBottle = makeItem({
    itemId: 'manual-bottle',
    application: 'manual',
    mandatory: false,
  });

  const evaluated = resolveAutomaticCatalogItems({
    items: [mandatoryReg, optionalKit, inactiveFee, manualBottle],
    trigger: 'enroll',
    isFirstEnrollment: true,
    waivedCatalogItemIds: ['reg-mandatory', 'kit-optional'],
  });

  assert.equal(evaluated.length, 2);
  assert.equal(evaluated[0]?.item.itemId, 'reg-mandatory');
  assert.equal(evaluated[0]?.included, true);
  assert.equal(evaluated[1]?.item.itemId, 'kit-optional');
  assert.equal(evaluated[1]?.included, false);
});

test('buildCatalogLineItemInput formats automatic label and optional tax', () => {
  const item = makeItem({
    name: 'Protein Powder',
    itemType: 'product',
    priceMinor: 250_000,
    taxRateBps: 1800,
    taxName: 'GST',
  });

  const autoLine = buildCatalogLineItemInput({
    item,
    quantity: 1,
    automatic: true,
  });
  assert.equal(autoLine.description, 'Protein Powder (automatic)');
  assert.equal(autoLine.unitPriceMinor, 250_000);
  assert.equal(autoLine.taxComponents?.length, 1);
  assert.equal(autoLine.taxComponents?.[0]?.rateBps, 1800);
  assert.equal(autoLine.taxComponents?.[0]?.name, 'GST');

  const manualLine = buildCatalogLineItemInput({
    item: makeItem({ name: 'Gym Jersey', priceMinor: 60_000 }),
    quantity: 2,
    automatic: false,
  });
  assert.equal(manualLine.description, 'Gym Jersey');
  assert.equal(manualLine.quantity, 2);
  assert.equal(manualLine.taxComponents?.length, 0);
});
