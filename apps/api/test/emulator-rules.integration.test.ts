import assert from 'node:assert/strict';
import test from 'node:test';
import {
  seedSyntheticEmulator,
  SYNTHETIC_PASSWORD,
  SYNTHETIC_RECEIPT_OBJECT,
  SYNTHETIC_TENANTS,
  SYNTHETIC_USERS,
} from './seed';

const PROJECT_ID = 'demo-fast-and-fit';
const FIRESTORE_HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
const STORAGE_HOST =
  process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199';

async function signInSyntheticUser(email: string): Promise<string> {
  const res = await fetch(
    `http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        password: SYNTHETIC_PASSWORD,
        returnSecureToken: true,
      }),
    }
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as { idToken: string };
  assert.ok(body.idToken);
  return body.idToken;
}

test('deterministic synthetic seeding is repeatable and client rules deny direct Firestore/Storage access', async (t) => {
  const firstRun = await seedSyntheticEmulator();
  const secondRun = await seedSyntheticEmulator();
  assert.deepEqual(firstRun, {
    users: SYNTHETIC_USERS.length,
    tenants: SYNTHETIC_TENANTS.length,
  });
  assert.deepEqual(firstRun, secondRun);

  const idToken = await signInSyntheticUser('owner-a@synthetic.example');

  const firestoreCases = [
    {
      name: 'unauthenticated read of tenant',
      path: 'tenants/ten-alpha',
      auth: false,
      method: 'GET',
    },
    {
      name: 'authenticated client read of tenant',
      path: 'tenants/ten-alpha',
      auth: true,
      method: 'GET',
    },
    {
      name: 'authenticated client read of own user doc',
      path: 'users/syn-tenant-a-owner',
      auth: true,
      method: 'GET',
    },
    {
      name: 'authenticated client read of platformAdmins',
      path: 'platformAdmins/syn-platform-admin',
      auth: true,
      method: 'GET',
    },
    {
      name: 'authenticated client write to tenant',
      path: 'tenants/ten-alpha',
      auth: true,
      method: 'PATCH',
    },
  ] as const;

  for (const testCase of firestoreCases) {
    await t.test(`denies Firestore ${testCase.name}`, async () => {
      const headers: Record<string, string> = {};
      if (testCase.auth) {
        headers.Authorization = `Bearer ${idToken}`;
      }
      if (testCase.method === 'PATCH') {
        headers['Content-Type'] = 'application/json';
      }
      const res = await fetch(
        `http://${FIRESTORE_HOST}/v1/projects/${PROJECT_ID}/databases/(default)/documents/${testCase.path}`,
        {
          method: testCase.method,
          headers,
          body:
            testCase.method === 'PATCH'
              ? JSON.stringify({
                  fields: { name: { stringValue: 'Tampered' } },
                })
              : undefined,
        }
      );
      assert.equal(res.status, 403);
    });
  }

  const encodedReceipt = encodeURIComponent(SYNTHETIC_RECEIPT_OBJECT);
  const storageCases = [
    {
      name: 'unauthenticated Storage read',
      url: `http://${STORAGE_HOST}/v0/b/${PROJECT_ID}.appspot.com/o/${encodedReceipt}?alt=media`,
      method: 'GET',
      auth: false,
    },
    {
      name: 'authenticated client Storage read',
      url: `http://${STORAGE_HOST}/v0/b/${PROJECT_ID}.appspot.com/o/${encodedReceipt}?alt=media`,
      method: 'GET',
      auth: true,
    },
    {
      name: 'unauthenticated Storage write',
      url: `http://${STORAGE_HOST}/v0/b/${PROJECT_ID}.appspot.com/o?name=tenants%2Ften-alpha%2Funauth.txt`,
      method: 'POST',
      auth: false,
    },
    {
      name: 'authenticated client Storage write',
      url: `http://${STORAGE_HOST}/v0/b/${PROJECT_ID}.appspot.com/o?name=tenants%2Ften-alpha%2Fauth.txt`,
      method: 'POST',
      auth: true,
    },
  ] as const;

  for (const testCase of storageCases) {
    await t.test(`denies ${testCase.name}`, async () => {
      const headers: Record<string, string> = {};
      if (testCase.auth) {
        headers.Authorization = `Bearer ${idToken}`;
      }
      if (testCase.method === 'POST') {
        headers['Content-Type'] = 'text/plain';
      }
      const res = await fetch(testCase.url, {
        method: testCase.method,
        headers,
        body: testCase.method === 'POST' ? 'synthetic-upload' : undefined,
      });
      assert.equal(res.status, 403);
    });
  }
});
