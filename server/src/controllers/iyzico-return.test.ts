import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { iyzicoReturn } from './iyzico-return.js';

test('real HTTP form return retrieves only with the posted token and sends a 303 to the locally scoped receipt', async (t) => {
  const received: string[] = [];
  const app = express();
  app.use(express.urlencoded({ extended: false }));
  app.post('/api/webhooks/iyzico/callback', iyzicoReturn(async (token) => {
    received.push(token);
    // The provider may still be reviewing; even on this path we never assert success from the return body.
    return { payment: { id: 'local_payment_7', status: 'PENDING' }, tableId: 'private_table' };
  }, 'https://merchant.example'));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/webhooks/iyzico/callback';
  const callback = await fetch(url, {
    method: 'POST', redirect: 'manual', body: new URLSearchParams({ token: 'fixture_token_7', paymentStatus: 'SUCCESS', tableId: 'ignored' }),
  });
  assert.equal(callback.status, 303);
  assert.equal(callback.headers.get('location'), 'https://merchant.example/checkout/success?paymentId=local_payment_7');
  assert.equal(callback.headers.get('cache-control'), 'no-store');
  assert.equal(callback.headers.get('referrer-policy'), 'no-referrer');
  for (const invalid of [
    { url: url + '?token=fixture_token_7', form: new URLSearchParams() },
    { url, form: new URLSearchParams({ token: 'x' }) },
    { url, form: new URLSearchParams([['token', 'fixture_token_7'], ['token', 'another_token']]) },
  ]) {
    const r = await fetch(invalid.url, { method: 'POST', redirect: 'manual', body: invalid.form });
    assert.equal(r.status, 400); assert.equal(r.headers.get('location'), null); await r.text();
  }
  await callback.text();
  assert.deepEqual(received, ['fixture_token_7']);
});
