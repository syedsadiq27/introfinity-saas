import type { PermissionCatalogEntry } from '../../foundation/access-control/access-policy';

export const BILLING_PERMISSION_ENTRIES: readonly PermissionCatalogEntry[] = [
  {
    key: 'tenant:invoices:read',
    scope: 'tenant',
    productKey: null,
    delegable: true,
    description: 'Read billing invoices within authorized branch scope',
  },
  {
    key: 'tenant:invoices:write',
    scope: 'tenant',
    productKey: null,
    delegable: true,
    description:
      'Create and issue billing invoices within authorized branch scope',
  },
  {
    key: 'tenant:invoices:void',
    scope: 'tenant',
    productKey: null,
    delegable: true,
    description: 'Void unpaid issued invoices within authorized branch scope',
  },
  {
    key: 'tenant:billing_discounts:apply',
    scope: 'tenant',
    productKey: null,
    delegable: true,
    description: 'Apply explicit line-item discounts on billing invoices',
  },
  {
    key: 'tenant:payments:read',
    scope: 'tenant',
    productKey: null,
    delegable: true,
    description:
      'Read payments, allocations, and customer credit balances within branch scope',
  },
  {
    key: 'tenant:payments:record',
    scope: 'tenant',
    productKey: null,
    delegable: true,
    description:
      'Record customer payments, allocations, and credit applications within branch scope',
  },
  {
    key: 'tenant:payments:reverse',
    scope: 'tenant',
    productKey: null,
    delegable: true,
    description:
      'Reverse unconfirmed clerical payments within the reversal window',
  },
  {
    key: 'tenant:credit_notes:issue',
    scope: 'tenant',
    productKey: null,
    delegable: true,
    description:
      'Issue credit notes against issued invoices with proportional tax reversal',
  },
  {
    key: 'tenant:refunds:issue',
    scope: 'tenant',
    productKey: null,
    delegable: true,
    description:
      'Issue customer refunds against posted payments and refundable credits',
  },
  {
    key: 'tenant:billing_backdate:record',
    scope: 'tenant',
    productKey: null,
    delegable: true,
    description:
      'Record backdated invoices or payments within the allowed backdate window',
  },
  {
    key: 'tenant:ledger:read',
    scope: 'tenant',
    productKey: null,
    delegable: true,
    description:
      'Read immutable double-entry subledger entries and historical balances',
  },
  {
    key: 'tenant:reports:read',
    scope: 'tenant',
    productKey: null,
    delegable: true,
    description:
      'Read financial performance reports, collections trends, and branch revenue comparisons',
  },
  {
    key: 'tenant:billing_reconciliation:read',
    scope: 'tenant',
    productKey: null,
    delegable: true,
    description:
      'Run financial reconciliation checks across invoices, payments, and ledger',
  },
];
