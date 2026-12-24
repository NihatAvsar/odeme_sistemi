import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectBillLedger, postedIssues, storedMinor } from './ledger-integrity.js';
import { normalizeRequest, quoteBill, requireOpenBill, type Bill, type Hold } from './payment-domain.js';
const row = {
  id: 'i',
  menuItemId: 'm',
  unitPriceSnapshot: '10.00',
  notes: null,
  quantity: 2,
  paidQuantity: 0,
  status: 'OPEN',
};
const bill: Bill = {
  total: '20.00',
  paidTotal: '3.75',
  remaining: '16.25',
  status: 'PARTIALLY_PAID',
  items: [row],
  session: { status: 'OPEN' },
};
const hold: Hold = {
  type: 'ITEM_SPLIT',
  amount: '8.13',
  tipAmount: '1.25',
  currency: 'TRY',
  requestHash: 'known',
  allocations: [{ orderItemId: 'i', quantity: 1, amount: '8.13' }],
};
const request = (type: 'FULL_BILL' | 'AMOUNT_SPLIT' | 'TIP_ONLY') =>
  normalizeRequest({
    orderId: 'o',
    type,
    ...(type === 'AMOUNT_SPLIT' ? { amount: 1 } : type === 'TIP_ONLY' ? { tipAmount: 1 } : {}),
  });
test('cashier report and payment quotes use the same principal/hold checks; tips do not reduce the balance', () => {
  const s = inspectBillLedger(bill, [hold], { amountMinor: 375, evidenceOk: true });
  assert.deepEqual(
    [s.issues, s.total, s.paid, s.remaining, s.held, s.reserved.get('i')],
    [[], 2000, 375, 1625, 813, 1],
  );
  assert.equal(quoteBill(bill, [hold], request('AMOUNT_SPLIT')).quote.amountMinor, 100);
  const tip: Hold = {
    type: 'TIP_ONLY',
    amount: 0,
    tipAmount: 4,
    currency: 'TRY',
    requestHash: 'marker',
    allocations: [],
  };
  assert.equal(quoteBill(bill, [tip], request('FULL_BILL')).quote.amountMinor, 1625);
  assert.equal(storedMinor('-1.03'), null);
  assert.equal(storedMinor('100000000.01'), null);
  assert.deepEqual(postedIssues(3.75, { amountMinor: 375, evidenceOk: false }), ['RECEIPT_EVIDENCE']);
  assert.deepEqual(postedIssues(3.75, { amountMinor: 374, evidenceOk: true }), ['POSTED_TOTAL']);
});
test('legacy or inconsistent held records produce bounded reasons and refuse all new tenders', () => {
  const cases: [Hold, string][] = [
    [{ ...hold, requestHash: null }, 'LEGACY_HOLD'],
    [{ ...hold, currency: 'EUR' }, 'RESERVED_TOTAL'],
    [{ ...hold, amount: '-3.00' }, 'RESERVED_TOTAL'],
    [{ ...hold, amount: 20 }, 'RESERVED_TOTAL'],
    [{ ...hold, allocations: [] }, 'RESERVED_ITEMS'],
    [{ ...hold, allocations: [{ orderItemId: 'wrong', quantity: 1, amount: '8.13' }] }, 'RESERVED_ITEMS'],
    [{ ...hold, allocations: [{ orderItemId: 'i', quantity: 3, amount: '8.13' }] }, 'RESERVED_ITEMS'],
    [
      {
        ...hold,
        allocations: [
          { orderItemId: 'i', quantity: 1, amount: 6 },
          { orderItemId: 'i', quantity: 1, amount: 2.13 },
        ],
      },
      'RESERVED_ITEMS',
    ],
    [{ ...hold, type: 'FULL_BILL' }, 'RESERVED_ITEMS'],
    [{ ...hold, allocations: [{ orderItemId: 'i', quantity: 1, amount: 8 }] }, 'RESERVED_ITEMS'],
  ];
  for (const [bad, issue] of cases) {
    const s = inspectBillLedger(bill, [bad]);
    assert.ok(
      s.issues.some((x) => x === issue),
      issue,
    );
    for (const type of ['FULL_BILL', 'AMOUNT_SPLIT', 'TIP_ONLY'] as const)
      assert.throws(() => quoteBill(bill, [bad], request(type)), { code: 'PAYMENT_RECONCILIATION_REQUIRED' });
  }
  assert.equal(inspectBillLedger(bill, [{ ...hold, currency: 'EUR' }]).held, null);
});
test('bad or unbalanced historic snapshots are explicit review conflicts, not parser errors', () => {
  for (const corrupt of [
    { ...bill, total: '-3' },
    { ...bill, paidTotal: '1.001' },
    { ...bill, remaining: '16.24' },
  ]) {
    assert.ok(inspectBillLedger(corrupt, []).issues.includes('BILL_BALANCE'));
    assert.throws(() => requireOpenBill(corrupt), { code: 'PAYMENT_RECONCILIATION_REQUIRED' });
  }
  for (const item of [
    { ...row, paidQuantity: 3 },
    { ...row, quantity: 0 },
    { ...row, unitPriceSnapshot: -1 },
    { ...row, status: 'PAID' },
  ]) {
    const corrupt = { ...bill, items: [item] };
    assert.ok(inspectBillLedger(corrupt, []).issues.includes('BILL_LINE'));
    assert.throws(() => quoteBill(corrupt, [], request('AMOUNT_SPLIT')), {
      code: 'PAYMENT_RECONCILIATION_REQUIRED',
    });
  }
  assert.deepEqual(
    inspectBillLedger(
      { ...bill, items: [row, { ...row, id: 'history', status: 'CANCELLED', unitPriceSnapshot: '-2.25' }] },
      [],
    ).issues,
    [],
  );
});
