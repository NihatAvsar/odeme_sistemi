'use strict';
// Opt-in Chromium test with synthetic same-visit API responses, never external payment services.
// RUN_CHECKOUT_UI_TESTS=1 [CHROMIUM_PATH=/path/to/chromium] node --test tests/customer-checkout.browser.cjs
// Uses the project's Playwright and starts Vite on an ephemeral local port unless CHECKOUT_FRONTEND_URL is given.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const enabled = process.env.RUN_CHECKOUT_UI_TESTS === '1' || Boolean(process.env.CHECKOUT_FRONTEND_URL);
test(
  'restaurant guest UX: split modes, keyboard, retries, quote changes, explicit receipt states',
  { skip: !enabled, timeout: 110000 },
  async (t) => {
    let origin = process.env.CHECKOUT_FRONTEND_URL;
    if (!origin) {
      const { createServer } = await import('vite');
      const app = await createServer({
        logLevel: 'error',
        server: { host: '127.0.0.1', port: 0, hmr: false },
      });
      await app.listen();
      t.after(() => app.close());
      origin = 'http://127.0.0.1:' + app.httpServer.address().port;
    }
    const base = new URL(origin);
    assert.ok(base.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(base.hostname));
    const { chromium } = require('playwright');
    const browser = await chromium.launch({
      headless: true,
      ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
    });
    t.after(() => browser.close());
    const token = 'fixture-qr-only';
    const table = { id: 'table-a', code: '7', restaurantId: 'r' };
    const bill = {
      id: 'bill-a',
      subtotal: 60,
      discount: 0,
      serviceFee: 0,
      total: 60,
      paidTotal: 9.25,
      remaining: 50.75,
      items: [
        {
          id: 'tea|12|',
          groupKey: 'tea|12|',
          nameSnapshot: 'Çay',
          unitPriceSnapshot: 12,
          quantity: 5,
          paidQuantity: 1,
          status: 'PARTIALLY_PAID',
          kitchenStatus: 'SERVED',
        },
      ],
    };
    async function setup(width = 390) {
      const ctx = await browser.newContext({ viewport: { width, height: 820 } });
      const page = await ctx.newPage();
      const state = {
        q: 50.75,
        mode: 'TEST',
        status: 'FAILED',
        provider: 'mock-iyzico',
        init: [],
        quotes: [],
        checks: 0,
        chargeCalls: 0,
        drop: false,
        conflict: false,
        receiptMismatch: false,
      };
      const sockets = new Set();
      state.closed = false;
      state.orders = [];
      state.orderDrop = false;
      state.submissions = [];
      await page.routeWebSocket('**/socket.io/**', (ws) => {
        ws.send(
          '0' +
            JSON.stringify({
              sid: 'ui-engine',
              upgrades: [],
              pingInterval: 30000,
              pingTimeout: 10000,
              maxPayload: 100000,
            }),
        );
        ws.onMessage((message) => {
          if (typeof message === 'string' && message.startsWith('40')) {
            sockets.add(ws);
            ws.send('40' + JSON.stringify({ sid: 'ui-session' }));
          }
        });
        ws.onClose(() => sockets.delete(ws));
      });
      state.emit = async (name, body = {}) => {
        for (let i = 0; i < 100 && !sockets.size; i++) await new Promise((r) => setTimeout(r, 25));
        assert.ok(sockets.size, 'expected socket subscriber');
        for (const ws of sockets) ws.send('42' + JSON.stringify([name, body]));
      };
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      await page.route('**/*', async (route) => {
        const url = new URL(route.request().url()),
          path = url.pathname,
          m = route.request().method();
        if (!path.startsWith('/api/')) {
          if (url.origin === base.origin && !path.startsWith('/socket.io')) return route.continue();
          return route.abort(); // No payment provider, external service or socket is ever reached.
        }
        const headers = {
          'Access-Control-Allow-Origin': base.origin,
          'Access-Control-Allow-Credentials': 'true',
          'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, X-Requested-With, X-Staff-View, X-Order-Request-Key',
          Vary: 'Origin',
        };
        const respond = (data, status = 200) =>
          route.fulfill({ status, headers, contentType: 'application/json', body: JSON.stringify(data) });
        if (m === 'OPTIONS') return respond({}, 200);
        if (path.startsWith('/api/tables/'))
          return state.closed
            ? respond({ message: 'Bu masa şu anda açık değil.' }, 423)
            : respond({
                table,
                session: { id: 'visit-test', status: 'OPEN', orderRequests: state.orders },
                activeOrder: bill,
              });
        if (path.startsWith('/api/menu/'))
          return respond({
            table,
            categories: [
              {
                id: 'drinks',
                name: 'İçecekler',
                items: [
                  {
                    id: 'tea',
                    name: 'Çay',
                    price: 12,
                    currency: 'TRY',
                    isActive: true,
                    isOutOfStock: false,
                    optionGroups: [],
                  },
                ],
              },
            ],
          });
        if (path === '/api/order-requests' && m === 'POST') {
          const input = route.request().postDataJSON();
          state.submissions.push(input);
          const order = {
            id: 'req-' + input.requestKey,
            status: 'PENDING_APPROVAL',
            createdAt: '2026-12-24T09:00:00Z',
            tableSessionId: 'visit-test',
          };
          state.orders = [order];
          if (state.orderDrop) {
            state.orderDrop = false;
            return route.abort('failed');
          }
          return respond(order, 201);
        }
        if (path === '/api/payments/quote') {
          const q = route.request().postDataJSON();
          state.quotes.push(q);
          const amount =
            q.type === 'ITEM_SPLIT'
              ? 7.25
              : q.type === 'AMOUNT_SPLIT'
                ? q.payerCount
                  ? Math.ceil((state.q * 100) / q.payerCount) / 100
                  : q.amount
                : state.q;
          const amountMinor = Math.round(amount * 100),
            tipMinor = Math.round((q.tipAmount ?? 0) * 100);
          return respond({
            amount,
            tipAmount: tipMinor / 100,
            total: (amountMinor + tipMinor) / 100,
            amountMinor,
            tipMinor,
            totalMinor: amountMinor + tipMinor,
            checkoutMode: state.mode,
            currency: 'TRY',
          });
        }
        if (path === '/api/payments/initiate') {
          const p = route.request().postDataJSON();
          state.init.push(p);
          if (state.conflict) {
            state.conflict = false;
            state.q = 42.34;
            return respond({ code: 'PAYMENT_QUOTE_CHANGED', message: 'Ödenecek tutar değişti.' }, 409);
          }
          if (state.drop) {
            state.drop = false;
            return route.abort('failed');
          }
          return respond({
            payment: {
              id: 'fixture-payment',
              status: 'PENDING',
              amount: p.amount,
              tipAmount: p.tipAmount || 0,
              currency: 'TRY',
              provider: state.provider,
            },
            intent: { status: 'PENDING' },
          });
        }
        if (path === '/api/payments/confirm') {
          state.chargeCalls++;
          return respond({ id: 'fixture-payment', status: 'FAILED' });
        }
        if (path === '/api/payments/fixture-payment/status') {
          state.checks++;
          return respond({
            id: state.receiptMismatch ? 'other' : 'fixture-payment',
            status: state.status,
            provider: state.provider,
            currency: 'TRY',
            amount: state.init.at(-1)?.amount ?? 50.75,
            tipAmount: state.init.at(-1)?.tipAmount ?? 0,
          });
        }
        if (path.endsWith('/status')) return respond({ message: 'Not found' }, 404);
        if (path.includes('/auth')) return respond({ authenticated: false, expiresAt: null });
        return respond({}, 404);
      });
      const tableVisit = async () => {
        await page.goto(base.origin + '/table/' + token);
        await page.getByRole('heading', { name: 'Masa 7', exact: true }).waitFor();
      };
      return { ctx, page, state, errors, tableVisit };
    }
    await t.test(
      'direct or mismatched URLs never produce a success receipt; pending/failure/refund are distinct',
      async () => {
        const { ctx, page, state, errors } = await setup(390);
        try {
          for (const suffix of ['?status=SUCCESS&tableId=12', '?paymentId=missing&status=SUCCESS']) {
            await page.goto(base.origin + '/checkout/success' + suffix);
            await page.getByRole('heading', { name: 'Ödeme doğrulanamadı' }).waitFor();
          }
          state.receiptMismatch = true;
          state.status = 'SUCCESS';
          await page.goto(base.origin + '/checkout/success?paymentId=fixture-payment');
          await page.getByRole('heading', { name: 'Ödeme doğrulanamadı' }).waitFor();
          state.receiptMismatch = false;
          for (const [status, label] of [
            ['PENDING', 'Ödeme henüz sonuçlanmadı'],
            ['INITIATED', 'Ödeme henüz sonuçlanmadı'],
            ['FAILED', 'Ödeme tamamlanmadı'],
            ['CANCELLED', 'Ödeme tamamlanmadı'],
            ['REFUNDED', 'Ödeme iade edildi'],
            ['SUCCESS', 'Deneme ödemesi tamamlandı'],
          ]) {
            state.status = status;
            await page.reload();
            await page.getByRole('heading', { name: label, exact: true }).waitFor();
            assert.equal(
              await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
              true,
            );
          }
          assert.equal(state.init.length, 0);
          assert.equal(state.chargeCalls, 0);
          assert.deepEqual(errors, []);
        } finally {
          await ctx.close();
        }
      },
    );
    await t.test(
      'checkout discloses server mode before consent and never initiates when disabled or unknown',
      async () => {
        const { ctx, page, state, tableVisit } = await setup(320);
        try {
          for (const mode of ['DISABLED', undefined, 'unexpected', 'TEST']) {
            state.mode = mode;
            await tableVisit();
            await page.getByRole('button', { name: 'Tutarı kontrol et' }).click();
            const label =
              mode === 'TEST'
                ? 'Deneme ödemesi'
                : mode === 'DISABLED'
                  ? 'Çevrim içi ödeme kapalı'
                  : 'Ödeme modu doğrulanamadı';
            await page.getByText(label, { exact: true }).waitFor();
            if (mode !== 'TEST')
              assert.equal(
                await page.getByRole('button', { name: 'Çevrim içi tahsilat yapılamıyor' }).isDisabled(),
                true,
              );
            else {
              assert.ok(await page.getByText(/Karttan para çekilmez/).isVisible());
              assert.ok(await page.getByRole('button', { name: /ödemeyi onayla/ }).isEnabled());
            }
            assert.equal(state.init.length, 0);
          }
        } finally {
          await ctx.close();
        }
      },
    );
    await t.test(
      'all split routes use fresh server pricing; no automatic tip, malformed custom input is blocked',
      async () => {
        const { ctx, page, state, tableVisit, errors } = await setup(1140);
        try {
          await tableVisit();
          assert.doesNotMatch(await page.locator('main').innerText(), new RegExp(token));
          await page.getByRole('radio', { name: /Kişi başı/ }).check();
          await page.getByRole('spinbutton').fill('3');
          await page.getByRole('button', { name: 'Tutarı kontrol et' }).focus();
          await page.keyboard.press('Enter');
          await page.getByRole('button', { name: /16,92.*ödemeyi onayla/ }).waitFor();
          assert.equal(state.quotes.at(-1).payerCount, 3);
          assert.equal(await page.getByRole('checkbox', { name: 'Bahşiş ekle' }).isChecked(), false);
          await tableVisit();
          await page.getByRole('radio', { name: /Tutar gir/ }).check();
          await page.getByPlaceholder('Örn. 75,50').fill('-4');
          assert.equal(await page.getByRole('button', { name: 'Tutarı kontrol et' }).isDisabled(), true);
          await page.getByPlaceholder('Örn. 75,50').fill('10,05');
          await page.getByRole('button', { name: 'Tutarı kontrol et' }).click();
          await page.getByRole('button', { name: /10,05.*ödemeyi onayla/ }).waitFor();
          assert.equal(state.quotes.at(-1).amount, 10.05);
          await tableVisit();
          await page.getByRole('radio', { name: /Ürün seç/ }).check();
          await page.getByRole('button', { name: 'Çay seçimini artır' }).click();
          await page.getByRole('button', { name: 'Ödemeye Geç' }).click();
          await page.getByRole('button', { name: /7,25.*ödemeyi onayla/ }).waitFor();
          assert.deepEqual(state.quotes.at(-1).metadata.selectedItems, [{ id: 'tea|12|', quantity: 1 }]);
          assert.deepEqual(errors, []);
        } finally {
          await ctx.close();
        }
      },
    );
    await t.test(
      'network failure, reload and changed basket replay the original exact key/amount, never infer success from confirm HTTP 200',
      async () => {
        const { ctx, page, state, tableVisit, errors } = await setup(390);
        try {
          await tableVisit();
          await page.getByRole('button', { name: 'Tutarı kontrol et' }).click();
          await page.getByRole('button', { name: /50,75.*ödemeyi onayla/ }).waitFor();
          await page.getByRole('checkbox', { name: 'Bahşiş ekle' }).check();
          await page.getByRole('button', { name: '%10', exact: true }).click();
          const button = page.getByRole('button', { name: /55,83.*ödemeyi onayla/ });
          await button.waitFor();
          state.drop = true;
          await button.evaluate((el) => {
            el.click();
            el.click();
          });
          await page.getByRole('alert').waitFor();
          assert.equal(state.init.length, 1);
          assert.equal(state.init[0].amount, 50.75);
          assert.equal(state.init[0].tipAmount, 5.08);
          assert.equal(state.init[0].checkoutMode, 'TEST');
          await page.reload();
          await page.getByRole('button', { name: 'Aynı işleme devam et' }).waitFor();
          await tableVisit();
          await page.getByRole('radio', { name: /Tutar gir/ }).check();
          await page.getByPlaceholder('Örn. 75,50').fill('3');
          await page.getByRole('button', { name: 'Tutarı kontrol et' }).click();
          await page.getByRole('button', { name: 'Aynı işleme devam et' }).click();
          await page.getByRole('heading', { name: 'Ödeme tamamlanmadı', exact: true }).waitFor();
          assert.deepEqual(state.init[1], state.init[0]);
          assert.equal(state.init.length, 2);
          assert.equal(state.chargeCalls, 1);
          assert.ok(state.checks >= 1);
          assert.equal(await page.getByRole('heading', { name: 'Ödeme alındı' }).count(), 0);
          assert.deepEqual(errors, []);
        } finally {
          await ctx.close();
        }
      },
    );
    await t.test(
      'settlement closing a visit clears stale totals and actions without an unhandled socket rejection',
      async () => {
        const { ctx, page, state, tableVisit, errors } = await setup(320);
        try {
          await tableVisit();
          await page.getByRole('button', { name: 'Tutarı kontrol et' }).waitFor();
          state.closed = true;
          await state.emit('payment.updated');
          await page.getByText('Bu masa şu anda açık değil.', { exact: false }).waitFor();
          assert.equal(await page.getByRole('button', { name: 'Tutarı kontrol et' }).count(), 0);
          assert.equal(await page.getByRole('button', { name: 'Garson Çağır' }).isDisabled(), true);
          assert.equal(
            await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
            true,
          );
          state.closed = false;
          await page.goto(base.origin + '/menu/' + token);
          await page.getByRole('heading', { name: 'İçecekler', exact: true }).waitFor();
          state.closed = true;
          await state.emit('table.updated');
          await page.getByText('Bu masa şu anda açık değil.', { exact: false }).waitFor();
          assert.equal(await page.getByRole('button', { name: 'Sipariş İsteği Gönder' }).isDisabled(), true);
          assert.deepEqual(errors, []);
        } finally {
          await ctx.close();
        }
      },
    );
    await t.test(
      'diner sees approval, not a paid receipt, and repeats the same basket key after a dropped response',
      async () => {
        const { ctx, page, state, errors } = await setup(900);
        try {
          await page.goto(base.origin + '/menu/' + token);
          await page.getByRole('heading', { name: 'İçecekler' }).waitFor();
          await page.getByRole('button', { name: 'Çay sepete ekle', exact: true }).click();
          state.orderDrop = true;
          await page.getByRole('button', { name: 'Sipariş İsteği Gönder' }).click();
          await page.getByRole('alert').filter({ hasText: 'Sipariş sonucunu doğrulayamadık' }).waitFor();
          assert.equal(await page.getByRole('button', { name: 'Sipariş İsteği Gönder' }).isDisabled(), true);
          await page.getByRole('button', { name: 'Aynı siparişi yeniden kontrol et' }).click();
          await page.getByText(/Restoranın onayı bekleniyor/).waitFor();
          assert.equal(state.submissions.length, 2);
          assert.deepEqual(state.submissions[0], state.submissions[1]);
          state.orders[0].status = 'APPROVED';
          await state.emit('order-request.updated');
          await page.getByText(/Restoran onayladı/).waitFor();
          assert.deepEqual(errors, []);
        } finally {
          await ctx.close();
        }
      },
    );
    await t.test(
      'a changed quote requires another explicit click and new consent, not silent settlement',
      async () => {
        const { ctx, page, state, tableVisit, errors } = await setup();
        try {
          await tableVisit();
          await page.getByRole('button', { name: 'Tutarı kontrol et' }).click();
          state.conflict = true;
          await page.getByRole('button', { name: /50,75.*ödemeyi onayla/ }).click();
          await page.getByRole('alert').waitFor();
          const updated = page.getByRole('button', { name: /42,34.*ödemeyi onayla/ });
          await updated.waitFor();
          assert.equal(state.init.length, 1);
          state.status = 'PENDING';
          await updated.click();
          await page.getByRole('heading', { name: 'Ödeme henüz sonuçlanmadı' }).waitFor();
          assert.equal(state.init[1].amount, 42.34);
          assert.notEqual(state.init[0].idempotencyKey, state.init[1].idempotencyKey);
          assert.equal(
            await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
            true,
          );
          assert.deepEqual(errors, []);
        } finally {
          await ctx.close();
        }
      },
    );
  },
);
