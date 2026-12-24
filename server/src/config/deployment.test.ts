import assert from 'node:assert/strict';
import test from 'node:test';
import { browserDeployment } from './deployment.js';
const prod = { NODE_ENV: 'production', CORS_ORIGIN: 'https://app.example.test' };
test('production needs exact encrypted origins and a bounded trusted proxy', () => {
  assert.throws(() => browserDeployment({ NODE_ENV: 'production' }));
  for (const origin of [
    'http://example.test',
    'https://*.example.test',
    'https://user@example.test',
    'https://example.test/path',
    'null',
  ]) {
    assert.throws(() => browserDeployment({ ...prod, CORS_ORIGIN: origin }));
  }
  for (const value of ['true', '*', '0.0.0.0/0', '127.0.0.1/90', '127.0.0.1/abc', '[::1]//']) {
    assert.throws(() => browserDeployment({ ...prod, TRUST_PROXY: value }));
  }
  const r = browserDeployment({ ...prod, TRUST_PROXY: 'loopback,10.0.0.6/32' });
  assert.deepEqual(r.trusted, ['loopback', '10.0.0.6/32']);
  assert.equal(r.provider, 'disabled');
});
test('production mode never silently selects simulated online payments or a live iyzico endpoint', () => {
  assert.throws(() => browserDeployment({ ...prod, PAYMENT_PROVIDER: 'mock-stripe' }));
  assert.throws(() => browserDeployment({ ...prod, PAYMENT_PROVIDER: 'iyzico' }));
  const sandbox = {
    ...prod,
    PAYMENT_PROVIDER: 'iyzico',
    IYZICO_API_KEY: 'sandbox-fixture',
    IYZICO_SECRET_KEY: 'sandbox-fixture',
    IYZICO_CALLBACK_URL: 'https://api.example.test/api/webhooks/iyzico/callback',
  };
  assert.equal(browserDeployment(sandbox).provider, 'iyzico');
  assert.throws(() => browserDeployment({ ...sandbox, IYZICO_API_KEY: 'fixture-not-sandbox' }));
  assert.throws(() => browserDeployment({ ...sandbox, IYZICO_BASE_URL: 'https://api.iyzipay.com' }));
  assert.throws(() =>
    browserDeployment({ ...sandbox, IYZICO_CALLBACK_URL: 'https://example.test/not-callback' }),
  );
});
