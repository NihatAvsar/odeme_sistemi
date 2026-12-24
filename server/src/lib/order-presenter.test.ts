import assert from 'node:assert/strict';
import test from 'node:test';
import { groupOrderItems } from './order-presenter.js';
import { normalizeRequest, orderItemGroupKey, quoteBill, type Bill } from '../services/payment-domain.js';

const row = (id: string, name: string, menuItemId: string | null = 'm1') => ({
  id,
  menuItemId,
  nameSnapshot: name,
  unitPriceSnapshot: '10.35',
  lineTotal: '10.35',
  quantity: 1,
  paidQuantity: 0,
  status: 'OPEN' as const,
  kitchenStatus: 'NEW' as const,
  notes: null,
});
test('financially cancelled portions stay in history but not in the quantity, price or key of the active bill line', () => {
  const active = row('a', 'Sütlaç');
  const voided = { ...row('b', 'Sütlaç'), status: 'CANCELLED' as const };
  const extra = { ...row('c', 'Sütlaç'), paidQuantity: 1, status: 'PAID' as const };
  // Display order must not change totals or turn the void into an active charge.
  for (const rows of [
    [voided, active, extra],
    [extra, voided, active],
  ]) {
    const grouped = groupOrderItems(rows);
    assert.equal(grouped.length, 2);
    const live = grouped.find((i) => i.status !== 'CANCELLED')!;
    const history = grouped.find((i) => i.status === 'CANCELLED')!;
    assert.deepEqual(
      [live.groupKey, live.quantity, live.paidQuantity, live.lineTotal, live.status],
      [orderItemGroupKey(active), 2, 1, 20.7, 'PARTIALLY_PAID'],
    );
    assert.deepEqual([history.id, history.quantity], ['cancelled:b', 1]);
    const bill: Bill = {
      total: '20.70',
      remaining: '10.35',
      paidTotal: '10.35',
      items: rows,
      status: 'PARTIALLY_PAID',
      session: { status: 'OPEN' },
    };
    const intent = (id: string, quantity: number) =>
      normalizeRequest({ orderId: 'o', type: 'ITEM_SPLIT', metadata: { selectedItems: [{ id, quantity }] } });
    assert.deepEqual(quoteBill(bill, [], intent(live.id, 1)).allocations, [
      { orderItemId: 'a', quantity: 1, amountMinor: 1035 },
    ]);
    assert.throws(() => quoteBill(bill, [], intent(live.id, 2)), { code: 'ITEMS_UNAVAILABLE' });
    assert.throws(() => quoteBill(bill, [], intent(history.id, 1)), { code: 'ITEMS_UNAVAILABLE' });
  }
});

test('a cancelled kitchen ticket is still billable, while identical-price detached SKUs keep independent selections', () => {
  const tea = { ...row('x', 'Çay', null), kitchenStatus: 'CANCELLED' as const };
  const milk = row('y', 'Süt', null);
  const grouped = groupOrderItems([tea, milk]);
  assert.deepEqual(
    grouped.map((g) => [g.id, g.nameSnapshot, g.status, g.kitchenStatus]),
    [
      ['row:x', 'Çay', 'OPEN', 'CANCELLED'],
      ['row:y', 'Süt', 'OPEN', 'NEW'],
    ],
  );
  const bill: Bill = {
    total: '20.70',
    remaining: '20.70',
    paidTotal: '0',
    items: [tea, milk],
    status: 'OPEN',
    session: { status: 'OPEN' },
  };
  for (const [i, line] of [tea, milk].entries()) {
    const q = normalizeRequest({
      orderId: 'o',
      type: 'ITEM_SPLIT',
      metadata: { selectedItems: [{ id: grouped[i].id, quantity: 1 }] },
    });
    assert.deepEqual(quoteBill(bill, [], q).allocations, [
      { orderItemId: line.id, quantity: 1, amountMinor: 1035 },
    ]);
  }
  const old = normalizeRequest({
    orderId: 'o',
    type: 'ITEM_SPLIT',
    metadata: { selectedItems: [{ id: 'none|10.35|', quantity: 1 }] },
  });
  assert.throws(() => quoteBill(bill, [], old), { code: 'ITEMS_UNAVAILABLE' });
});

test('signed historic correction retains its amount in the read-only bill history', () => {
  const revers = {
    ...row('reversed', 'Eski fiş düzeltmesi'),
    status: 'CANCELLED' as const,
    unitPriceSnapshot: '-1.01',
    lineTotal: '-1.01',
  };
  assert.deepEqual(
    groupOrderItems([revers]).map((g) => [g.id, g.unitPriceSnapshot, g.lineTotal, g.status]),
    [['cancelled:reversed', -1.01, -1.01, 'CANCELLED']],
  );
});
