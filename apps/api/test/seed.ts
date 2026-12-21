import { deleteApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { parseEnv } from '../src/config/env';

export const SYNTHETIC_RECEIPT_OBJECT =
  'tenants/ten-alpha/receipts/syn-receipt.txt';

export const SYNTHETIC_PASSWORD = 'LocalTestPassword123!';

export const SYNTHETIC_USERS = [
  {
    uid: 'syn-platform-admin',
    email: 'admin@synthetic.example',
    displayName: 'Synthetic Platform Admin',
  },
  {
    uid: 'syn-tenant-a-owner',
    email: 'owner-a@synthetic.example',
    displayName: 'Tenant A Owner',
  },
  {
    uid: 'syn-tenant-b-owner',
    email: 'owner-b@synthetic.example',
    displayName: 'Tenant B Owner',
  },
  {
    uid: 'syn-dual-user',
    email: 'dual@synthetic.example',
    displayName: 'Dual Staff And Customer',
  },
] as const;

export const SYNTHETIC_TENANTS = [
  {
    tenantId: 'ten-alpha',
    name: 'Alpha Athletics',
    slug: 'alpha-athletics',
    ownerUid: 'syn-tenant-a-owner',
  },
  {
    tenantId: 'ten-beta',
    name: 'Beta Fitness',
    slug: 'beta-fitness',
    ownerUid: 'syn-tenant-b-owner',
  },
] as const;

export async function clearEmulator(
  projectId: string,
  firestoreHost: string,
  authHost: string
): Promise<void> {
  const isPersistentDevTarget =
    firestoreHost === '127.0.0.1:8080' ||
    firestoreHost === 'localhost:8080' ||
    authHost === '127.0.0.1:9099' ||
    authHost === 'localhost:9099';
  if (
    isPersistentDevTarget &&
    process.env.CI !== 'true' &&
    process.env.USE_EXISTING_TEST_EMULATOR !== 'true' &&
    process.env.ALLOW_PERSISTENT_EMULATOR_RESET !== '1'
  ) {
    throw new Error(
      'Refusing to clear the persistent local development emulator (127.0.0.1:8080/9099). Run tests via pnpm test:integration / pnpm test:e2e / pnpm benchmark:phase-8d (isolated disposable emulator), or run pnpm dev:db:reset -- --confirm-reset-local-dev for an intentional manual reset.'
    );
  }
  const firestoreRes = await fetch(
    `http://${firestoreHost}/emulator/v1/projects/${projectId}/databases/(default)/documents`,
    { method: 'DELETE' }
  );
  if (!firestoreRes.ok) {
    throw new Error(
      `Failed to clear Firestore emulator (${firestoreRes.status}).`
    );
  }
  const authRes = await fetch(
    `http://${authHost}/emulator/v1/projects/${projectId}/accounts`,
    { method: 'DELETE' }
  );
  if (!authRes.ok) {
    throw new Error(`Failed to clear Auth emulator (${authRes.status}).`);
  }
}

export async function seedSyntheticEmulator(): Promise<{
  users: number;
  tenants: number;
}> {
  const env = parseEnv({
    APP_ENV: 'local',
    PORT: '3001',
    CORS_ORIGINS: 'http://localhost:3000',
    FIREBASE_PROJECT_ID: process.env.FIREBASE_PROJECT_ID || 'demo-fast-and-fit',
    FIRESTORE_EMULATOR_HOST:
      process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080',
    FIREBASE_AUTH_EMULATOR_HOST:
      process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099',
    FIREBASE_STORAGE_EMULATOR_HOST:
      process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199',
  });

  process.env.FIRESTORE_EMULATOR_HOST = env.firestoreEmulatorHost;
  process.env.FIREBASE_AUTH_EMULATOR_HOST = env.firebaseAuthEmulatorHost;
  process.env.FIREBASE_STORAGE_EMULATOR_HOST = env.firebaseStorageEmulatorHost;

  await clearEmulator(
    env.firebaseProjectId,
    env.firestoreEmulatorHost!,
    env.firebaseAuthEmulatorHost!
  );

  const appName = `seed-${env.firebaseProjectId}`;
  const existing = getApps().find((candidate) => candidate.name === appName);
  const app =
    existing ??
    initializeApp(
      {
        projectId: env.firebaseProjectId,
        storageBucket: `${env.firebaseProjectId}.appspot.com`,
      },
      appName
    );

  try {
    const auth = getAuth(app);
    const db = getFirestore(app);
    const bucket = getStorage(app).bucket();
    const fixedTime = Timestamp.fromDate(new Date('2026-01-01T00:00:00.000Z'));

    for (const user of SYNTHETIC_USERS) {
      await auth.createUser({
        uid: user.uid,
        email: user.email,
        emailVerified: true,
        displayName: user.displayName,
        password: SYNTHETIC_PASSWORD,
      });
      await db.doc(`users/${user.uid}`).set({
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        status: 'active',
        createdAt: fixedTime,
        updatedAt: fixedTime,
      });
    }

    await db.doc('platformAdmins/syn-platform-admin').set({
      uid: 'syn-platform-admin',
      permissions: [
        'platform:tenants:read',
        'platform:tenants:create',
        'platform:tenants:lifecycle',
        'platform:tenants:recover_owner',
        'platform:subscriptions:write',
        'platform:admins:manage',
        'platform:audit:read',
        'platform:data:import',
        'platform:data:export',
        'platform:inquiries:read',
        'platform:inquiries:write',
      ],
      status: 'active',
      grantedByUid: 'bootstrap',
      createdAt: fixedTime,
      updatedAt: fixedTime,
    });

    for (const tenant of SYNTHETIC_TENANTS) {
      await db.doc(`tenants/${tenant.tenantId}`).set({
        tenantId: tenant.tenantId,
        name: tenant.name,
        slug: tenant.slug,
        status: 'active',
        activeOwnerCount: 1,
        createdByUid: 'syn-platform-admin',
        createdAt: fixedTime,
        updatedAt: fixedTime,
      });

      await db.doc(`tenants/${tenant.tenantId}/roles/owner`).set({
        roleId: 'owner',
        tenantId: tenant.tenantId,
        name: 'Owner',
        isSystem: true,
        permissions: [
          'tenant:settings:read',
          'tenant:settings:write',
          'tenant:roles:read',
          'tenant:roles:write',
          'tenant:memberships:read',
          'tenant:memberships:invite',
          'tenant:memberships:write',
          'tenant:subscription:read',
          'tenant:audit:read',
          'tenant:ownership:transfer',
        ],
        catalogVersion: 1,
        status: 'active',
        createdByUid: 'syn-platform-admin',
        createdAt: fixedTime,
        updatedAt: fixedTime,
      });

      await db.doc(`tenants/${tenant.tenantId}/subscriptions/current`).set({
        subscriptionId: 'current',
        tenantId: tenant.tenantId,
        planCode: 'starter',
        status: 'active',
        effectiveFrom: fixedTime,
        effectiveUntil: null,
        updatedByUid: 'syn-platform-admin',
        updatedAt: fixedTime,
      });

      await db
        .doc(`tenants/${tenant.tenantId}/memberships/${tenant.ownerUid}`)
        .set({
          uid: tenant.ownerUid,
          tenantId: tenant.tenantId,
          roleId: 'owner',
          status: 'active',
          scope: { type: 'tenant' },
          invitedByUid: 'syn-platform-admin',
          createdAt: fixedTime,
          updatedAt: fixedTime,
        });

      await db
        .doc(`users/${tenant.ownerUid}/tenantMemberships/${tenant.tenantId}`)
        .set({
          tenantId: tenant.tenantId,
          staff: { status: 'active', roleId: 'owner' },
          customer: null,
          updatedAt: fixedTime,
        });
    }

    await db.doc('users/syn-dual-user/tenantMemberships/ten-alpha').set({
      tenantId: 'ten-alpha',
      staff: { status: 'active', roleId: 'front-desk' },
      customer: { customerId: 'cust-alpha-1', status: 'active' },
      updatedAt: fixedTime,
    });

    await bucket
      .file(SYNTHETIC_RECEIPT_OBJECT)
      .save('synthetic-receipt-content', { contentType: 'text/plain' });

    return {
      users: SYNTHETIC_USERS.length,
      tenants: SYNTHETIC_TENANTS.length,
    };
  } finally {
    await deleteApp(app).catch(() => undefined);
  }
}

if (require.main === module) {
  seedSyntheticEmulator()
    .then((summary) => {
      process.stdout.write(`${JSON.stringify(summary)}\n`);
    })
    .catch((error: unknown) => {
      process.stderr.write(
        `${error instanceof Error ? error.message : String(error)}\n`
      );
      process.exitCode = 1;
    });
}
