import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import type {
  ProviderCharge,
  StoredCheckout,
  ProviderConfirmation,
  PaymentProvider,
} from '../src/providers/payment-provider.interface.js';
import type { PaymentInitiateInput, PaymentConfirmInput } from '../src/types/payment.js';

/** Explicit opt-in. Creates only uniquely named fixtures in a throwaway local DB. */
const url = new URL(process.env.DATABASE_URL ?? 'mysql://127.0.0.1/not-configured');
if (
  process.env.RUN_PAYMENT_DB_TESTS !== '1' ||
  !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
  !/^\/odeme_(team_)?test(?:_[a-zA-Z0-9]+)*$/.test(url.pathname) ||
  process.env.NODE_ENV === 'production'
) {
  throw new Error(
    'Use RUN_PAYMENT_DB_TESTS=1 and a disposable loopback odeme_test or odeme_team_test database.',
  );
}
const { prisma: db } = await import('../src/lib/prisma.js');
const { PaymentService: CorePaymentService } = await import('../src/services/payment.service.js');
const fixtureGuest = 'synthetic-private-device';
// Service tests supply an explicit trusted identity, as HTTP middleware does after verifying an actual cookie.
class PaymentService extends CorePaymentService {
  override initiate(input: PaymentInitiateInput, ctx = { guestSessionId: fixtureGuest }) {
    return super.initiate({ ...input, checkoutMode: input.checkoutMode ?? 'TEST' }, ctx);
  }
  override confirm(input: PaymentConfirmInput, ctx = { guestSessionId: fixtureGuest }) {
    return super.confirm(input, ctx);
  }
  override status(id: string, guestSessionId = fixtureGuest) {
    return super.status(id, guestSessionId);
  }
}
const { ProviderInitializationDeclined } = await import('../src/providers/payment-provider.interface.js');
const { orderItemGroupKey } = await import('../src/services/payment-domain.js');
const { fromMinor, toMinor } = await import('../src/lib/money.js');
const newKey = () => randomUUID();
const hasCode = (code: string) => (e: unknown) => e instanceof Error && 'code' in e && e.code === code;
const created: string[] = [];
test.after(async () => {
  try {
    for (const id of created) {
      await db.auditLog.deleteMany({ where: { restaurantId: id } });
      await db.restaurant.delete({ where: { id } });
    }
  } finally {
    await db.$disconnect();
  }
});
class LocalGateway implements PaymentProvider {
  readonly name = 'local-checkout';
  readonly isTest = true;
  creates: ProviderCharge[] = [];
  lookups: StoredCheckout[] = [];
  creation: 'OK' | 'DECLINED' | 'UNKNOWN' = 'OK';
  result: 'PENDING' | 'FAILED' | 'SUCCESS' | 'UNKNOWN' = 'SUCCESS';
  collision = false;
  async createPaymentIntent(c: ProviderCharge) {
    this.creates.push(c);
    if (this.creation === 'DECLINED') throw new ProviderInitializationDeclined('No form issued');
    if (this.creation === 'UNKNOWN') throw new Error('No definitive create reply');
    return { providerRef: 'fake_' + c.paymentId, status: 'PENDING' as const };
  }
  async confirmPayment(c: StoredCheckout): Promise<ProviderConfirmation> {
    this.lookups.push(c);
    if (this.result === 'UNKNOWN') throw new Error('Lookup interrupted');
    if (this.result === 'SUCCESS')
      return {
        providerRef: c.providerRef,
        status: 'SUCCESS',
        providerPaymentId: this.collision ? 'proof-static' : 'proof_' + c.paymentId,
        providerTransactionId: 'txn_' + c.paymentId,
      };
    return { providerRef: c.providerRef, status: this.result };
  }
}
async function fixture(prices: number[] = [1000, 2000], totalOverride?: number) {
  const id = newKey();
  const r = await db.restaurant.create({
    data: { name: 'Synthetic settlement', slug: 'settlement-' + id },
  });
  created.push(r.id);
  const t = await db.table.create({
    data: {
      restaurantId: r.id,
      code: '1',
      qrToken: randomBytes(32).toString('base64url'),
      status: 'OCCUPIED',
    },
  });
  const visit = await db.tableSession.create({ data: { restaurantId: r.id, tableId: t.id } });
  const subtotal = prices.reduce((sum, c) => sum + c, 0),
    total = totalOverride ?? subtotal;
  const o = await db.order.create({
    data: {
      restaurantId: r.id,
      sessionId: visit.id,
      subtotal: fromMinor(subtotal),
      discount: fromMinor(Math.max(0, subtotal - total)),
      total: fromMinor(total),
      remaining: fromMinor(total),
      items: {
        create: prices.map((c, i) => ({
          nameSnapshot: 'Yemek ' + i,
          notes: String(i),
          unitPriceSnapshot: fromMinor(c),
          quantity: 1,
          lineTotal: fromMinor(c),
        })),
      },
    },
    include: { items: { orderBy: { notes: 'asc' } } },
  });
  const gateway = new LocalGateway();
  const service = new PaymentService(db, new Map([[gateway.name, gateway]]), gateway.name);
  const full = (key = newKey()): PaymentInitiateInput => ({
    type: 'FULL_BILL',
    orderId: o.id,
    amount: total / 100,
    idempotencyKey: key,
  });
  const register = (key = newKey()) => ({
    tableId: t.id,
    restaurantId: r.id,
    orderId: o.id,
    actorId: 'test-cashier',
    method: 'CASH' as const,
    expectedRemainingCents: total,
    idempotencyKey: key,
  });
  const item = (index: number, amount: number, key = newKey()): PaymentInitiateInput => ({
    type: 'ITEM_SPLIT',
    orderId: o.id,
    amount,
    metadata: { selectedItems: [{ id: orderItemGroupKey(o.items[index]), quantity: 1 }] },
    idempotencyKey: key,
  });
  const snapshot = () =>
    db.order.findUniqueOrThrow({
      where: { id: o.id },
      include: { items: { orderBy: { notes: 'asc' } }, payments: true, session: true },
    });
  return { r, t, o, visit, gateway, service, full, register, item, snapshot };
}

test('accepted quote is exactly what the gateway receives; retries/callbacks settle + tip once', async () => {
  const f = await fixture([1000, 2000], 2699);
  const q = await f.service.quote(f.item(0, 0));
  assert.equal(q.amountMinor, 899);
  const body = { ...f.item(0, 8.99), tipAmount: 1.11 };
  await assert.rejects(() => f.service.initiate({ ...body, amount: 8.98 }), hasCode('PAYMENT_QUOTE_CHANGED'));
  assert.equal(await db.payment.count({ where: { orderId: f.o.id } }), 0);
  assert.equal(f.gateway.creates.length, 0);
  const replays = await Promise.all(Array.from({ length: 10 }, () => f.service.initiate(body)));
  const id = replays[0].payment.id;
  assert.equal(new Set(replays.map((r) => r.payment.id)).size, 1);
  assert.equal(f.gateway.creates.length, 1);
  assert.deepEqual(f.gateway.creates[0], {
    paymentId: id,
    orderId: f.o.id,
    amountMinor: 1010,
    currency: 'TRY',
    payerName: null,
  });
  assert.ok(!('idempotencyKey' in replays[0].payment));
  assert.ok(!('providerRef' in replays[0].intent));
  await assert.rejects(
    () => f.service.initiate({ ...body, tipAmount: 1.12 }),
    hasCode('IDEMPOTENCY_KEY_CONFLICT'),
  );
  await assert.rejects(
    () => f.service.confirm({ paymentId: id, providerRef: 'different-checkout-reference' }),
    hasCode('PAYMENT_REFERENCE_MISMATCH'),
  );
  assert.equal(f.gateway.lookups.length, 0);
  const confirmations = await Promise.all(
    Array.from({ length: 12 }, () => f.service.confirm({ paymentId: id })),
  );
  assert.ok(confirmations.every((x) => x.status === 'SUCCESS' && x.isTest === true));
  const ledger = await f.snapshot();
  assert.equal(toMinor(ledger.remaining), 1800);
  assert.equal(toMinor(ledger.paidTotal), 899);
  assert.equal(ledger.items[0].paidQuantity, 1);
  assert.equal(ledger.items[1].paidQuantity, 0);
  assert.equal(await db.paymentAllocation.count({ where: { paymentId: id } }), 1);
  assert.equal(toMinor((await db.tip.findUniqueOrThrow({ where: { paymentId: id } })).amount), 111);
  assert.equal(await db.auditLog.count({ where: { entityId: id, action: 'payment.success' } }), 1);
  assert.equal((await f.service.initiate(body)).payment.status, 'SUCCESS');
});

