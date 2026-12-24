import assert from 'node:assert/strict';
import test from 'node:test';
import { appendBill, couponDiscountMinor, priceRequestedLines } from './order-pricing.js';
import { settingsUpdateBody } from '../schemas/api.js';
const empty = { subtotal: '0.00', discount: '0.00', total: '0.00', paidTotal: '0.00' };
test('new baskets add the menu amount only, never a mandatory fee', () => {
  assert.deepEqual(appendBill(empty, 28500, 0), {
    subtotal: '285.00',
    discount: '0.00',
    total: '285.00',
    remaining: '285.00',
    status: 'OPEN',
  });
  assert.equal(
    settingsUpdateBody.safeParse({ serviceFeeValue: 8, isServiceFeeEnabled: true }).success,
    false,
  );
  assert.equal(
    settingsUpdateBody.safeParse({ serviceFeeValue: 8, isServiceFeeEnabled: false }).success,
    false,
  );
  assert.equal(
    settingsUpdateBody.safeParse({ serviceFeeValue: 0, isServiceFeeEnabled: false }).success,
    true,
  );
});
test('new items after a partial payment preserve posted tender, historic tax/fees and old basket discounts', () => {
  const prev = { subtotal: '100.00', discount: '8.00', total: '102.00', paidTotal: '40.00' }; // historical adjustments +10
  const next = appendBill(prev, 1575, 110, 1200);
  assert.deepEqual(next, {
    subtotal: '115.75',
    discount: '9.10',
    total: '116.65',
    remaining: '76.65',
    status: 'PARTIALLY_PAID',
  });
  const again = appendBill({ ...next, paidTotal: '75.00' }, 205, 0);
  assert.deepEqual(again, {
    subtotal: '117.80',
    discount: '9.10',
    total: '118.70',
    remaining: '43.70',
    status: 'PARTIALLY_PAID',
  });
  assert.throws(() => appendBill({ ...prev, paidTotal: '120.00' }, 2000, 0));
  assert.throws(() => appendBill(prev, 0, 0, 6201));
});
test('discounts use integer kuruş, only on the submitted basket, and never make the bill negative', () => {
  assert.equal(couponDiscountMinor(999, 'PERCENT', '12.50'), 125);
  assert.equal(couponDiscountMinor(999, 'FIXED', '20.00'), 999);
  assert.equal(appendBill(empty, 999, 999).remaining, '0.00');
  assert.throws(() => appendBill(empty, 999, 1000));
});
const menu = {
  id: 'kahve',
  name: 'Kahve',
  price: '25.25',
  currency: 'TRY',
  isActive: true,
  isOutOfStock: false,
  optionGroups: [
    {
      name: 'Süt',
      type: 'SINGLE',
      isRequired: true,
      minSelect: 0,
      maxSelect: 1,
      options: [
        { id: 'yulaf', name: 'Yulaf', priceDelta: '1.05' },
        { id: 'sade', name: 'Sade', priceDelta: '-0.20' },
      ],
    },
  ],
};
test('option price snapshots include negative deltas, reject stale prices and invalid option combinations', () => {
  const l = { menuItemId: 'kahve', quantity: 3, optionIds: ['sade'] };
  assert.equal(priceRequestedLines([l], [menu])[0].lineMinor, 7515);
  for (const optionIds of [[], ['sade', 'sade'], ['sade', 'yulaf'], ['sade', 'other']])
    assert.throws(() => priceRequestedLines([{ ...l, optionIds }], [menu]));
  assert.throws(() => priceRequestedLines([{ ...l, unitPriceMinor: 2500 }], [menu]));
  assert.throws(() => priceRequestedLines([l], [{ ...menu, isOutOfStock: true }]));
  assert.throws(() => priceRequestedLines([l], []));
});

test('reviewed unit equals live variant price or explicitly requires a fresh guest review', async () => {
  const { OrderWorkflowError } = await import('./order-pricing.js');
  const expected = (err: unknown) =>
    err instanceof OrderWorkflowError && err.status === 409 && err.code === 'ORDER_PRICE_CHANGED';
  const line = {
    menuItemId: menu.id,
    quantity: 2,
    optionIds: ['yulaf'],
    unitPriceMinor: 2630,
    basketDiscountMinor: 0,
  };
  assert.equal(priceRequestedLines([line], [menu])[0].lineMinor, 5260);
  for (const price of ['25.24', '25.26'])
    assert.throws(() => priceRequestedLines([line], [{ ...menu, price }]), expected);
  assert.throws(() => priceRequestedLines([line], []), expected);
  assert.throws(() => priceRequestedLines([line], [{ ...menu, isOutOfStock: true }]), expected);
  assert.throws(() => priceRequestedLines([line], [{ ...menu, optionGroups: [] }]), expected);
  assert.throws(
    () =>
      priceRequestedLines([line], [{ ...menu, optionGroups: [{ ...menu.optionGroups[0], options: [] }] }]),
    expected,
  );
  assert.throws(() => priceRequestedLines([line, line], [menu]), /fiyat bilgisi geçersiz/);
});

test('reviewed retries match original item and option snapshots, ignore cart order, and allow legacy exact retry', async () => {
  const { matchesSavedBasket } = await import('./order-pricing.js');
  const a = { menuItemId: 'coffee', quantity: 1, optionIds: ['y', 'c'], unitPriceMinor: 1025 };
  const b = { menuItemId: 'coffee', quantity: 1, optionIds: ['p'], unitPriceMinor: 953 };
  const saved = [{ ...a, basketDiscountMinor: 133 }, b];
  assert.ok(
    matchesSavedBasket(saved, [
      { ...b, basketDiscountMinor: 133 },
      { ...a, optionIds: ['c', 'y'] },
    ]),
  );
  assert.ok(
    matchesSavedBasket(saved, [
      { ...a, unitPriceMinor: undefined },
      { ...b, unitPriceMinor: undefined },
    ]),
  );
  assert.equal(
    matchesSavedBasket(saved, [
      { ...a, unitPriceMinor: b.unitPriceMinor },
      { ...b, unitPriceMinor: a.unitPriceMinor },
    ]),
    false,
  );
  assert.equal(matchesSavedBasket(saved, [{ ...a, basketDiscountMinor: 132 }, b]), false);
  assert.equal(matchesSavedBasket(saved, [{ ...a, quantity: 2 }, b]), false);
  assert.equal(matchesSavedBasket([{ ...a, optionIds: 'invalid' }, b], [a, b]), false);
  assert.ok(
    matchesSavedBasket(
      [
        { ...a, unitPriceMinor: 100 },
        { ...a, unitPriceMinor: 200 },
      ],
      [
        { ...a, unitPriceMinor: undefined },
        { ...a, unitPriceMinor: 100 },
      ],
    ),
  );
});
