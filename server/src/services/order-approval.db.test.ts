import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
const enabled = process.env.RUN_ORDER_WORKFLOW_DB_TESTS === '1';
test(
  'real MariaDB: incremental approvals, duplicate decisions, kitchen history, coupon claims and failed snapshot rollback',
  { skip: !enabled },
  async () => {
    const url = new URL(process.env.DATABASE_URL ?? '');
    assert.ok(
      ['127.0.0.1', 'localhost'].includes(url.hostname) && /^\/odeme_(team|mig)_/.test(url.pathname),
      'Refusing to write fixtures outside an isolated local integration database.',
    );
    const { prisma } = await import('../lib/prisma.js');
    const { createRequest, approveRequest } = await import('./order-approval.service.js');
    const id = randomUUID(),
      rid = 'order-test-' + id;
    await prisma.restaurant.create({ data: { id: rid, name: 'Order test', slug: rid } });
    try {
      const table = await prisma.table.create({
        data: { restaurantId: rid, code: 'A', qrToken: randomUUID(), status: 'OCCUPIED' },
      });
      const session = await prisma.tableSession.create({ data: { restaurantId: rid, tableId: table.id } });
      const item = await prisma.menuItem.create({
        data: { restaurantId: rid, name: 'Ayran', price: '20.10' },
      });
      const bill = await prisma.order.create({
        data: {
          restaurantId: rid,
          sessionId: session.id,
          status: 'PARTIALLY_PAID',
          subtotal: '100.00',
          discount: '5.00',
          tax: '2.00',
          serviceFee: '8.00',
          total: '105.00',
          paidTotal: '40.00',
          remaining: '65.00',
        },
      });
      const old = await prisma.orderItem.create({
        data: {
          orderId: bill.id,
          menuItemId: item.id,
          nameSnapshot: 'Ayran',
          quantity: 2,
          paidQuantity: 1,
          unitPriceSnapshot: '20.10',
          lineTotal: '40.20',
          status: 'PARTIALLY_PAID',
          kitchenStatus: 'SERVED',
        },
      });
      await prisma.payment.create({
        data: {
          orderId: bill.id,
          type: 'AMOUNT_SPLIT',
          status: 'SUCCESS',
          amount: '40.00',
          tipAmount: '6.00',
          provider: 'mock-stripe',
          processedAt: new Date(),
          idempotencyKey: randomUUID(),
        },
      });
      const promo = await prisma.promotion.create({
        data: {
          restaurantId: rid,
          name: 'Sepet indirimi',
          code: 'TEST10',
          discountType: 'PERCENT',
          discountValue: 10,
          usageLimit: 1,
        },
      });
      const request = (qty: number, couponCode?: string) =>
        createRequest({
          restaurantId: rid,
          sessionId: session.id,
          lines: [{ menuItemId: item.id, quantity: qty }],
          couponCode,
        }).then((result) => result.request);
      const replayKey = randomUUID();
      const replayInput = {
        restaurantId: rid,
        sessionId: session.id,
        lines: [{ menuItemId: item.id, quantity: 2 }],
        couponCode: 'TEST10',
        requestKey: replayKey,
      };
      const replay = await Promise.all([createRequest(replayInput), createRequest(replayInput)]);
      assert.equal(replay[0].request.id, replay[1].request.id);
      assert.equal(replay.filter((x) => x.created).length, 1);
      await assert.rejects(createRequest({ ...replayInput, note: 'başka sepet' }));
      const r = replay[0].request;
      const decisions = await Promise.allSettled([approveRequest(r, 'A'), approveRequest(r, 'B')]);
      assert.equal(decisions.filter((d) => d.status === 'fulfilled').length, 1);
      let stored = await prisma.order.findUniqueOrThrow({ where: { id: bill.id } });
      assert.deepEqual(
        [
          stored.subtotal,
          stored.discount,
          stored.tax,
          stored.serviceFee,
          stored.total,
          stored.paidTotal,
          stored.remaining,
        ].map(String),
        ['140.2', '9.02', '2', '8', '141.18', '40', '101.18'],
      );
      assert.equal(stored.status, 'PARTIALLY_PAID');
      assert.equal((await prisma.promotion.findUniqueOrThrow({ where: { id: promo.id } })).usedCount, 1);
      assert.ok(
        (await prisma.orderItem.findMany({ where: { orderId: bill.id } })).some(
          (i) => i.id !== old.id && i.kitchenStatus === 'NEW' && i.paidQuantity === 0,
        ),
      );
      assert.deepEqual(
        (({ quantity, paidQuantity, kitchenStatus }) => ({ quantity, paidQuantity, kitchenStatus }))(
          await prisma.orderItem.findUniqueOrThrow({ where: { id: old.id } }),
        ),
        { quantity: 2, paidQuantity: 1, kitchenStatus: 'SERVED' },
      );
      await assert.rejects(request(1, 'TEST10'));
      const stale = await request(1);
      await prisma.menuItem.update({ where: { id: item.id }, data: { price: '30.10' } });
      await assert.rejects(approveRequest(stale, 'A'));
      assert.equal(
        (await prisma.orderRequest.findUniqueOrThrow({ where: { id: stale.id } })).status,
        'PENDING_APPROVAL',
      );
      assert.equal(await prisma.orderItem.count({ where: { orderId: bill.id } }), 2);
      const [a, b] = await Promise.all([request(1), request(2)]);
      await Promise.all([approveRequest(a, 'A'), approveRequest(b, 'B')]);
      stored = await prisma.order.findUniqueOrThrow({ where: { id: bill.id } });
      assert.equal(String(stored.total), '231.48');
      assert.equal(String(stored.remaining), '191.48');
      assert.equal(String(stored.paidTotal), '40');
      // A concurrent admin stock edit holds the item row. Approval must validate its committed value, not an earlier snapshot.
      const stockRace = await request(1);
      let locked!: () => void, release!: () => void;
      const lockedSignal = new Promise<void>((resolve) => {
        locked = resolve;
      });
      const releaseSignal = new Promise<void>((resolve) => {
        release = resolve;
      });
      const edit = prisma.$transaction(async (tx) => {
        await tx.menuItem.update({ where: { id: item.id }, data: { isOutOfStock: true } });
        locked();
        await releaseSignal;
      });
      await lockedSignal;
      const approveRace = approveRequest(stockRace, 'B');
      const checked = assert.rejects(approveRace, /sipariş edilemeyen/);
      await new Promise((r) => setTimeout(r, 35));
      release();
      await edit;
      await checked;
      assert.equal(
        (await prisma.orderRequest.findUniqueOrThrow({ where: { id: stockRace.id } })).status,
        'PENDING_APPROVAL',
      );
      await prisma.menuItem.update({ where: { id: item.id }, data: { isOutOfStock: false } });

      // Different visits, different SKUs: only the coupon lock can protect the final use.
      const t2 = await prisma.table.create({
        data: { restaurantId: rid, code: 'B', qrToken: randomUUID(), status: 'OCCUPIED' },
      });
      const s2 = await prisma.tableSession.create({ data: { restaurantId: rid, tableId: t2.id } });
      const sku2 = await prisma.menuItem.create({ data: { restaurantId: rid, name: 'Çay', price: '10.50' } });
      const p2 = await prisma.promotion.create({
        data: {
          restaurantId: rid,
          name: 'Tek kullanım',
          code: 'SON',
          discountType: 'FIXED',
          discountValue: 5,
          usageLimit: 1,
        },
      });
      const q1 = await request(1, 'SON'),
        q2 = (
          await createRequest({
            restaurantId: rid,
            sessionId: s2.id,
            lines: [{ menuItemId: sku2.id, quantity: 1 }],
            couponCode: 'SON',
          })
        ).request;
      const claims = await Promise.allSettled([approveRequest(q1, 'A'), approveRequest(q2, 'B')]);
      assert.equal(claims.filter((c) => c.status === 'fulfilled').length, 1);
      assert.equal((await prisma.promotion.findUniqueOrThrow({ where: { id: p2.id } })).usedCount, 1);
      assert.equal(
        await prisma.orderRequest.count({
          where: { id: { in: [q1.id, q2.id] }, status: 'PENDING_APPROVAL' },
        }),
        1,
      );

      await prisma.tableSession.update({ where: { id: session.id }, data: { status: 'CLOSED' } });
      await assert.rejects(request(1));
    } finally {
      await prisma.restaurant.delete({ where: { id: rid } });
      await prisma.$disconnect();
    }
  },
);
test(
  'durable visit lifecycle: empty, prepaid, pending, siblings and complimentary kitchen transitions',
  { skip: !enabled },
  async () => {
    const url = new URL(process.env.DATABASE_URL ?? '');
    assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname) && /^\/odeme_(team|mig)_/.test(url.pathname));
    const { prisma } = await import('../lib/prisma.js');
    const { approveRequest, createRequest, rejectRequest, updateKitchenTicket } =
      await import('./order-approval.service.js');
    const { kitchenTicketDto } = await import('../lib/kitchen-ticket.js');
    const rid = 'visit-' + randomUUID();
    await prisma.restaurant.create({ data: { id: rid, name: 'Workflow fixtures', slug: rid } });
    try {
      const sku = await prisma.menuItem.create({ data: { restaurantId: rid, name: 'Çay', price: '12.50' } });
      await prisma.promotion.create({
        data: {
          restaurantId: rid,
          name: 'İkram',
          code: 'IKRAM',
          discountType: 'PERCENT',
          discountValue: 100,
        },
      });
      async function visit(code: string) {
        const table = await prisma.table.create({
          data: { restaurantId: rid, code, qrToken: randomUUID(), status: 'OCCUPIED' },
        });
        return prisma.tableSession.create({ data: { tableId: table.id, restaurantId: rid } });
      }
      const request = (sessionId: string, couponCode?: string) =>
        createRequest({
          restaurantId: rid,
          sessionId,
          lines: [{ menuItemId: sku.id, quantity: 1 }],
          couponCode,
        }).then((r) => r.request);
      const snapshot = async (id: string) => {
        const v = await prisma.tableSession.findUniqueOrThrow({ where: { id }, include: { table: true } });
        return [v.status, v.table.status];
      };
      const prepaid = (sessionId: string) =>
        prisma.order.create({
          data: {
            sessionId,
            restaurantId: rid,
            status: 'PAID',
            subtotal: 20,
            total: 20,
            remaining: 0,
            paidTotal: 20,
            closedAt: new Date(),
          },
        });
      const empty = await visit('e');
      assert.equal((await rejectRequest(await request(empty.id), 'A')).cleaning, false);
      assert.deepEqual(await snapshot(empty.id), ['OPEN', 'OCCUPIED']);
      const p = await visit('p'),
        p1 = await request(p.id),
        p2 = await request(p.id);
      const closeBill = await prepaid(p.id),
        historicRow = await prisma.payment.create({
          data: {
            orderId: closeBill.id,
            type: 'FULL_BILL',
            amount: 20,
            status: 'SUCCESS',
            processedAt: new Date(),
            provider: 'register-cash',
            idempotencyKey: randomUUID(),
          },
        });
      assert.equal((await rejectRequest(p1, 'A')).cleaning, false);
      assert.equal((await rejectRequest(p2, 'A')).cleaning, true);
      assert.deepEqual(await snapshot(p.id), ['CLOSED', 'CLEANING']);
      assert.equal(
        (await prisma.payment.findUniqueOrThrow({ where: { id: historicRow.id } })).amount.toString(),
        '20',
      );
      const active = await visit('a');
      await prepaid(active.id);
      await prisma.order.create({
        data: {
          sessionId: active.id,
          restaurantId: rid,
          status: 'OPEN',
          subtotal: 3,
          total: 3,
          remaining: 3,
        },
      });
      assert.equal((await rejectRequest(await request(active.id), 'A')).cleaning, false);
      assert.deepEqual(await snapshot(active.id), ['OPEN', 'OCCUPIED']);
      const free = await visit('f'),
        freeBill = await approveRequest(await request(free.id, 'IKRAM'), 'A');
      assert.equal(freeBill.status, 'PAID');
      assert.equal(String(freeBill.total), '0');
      assert.equal(freeBill.items[0].paidQuantity, 1);
      assert.equal(await prisma.payment.count({ where: { orderId: freeBill.id } }), 0);
      const ticket = freeBill.items[0].id;
      type K = 'NEW' | 'PREPARING' | 'READY' | 'SERVED' | 'CANCELLED';
      const update = (status: K, expectedStatus: K) =>
        updateKitchenTicket({
          orderItemId: ticket,
          restaurantId: rid,
          sessionId: free.id,
          status,
          expectedStatus,
        });
      await assert.rejects(update('SERVED', 'NEW'));
      assert.deepEqual(await snapshot(free.id), ['OPEN', 'OCCUPIED']);
      const moves = await Promise.all([update('PREPARING', 'NEW'), update('PREPARING', 'NEW')]);
      assert.equal(moves.filter((m) => m.changed).length, 1);
      assert.equal(moves.filter((m) => !m.changed).length, 1);
      const view = kitchenTicketDto(moves[0].item);
      assert.deepEqual(
        Object.keys(view).sort(),
        [
          'createdAt',
          'id',
          'kitchenStatus',
          'nameSnapshot',
          'notes',
          'order',
          'quantity',
          'selectedOptions',
        ].sort(),
      );
      assert.deepEqual(view.order, { session: { table: { code: 'f' } } });
      await assert.rejects(update('READY', 'NEW'));
      await update('READY', 'PREPARING');
      await assert.rejects(update('CANCELLED', 'READY'));
      const done = await update('SERVED', 'READY');
      assert.ok(done.cleaning);
      assert.deepEqual(await snapshot(free.id), ['CLOSED', 'CLEANING']);
      assert.equal((await update('SERVED', 'READY')).changed, false);
      await assert.rejects(update('PREPARING', 'SERVED'));
      assert.equal(await prisma.payment.count({ where: { orderId: freeBill.id } }), 0);
      const keep = await visit('k'),
        food = await approveRequest(await request(keep.id), 'A');
      await updateKitchenTicket({
        orderItemId: food.items[0].id,
        restaurantId: rid,
        sessionId: keep.id,
        status: 'CANCELLED',
        expectedStatus: 'NEW',
      });
      const charge = await prisma.order.findUniqueOrThrow({ where: { id: food.id } });
      assert.equal(String(charge.remaining), '12.5');
      assert.equal(charge.status, 'OPEN');
    } finally {
      await prisma.restaurant.delete({ where: { id: rid } });
      await prisma.$disconnect();
    }
  },
);