test('single remaining unit cannot be held twice; other diners may reserve distinct lines', async () => {
  const f = await fixture();
  const attempts = await Promise.allSettled(
    Array.from({ length: 8 }, () => f.service.initiate(f.item(0, 10))),
  );
  assert.equal(attempts.filter((x) => x.status === 'fulfilled').length, 1);
  for (const deny of attempts.filter((x) => x.status === 'rejected'))
    assert.ok(hasCode('ITEMS_UNAVAILABLE')(deny.reason));
  const x = attempts.find((x) => x.status === 'fulfilled')!;
  assert.equal(x.status, 'fulfilled');
  if (x.status !== 'fulfilled') return;
  const y = await f.service.initiate(f.item(1, 20));
  assert.equal(f.gateway.creates.length, 2);
  await assert.rejects(() => f.service.cashSettleTable(f.register()), hasCode('BALANCE_RESERVED'));
  await Promise.all([
    f.service.confirm({ paymentId: y.payment.id }),
    f.service.confirm({ paymentId: x.value.payment.id }),
  ]);
  const ledger = await f.snapshot();
  assert.equal(ledger.status, 'PAID');
  assert.equal(toMinor(ledger.remaining), 0);
  assert.equal(toMinor(ledger.paidTotal), 3000);
  assert.ok(ledger.items.every((l) => l.paidQuantity === 1 && l.status === 'PAID'));
  assert.equal(ledger.session.status, 'CLOSED');
  assert.equal((await db.table.findUniqueOrThrow({ where: { id: f.t.id } })).status, 'CLEANING');
});

test('register tender bound to exact restaurant/table/bill/amount; only one local receipt under concurrent retries', async () => {
  const f = await fixture();
  const key = newKey(),
    r = { ...f.register(key), method: 'TERMINAL' as const };
  for (const bad of [{ restaurantId: 'not-this-tenant' }, { tableId: 'not-this-table' }])
    await assert.rejects(() => f.service.cashSettleTable({ ...r, ...bad }), hasCode('ORDER_NOT_FOUND'));
  await assert.rejects(
    () => f.service.cashSettleTable({ ...r, expectedRemainingCents: 2999 }),
    hasCode('PAYMENT_QUOTE_CHANGED'),
  );
  const results = await Promise.all(Array.from({ length: 10 }, () => f.service.cashSettleTable(r)));
  assert.equal(new Set(results.map((x) => x.id)).size, 1);
  assert.ok(
    results.every((x) => x.provider === 'register-terminal' && x.isTest === false && x.status === 'SUCCESS'),
  );
  const ledger = await f.snapshot();
  assert.equal(ledger.payments.length, 1);
  assert.equal(toMinor(ledger.remaining), 0);
  await assert.rejects(
    () => f.service.cashSettleTable({ ...r, method: 'CASH' }),
    hasCode('IDEMPOTENCY_KEY_CONFLICT'),
  );
  await assert.rejects(() => f.service.cashSettleTable(f.register()), hasCode('ORDER_NOT_PAYABLE'));
});

test('pending or unreadable result retains principal; authenticated terminal decline permits a new key, never upgrades old receipt', async () => {
  const f = await fixture(),
    body = f.full();
  const p = await f.service.initiate(body);
  for (const s of ['UNKNOWN', 'PENDING'] as const) {
    f.gateway.result = s;
    if (s === 'UNKNOWN')
      await assert.rejects(
        () => f.service.confirm({ paymentId: p.payment.id }),
        hasCode('PAYMENT_PROVIDER_UNCERTAIN'),
      );
    else assert.equal((await f.service.confirm({ paymentId: p.payment.id })).status, 'PENDING');
    assert.equal((await f.service.status(p.payment.id)).status, 'PENDING');
    await assert.rejects(() => f.service.initiate(f.full()), hasCode('BALANCE_RESERVED'));
  }
  f.gateway.result = 'FAILED';
  assert.equal((await f.service.confirm({ paymentId: p.payment.id })).status, 'FAILED');
  f.gateway.result = 'SUCCESS';
  assert.equal((await f.service.confirm({ paymentId: p.payment.id })).status, 'FAILED');
  assert.equal((await f.service.initiate(body)).payment.status, 'FAILED');
  const next = await f.service.initiate(f.full());
  await f.service.confirm({ paymentId: next.payment.id });
  assert.equal((await f.snapshot()).payments.filter((p) => p.status === 'SUCCESS').length, 1);
});

test('ambiguous initialize cannot be transmitted twice or be silently replaced by a register receipt', async () => {
  const f = await fixture();
  f.gateway.creation = 'UNKNOWN';
  const body = f.full();
  const a = await f.service.initiate(body),
    b = await f.service.initiate(body);
  assert.equal(a.payment.id, b.payment.id);
  assert.equal(a.payment.status, 'INITIATED');
  assert.equal(f.gateway.creates.length, 1);
  await assert.rejects(() => f.service.cashSettleTable(f.register()), hasCode('BALANCE_RESERVED'));
  assert.equal((await f.service.confirm({ paymentId: a.payment.id })).status, 'INITIATED');
  assert.equal(f.gateway.lookups.length, 0);
  assert.equal(toMinor((await f.snapshot()).paidTotal), 0);
  const separate = await fixture();
  separate.gateway.creation = 'DECLINED';
  assert.equal((await separate.service.initiate(separate.full())).payment.status, 'FAILED');
  assert.equal((await separate.service.cashSettleTable(separate.register())).status, 'SUCCESS');
});

test('tip-only capture after close stays out of principal and does not reopen visit', async () => {
  const f = await fixture(),
    p = await f.service.initiate({
      orderId: f.o.id,
      type: 'TIP_ONLY',
      amount: 0,
      tipAmount: 3.21,
      idempotencyKey: newKey(),
    });
  assert.equal(f.gateway.creates[0].amountMinor, 321);
  await f.service.cashSettleTable(f.register());
  const before = await f.snapshot();
  const t = await f.service.confirm({ paymentId: p.payment.id });
  const after = await f.snapshot();
  assert.equal(t.amount, 0);
  assert.equal(t.tipAmount, 3.21);
  assert.equal(toMinor(after.paidTotal), 3000);
  assert.equal(after.version, before.version);
  assert.equal(after.session.status, 'CLOSED');
  assert.equal(await db.tip.count({ where: { paymentId: p.payment.id } }), 1);
});

