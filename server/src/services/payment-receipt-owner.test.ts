import assert from 'node:assert/strict';
import test from 'node:test';
import { advanceCheckoutMetadata, checkoutMetadata, ownsGuestReceipt } from './payment-receipt-owner.js';

test('receipt binding is private, stable across dispatch changes, and never copied from request metadata', () => {
  const guest = 'synthetic-visit-A',
    other = 'synthetic-visit-B';
  const initial = { requestHash: 'request-hash', metadata: checkoutMetadata('READY', guest) };
  assert.ok(ownsGuestReceipt(initial, guest));
  assert.ok(!ownsGuestReceipt(initial, other));
  assert.ok(!JSON.stringify(initial.metadata).includes(guest));
  let metadata: unknown = { ...initial.metadata, arbitraryClientField: 'must not survive' };
  for (const phase of ['CLAIMED', 'UNKNOWN', 'BOUND', 'DECLINED', 'WITHDRAWN'] as const) {
    metadata = advanceCheckoutMetadata(phase, { metadata });
    assert.ok(ownsGuestReceipt({ requestHash: initial.requestHash, metadata }, guest));
    assert.ok(!ownsGuestReceipt({ requestHash: initial.requestHash, metadata }, other));
    assert.ok(!JSON.stringify(metadata).includes('arbitraryClientField'));
  }
  for (const unbound of [
    null,
    {},
    { receiptOwner: { version: 1, grantHash: guest } },
    { receiptOwner: { version: 2, grantHash: initial.metadata.receiptOwner.grantHash } },
  ])
    assert.ok(!ownsGuestReceipt({ requestHash: 'request-hash', metadata: unbound }, guest));
  assert.ok(!ownsGuestReceipt({ ...initial, requestHash: null }, guest));
  for (const absent of [undefined, null, '']) assert.ok(!ownsGuestReceipt(initial, absent));
});
