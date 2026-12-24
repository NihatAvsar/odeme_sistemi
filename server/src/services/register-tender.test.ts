import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { MAX_MINOR } from '../lib/money.js';
import { registerTenderBody } from '../schemas/payment.js';
import { normalizeRegisterAmounts, registerFingerprint, PaymentError } from './payment-domain.js';

const scope = {
  restaurantId: 'salon',
  tableId: 'masa',
  orderId: 'adisyon',
  method: 'CASH',
  expectedRemainingCents: 10_000,
};
test('a full, no-tip tender has the same logical fingerprint as older register clients', () => {
  const previous = createHash('sha256')
    .update(JSON.stringify(['register-v1', 'salon', 'masa', 'adisyon', 10000, 'CASH']))
    .digest('hex');
  for (const extra of [{}, { tipCents: 0 }, { amountCents: 10000 }, { amountCents: 10000, tipCents: 0 }]) {
    assert.equal(registerFingerprint({ ...scope, ...extra }), previous);
  }
  const partial = { ...scope, amountCents: 3770 };
  assert.equal(registerFingerprint(partial), registerFingerprint({ ...partial, tipCents: 0 }));
  for (const extra of [
    { amountCents: 3771 },
    { tipCents: 1 },
    { method: 'TERMINAL' },
    { expectedRemainingCents: 9999 },
  ])
    assert.notEqual(registerFingerprint(partial), registerFingerprint({ ...partial, ...extra }));
});

test('register rejects invalid minor units and never includes the gratuity in the bill principal', () => {
  assert.deepEqual(
    normalizeRegisterAmounts({ expectedRemainingCents: 1250, amountCents: 350, tipCents: 1050 }),
    { principal: 350, tip: 1050, full: false },
  );
  assert.deepEqual(normalizeRegisterAmounts({ expectedRemainingCents: 1250 }), {
    principal: 1250,
    tip: 0,
    full: true,
  });
  const invalid = (e: unknown) =>
    e instanceof PaymentError && e.statusCode === 400 && e.code === 'INVALID_REGISTER_SETTLEMENT';
  for (const amountCents of [0, -1, 100.2, 10001, Number.MAX_SAFE_INTEGER, NaN])
    assert.throws(() => normalizeRegisterAmounts({ ...scope, amountCents }), invalid);
  for (const tipCents of [-3, 12.5, MAX_MINOR, Infinity])
    assert.throws(() => normalizeRegisterAmounts({ ...scope, tipCents }), invalid);
  assert.throws(
    () => normalizeRegisterAmounts({ expectedRemainingCents: MAX_MINOR + 1, amountCents: 1 }),
    invalid,
  );
  assert.deepEqual(
    normalizeRegisterAmounts({ expectedRemainingCents: MAX_MINOR, amountCents: MAX_MINOR - 1, tipCents: 1 }),
    { principal: MAX_MINOR - 1, tip: 1, full: false },
  );
});

test('register HTTP schema accepts optional integer cents, not arbitrary money fields', () => {
  const request = {
    orderId: 'order',
    expectedRemainingCents: 10000,
    method: 'TERMINAL',
    idempotencyKey: 'register-approved',
  };
  assert.ok(registerTenderBody.safeParse(request).success);
  assert.ok(registerTenderBody.safeParse({ ...request, amountCents: 100, tipCents: 1 }).success);
  for (const patch of [
    { tipCents: null },
    { tipCents: '1' },
    { amountCents: 10.21 },
    { amountCents: 0 },
    { amount: 10.5 },
  ])
    assert.equal(registerTenderBody.safeParse({ ...request, ...patch }).success, false);
});