test('provider transaction identity collision rolls back bill, items, tip and session transition', async () => {
  const a = await fixture(),
    b = await fixture();
  a.gateway.collision = b.gateway.collision = true;
  const x = await a.service.initiate(a.full());
  await a.service.confirm({ paymentId: x.payment.id });
  const y = await b.service.initiate({ ...b.full(), tipAmount: 1 });
  await assert.rejects(
    () => b.service.confirm({ paymentId: y.payment.id }),
    hasCode('PAYMENT_REFERENCE_MISMATCH'),
  );
  const m = await b.snapshot();
  assert.equal(m.payments[0].status, 'PENDING');
  assert.equal(toMinor(m.remaining), 3000);
  assert.equal(m.session.status, 'OPEN');
  assert.ok(m.items.every((l) => l.paidQuantity === 0));
  assert.equal(await db.tip.count({ where: { paymentId: y.payment.id } }), 0);
});

test('outstanding order request leaves visit open when existing bill reaches zero', async () => {
  const f = await fixture();
  await db.orderRequest.create({
    data: { restaurantId: f.r.id, tableSessionId: f.visit.id, status: 'PENDING_APPROVAL', items: [] },
  });
  await f.service.cashSettleTable(f.register());
  const o = await f.snapshot();
  assert.equal(o.status, 'PAID');
  assert.equal(o.session.status, 'OPEN');
});

test('legacy active records are held for review rather than treated as safe new reservations', async () => {
  const f = await fixture();
  await db.payment.create({
    data: {
      orderId: f.o.id,
      type: 'ITEM_SPLIT',
      status: 'PENDING',
      amount: 1,
      provider: 'legacy',
      idempotencyKey: newKey(),
    },
  });
  await assert.rejects(() => f.service.initiate(f.full()), hasCode('PAYMENT_RECONCILIATION_REQUIRED'));
  assert.equal(f.gateway.creates.length, 0);
});

test('inconsistent posted receipts make a nominally balanced bill unpayable', async () => {
  const f = await fixture();
  await db.payment.create({
    data: {
      orderId: f.o.id,
      type: 'AMOUNT_SPLIT',
      status: 'SUCCESS',
      amount: 1,
      processedAt: new Date(),
      provider: 'legacy-register',
      idempotencyKey: newKey(),
    },
  });
  await assert.rejects(() => f.service.quote(f.full()), hasCode('PAYMENT_RECONCILIATION_REQUIRED'));
  await assert.rejects(
    () => f.service.cashSettleTable(f.register()),
    hasCode('PAYMENT_RECONCILIATION_REQUIRED'),
  );
  assert.equal(f.gateway.creates.length, 0);
});

test('staff recheck is scoped before retrieval and cannot upgrade a terminal or mock payment', async () => {
  const f = await fixture();
  const mock = await f.service.initiate(f.full());
  await assert.rejects(
    () => f.service.recheckPendingForStaff(f.r.id, mock.payment.id),
    hasCode('PAYMENT_NOT_RECHECKABLE'),
  );
  await assert.rejects(
    () => f.service.recheckPendingForStaff('other', mock.payment.id),
    hasCode('PAYMENT_NOT_FOUND'),
  );
  assert.equal(f.gateway.lookups.length, 0);
  const g = await fixture();
  const checks: StoredCheckout[] = [];
  const adapter: PaymentProvider = {
    name: 'iyzico',
    isTest: true,
    createPaymentIntent: (c) => g.gateway.createPaymentIntent(c),
    confirmPayment: (c) => {
      checks.push(c);
      return g.gateway.confirmPayment(c);
    },
  };
  const service = new PaymentService(db, new Map([['iyzico', adapter]]), 'iyzico');
  const p = await service.initiate(g.full());
  const disabled = new PaymentService(db, new Map([['iyzico', adapter]]), 'mock-stripe');
  await assert.rejects(
    () => disabled.recheckPendingForStaff(g.r.id, p.payment.id),
    hasCode('PAYMENT_NOT_RECHECKABLE'),
  );
  await assert.rejects(
    () => service.recheckPendingForStaff(f.r.id, p.payment.id),
    hasCode('PAYMENT_NOT_FOUND'),
  );
  g.gateway.result = 'UNKNOWN';
  await assert.rejects(
    () => service.recheckPendingForStaff(g.r.id, p.payment.id),
    hasCode('PAYMENT_PROVIDER_UNCERTAIN'),
  );
  const bound = await db.payment.findUniqueOrThrow({ where: { id: p.payment.id } });
  assert.equal(bound.status, 'PENDING');
  assert.ok(bound.providerRef);
  assert.equal(
    (await service.confirmProviderCallback('iyzico', bound.providerRef!)).payment.status,
    'PENDING',
  );
  g.gateway.result = 'SUCCESS';
  const done = await service.recheckPendingForStaff(g.r.id, p.payment.id, { actorId: 'test-reviewer' });
  assert.deepEqual(done, { id: p.payment.id, status: 'SUCCESS' });
  await assert.rejects(
    () => service.recheckPendingForStaff(g.r.id, p.payment.id),
    hasCode('PAYMENT_NOT_RECHECKABLE'),
  );
  assert.equal(checks.length, 3);
});

// Crash fixtures represent persisted state at the boundary, not a timeout clock or a guessed TTL.
test('after restart, concurrent replays claim a durably READY checkout once; a CLAIMED checkout is never resent', async () => {
  const { checkoutMetadata } = await import('../src/services/payment-receipt-owner.js');
  const { paymentFingerprint, normalizeRequest } = await import('../src/services/payment-domain.js');
  async function stored(stage: 'READY' | 'CLAIMED') {
    const f = await fixture(),
      body = f.full();
    const existing = await db.payment.create({
      data: {
        orderId: f.o.id,
        type: 'FULL_BILL',
        status: 'INITIATED',
        amount: body.amount,
        provider: f.gateway.name,
        currency: 'TRY',
        isTest: true,
        requestHash: paymentFingerprint(f.o.id, normalizeRequest(body)),
        idempotencyKey: body.idempotencyKey,
        metadata: checkoutMetadata(stage, fixtureGuest),
      },
    });
    return { f, body, existing };
  }
  const { f, body, existing } = await stored('READY');
  const replays = await Promise.all(Array.from({ length: 12 }, () => f.service.initiate(body)));
  assert.ok(replays.every((x) => x.payment.id === existing.id));
  assert.equal(f.gateway.creates.length, 1);
  assert.equal((await f.service.initiate(body)).payment.status, 'PENDING');
  assert.equal(
    await db.auditLog.count({ where: { entityId: existing.id, action: 'payment.dispatch_claimed' } }),
    1,
  );
  const claimed = await stored('CLAIMED');
  for (let i = 0; i < 3; i++)
    assert.equal((await claimed.f.service.initiate(claimed.body)).payment.status, 'INITIATED');
  assert.equal(claimed.f.gateway.creates.length, 0);
  const drifted = await stored('READY');
  const physicalLine = drifted.f.o.items[0];
  await db.orderItem.update({ where: { id: physicalLine.id }, data: { paidQuantity: physicalLine.quantity + 1 } });
  await assert.rejects(drifted.f.service.initiate(drifted.body), hasCode('PAYMENT_RECONCILIATION_REQUIRED'));
  assert.equal(drifted.f.gateway.creates.length, 0);
  assert.equal((await db.payment.findUniqueOrThrow({ where: { id: drifted.existing.id } })).status, 'INITIATED');
  assert.equal(await db.auditLog.count({ where: { entityId: drifted.existing.id, action: 'payment.dispatch_claimed' } }), 0);

  const closed = await stored('READY');
  await db.tableSession.update({
    where: { id: closed.f.visit.id },
    data: { status: 'CLOSED', closedAt: new Date() },
  });
  assert.equal((await closed.f.service.initiate(closed.body)).payment.status, 'CANCELLED');
  assert.equal(closed.f.gateway.creates.length, 0);
  assert.equal(
    await db.auditLog.count({
      where: { entityId: closed.existing.id, action: 'payment.undispatched_cancelled' },
    }),
    1,
  );
});

