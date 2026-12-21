import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import test from 'node:test';

const REPO_ROOT = resolve(__dirname, '../../..');
const API_SRC = resolve(REPO_ROOT, 'apps/api/src');

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  '.local',
  'data',
]);

function walkFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (IGNORED_DIRS.has(entry)) {
      continue;
    }
    const full = join(dir, entry);
    const stats = statSync(full);
    if (stats.isDirectory()) {
      results.push(...walkFiles(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

test('enforces backend module boundaries across apps/api/src', () => {
  const sourceFiles = walkFiles(API_SRC).filter((file) => file.endsWith('.ts'));
  assert.ok(sourceFiles.length > 0);

  for (const file of sourceFiles) {
    const rel = relative(API_SRC, file).replace(/\\/g, '/');
    const content = readFileSync(file, 'utf8');

    if (rel.startsWith('foundation/')) {
      assert.doesNotMatch(
        content,
        /from\s+['"][^'"]*(?:business|products)\//,
        `Foundation file ${rel} must not import from business/ or products/`
      );
      assert.doesNotMatch(
        content,
        /['"]gym:/,
        `Foundation file ${rel} must not contain gym-specific permission logic`
      );
      assert.doesNotMatch(
        content,
        /['"]tenant:branches:/,
        `Foundation file ${rel} must not contain business branch permission logic`
      );
      assert.doesNotMatch(
        content,
        /['"]tenant:customers:/,
        `Foundation file ${rel} must not contain business customer permission logic`
      );
    }

    if (rel.startsWith('business/')) {
      assert.doesNotMatch(
        content,
        /from\s+['"][^'"]*products\//,
        `Business file ${rel} must not import from products/`
      );
      assert.doesNotMatch(
        content,
        /['"]gym:/,
        `Business file ${rel} must not contain gym-specific permission logic`
      );
    }

    if (!rel.startsWith('infrastructure/')) {
      assert.doesNotMatch(
        content,
        /from\s+['"]firebase-admin(?:\/[^'"]*)?['"]/,
        `Non-infrastructure file ${rel} must not import firebase-admin directly`
      );
    }

    assert.doesNotMatch(
      content,
      /from\s+['"]firebase-admin\/storage['"]/,
      `File ${rel} must not couple storage to firebase-admin/storage; use OBJECT_STORAGE_PORT (@google-cloud/storage)`
    );

    if (rel.endsWith('-policy.ts') || rel.endsWith('.policy.ts')) {
      assert.doesNotMatch(
        content,
        /from\s+['"](?:@nestjs\/|express)/,
        `Domain policy ${rel} must remain independent of HTTP transport frameworks`
      );
    }

    if (/@Controller\(\s*['"]platform(?:\/[^'"]*)?['"]\s*\)/.test(content)) {
      assert.match(
        content,
        /@RequirePlatformPermission\(/,
        `Platform controller ${rel} must declare @RequirePlatformPermission`
      );
    }

    if (
      /@Controller\(\s*['"]tenants\/:tenantId(?:\/[^'"]*)?['"]\s*\)/.test(
        content
      )
    ) {
      assert.match(
        content,
        /@Require(?:TenantPermission|CustomerSelfAccess)\(/,
        `Tenant controller ${rel} must declare @RequireTenantPermission or @RequireCustomerSelfAccess`
      );
    }
  }

  const tenantsModule = readFileSync(
    join(API_SRC, 'foundation/tenants/tenants.module.ts'),
    'utf8'
  );
  assert.match(
    tenantsModule,
    /provide:\s*APP_GUARD,\s*useClass:\s*TenantContextGuard/,
    'TenantsModule must register TenantContextGuard globally as APP_GUARD'
  );

  for (const mutationController of [
    'foundation/tenants/invitations.controller.ts',
    'foundation/access-control/roles.controller.ts',
    'foundation/access-control/memberships.controller.ts',
    'business/branches/branches.controller.ts',
    'business/settings/business-settings.controller.ts',
    'business/customers/customers.controller.ts',
    'business/customers/customer-links.controller.ts',
    'business/billing/billing-invoices.controller.ts',
    'business/billing/billing-payments.controller.ts',
    'business/billing/billing-corrections.controller.ts',
    'business/billing/billing-reconciliation.controller.ts',
    'business/notifications/notifications.controller.ts',
    'products/gym/gym-settings.controller.ts',
    'products/gym/gym-customers.controller.ts',
    'products/gym/gym-plans.controller.ts',
    'products/gym/gym-memberships.controller.ts',
    'products/gym/gym-billing.controller.ts',
    'products/gym/gym-reminders.controller.ts',
    'business/imports/platform-data-imports.controller.ts',
    'business/exports/platform-data-exports.controller.ts',
    'products/gym/platform-gym-imports.controller.ts',
    'foundation/inquiries/platform-inquiries.controller.ts',
    'business/websites/tenant-website.controller.ts',
    'business/inquiries/tenant-inquiries.controller.ts',
  ]) {
    const controllerContent = readFileSync(
      join(API_SRC, mutationController),
      'utf8'
    );
    assert.match(
      controllerContent,
      /@RequireRevocationCheck\(/,
      `${mutationController} must enforce @RequireRevocationCheck on sensitive mutations`
    );
  }

  for (const file of sourceFiles.filter((f) => f.endsWith('.controller.ts'))) {
    const rel = relative(API_SRC, file).replace(/\\/g, '/');
    const content = readFileSync(file, 'utf8');
    const isPlatformController =
      /@Controller\(\s*['"]platform(?:\/[^'"]*)?['"]\s*\)/.test(content);
    if (isPlatformController) {
      continue;
    }

    const lines = content.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] ?? '';
      if (!/^\s*@(Post|Put|Patch|Delete)\(/.test(line)) {
        continue;
      }
      const decoratorBlock: string[] = [line];
      for (let j = i + 1; j < Math.min(lines.length, i + 25); j++) {
        const nextLine = lines[j] ?? '';
        decoratorBlock.push(nextLine);
        if (/^\s*(?:async\s+)?[a-zA-Z0-9_]+\s*\(/.test(nextLine)) {
          break;
        }
      }
      const joined = decoratorBlock.join('\n');
      if (/@Public\(\)/.test(joined)) {
        continue;
      }
      assert.ok(
        /@RequireRevocationCheck\(\)|@RequireFreshAuth\(\)/.test(joined),
        `Non-public mutation handler in ${rel}:${i + 1} must enforce @RequireRevocationCheck() or @RequireFreshAuth()`
      );
    }
  }
});

test('repository contains no tracked secrets, service-account keys, or real .env files', () => {
  const repoFiles = walkFiles(REPO_ROOT);

  for (const file of repoFiles) {
    const rel = relative(REPO_ROOT, file).replace(/\\/g, '/');
    const base = rel.split('/').pop() ?? '';

    if (base.startsWith('.env') && base !== '.env.example') {
      assert.fail(`Tracked env file forbidden: ${rel}`);
    }
    assert.doesNotMatch(
      base,
      /firebase-adminsdk|serviceAccount.*\.json$/i,
      `Tracked credential file forbidden: ${rel}`
    );

    if (rel === 'apps/api/test/architecture-and-security.test.ts') {
      continue;
    }

    const content = readFileSync(file, 'utf8');
    assert.doesNotMatch(
      content,
      /-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/,
      `Private key detected in ${rel}`
    );
    assert.doesNotMatch(
      content,
      /"type"\s*:\s*"service_account"/,
      `Service account JSON detected in ${rel}`
    );

    if (
      (rel.startsWith('apps/') || rel.startsWith('packages/')) &&
      rel.includes('/src/') &&
      (rel.endsWith('.ts') || rel.endsWith('.tsx'))
    ) {
      assert.doesNotMatch(
        content,
        /introfinity\.com/i,
        `Hardcoded production domain forbidden in application source ${rel}`
      );
    }
  }
});

test('.env.example contains placeholders only and deny-all emulator rules are configured', () => {
  const envExample = readFileSync(join(REPO_ROOT, '.env.example'), 'utf8');
  assert.match(envExample, /^FIREBASE_PROJECT_ID=demo-/m);
  assert.match(envExample, /^SOURCE_FIREBASE_PROJECT_ID=\s*$/m);
  assert.match(envExample, /^LOCAL_SANITIZE_SECRET=\s*$/m);
  assert.match(envExample, /^LOCAL_EMULATOR_PASSWORD=\s*$/m);

  const firestoreRules = readFileSync(
    join(REPO_ROOT, 'infrastructure/emulator/firestore.rules'),
    'utf8'
  );
  const storageRules = readFileSync(
    join(REPO_ROOT, 'infrastructure/emulator/storage.rules'),
    'utf8'
  );
  assert.match(firestoreRules, /allow read, write: if false;/);
  assert.match(storageRules, /allow read, write: if false;/);

  const indexes = JSON.parse(
    readFileSync(
      join(REPO_ROOT, 'infrastructure/emulator/firestore.indexes.json'),
      'utf8'
    )
  ) as {
    indexes: Array<{
      collectionGroup: string;
      queryScope: string;
      fields: Array<{ fieldPath: string; order: string }>;
    }>;
  };
  const signature = (entry: {
    collectionGroup: string;
    fields: Array<{ fieldPath: string; order: string }>;
  }) =>
    `${entry.collectionGroup}:${entry.fields.map((f) => `${f.fieldPath}:${f.order}`).join(',')}`;
  const configured = new Set(indexes.indexes.map(signature));
  for (const required of [
    'tenants:status:ASCENDING,createdAt:DESCENDING',
    'platformAuditLogs:tenantId:ASCENDING,createdAt:DESCENDING',
    'auditLogs:action:ASCENDING,createdAt:DESCENDING',
    'roles:status:ASCENDING,__name__:ASCENDING',
    'memberships:roleId:ASCENDING,status:ASCENDING',
    'memberships:status:ASCENDING,createdAt:DESCENDING',
    'invitations:kind:ASCENDING,status:ASCENDING',
    'invitations:recipientEmail:ASCENDING,status:ASCENDING',
    'invitations:status:ASCENDING,createdAt:DESCENDING',
    'invitations:kind:ASCENDING,createdAt:DESCENDING',
    'invitations:kind:ASCENDING,status:ASCENDING,createdAt:DESCENDING',
    'branches:status:ASCENDING,createdAt:DESCENDING',
    'customers:status:ASCENDING,createdAt:DESCENDING',
    'customers:branchId:ASCENDING,createdAt:DESCENDING',
    'customers:branchId:ASCENDING,status:ASCENDING,createdAt:DESCENDING',
    'customers:phone:ASCENDING,createdAt:DESCENDING',
    'customers:branchId:ASCENDING,phone:ASCENDING,createdAt:DESCENDING',
    'customers:status:ASCENDING,phone:ASCENDING,createdAt:DESCENDING',
    'customers:branchId:ASCENDING,status:ASCENDING,phone:ASCENDING,createdAt:DESCENDING',
    'customerLinkInvitations:customerId:ASCENDING,status:ASCENDING',
    'gymPlans:status:ASCENDING,createdAt:DESCENDING',
    'gymPlans:branchId:ASCENDING,createdAt:DESCENDING',
    'gymPlans:branchId:ASCENDING,status:ASCENDING,createdAt:DESCENDING',
    'gymMemberships:customerId:ASCENDING,createdAt:DESCENDING',
    'gymMemberships:branchId:ASCENDING,createdAt:DESCENDING',
    'gymMemberships:status:ASCENDING,createdAt:DESCENDING',
    'gymMemberships:branchId:ASCENDING,status:ASCENDING,createdAt:DESCENDING',
    'gymMemberships:branchId:ASCENDING,customerId:ASCENDING,createdAt:DESCENDING',
    'gymMemberships:customerId:ASCENDING,status:ASCENDING,createdAt:DESCENDING',
    'gymMemberships:branchId:ASCENDING,customerId:ASCENDING,status:ASCENDING,createdAt:DESCENDING',
    'invoiceProjections:branchId:ASCENDING,issuedAt:DESCENDING',
    'invoiceProjections:customerId:ASCENDING,issuedAt:DESCENDING',
    'invoiceProjections:status:ASCENDING,issuedAt:DESCENDING',
    'invoiceProjections:branchId:ASCENDING,status:ASCENDING,issuedAt:DESCENDING',
    'invoiceProjections:branchId:ASCENDING,customerId:ASCENDING,issuedAt:DESCENDING',
    'invoiceProjections:customerId:ASCENDING,status:ASCENDING,issuedAt:DESCENDING',
    'invoiceProjections:branchId:ASCENDING,customerId:ASCENDING,status:ASCENDING,issuedAt:DESCENDING',
    'ledgerEntries:accountKey:ASCENDING,sequence:ASCENDING',
    'ledgerEntries:branchId:ASCENDING,postedAt:DESCENDING',
    'ledgerEntries:customerId:ASCENDING,postedAt:DESCENDING',
    'ledgerEntries:branchId:ASCENDING,customerId:ASCENDING,postedAt:DESCENDING',
    'paymentProjections:branchId:ASCENDING,postedAt:DESCENDING',
    'paymentProjections:customerId:ASCENDING,postedAt:DESCENDING',
    'paymentProjections:status:ASCENDING,postedAt:DESCENDING',
    'paymentProjections:branchId:ASCENDING,status:ASCENDING,postedAt:DESCENDING',
    'paymentProjections:branchId:ASCENDING,customerId:ASCENDING,postedAt:DESCENDING',
    'paymentProjections:customerId:ASCENDING,status:ASCENDING,postedAt:DESCENDING',
    'paymentProjections:branchId:ASCENDING,customerId:ASCENDING,status:ASCENDING,postedAt:DESCENDING',
    'paymentAllocations:paymentId:ASCENDING,postedAt:ASCENDING',
    'paymentAllocations:invoiceId:ASCENDING,postedAt:ASCENDING',
    'creditNotes:branchId:ASCENDING,issuedAt:DESCENDING',
    'creditNotes:customerId:ASCENDING,issuedAt:DESCENDING',
    'creditNotes:originalInvoiceId:ASCENDING,issuedAt:DESCENDING',
    'refunds:branchId:ASCENDING,postedAt:DESCENDING',
    'refunds:customerId:ASCENDING,postedAt:DESCENDING',
    'refunds:paymentId:ASCENDING,postedAt:DESCENDING',
    'notificationDeliveries:branchId:ASCENDING,createdAt:DESCENDING',
    'notificationDeliveries:customerId:ASCENDING,createdAt:DESCENDING',
    'notificationDeliveries:status:ASCENDING,createdAt:DESCENDING',
    'notificationDeliveries:branchId:ASCENDING,customerId:ASCENDING,createdAt:DESCENDING',
    'notificationDeliveries:branchId:ASCENDING,status:ASCENDING,createdAt:DESCENDING',
  ]) {
    assert.ok(
      configured.has(required),
      `Missing required Firestore composite index: ${required}`
    );
  }
});
