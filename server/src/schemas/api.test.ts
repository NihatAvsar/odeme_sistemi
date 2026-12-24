import assert from 'node:assert/strict';
import test from 'node:test';
import { orderRequestCreateBody, paymentInitiateBody, tableStatusUpdateBody } from './api.js';

test('payment schema rejects client-selected provider', () => {
  const result = paymentInitiateBody.safeParse({
    orderId: 'order-1',
    type: 'ITEM_SPLIT',
    amount: 100,
    provider: 'iyzico',
    idempotencyKey: 'payment-key-1',
  });

  assert.equal(result.success, false);
});

test('order request schema accepts current customer payload', () => {
  const result = orderRequestCreateBody.safeParse({
    tableId: '12',
    requestedBy: '',
    note: '',
    couponCode: undefined,
    items: [{ menuItemId: 'menu-1', quantity: 2, optionIds: [] }],
  });

  assert.equal(result.success, true);
  assert.deepEqual(result.data, {
    tableId: '12',
    requestedBy: undefined,
    note: undefined,
    couponCode: undefined,
    items: [{ menuItemId: 'menu-1', quantity: 2, optionIds: [] }],
  });
});

test('order request schema rejects invalid payload', () => {
  const result = orderRequestCreateBody.safeParse({
    tableId: '12',
    items: [{ menuItemId: 'menu-1', quantity: 0 }],
  });

  assert.equal(result.success, false);
});

test('table status schema accepts reservation statuses only', () => {
  assert.equal(tableStatusUpdateBody.safeParse({ status: 'RESERVED' }).success, true);
  assert.equal(tableStatusUpdateBody.safeParse({ status: 'AVAILABLE' }).success, true);
  assert.equal(tableStatusUpdateBody.safeParse({ status: 'OCCUPIED' }).success, false);
});

test('order request accepts optional reviewed integer kuruş only; basket discount is first-row scoped', () => {
  const one = { menuItemId: 'm1', quantity: 1 }, two = { menuItemId: 'm2', quantity: 3 };
  const parse = (items: unknown[]) => orderRequestCreateBody.safeParse({ tableId: 't1', items }).success;
  assert.ok(parse([{ ...one, unitPriceMinor: 0, basketDiscountMinor: 0 }, { ...two, unitPriceMinor: 9999999999 }]));
  for (const bad of [-1, 0.01, '750', null, Number.NaN, Infinity, 10000000000]) {
    assert.equal(parse([{ ...one, unitPriceMinor: bad }]), false);
    assert.equal(parse([{ ...one, basketDiscountMinor: bad }]), false);
  }
  assert.equal(parse([one, { ...two, basketDiscountMinor: 0 }]), false);
  assert.equal(parse([{ ...one, lineTotal: 1 }]), false);
});

test('visit-bound order recovery requires a UUID client key; previous clients need neither field', () => {
  const input = { tableId: 'test', items: [{ menuItemId: 'drink', quantity: 1 }] };
  assert.equal(orderRequestCreateBody.safeParse(input).success, true);
  assert.equal(orderRequestCreateBody.safeParse({...input, recoverable: true}).success, false);
  assert.equal(orderRequestCreateBody.safeParse({...input, recoverable: true, requestKey: 'not-a-uuid'}).success, false);
  assert.equal(orderRequestCreateBody.safeParse({...input, recoverable: true, requestKey: 'efff125c-b323-4f77-bbe4-87308e740003'}).success, true);
});