test('a duplicate provider initialization token is never rebound or exposed to the second checkout', async () => {
  const a = await fixture(),
    b = await fixture();
  let sent = 0;
  const adapter: PaymentProvider = {
    name: 'synthetic-local',
    isTest: true,
    async createPaymentIntent() {
      sent++;
      return {
        status: 'PENDING',
        providerRef: 'same_local_token',
        redirectUrl: 'https://example.invalid/synthetic',
      };
    },
    async confirmPayment() {
      throw new Error('Not needed for token collision');
    },
  };
  const service = new PaymentService(db, new Map([[adapter.name, adapter]]), adapter.name);
  const x = await service.initiate(a.full());
  assert.equal(x.payment.status, 'PENDING');
  const body = b.full();
  const y = await service.initiate(body);
  assert.equal(y.payment.status, 'INITIATED');
  assert.ok(!('redirectUrl' in y.intent));
  assert.equal((await service.initiate(body)).payment.id, y.payment.id);
  assert.equal(sent, 2);
  assert.equal(
    await db.auditLog.count({ where: { entityId: y.payment.id, action: 'payment.dispatch_uncertain' } }),
    1,
  );
});

test('newly approved order lines and a partial capture serialize without losing or recharging the preceding principal', async () => {
  const { approveRequest, createRequest } = await import('../src/services/order-approval.service.js');
  const f = await fixture([2000, 3000]);
  const partial = await f.service.initiate({ ...f.full(), type: 'AMOUNT_SPLIT', amount: 17.25 });
  const sku = await db.menuItem.create({
    data: { name: 'Synthetic eklenti', restaurantId: f.r.id, price: '11.11' },
  });
  const { request } = await createRequest({
    restaurantId: f.r.id,
    sessionId: f.visit.id,
    lines: [{ menuItemId: sku.id, quantity: 2 }],
  });
  await Promise.all([
    f.service.confirm({ paymentId: partial.payment.id }),
    approveRequest({ id: request.id, restaurantId: f.r.id, tableSessionId: f.visit.id }, 'fixture'),
  ]);
  const bill = await f.snapshot();
  assert.equal(toMinor(bill.total), 7222);
  assert.equal(toMinor(bill.paidTotal), 1725);
  assert.equal(toMinor(bill.remaining), 5497);
  assert.equal(bill.status, 'PARTIALLY_PAID');
  assert.equal(bill.items.length, 3);
  const final = await f.service.cashSettleTable({ ...f.register(), expectedRemainingCents: 5497 });
  assert.equal(final.amount, 54.97);
});

test('real Express checkout: QR cookie -> current quote -> accepted mock charge -> scoped read-only receipt after close', async () => {
  // The public API below uses its own configured provider. This suite is offline-only.
  assert.equal(process.env.PAYMENT_PROVIDER || 'mock-stripe', 'mock-stripe');
  const { createApp } = await import('../src/app.js');
  const { once } = await import('node:events');
  const f = await fixture(),
    other = await fixture();
  const app = createApp(),
    server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const base = 'http://127.0.0.1:' + address.port,
      headers = { 'x-requested-with': 'restaurant-app', 'content-type': 'application/json' };
    const post = (path: string, cookie: string, body: unknown) =>
      fetch(base + path, { method: 'POST', headers: { ...headers, cookie }, body: JSON.stringify(body) });
    async function join(token: string) {
      const r = await fetch(base + '/api/tables/' + encodeURIComponent(token), { headers });
      assert.equal(r.status, 200);
      const c = r.headers.get('set-cookie');
      assert.ok(c);
      return c.split(';')[0];
    }
    const mine = await join(f.t.qrToken),
      peer = await join(f.t.qrToken),
      theirs = await join(other.t.qrToken);
    assert.notEqual(mine, peer);
    const quote = await post('/api/payments/quote', mine, { type: 'FULL_BILL', orderId: f.o.id });
    assert.equal(quote.status, 200);
    const quoted = await quote.json();
    assert.equal(quoted.amountMinor, 3000);
    assert.equal(quoted.checkoutMode, 'TEST');
    const body = { ...f.full(), tipAmount: 1, checkoutMode: 'TEST' };
    const wrongMode = await post('/api/payments/initiate', mine, { ...body, checkoutMode: 'LIVE' });
    assert.equal(wrongMode.status, 409);
    assert.equal((await wrongMode.json()).code, 'PAYMENT_MODE_CHANGED');
    const stale = await post('/api/payments/initiate', mine, { ...body, amount: 29.99 });
    assert.equal(stale.status, 409);
    assert.equal((await stale.json()).code, 'PAYMENT_QUOTE_CHANGED');
    assert.equal((await post('/api/payments/initiate', theirs, body)).status, 404);
    const start = await post('/api/payments/initiate', mine, body);
    assert.equal(start.status, 201);
    const begun = await start.json(),
      id: string = begun.payment.id;
    assert.equal(begun.payment.status, 'PENDING');
    assert.equal(begun.payment.provider, 'mock-stripe');
    assert.equal(begun.payment.isTest, true);
    const status = '/api/payments/' + encodeURIComponent(id) + '/status';
    assert.equal((await fetch(base + status, { headers })).status, 401);
    assert.equal((await fetch(base + status, { headers: { ...headers, cookie: theirs } })).status, 404);
    assert.equal((await fetch(base + status, { headers: { ...headers, cookie: peer } })).status, 404);
    assert.equal((await post('/api/payments/confirm', peer, { paymentId: id })).status, 404);
    const crossKey = await post('/api/payments/initiate', peer, body);
    assert.equal(crossKey.status, 409);
    assert.equal((await crossKey.json()).code, 'IDEMPOTENCY_KEY_CONFLICT');
    assert.equal(await db.payment.count({ where: { orderId: f.o.id } }), 1);

    const before = await fetch(base + status, { headers: { ...headers, cookie: mine } });
    assert.equal((await before.json()).status, 'PENDING');
    const confirmed = await post('/api/payments/confirm', mine, { paymentId: id });
    assert.equal(confirmed.status, 200);
    assert.equal((await confirmed.json()).status, 'SUCCESS');
    const receipt = await fetch(base + status, { headers: { ...headers, cookie: mine } }),
      data = await receipt.json();
    assert.equal(receipt.headers.get('cache-control'), 'no-store');
    assert.equal(data.status, 'SUCCESS');
    assert.equal(data.total, 31);
    for (const sensitive of [
      'providerRef',
      'idempotencyKey',
      'payerName',
      'requestHash',
      'metadata',
      'providerPaymentId',
    ])
      assert.ok(!(sensitive in data));
    assert.equal((await f.snapshot()).session.status, 'CLOSED');
  } finally {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  }
});

test('guest receipt capability survives every dispatch phase but anonymous, cash and legacy records never become guest receipts', async () => {
  const f = await fixture();
  const p = await f.service.initiate(f.full());
  const anonymous = await db.payment.create({
    data: {
      orderId: f.o.id,
      type: 'TIP_ONLY',
      status: 'FAILED',
      amount: 0,
      tipAmount: 1,
      provider: 'legacy',
      idempotencyKey: newKey(),
    },
  });
  await assert.rejects(
    () => f.service.confirm({ paymentId: p.payment.id }, { guestSessionId: 'different-device' }),
    hasCode('PAYMENT_NOT_FOUND'),
  );
  await assert.rejects(() => f.service.status(anonymous.id), hasCode('PAYMENT_NOT_FOUND'));
  assert.equal(f.gateway.lookups.length, 0);
  await f.service.confirm({ paymentId: p.payment.id });
  assert.equal((await f.service.status(p.payment.id)).status, 'SUCCESS');
  const g = await fixture();
  const cash = await g.service.cashSettleTable(g.register());
  await assert.rejects(() => g.service.status(cash.id), hasCode('PAYMENT_NOT_FOUND'));
  const audit = await db.auditLog.findFirstOrThrow({
    where: { entityId: p.payment.id, action: 'payment.success' },
  });
  assert.ok(
    !JSON.stringify(audit.payload).includes('tipMinor') &&
      !JSON.stringify(audit.payload).includes('amountMinor'),
  );
});

