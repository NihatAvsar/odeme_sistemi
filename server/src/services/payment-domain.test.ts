import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_MINOR, fromMinor, toMinor } from '../lib/money.js';
import {
  normalizeRequest as req,
  orderItemGroupKey,
  paymentFingerprint,
  quoteBill,
  requireAcceptedQuote,
  type Bill,
  type Hold,
  type QuoteInput,
} from './payment-domain.js';
import { paymentInitiateBody, paymentQuoteBody } from '../schemas/payment.js';

const line = (id: string, price: string, quantity: number, paidQuantity = 0) => ({
  id,
  menuItemId: null,
  notes: id,
  unitPriceSnapshot: price,
  quantity,
  paidQuantity,
  status: 'OPEN',
});
const bill: Bill = {
  status: 'OPEN',
  session: { status: 'OPEN' },
  total: '56.99',
  remaining: '56.99',
  paidTotal: '0',
  items: [line('a', '10', 3), line('b', '20', 2)],
};
const quote = (input: Omit<QuoteInput, 'orderId'>, order: Bill = bill, holds: Hold[] = []) =>
  quoteBill(order, holds, req({ orderId: 'o', ...input }));
const selected = (id: string, quantity: number) => ({ id, quantity });
const item = (...selectedItems: { id: string; quantity: number }[]) => ({
  type: 'ITEM_SPLIT' as const,
  metadata: { selectedItems },
});
function code(expected: string) {
  return (e: unknown) => e instanceof Error && 'code' in e && e.code === expected;
}

