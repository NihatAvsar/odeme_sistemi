import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import type { Prisma } from '@prisma/client';

const database = new URL(process.env.DATABASE_URL ?? 'mysql://127.0.0.1/not-configured');
if (process.env.RUN_PAYMENT_REVIEW_DB_TESTS !== '1' || process.env.NODE_ENV === 'production'
    || !['127.0.0.1', 'localhost', '[::1]'].includes(database.hostname) || !/^\/odeme_(team_)?test(?:_[a-zA-Z0-9]+)*$/.test(database.pathname)) {
  throw new Error('Use RUN_PAYMENT_REVIEW_DB_TESTS=1 and a dedicated disposable loopback odeme_test database.');
}

test('restaurant-scoped review HTTP flow: bounded totals, tenant/role isolation, withheld PII, verified retry and duplicate completion', async t => {
  const suffix = randomUUID().slice(0, 8);
  const token = 'sandbox_fixture_' + suffix, fakeKey = 'sandbox-fixture-never-used-on-network';
  Object.assign(process.env, { IYZICO_API_KEY: 'sandbox-test-only', IYZICO_SECRET_KEY: fakeKey,
    IYZICO_BASE_URL: 'https://sandbox-api.iyzipay.com', IYZICO_CALLBACK_URL: 'https://merchant.example/api/webhooks/iyzico/callback',
    PAYMENT_PROVIDER: 'iyzico', LOG_LEVEL: 'error' });
  const fetchLocal = globalThis.fetch;
  let outcome: 'mismatch' | 'review' | 'success' = 'mismatch', providerLookups = 0;
  let knownPayment = '', knownOrder = '';
  // Install the fake transport before importing the actual app/provider singleton. No PSP, SDK or external endpoint gets called.
  globalThis.fetch = async (input, options) => {
    const url = new URL(String(input));
    if (url.hostname === '127.0.0.1') return fetchLocal(input, options);
    assert.equal(url.href, 'https://sandbox-api.iyzipay.com/payment/iyzipos/checkoutform/auth/ecom/detail');
    const sent = JSON.parse(String(options?.body));
    assert.equal(sent.token, token); assert.equal(sent.conversationId, knownPayment); providerLookups++;
    const amount = outcome === 'mismatch' ? '13.51' : '13.5', pspId = 'res_' + suffix;
    const signature = createHmac('sha256', fakeKey).update(['SUCCESS', pspId, 'TRY', knownPayment, knownPayment, amount, amount, token].join(':')).digest('hex');
    return Response.json({ status: 'success', paymentStatus: 'SUCCESS', phase: 'AUTH', paymentId: pspId, currency: 'TRY', token, signature,
      basketId: knownPayment, conversationId: knownPayment, paidPrice: amount, price: amount, installment: 1, fraudStatus: outcome === 'review' ? 0 : 1,
      itemTransactions: [{ itemId: knownOrder, paymentTransactionId: 'line_' + suffix, price: amount, paidPrice: amount, transactionStatus: 2 }] });
  };
  t.after(() => { globalThis.fetch = fetchLocal; });
  const { createApp } = await import('../src/app.js'), { prisma } = await import('../src/lib/prisma.js');
  const { hashPassword } = await import('../src/auth/password.js');
  const ids: string[] = [];
  t.after(async () => { await prisma.auditLog.deleteMany({ where: { restaurantId: { in: ids } } }); await prisma.restaurant.deleteMany({ where: { id: { in: ids } } }); await prisma.$disconnect(); });
  const password = 'Test-password-' + suffix;
  const hash = await hashPassword(password);
  async function shop(name: string) {
    const r = await prisma.restaurant.create({ data: { name, slug: 'review-' + name + '-' + suffix } });
    ids.push(r.id);
    const table = await prisma.table.create({ data: { restaurantId: r.id, code: 'R-' + name, qrToken: randomUUID() } });
    const visit = await prisma.tableSession.create({ data: { restaurantId: r.id, tableId: table.id } });
    for (const role of ['OWNER', 'CASHIER', 'WAITER'] as const) await prisma.staffAccount.create({ data: { restaurantId: r.id, role, displayName: role, username: role.toLowerCase(), passwordHash: hash } });
    return { ...r, sessionId: visit.id };
  }
  const a = await shop('a'), b = await shop('b');
  async function bill(r: typeof a, value: string) {
    return prisma.order.create({ data: { restaurantId: r.id, sessionId: r.sessionId, status: 'OPEN', subtotal: value, total: value, remaining: value } });
  }
  const o = await bill(a, '13.00'), misc = await bill(a, '99.00'), foreign = await bill(b, '18.00');
  const at = new Date(Date.now() - 300_000);
  async function attempt(orderId: string, data: Partial<Prisma.PaymentUncheckedCreateInput> = {}) {
    return prisma.payment.create({ data: { orderId, provider: 'iyzico', isTest: true, status: 'PENDING', type: 'AMOUNT_SPLIT', amount: '1.00',
      tipAmount: '0.00', currency: 'TRY', requestHash: 'a'.repeat(64), idempotencyKey: 'private_key_' + randomUUID(), payerName: 'PRIVATE_PERSON_' + suffix,
      metadata: { privateNote: 'PRIVATE_NOTE_' + suffix }, createdAt: at, ...data } });
  }
  const target = await attempt(o.id, { providerRef: token, amount: '13.00', tipAmount: '0.50', type: 'FULL_BILL' });
  knownPayment = target.id; knownOrder = target.orderId;
  const orphan = await attempt(misc.id, { status: 'INITIATED', amount: '11.00' });
  const mock = await attempt(misc.id, { provider: 'mock-iyzico', providerRef: 'mock_' + suffix, amount: '2.50' });
  const legacy = await attempt(misc.id, { requestHash: null, isTest: null, currency: 'EUR', amount: '7.00' });
  const missingProof = await attempt(misc.id, { requestHash: null, providerRef: 'missingproof_' + suffix, amount: '1.25' });
  const missingToken = await attempt(misc.id, { providerRef: null, amount: '3.00' });
  const outside = await attempt(misc.id, { status: 'INITIATED', createdAt: new Date(+at - 40 * 86_400_000) });
  const foreignP = await attempt(foreign.id, { providerRef: 'foreign_' + suffix, amount: '18.00' });
  await attempt(misc.id, { status: 'FAILED', amount: '8.00' });
  const app = createApp(), server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const root = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const base = '/api/admin/payment-review';
  async function call(path: string, cookie = '', method = 'GET', data: unknown = {}, marker = true) {
    const res = await fetchLocal(root + path, { method, headers: { Cookie: cookie, 'Content-Type': 'application/json',
      ...(marker ? { 'X-Requested-With': 'restaurant-app' } : {}) }, ...(method === 'POST' ? { body: JSON.stringify(data) } : {}) });
    return { status: res.status, headers: res.headers, body: await res.json() };
  }
  async function login(slug: string, username: string) {
    const r = await call('/api/staff/login', '', 'POST', { restaurantSlug: slug, username, password });
    assert.equal(r.status, 200);
    const cookie = r.headers.get('set-cookie')?.split(';')[0]; assert.ok(cookie); return cookie;
  }
  const owner = await login(a.slug, 'owner'), cashier = await login(a.slug, 'cashier'), waiter = await login(a.slug, 'waiter'), other = await login(b.slug, 'owner');
  assert.equal((await call(base)).status, 401); assert.equal((await call(base, waiter)).status, 403);
  const view = await call(base + '?limit=2', cashier); assert.equal(view.status, 200);
  assert.match(view.headers.get('cache-control') ?? '', /no-store/);
  assert.equal(view.body.count, 6); assert.equal(view.body.entries.length, 2); assert.ok(view.body.nextCursor);
  assert.equal(view.body.olderOpenAt, outside.createdAt.toISOString());
  assert.deepEqual(view.body.totals.map((g: { currency:string; environment:string; total:string }) => [g.currency, g.environment, g.total]),
    [['EUR', 'UNKNOWN', '7.00'], ['TRY', 'TEST', '31.25']]);
  const next = await call(base + '?' + new URLSearchParams({ from: view.body.from, to: view.body.to, cursor: view.body.nextCursor, limit: '2' }), cashier);
  assert.equal(next.status, 200); assert.ok(next.body.nextCursor); assert.equal(next.body.asOf, view.body.asOf);
  const end = await call(base + '?' + new URLSearchParams({ from: view.body.from, to: view.body.to, cursor: next.body.nextCursor, limit: '2' }), cashier);
  assert.equal(end.status, 200); assert.equal(end.body.nextCursor, null); assert.equal(end.body.asOf, view.body.asOf);
  const all = [...view.body.entries, ...next.body.entries, ...end.body.entries];
  assert.deepEqual(new Set(all.map(x => x.id)), new Set([target.id, orphan.id, mock.id, legacy.id, missingProof.id, missingToken.id]));
  for (const [p, why] of [[target, 'SANDBOX_RECHECK_AVAILABLE'], [orphan, 'INITIALIZATION_UNKNOWN'], [mock, 'LOCAL_DEMO'], [legacy, 'MANUAL_RECONCILIATION'], [missingProof, 'MANUAL_RECONCILIATION'], [missingToken, 'NO_RETRIEVABLE_REFERENCE']] as const) {
    assert.equal(all.find(x => x.id === p.id)?.reason, why);
  }
  const text = JSON.stringify({ ...view.body, entries: all });
  for (const value of [token, 'providerRef', 'requestHash', 'idempotencyKey', 'PRIVATE_PERSON_', 'PRIVATE_NOTE_', foreignP.id, 'private_key_']) assert.ok(!text.includes(value));
  assert.equal((await call(base + '?restaurantId=' + b.id, owner)).status, 400);
  assert.equal((await call(base + '?from=2024-01-01&to=2024-12-31', owner)).status, 400);
  assert.equal((await call(base + '?cursor=not_a_cursor', owner)).status, 400);
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul', year:'numeric', month:'2-digit', day:'2-digit' }).format(outside.createdAt);
  const historical = await call(base + '?from=' + date + '&to=' + date, owner);
  assert.deepEqual(historical.body.entries.map((x: {id:string}) => x.id), [outside.id]);
  assert.deepEqual((await call(base, other)).body.entries.map((x: {id:string}) => x.id), [foreignP.id]);
  const post = (id: string, who: string, payload: unknown = {}, marker = true) => call(base + '/' + id + '/recheck', who, 'POST', payload, marker);
  assert.equal((await post(target.id, owner, {}, false)).status, 403);
  assert.equal((await post(target.id, waiter)).status, 403);
  assert.equal((await post(target.id, other)).status, 404);
  assert.equal((await post(mock.id, owner)).status, 409); assert.equal((await post(orphan.id, owner)).status, 409);
  assert.equal((await post(legacy.id, owner)).status, 409);
  assert.equal((await post(missingProof.id, owner)).status, 409); assert.equal((await post(missingToken.id, cashier)).status, 409);
  assert.equal((await post(target.id, owner, { providerRef: token, status: 'SUCCESS' })).status, 400);
  assert.equal(providerLookups, 0);
  assert.equal((await post(target.id, cashier)).status, 503);
  assert.equal((await prisma.payment.findUniqueOrThrow({ where: { id: target.id } })).status, 'PENDING');
  outcome = 'review';
  assert.deepEqual((await post(target.id, owner)).body, { id: target.id, status: 'PENDING' });
  outcome = 'success';
  assert.deepEqual((await post(target.id, cashier)).body, { id: target.id, status: 'SUCCESS' });
  assert.equal((await post(target.id, owner)).status, 409); assert.equal(providerLookups, 3);
  const saved = await prisma.payment.findUniqueOrThrow({ where: { id: target.id } });
  assert.equal(saved.providerPaymentId, 'res_' + suffix); assert.equal(saved.providerTransactionId, 'line_' + suffix);
  const savedBill = await prisma.order.findUniqueOrThrow({ where: { id: o.id } });
  assert.equal(savedBill.paidTotal.toFixed(2), '13.00'); assert.equal(savedBill.remaining.toFixed(2), '0.00');
  assert.equal((await call(base, cashier)).body.count, 5);
  const audit = await prisma.auditLog.findMany({ where: { restaurantId: a.id, entityId: target.id }, select: { action: true, payload: true } });
  assert.ok(audit.some(a => a.action === 'payment.success'));
  for (const value of [token, 'private_key_', 'PRIVATE_PERSON_', 'PRIVATE_NOTE_']) assert.ok(!JSON.stringify(audit).includes(value));
  assert.equal((await prisma.payment.findUniqueOrThrow({ where: { id: foreignP.id } })).status, 'PENDING');
});