test('cleaning expiry is committed once across sweepers; failed/rolled-back and other-tenant releases publish nothing', async (t) => {
  const { releaseDueTables, releaseTableNow, releaseDueTableInTransaction } =
    await import('../src/services/table-release.service.js');
  const { realtimeGateway } = await import('../src/lib/realtime.js');
  const f = await fixture();
  await f.service.cashSettleTable(f.register());
  const now = new Date();
  const events: { tableId: string; status?: string }[] = [];
  t.mock.method(
    realtimeGateway,
    'emitToTable',
    (id: string, event: string, data: { tableId: string; status?: string }) => {
      if (id === f.t.id && event === 'table.updated') events.push(data);
    },
  );
  assert.equal(await releaseTableNow(f.t.id, now, f.r.id), false);
  await db.table.update({ where: { id: f.t.id }, data: { releaseAt: new Date(now.getTime() - 10000) } });
  assert.equal(await releaseTableNow(f.t.id, now, 'another-restaurant'), false);
  await assert.rejects(
    () =>
      db.$transaction(async (tx) => {
        assert.equal(await releaseDueTableInTransaction(tx, f.t.id, now, f.r.id), true);
        assert.equal(events.length, 0);
        throw new Error('synthetic-rollback');
      }),
    /synthetic-rollback/,
  );
  assert.equal((await db.table.findUniqueOrThrow({ where: { id: f.t.id } })).status, 'CLEANING');
  const [a, b, c] = await Promise.all([
    releaseDueTables(now, f.r.id),
    releaseDueTables(now, f.r.id),
    releaseTableNow(f.t.id, now, f.r.id),
  ]);
  assert.equal(a + b + Number(c), 1);
  assert.deepEqual(events, [{ tableId: f.t.id, status: 'AVAILABLE' }]);
  const table = await db.table.findUniqueOrThrow({ where: { id: f.t.id } });
  assert.equal(table.status, 'AVAILABLE');
  assert.equal(table.releaseAt, null);
});
test('cleaning expiry and financial close never turn another occupied visit into a free table', async () => {
  const { releaseTableNow } = await import('../src/services/table-release.service.js');
  const f = await fixture();
  const other = await db.tableSession.create({
    data: { restaurantId: f.r.id, tableId: f.t.id, status: 'OPEN' },
  });
  await f.service.cashSettleTable(f.register());
  assert.equal((await f.snapshot()).session.status, 'CLOSED');
  assert.equal((await db.tableSession.findUniqueOrThrow({ where: { id: other.id } })).status, 'OPEN');
  assert.equal((await db.table.findUniqueOrThrow({ where: { id: f.t.id } })).status, 'OCCUPIED');
  const now = new Date();
  await db.table.update({
    where: { id: f.t.id },
    data: { status: 'CLEANING', releaseAt: new Date(now.getTime() - 100) },
  });
  assert.equal(await releaseTableNow(f.t.id, now), false);
  assert.equal((await db.tableSession.findUniqueOrThrow({ where: { id: other.id } })).status, 'OPEN');
  await db.tableSession.update({ where: { id: other.id }, data: { status: 'CLOSED' } });
  const open = await db.order.create({
    data: { restaurantId: f.r.id, sessionId: other.id, total: 1, remaining: 1 },
  });
  assert.equal(await releaseTableNow(f.t.id, now), false);
  assert.equal((await db.order.findUniqueOrThrow({ where: { id: open.id } })).status, 'OPEN');
  await db.order.update({ where: { id: open.id }, data: { status: 'CANCELLED' } });
  await db.orderRequest.create({
    data: { restaurantId: f.r.id, tableSessionId: other.id, items: [], status: 'PENDING_APPROVAL' },
  });
  assert.equal(await releaseTableNow(f.t.id, now), false);
});
test('QR arrivals racing an expired cleaner create one new visit; stale clean deadline cannot undo an extension', async () => {
  const { releaseTableNow, releaseDueTables } = await import('../src/services/table-release.service.js');
  const { createApp } = await import('../src/app.js');
  const { once } = await import('node:events');
  const f = await fixture();
  await f.service.cashSettleTable(f.register());
  const now = new Date();
  await db.table.update({ where: { id: f.t.id }, data: { releaseAt: new Date(now.getTime() - 1) } });
  const locked = Promise.withResolvers<void>(),
    extend = Promise.withResolvers<void>();
  const extension = db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM tables WHERE id = ${f.t.id} FOR UPDATE`;
      locked.resolve();
      await extend.promise;
      await tx.table.update({
        where: { id: f.t.id },
        data: { releaseAt: new Date(now.getTime() + 60000) },
      });
    },
    { isolationLevel: 'ReadCommitted' },
  );
  await locked.promise;
  const stale = releaseTableNow(f.t.id, now, f.r.id);
  extend.resolve();
  await extension;
  assert.equal(await stale, false);
  const due = new Date(Date.now() - 1000);
  await db.table.update({ where: { id: f.t.id }, data: { releaseAt: due } });
  const server = createApp().listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');
    const path = 'http://127.0.0.1:' + addr.port + '/api/tables/' + f.t.qrToken;
    const get = () =>
      fetch(path, { headers: { 'x-requested-with': 'restaurant-app' } }).then(async (r) => {
        assert.equal(r.status, 200);
        return (await r.json()).session.id;
      });
    const [visits] = await Promise.all([
      Promise.all(Array.from({ length: 5 }, get)),
      releaseDueTables(new Date(), f.r.id),
      releaseTableNow(f.t.id, new Date(), f.r.id),
    ]);
    assert.equal(new Set(visits).size, 1);
    assert.notEqual(visits[0], f.visit.id);
    assert.equal(await db.tableSession.count({ where: { tableId: f.t.id, status: 'OPEN' } }), 1);
    assert.equal(await releaseTableNow(f.t.id, new Date(), f.r.id), false);
    assert.equal((await db.tableSession.findUniqueOrThrow({ where: { id: visits[0] } })).status, 'OPEN');
  } finally {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  }
});

test('cashier splits a real bill between cash and physical POS with separate tips and retry-safe receipts', async () => {
  const f = await fixture(); // 30.00 TRY
  const cash = { ...f.register(), amountCents: 997, tipCents: 3 };
  const copies = await Promise.all(Array.from({ length: 8 }, () => f.service.cashSettleTable(cash)));
  assert.equal(new Set(copies.map((p) => p.id)).size, 1);
  assert.deepEqual(
    [copies[0].type, copies[0].amount, copies[0].tipAmount, copies[0].total],
    ['AMOUNT_SPLIT', 9.97, 0.03, 10],
  );
  let o = await f.snapshot();
  assert.equal(toMinor(o.paidTotal), 997);
  assert.equal(toMinor(o.remaining), 2003);
  assert.equal(o.status, 'PARTIALLY_PAID');
  assert.equal(o.session.status, 'OPEN');
  assert.equal(o.payments.length, 1);
  assert.ok(o.items.every((l) => l.paidQuantity === 0)); // anonymous amount cannot mark a specific dish as paid
  for (const delta of [{ amountCents: 998 }, { tipCents: 4 }, { method: 'TERMINAL' as const }])
    await assert.rejects(
      () => f.service.cashSettleTable({ ...cash, ...delta }),
      hasCode('IDEMPOTENCY_KEY_CONFLICT'),
    );
  const pos = { ...f.register(), method: 'TERMINAL' as const, amountCents: 1203, tipCents: 86 };
  await assert.rejects(() => f.service.cashSettleTable(pos), hasCode('PAYMENT_QUOTE_CHANGED'));
  const terminal = await f.service.cashSettleTable({ ...pos, expectedRemainingCents: 2003 });
  assert.deepEqual(
    [terminal.provider, terminal.amount, terminal.tipAmount, terminal.total],
    ['register-terminal', 12.03, 0.86, 12.89],
  );

  // Last 8.00 in cash; omitted optional fields = existing full-bill API. Retry after closure is a read.
  const last = { ...f.register(), expectedRemainingCents: 800 };
  const final = await f.service.cashSettleTable(last);
  assert.equal((await f.service.cashSettleTable({ ...last, amountCents: 800, tipCents: 0 })).id, final.id);
  assert.equal((await f.service.cashSettleTable(cash)).id, copies[0].id);
  assert.equal(final.type, 'FULL_BILL');
  o = await f.snapshot();
  assert.equal(o.status, 'PAID');
  assert.equal(o.payments.length, 3);
  assert.equal(toMinor(o.remaining), 0);
  assert.equal(toMinor(o.paidTotal), 3000);
  assert.ok(o.payments.every((p) => p.isTest === false && p.processedAt && p.status === 'SUCCESS'));
  const tips = await db.tip.findMany({ where: { paymentId: { in: o.payments.map((p) => p.id) } } });
  assert.equal(tips.length, 2);
  assert.equal(
    tips.reduce((sum, tip) => sum + toMinor(tip.amount), 0),
    89,
  );
  assert.equal(f.gateway.creates.length, 0); // physical tender never charges a PSP
  assert.equal(await db.auditLog.count({ where: { restaurantId: f.r.id, action: 'payment.success' } }), 3);
});

test('cashier partial tenders never consume held online principal or count tips toward the open bill', async () => {
  const f = await fixture();
  const pending = await f.service.initiate({ ...f.full(), type: 'AMOUNT_SPLIT', amount: 12 });
  const cash = { ...f.register(), amountCents: 1801, tipCents: 20 };
  await assert.rejects(() => f.service.cashSettleTable(cash), hasCode('AMOUNT_EXCEEDS_AVAILABLE'));
  assert.equal((await f.snapshot()).payments.length, 1);
  const pos = { ...f.register(), method: 'TERMINAL' as const, amountCents: 1800, tipCents: 100 };
  const paid = await f.service.cashSettleTable(pos);
  assert.equal(paid.total, 19);
  assert.equal(toMinor((await f.snapshot()).remaining), 1200);
  await assert.rejects(
    () => f.service.cashSettleTable({ ...f.register(), expectedRemainingCents: 1200, amountCents: 100 }),
    hasCode('BALANCE_RESERVED'),
  );
  await f.service.confirm({ paymentId: pending.payment.id });
  const o = await f.snapshot();
  assert.equal(toMinor(o.paidTotal), 3000);
  assert.equal(toMinor(o.remaining), 0);
  assert.equal(o.payments.length, 2);
  assert.equal(f.gateway.creates.length, 1);
});

test('authenticated cashier HTTP tender replay shows principal and gratuity in the matching daily cash/POS buckets', async () => {
  const { createApp } = await import('../src/app.js');
  const { hashPassword } = await import('../src/auth/password.js');
  const { once } = await import('node:events');
  const f = await fixture([1000]); // 10.00 TL
  const accountPass = 'Fixture-' + newKey();
  const account = await db.staffAccount.create({
    data: {
      restaurantId: f.r.id,
      username: 'register-operator',
      displayName: 'Deneme kasiyer',
      role: 'CASHIER',
      passwordHash: await hashPassword(accountPass),
    },
  });
  const app = createApp().listen(0, '127.0.0.1');
  try {
    await once(app, 'listening');
    const address = app.address();
    assert.ok(address && typeof address !== 'string');
    const base = 'http://127.0.0.1:' + address.port;
    let cookie = '';
    const post = (path: string, body: unknown) =>
      fetch(base + path, {
        method: 'POST',
        headers: { cookie, 'content-type': 'application/json', 'x-requested-with': 'restaurant-app' },
        body: JSON.stringify(body),
      });
    const login = await post('/api/staff/login', {
      restaurantSlug: f.r.slug,
      username: account.username,
      password: accountPass,
    });
    assert.equal(login.status, 200);
    cookie = login.headers.get('set-cookie')!.split(';')[0];
    const path = '/api/admin/tables/' + f.t.id + '/cash-settle';
    const body = {
      orderId: f.o.id,
      expectedRemainingCents: 1000,
      amountCents: 355,
      tipCents: 20,
      method: 'CASH',
      idempotencyKey: newKey(),
    };
    const first = await post(path, body);
    assert.equal(first.status, 201);
    const receipt = await first.json();
    assert.deepEqual([receipt.amount, receipt.tipAmount, receipt.total], [3.55, 0.2, 3.75]);
    const replay = await post(path, body);
    assert.equal(replay.status, 201);
    assert.equal((await replay.json()).id, receipt.id);
    const second = await post(path, {
      ...body,
      method: 'TERMINAL',
      expectedRemainingCents: 645,
      amountCents: 645,
      tipCents: 55,
      idempotencyKey: newKey(),
    });
    assert.equal(second.status, 201);
    assert.equal((await second.json()).total, 7);
    const day = await fetch(base + '/api/admin/reports/closing', { headers: { cookie } });
    assert.equal(day.status, 200);
    const report = await day.json();
    assert.deepEqual(
      [
        report.recordedCount,
        report.recordedPrincipalCents,
        report.recordedTipCents,
        report.recordedGrossCents,
      ],
      [2, 1000, 75, 1075],
    );
    for (const [channel, principal, tip] of [
      ['cash', 355, 20],
      ['terminal', 645, 55],
    ] as const) {
      const bucket = report.buckets.find((b: { channel: string }) => b.channel === channel);
      assert.deepEqual(
        [bucket.count, bucket.principalCents, bucket.tipCents, bucket.grossCents],
        [1, principal, tip, principal + tip],
      );
    }
    assert.deepEqual(
      await db.auditLog.findMany({
        where: { entityId: receipt.id },
        select: { actorId: true, action: true },
      }),
      [{ actorId: account.id, action: 'payment.success' }],
    );
  } finally {
    await new Promise<void>((resolve, reject) => app.close((err) => (err ? reject(err) : resolve())));
  }
});

test('guest reviewed catalog and coupon must match actual checkout at submit and staff approval; retries keep the reviewed snapshot', async () => {
  const { createApp } = await import('../src/app.js');
  const { approveRequest } = await import('../src/services/order-approval.service.js');
  const { once } = await import('node:events');
  const f = await fixture();
  const product = await db.menuItem.create({
    data: { restaurantId: f.r.id, name: 'Sade kahve', price: '12.50' },
  });
  const promo = await db.promotion.create({
    data: {
      restaurantId: f.r.id,
      name: 'Kahve indirimi',
      code: 'KAHVE',
      discountType: 'FIXED',
      discountValue: '1.75',
    },
  });
  const server = createApp().listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const base = 'http://127.0.0.1:' + addr.port;
    const qr = await fetch(base + '/api/tables/' + encodeURIComponent(f.t.qrToken), {
      headers: { 'x-requested-with': 'restaurant-app' },
    });
    assert.equal(qr.status, 200);
    const cookie = qr.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie);
    const submit = (
      requestKey: string,
      unitPriceMinor: number,
      basketDiscountMinor: number,
      couponCode?: string,
    ) =>
      fetch(base + '/api/order-requests', {
        method: 'POST',
        headers: { 'x-requested-with': 'restaurant-app', 'content-type': 'application/json', cookie },
        body: JSON.stringify({
          tableId: f.t.qrToken,
          requestKey,
          couponCode,
          items: [{ menuItemId: product.id, quantity: 2, unitPriceMinor, basketDiscountMinor }],
        }),
      });
    const stale = async (response: Response) => {
      assert.equal(response.status, 409);
      assert.equal((await response.json()).code, 'ORDER_PRICE_CHANGED');
    };
    const key = newKey();
    await stale(await submit(key, 1200, 175, 'KAHVE')); // Before submitting, the menu price changed.
    await stale(await submit(key, 1250, 100, 'KAHVE')); // The coupon changed.
    await stale(await submit(key, 1250, 175)); // A displayed discount cannot be carried without its coupon.
    await db.promotion.update({ where: { id: promo.id }, data: { isActive: false } });
    await stale(await submit(key, 1250, 175, 'KAHVE')); // Expired/disabled offer must not become full-price silently.
    assert.equal(await db.orderRequest.count({ where: { restaurantId: f.r.id } }), 0);
    assert.equal((await db.promotion.findUniqueOrThrow({ where: { id: promo.id } })).usedCount, 0);
    await db.promotion.update({ where: { id: promo.id }, data: { isActive: true } });
    const accepted = await submit(key, 1250, 175, 'KAHVE');
    assert.equal(accepted.status, 201);
    const saved = await accepted.json();
    assert.equal(saved.items[0].unitPriceMinor, 1250);
    assert.equal(saved.items[0].basketDiscountMinor, 175);
    assert.equal(saved.status, 'PENDING_APPROVAL');
    await db.menuItem.update({ where: { id: product.id }, data: { price: '13.00' } });
    const replay = await submit(key, 1250, 175, 'KAHVE');
    assert.equal(replay.status, 200);
    assert.equal((await replay.json()).id, saved.id);
    const changedReplay = await submit(key, 1300, 175, 'KAHVE');
    assert.equal(changedReplay.status, 409);
    assert.equal((await changedReplay.json()).code, 'ORDER_REQUEST_KEY_CONFLICT');
    await assert.rejects(approveRequest(saved, 'test-cashier'), hasCode('ORDER_PRICE_CHANGED'));
    assert.equal(
      (await db.orderRequest.findUniqueOrThrow({ where: { id: saved.id } })).status,
      'PENDING_APPROVAL',
    );
    assert.equal((await db.promotion.findUniqueOrThrow({ where: { id: promo.id } })).usedCount, 0);
    const renewed = await submit(newKey(), 1300, 175, 'KAHVE');
    assert.equal(renewed.status, 201);
    const fresh = await renewed.json();
    const bill = await approveRequest(fresh, 'test-cashier');
    assert.equal(toMinor(bill.total), toMinor(f.o.total) + 2 * 1300 - 175);
    assert.equal(toMinor(bill.discount), 175);
    assert.equal((await db.promotion.findUniqueOrThrow({ where: { id: promo.id } })).usedCount, 1);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
});

test('real bill with two deleted same-price SKUs keeps physical receipt allocations, cancelled history and independent kitchen cancellation', async () => {
  const { createApp } = await import('../src/app.js');
  const { once } = await import('node:events');
  const f = await fixture([1035, 1035]);
  const [tea, cake] = await Promise.all(
    ['Çay', 'Sütlaç'].map((name) =>
      db.menuItem.create({ data: { restaurantId: f.r.id, name, price: '10.35' } }),
    ),
  );
  for (const [i, sku] of [tea, cake].entries()) {
    await db.orderItem.update({
      where: { id: f.o.items[i].id },
      data: {
        menuItemId: sku.id,
        nameSnapshot: sku.name,
        notes: null,
        kitchenStatus: i === 0 ? 'CANCELLED' : 'NEW',
      },
    });
  }
  const voided = await db.orderItem.create({
    data: {
      orderId: f.o.id,
      menuItemId: tea.id,
      nameSnapshot: tea.name,
      unitPriceSnapshot: '10.35',
      lineTotal: '10.35',
      quantity: 1,
      status: 'CANCELLED',
    },
  });
  const server = createApp().listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const a = server.address();
    assert.ok(a && typeof a === 'object');
    const uri = 'http://127.0.0.1:' + a.port + '/api/tables/' + encodeURIComponent(f.t.qrToken);
    let cookie = '';
    const context = async () => {
      const r = await fetch(uri, {
        headers: { 'x-requested-with': 'restaurant-app', ...(cookie ? { cookie } : {}) },
      });
      assert.equal(r.status, 200);
      cookie = r.headers.get('set-cookie')?.split(';')[0] ?? cookie;
      return (await r.json()).activeOrder;
    };
    const before = await context();
    type Line = {
      id: string;
      groupKey: string;
      nameSnapshot: string;
      quantity: number;
      status: string;
      kitchenStatus: string;
    };
    const find = (lines: Line[], name: string, status: string) => {
      const line = lines.find((x) => x.nameSnapshot === name && x.status === status);
      assert.ok(line);
      return line;
    };
    assert.equal(before.items.length, 3);
    assert.equal(find(before.items, 'Çay', 'OPEN').quantity, 1);
    assert.equal(find(before.items, 'Çay', 'CANCELLED').groupKey, 'cancelled:' + voided.id);
    const oldKey = find(before.items, 'Çay', 'OPEN').groupKey;
    await db.menuItem.deleteMany({ where: { restaurantId: f.r.id, id: { in: [tea.id, cake.id] } } });
    const after = await context();
    const teaLine = find(after.items, 'Çay', 'OPEN'),
      cakeLine = find(after.items, 'Sütlaç', 'OPEN'),
      history = find(after.items, 'Çay', 'CANCELLED');
    assert.equal(teaLine.kitchenStatus, 'CANCELLED');
    assert.notEqual(teaLine.groupKey, cakeLine.groupKey);
    const choice = (id: string) => ({
      orderId: f.o.id,
      type: 'ITEM_SPLIT' as const,
      metadata: { selectedItems: [{ id, quantity: 1 }] },
    });
    await assert.rejects(f.service.quote(choice(oldKey)), hasCode('ITEMS_UNAVAILABLE'));
    await assert.rejects(f.service.quote(choice(history.groupKey)), hasCode('ITEMS_UNAVAILABLE'));
    for (const [i, line] of [teaLine, cakeLine].entries()) {
      const q = await f.service.quote(choice(line.groupKey));
      assert.equal(q.amountMinor, 1035);
      const charge = await f.service.initiate({
        ...choice(line.groupKey),
        amount: q.amount,
        idempotencyKey: newKey(),
      });
      await f.service.confirm({ paymentId: charge.payment.id });
      const allocations = await db.paymentAllocation.findMany({ where: { paymentId: charge.payment.id } });
      assert.equal(allocations.length, 1);
      assert.deepEqual(
        [allocations[0].orderItemId, allocations[0].quantity, toMinor(allocations[0].amount)],
        [f.o.items[i].id, 1, 1035],
      );
      const bill = await f.snapshot();
      assert.equal(toMinor(bill.remaining), i === 0 ? 1035 : 0);
      assert.equal(bill.items.find((x) => x.id === voided.id)?.status, 'CANCELLED');
      assert.equal(bill.items.find((x) => x.id === voided.id)?.paidQuantity, 0);
    }
  } finally {
    await new Promise<void>((ok, bad) => server.close((e) => (e ? bad(e) : ok())));
  }
});

test('cashier integrity report is tenant-scoped and read-only; inconsistent historical records do not become a new charge', async () => {
  const { createApp } = await import('../src/app.js');
  const { hashPassword } = await import('../src/auth/password.js');
  const { once } = await import('node:events');
  const f = await fixture([1000, 1000]),
    other = await fixture();
  const pass = 'Fixture-' + newKey(),
    passwordHash = await hashPassword(pass);
  const staff = (role: 'CASHIER' | 'WAITER') =>
    db.staffAccount.create({
      data: {
        restaurantId: f.r.id,
        username: 'integrity-' + role.toLowerCase(),
        displayName: 'Yerel personel',
        role,
        passwordHash,
      },
    });
  const [cash, waiter] = await Promise.all([staff('CASHIER'), staff('WAITER')]);
  await f.service.cashSettleTable({ ...f.register(), amountCents: 375, tipCents: 55 });
  const q = await f.service.quote(f.item(1, 0));
  const held = await f.service.initiate({ ...f.item(1, q.amount), payerName: 'Private synthetic label' });
  const server = createApp().listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const base = 'http://127.0.0.1:' + address.port;
    const login = async (username: string) => {
      const response = await fetch(base + '/api/staff/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-requested-with': 'restaurant-app' },
        body: JSON.stringify({ restaurantSlug: f.r.slug, username, password: pass }),
      });
      assert.equal(response.status, 200);
      const cookie = response.headers.get('set-cookie')?.split(';')[0];
      assert.ok(cookie);
      return cookie;
    };
    const [cashCookie, waitCookie] = await Promise.all([login(cash.username), login(waiter.username)]);
    const report = (cookie: string, tableId = f.t.id, orderId = f.o.id, suffix = '') =>
      fetch(base + '/api/admin/tables/' + tableId + '/bills/' + orderId + '/integrity' + suffix, {
        headers: { cookie, 'x-requested-with': 'restaurant-app' },
      });
    assert.equal((await report('')).status, 401);
    assert.equal((await report(waitCookie)).status, 403);
    assert.equal((await report(cashCookie, other.t.id, other.o.id)).status, 404);
    assert.equal((await report(cashCookie, f.t.id, other.o.id)).status, 404);
    assert.equal((await report(cashCookie, f.t.id, f.o.id, '?all=true')).status, 400);
    const first = await report(cashCookie);
    assert.equal(first.status, 200);
    assert.equal(first.headers.get('cache-control'), 'no-store');
    const body = await first.json();
    assert.deepEqual(Object.keys(body).sort(), ['balance', 'checkedAt', 'issues', 'state']);
    assert.equal(body.state, 'ALIGNED');
    assert.deepEqual(body.issues, []);
    assert.deepEqual(body.balance, {
      totalCents: 2000,
      paidCents: 375,
      remainingCents: 1625,
      postedPrincipalCents: 375,
      reservedPrincipalCents: q.amountMinor,
    });
    const paymentCount = await db.payment.count({ where: { orderId: f.o.id } });
    const auditCount = await db.auditLog.count({ where: { restaurantId: f.r.id } });
    const before = await f.snapshot();
    // Local legacy import fixture: missing marker and a mismatched currency. No external provider involved.
    await db.payment.update({ where: { id: held.payment.id }, data: { currency: 'EUR', requestHash: null } });
    const diagnostic = await (await report(cashCookie)).json();
    assert.equal(diagnostic.state, 'REVIEW_REQUIRED');
    assert.ok(diagnostic.issues.includes('LEGACY_HOLD'));
    assert.ok(diagnostic.issues.includes('RESERVED_TOTAL'));
    assert.equal(diagnostic.balance.reservedPrincipalCents, null);
    const published = JSON.stringify(diagnostic);
    for (const raw of [
      cash.id,
      held.payment.id,
      'Private synthetic label',
      'providerRef',
      'requestHash',
      'metadata',
      'idempotencyKey',
    ])
      assert.ok(!published.includes(raw));
    await assert.rejects(
      f.service.quote({ orderId: f.o.id, type: 'AMOUNT_SPLIT', amount: 1 }),
      hasCode('PAYMENT_RECONCILIATION_REQUIRED'),
    );
    await assert.rejects(
      f.service.cashSettleTable({ ...f.register(), expectedRemainingCents: 1625, amountCents: 100 }),
      hasCode('PAYMENT_RECONCILIATION_REQUIRED'),
    );
    assert.equal((await f.snapshot()).version, before.version);
    assert.equal(await db.payment.count({ where: { orderId: f.o.id } }), paymentCount);
    assert.equal(await db.auditLog.count({ where: { restaurantId: f.r.id } }), auditCount);
    assert.equal(f.gateway.creates.length, 1);
  } finally {
    await new Promise<void>((ok, bad) => server.close((e) => (e ? bad(e) : ok())));
  }
});

test('wide historic bills have an explicitly incomplete staff result; signed or unposted evidence never looks aligned', async () => {
  const { readBillIntegrity, integrityReportLimits } = await import('../src/services/ledger-reading.js');
  const f = await fixture([1000]);
  const check = () => readBillIntegrity(db, f.r.id, f.t.id, f.o.id);
  // Equal and opposite legacy receipts add to the displayed zero; the negative row is still not valid principal evidence.
  await db.payment.createMany({
    data: [-2, 2].map((amount) => ({
      orderId: f.o.id,
      type: 'AMOUNT_SPLIT' as const,
      status: 'SUCCESS' as const,
      amount,
      provider: 'fixture',
      processedAt: new Date(),
      idempotencyKey: newKey(),
    })),
  });
  const suspect = await check();
  assert.equal(suspect?.state, 'REVIEW_REQUIRED');
  assert.ok(suspect?.issues.includes('RECEIPT_EVIDENCE'));
  assert.equal(suspect?.balance?.postedPrincipalCents, null);
  await assert.rejects(f.service.initiate(f.full()), hasCode('PAYMENT_RECONCILIATION_REQUIRED'));
  assert.equal(f.gateway.creates.length, 0);
  const w = await fixture([500]);
  const bigCheck = () => readBillIntegrity(db, w.r.id, w.t.id, w.o.id);
  const emptyTenders = Array.from({ length: integrityReportLimits.receipts + 1 }, () => ({
    orderId: w.o.id,
    type: 'TIP_ONLY' as const,
    status: 'SUCCESS' as const,
    amount: 0,
    tipAmount: 1,
    provider: 'demo',
    processedAt: new Date(),
    idempotencyKey: newKey(),
  }));
  await db.payment.createMany({ data: emptyTenders });
  const capped = await bigCheck();
  assert.equal(capped?.state, 'LIMIT_REACHED');
  assert.deepEqual(capped?.issues, ['CHECK_LIMIT']);
  assert.equal(capped?.balance, null);
  const big = await fixture([500]);
  await db.orderItem.createMany({
    data: Array.from({ length: integrityReportLimits.lines }, () => ({
      orderId: big.o.id,
      nameSnapshot: 'Geçmiş ikram',
      quantity: 1,
      unitPriceSnapshot: 0,
      lineTotal: 0,
      status: 'CANCELLED' as const,
    })),
  });
  const linesCapped = await readBillIntegrity(db, big.r.id, big.t.id, big.o.id);
  assert.equal(linesCapped?.state, 'LIMIT_REACHED');
  assert.equal(linesCapped?.balance, null);
});