test('currency roundtrip includes DB ceiling and rejects rounding, unsafe or negative input', () => {
  for (const cents of [0, 1, 10, 99, 100, 1001, 123456789, MAX_MINOR])
    assert.equal(toMinor(fromMinor(cents)), cents);
  for (const invalid of ['1.009', '-0.01', '.50', '1e8', '1.001', NaN, Infinity, {}, '100000000.00'])
    assert.throws(() => toMinor(invalid));
  for (const invalid of [-1, 0.01, MAX_MINOR + 1, Infinity]) assert.throws(() => fromMinor(invalid));
});
test('FULL_BILL uses remaining not submitted amount; stale consent rejected, no silent overcharge', () => {
  const q = quote({ type: 'FULL_BILL', amount: 1, tipAmount: 2 }).quote;
  assert.deepEqual(q, {
    currency: 'TRY',
    amountMinor: 5699,
    tipMinor: 200,
    totalMinor: 5899,
    amount: 56.99,
    tipAmount: 2,
    total: 58.99,
  });
  assert.throws(() => requireAcceptedQuote(100, q.amountMinor), code('PAYMENT_QUOTE_CHANGED'));
});
test('mixed amounts and tips: equal share rounds up to the next kuruş for the first payer; tip never reduces the bill', () => {
  assert.equal(quote({ type: 'AMOUNT_SPLIT', payerCount: 3 }).quote.amountMinor, 1900);
  const half = quote({ type: 'AMOUNT_SPLIT', amount: 12.34, tipAmount: 1 }).quote;
  assert.equal(half.amountMinor, 1234);
  assert.equal(half.totalMinor, 1334);
  const tip = quote({ type: 'TIP_ONLY', amount: 0, tipAmount: 1 }).quote;
  assert.equal(tip.totalMinor, 100);
  assert.equal(tip.amountMinor, 0);
  assert.throws(
    () => quote({ type: 'TIP_ONLY', amount: 1, tipAmount: 1 }),
    code('INVALID_PAYMENT_REQUEST'),
  );
  assert.throws(() => quote({ type: 'AMOUNT_SPLIT', amount: 100 }), code('AMOUNT_EXCEEDS_AVAILABLE'));
});
test('strict input and opaque selection: duplicate, fractional, excessive or unknown lines refused', () => {
  assert.throws(
    () => quote(item(selected('row:a', 1), selected('row:a', 1))),
    code('INVALID_PAYMENT_REQUEST'),
  );
  for (const n of [0, 0.1, -1, Infinity, 10001])
    assert.throws(() => quote(item(selected('row:a', n))), code('INVALID_PAYMENT_REQUEST'));
  assert.throws(() => quote(item(selected('row:a', 4))), code('ITEMS_UNAVAILABLE'));
  assert.throws(() => quote(item(selected('unknown', 1))), code('ITEMS_UNAVAILABLE'));
  assert.throws(
    () => quote({ type: 'FULL_BILL', metadata: { selectedItems: [selected('row:a', 1)] } }),
    code('INVALID_PAYMENT_REQUEST'),
  );
  assert.equal(
    paymentQuoteBody.safeParse({ orderId: 'o', type: 'FULL_BILL', amount: 1.001 }).success,
    false,
  );
  assert.equal(
    paymentInitiateBody.safeParse({
      orderId: 'o',
      type: 'TIP_ONLY',
      amount: 0,
      tipAmount: 1,
      idempotencyKey: 'abcdefgh',
    }).success,
    true,
  );
});
test('no replay ambiguity from metadata ordering; amount, tip, order and quantity are bound', () => {
  const a = req({ orderId: 'o', ...item(selected('b', 2), selected('a', 1)), amount: 5 });
  const b = req({ orderId: 'o', ...item(selected('a', 1), selected('b', 2)), amount: 5 });
  assert.equal(paymentFingerprint('o', a), paymentFingerprint('o', b));
  for (const change of [{ requestedMinor: 1 }, { tipMinor: 1 }, { payerName: 'Ali' }, { selections: [] }])
    assert.notEqual(paymentFingerprint('o', { ...a, ...change }), paymentFingerprint('o', a));
  assert.notEqual(paymentFingerprint('o', a), paymentFingerprint('other', a));
});
test('adjusted item contributions sum to exact remaining after credits, tips and physical holds', () => {
  const first = quote(item(selected('row:a', 1)));
  assert.equal(first.quote.amountMinor, 814);
  const holds: Hold[] = [
    {
      type: 'ITEM_SPLIT',
      amount: first.quote.amount,
      requestHash: 'v1',
      allocations: first.allocations.map((a) => ({ ...a, amount: fromMinor(a.amountMinor) })),
    },
    { type: 'AMOUNT_SPLIT', amount: '3.75', requestHash: 'v1', allocations: [] },
  ];
  const rest = quote(item(selected('row:a', 2), selected('row:b', 2)), bill, holds).quote;
  assert.equal(rest.amountMinor + first.quote.amountMinor + 375, 5699);
  assert.throws(() => quote(item(selected('row:a', 3)), bill, holds), code('ITEMS_UNAVAILABLE'));
  assert.throws(() => quote({ type: 'FULL_BILL' }, bill, holds), code('BALANCE_RESERVED'));
});
test('inconsistent financial data never produces an apparently payable offer', () => {
  assert.throws(
    () => quote({ type: 'FULL_BILL' }, { ...bill, remaining: 1 }),
    code('PAYMENT_RECONCILIATION_REQUIRED'),
  );
  assert.throws(
    () =>
      quote({ type: 'FULL_BILL' }, bill, [
        { type: 'ITEM_SPLIT', amount: 1, requestHash: null, allocations: [] },
      ]),
    code('PAYMENT_RECONCILIATION_REQUIRED'),
  );
  assert.throws(
    () =>
      quote({ type: 'FULL_BILL' }, bill, [
        { type: 'ITEM_SPLIT', amount: 1, requestHash: 'x', allocations: [] },
      ]),
    code('PAYMENT_RECONCILIATION_REQUIRED'),
  );
  assert.throws(
    () => quote({ type: 'FULL_BILL' }, { ...bill, session: { status: 'CLOSED' } }),
    code('ORDER_NOT_PAYABLE'),
  );
});
test('apportionment conserves every kuruş for 250 deterministic carts, discounts/fees/partial credits and multiple hold permutations', () => {
  for (let seed = 1; seed <= 250; seed++) {
    const rows = Array.from({ length: 1 + (seed % 9) }, (_, i) =>
      line(String(i), fromMinor(35 + ((seed * 193 + i * 53) % 80000)), 1 + ((seed + i) % 9)),
    );
    const raw = rows.reduce((n, l) => n + toMinor(l.unitPriceSnapshot) * l.quantity, 0);
    const due = Math.floor((raw * (50 + (seed % 80))) / 100) + 1;
    const order: Bill = {
      ...bill,
      items: rows,
      total: fromMinor(due),
      remaining: fromMinor(due),
      paidTotal: '0',
    };
    const holds: Hold[] = [],
      permutation = seed % 2 ? rows : [...rows].reverse();
    let quoted = 0;
    for (const l of permutation) {
      const groupKey = orderItemGroupKey(l);
      const { quote: q, allocations } = quote(item(selected(groupKey, l.quantity)), order, holds);
      assert.ok(q.amountMinor > 0);
      holds.push({
        type: 'ITEM_SPLIT',
        amount: fromMinor(q.amountMinor),
        requestHash: 'v1',
        allocations: allocations.map((a) => ({ ...a, amount: fromMinor(a.amountMinor) })),
      });
      quoted += q.amountMinor;
    }
    assert.equal(quoted, due, `seed ${seed}`);
  }
});
