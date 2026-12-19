import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeValue } from './codec.js';
import { sanitizeEmail, sanitizeEncoded } from './sanitize.js';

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

test('encodes nested maps without dropping numeric money fields', () => {
  const encoded = encodeValue({ amount: 99.5, paid: true, tags: ['a'] });
  assert.deepEqual(encoded, { amount: 99.5, paid: true, tags: ['a'] });
});
