import assert from 'node:assert/strict';
import test from 'node:test';
import type { UserRecord } from 'firebase-admin/auth';
import { sanitizeUser } from './auth-clone.js';
import { encodeValue } from './codec.js';
import { sanitizeEmail, sanitizeEncoded, sanitizePhone } from './sanitize.js';

test('sanitizes emails deterministically and preserves amounts', () => {
  const secret = 'local-test-secret';
  const first = sanitizeEmail(secret, 'Member@Example.com');
  const second = sanitizeEmail(secret, 'member@example.com');
  assert.equal(first, second);
  assert.match(first, /@example\.invalid$/);

  const sanitized = sanitizeEncoded(secret, {
    email: 'member@example.com',
    amount: 1500,
    planName: 'Gold',
    nested: { phone: '9999999999' },
  });

  assert.equal((sanitized as { amount: number }).amount, 1500);
  assert.equal((sanitized as { planName: string }).planName, 'Gold');
  assert.notEqual((sanitized as { email: string }).email, 'member@example.com');
});

test('sanitizes providerSubjects uid for password and email subjects', () => {
  const secret = 'local-test-secret';
  const fakeUser = {
    uid: 'uid-123',
    email: 'owner@real-gym.com',
    emailVerified: true,
    phoneNumber: undefined,
    displayName: 'Real Owner',
    photoURL: 'https://real.example/photo.jpg',
    disabled: false,
    providerData: [
      { providerId: 'password', uid: 'owner@real-gym.com' },
      { providerId: 'phone', uid: '+919876543210' },
    ],
  } as unknown as UserRecord;

  const sanitized = sanitizeUser(fakeUser, secret);
  assert.equal(sanitized.providerSubjects[0]?.uid, sanitized.email);
  assert.doesNotMatch(sanitized.providerSubjects[0]?.uid ?? '', /real-gym\.com/);
  assert.match(sanitized.providerSubjects[1]?.uid ?? '', /^\+1\d{10}$/);
});

test('preserves phone shape categories while redacting digits', () => {
  const secret = 'local-test-secret';
  assert.match(sanitizePhone(secret, '+919876543210'), /^\+1\d{10}$/);
  assert.match(sanitizePhone(secret, '9876543210'), /^\d{10}$/);
  assert.match(sanitizePhone(secret, '12345678'), /^invalid-8-/);
});

test('sanitizes customers.name while preserving plans.name', () => {
  const secret = 'local-test-secret';
  const cust = sanitizeEncoded(secret, { name: 'Real Person' }, '', 'customers') as {
    name: string;
  };
  const plan = sanitizeEncoded(secret, { name: 'Monthly Plan' }, '', 'plans') as {
    name: string;
  };
  assert.match(cust.name, /^Member /);
  assert.equal(plan.name, 'Monthly Plan');
});

test('encodes nested maps without dropping numeric money fields', () => {
  const encoded = encodeValue({ amount: 99.5, paid: true, tags: ['a'] });
  assert.deepEqual(encoded, { amount: 99.5, paid: true, tags: ['a'] });
});
