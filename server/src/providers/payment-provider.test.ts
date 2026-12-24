import assert from 'node:assert/strict';
import test from 'node:test';
import { canInitializeIyzicoSandbox, IyzicoPaymentProvider } from './iyzico-payment-provider.js';
import { MockPaymentProvider } from './mock-payment-provider.js';
import { ProviderInitializationDeclined, ProviderResultUncertain, type ProviderCharge } from './payment-provider.interface.js';

const charge: ProviderCharge = { paymentId: 'pay_41', orderId: 'order_26', amountMinor: 1350, currency: 'TRY', payerName: 'NOT_FOR_PSP' };
const token = 'tokenFixture_ABC123';
const checkout = { ...charge, providerRef: token };
const config = {
  iyzicoBaseUrl: 'https://sandbox-api.iyzipay.com', iyzicoCallbackUrl: 'https://merchant.example/api/webhooks/iyzico/callback',
  iyzicoApiKey: 'sandbox-offline-fixture-key', iyzicoSecretKey: 'sandbox-offline-fixture-not-a-credential',
};
// Fixed synthetic fixture signatures from the documented field order; no live sandbox key or network.
const init = {
  status: 'success', conversationId: 'pay_41', token, paymentPageUrl: 'https://sandbox-cpp.iyzipay.com/?token=' + token,
  signature: '09af4a37607a4c96d933fb33b9f6c42cf98e8c7c4a9a91f259574a83aa946abe',
};
const line = { itemId: charge.orderId, paymentTransactionId: 'line_33', price: 13.5, paidPrice: '13.50000000', transactionStatus: 2 };
const settled = {
  status: 'success', paymentStatus: 'SUCCESS', fraudStatus: 1, phase: 'AUTH', installment: 1, paymentId: 'psp_78',
  price: '13.50000000', paidPrice: 13.5, token, currency: 'TRY', basketId: 'pay_41', conversationId: 'pay_41',
  itemTransactions: [line], lastFourDigits: '0000',
  signature: '7605eb45ea6855d62ecef1efc55051e71b389adc9e6630d089f741ce9dc03f1b',
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const withResponse = (body: unknown, status = 200) => new IyzicoPaymentProvider(config, async () => reply(body, status));

test('create transmits exactly the reserved integer-kuruş total and a unique payment basket; no customer PII, HTML, or installments', async () => {
  let request: { url: string; init?: RequestInit } | undefined;
  const provider = new IyzicoPaymentProvider(config, async (url, options) => {
    request = { url: String(url), init: options };
    return reply({ ...init, checkoutFormContent: '<fixture-script>' });
  });
  assert.deepEqual(await provider.createPaymentIntent(charge), { status: 'PENDING', providerRef: token, redirectUrl: init.paymentPageUrl });
  assert.equal(provider.isTest, true);
  assert.equal(request?.url, config.iyzicoBaseUrl + '/payment/iyzipos/checkoutform/initialize/auth/ecom');
  const opts = request?.init;
  assert.equal(opts?.redirect, 'error');
  assert.equal(opts?.method, 'POST');
  const headers = new Headers(opts?.headers);
  assert.match(headers.get('authorization') ?? '', /^IYZWSv2 /);
  assert.ok(headers.get('x-iyzi-rnd'));
  assert.ok(opts?.signal);
  const data = JSON.parse(String(opts?.body));
  assert.equal(data.price, '13.50');
  assert.equal(data.paidPrice, data.price);
  assert.equal(data.currency, 'TRY');
  assert.equal(data.basketId, charge.paymentId);
  assert.equal(data.conversationId, charge.paymentId);
  assert.deepEqual(data.enabledInstallments, [1]);
  assert.deepEqual(data.basketItems.map((i: { id: string; price: string }) => [i.id, i.price]), [[charge.orderId, data.price]]);
  assert.equal(data.callbackUrl, config.iyzicoCallbackUrl);
  assert.ok(!String(opts?.body).includes('NOT_FOR_PSP'));
});

test('invalid amounts, missing keys, non-HTTPS callback and any non-sandbox API origin are refused before sending', async () => {
  let calls = 0;
  assert.equal(canInitializeIyzicoSandbox(config), true);
  const transport: typeof fetch = async () => { calls++; return reply(init); };
  for (const opts of [{ iyzicoBaseUrl: 'https://api.iyzipay.com' }, { iyzicoBaseUrl: 'https://other.example' },
    { iyzicoApiKey: '' }, { iyzicoSecretKey: '' }, { iyzicoApiKey: 'not-a-sandbox-key' }, { iyzicoSecretKey: 'not-a-sandbox-secret' }, { iyzicoCallbackUrl: 'http://localhost/callback' }, { iyzicoCallbackUrl: 'https://merchant.example/other' },
    { iyzicoCallbackUrl: config.iyzicoCallbackUrl + '?id=test' }]) {
    assert.equal(canInitializeIyzicoSandbox({ ...config, ...opts }), false);
    await assert.rejects(new IyzicoPaymentProvider({ ...config, ...opts }, transport).createPaymentIntent(charge), ProviderInitializationDeclined);
  }
  const provider = new IyzicoPaymentProvider(config, transport);
  for (const invalid of [{ amountMinor: 0 }, { amountMinor: -1 }, { amountMinor: 3.45 }, { amountMinor: Infinity }, { currency: 'USD' }]) {
    await assert.rejects(provider.createPaymentIntent({ ...charge, ...invalid }), ProviderInitializationDeclined);
  }
  await assert.rejects(new IyzicoPaymentProvider({ ...config, iyzicoBaseUrl: 'https://api.iyzipay.com' }, transport)
    .confirmPayment(checkout), ProviderResultUncertain);
  assert.equal(calls, 0);
});

test('initialize binds the signed token and unique payment id to a validated hosted URL', async () => {
  for (const mismatch of [
    { token: 'secondToken' }, { conversationId: 'another_pay' }, { signature: undefined }, { token: '' },
    { paymentPageUrl: 'https://sandbox-cpp.iyzipay.com/?token=different' },
    { paymentPageUrl: 'https://sandbox-cpp.iyzipay.com/?token=' + token + '&token=different' },
    { paymentPageUrl: 'https://other.example/?token=' + token },
    { paymentPageUrl: 'http://sandbox-cpp.iyzipay.com/?token=' + token },
    { paymentPageUrl: 'https://sandbox-cpp.iyzipay.com:8443/?token=' + token },
  ]) await assert.rejects(withResponse({ ...init, ...mismatch }).createPaymentIntent(charge), ProviderResultUncertain);
});

test('only an explicit correlated initialize rejection releases; ambiguous transport or malformed result never retries create', async () => {
  const rejection = { status: 'failure', conversationId: charge.paymentId, errorCode: '1001', errorMessage: 'provider-private-diagnostic' };
  await assert.rejects(withResponse(rejection, 400).createPaymentIntent(charge), ProviderInitializationDeclined);
  for (const [body, code] of [[{ ...rejection, conversationId: 'other' }, 400], [rejection, 503],
    [{ ...rejection, token }, 200], [null, 200], [{}, 429]] as const) {
    await assert.rejects(withResponse(body, code).createPaymentIntent(charge), ProviderResultUncertain);
  }
  let calls = 0;
  const provider = new IyzicoPaymentProvider(config, async () => { calls++; throw new Error('transport-private-detail'); });
  await assert.rejects(provider.createPaymentIntent(charge), (e: unknown) => e instanceof ProviderResultUncertain && !e.message.includes('private'));
  assert.equal(calls, 1);
});

test('retrieve uses the stored token and local paymentId; exposes only identifiers after verified settlement', async () => {
  let lookup: unknown;
  const provider = new IyzicoPaymentProvider(config, async (url, opts) => {
    assert.equal(String(url), config.iyzicoBaseUrl + '/payment/iyzipos/checkoutform/auth/ecom/detail');
    lookup = JSON.parse(String(opts?.body));
    return reply(settled);
  });
  const result = await provider.confirmPayment(checkout);
  assert.deepEqual(lookup, { token, conversationId: charge.paymentId, locale: 'tr' });
  assert.deepEqual(result, { status: 'SUCCESS', providerRef: token, providerPaymentId: 'psp_78', providerTransactionId: 'line_33' });
});

test('validly signed but wrong basket total or paid amount is not credited, even by one kuruş', async () => {
  const mismatches = [
    { paidPrice: '13.51', signature: '7d2d8b19664e23e4743ca46444d912fe4d7da5cd63101b2d55e72e30de0b8a75' },
    { price: '13.49', signature: '09199928f39e1606be9a0c748c0f50365912f04e51b9ea9fe0bb87b23b380a07' },
  ];
  for (const delta of mismatches) await assert.rejects(withResponse({ ...settled, ...delta }).confirmPayment(checkout), ProviderResultUncertain);
  for (const bad of ['13.501', '13.5x', '', '13,5', null, '1.35e1']) {
    await assert.rejects(withResponse({ ...settled, price: bad }).confirmPayment(checkout), ProviderResultUncertain);
  }
  await assert.rejects(withResponse(settled).confirmPayment({ ...checkout, amountMinor: 1351 }), ProviderResultUncertain);
});

test('lookup refuses an unbound token, basket, correlation id, currency or provider transaction id', async () => {
  for (const delta of [{ token: 'someOtherToken' }, { basketId: 'other_pay' }, { conversationId: 'other_pay' },
    { currency: 'EUR' }, { paymentId: '' }, { paymentId: 'not-the-signed-id' }, { signature: '' },
    { signature: '00'.repeat(32) }, { installment: 2 }, { phase: 'PRE_AUTH' }, { phase: undefined }]) {
    await assert.rejects(withResponse({ ...settled, ...delta }).confirmPayment(checkout), ProviderResultUncertain);
  }
  await assert.rejects(withResponse(settled).confirmPayment({ ...checkout, providerRef: 'SomeOtherToken' }), ProviderResultUncertain);
});

test('single basket line must identify the order, amount and provider transaction; no partial or duplicate lines accepted', async () => {
  for (const itemTransactions of [[], [line, line], [{ ...line, itemId: 'other_order' }],
    [{ ...line, paymentTransactionId: null }], [{ ...line, price: '13.51' }], [{ ...line, paidPrice: '13.49' }]]) {
    await assert.rejects(withResponse({ ...settled, itemTransactions }).confirmPayment(checkout), ProviderResultUncertain);
  }
});

test('fraud/review statuses do not settle or release; only an authenticated terminal payment failure reports FAILED', async () => {
  for (const fraudStatus of [0, -1, undefined]) {
    assert.deepEqual(await withResponse({ ...settled, fraudStatus }).confirmPayment(checkout), { status: 'PENDING', providerRef: token });
  }
  assert.deepEqual(await withResponse({ ...settled, itemTransactions: [{ ...line, transactionStatus: 0 }] }).confirmPayment(checkout),
    { status: 'PENDING', providerRef: token });
  const failed = { ...settled, paymentStatus: 'FAILURE', signature: '30531b24cabfa999df4d0a955eedbafac7b6101b33d1edf8ac98c4ba21080599' };
  assert.deepEqual(await withResponse(failed).confirmPayment(checkout), { status: 'FAILED', providerRef: token });
  await assert.rejects(withResponse({ ...failed, signature: undefined }).confirmPayment(checkout), ProviderResultUncertain);
  await assert.rejects(withResponse({ status: 'failure', errorCode: '101' }).confirmPayment(checkout), ProviderResultUncertain);
  await assert.rejects(withResponse(settled, 503).confirmPayment(checkout), ProviderResultUncertain);
});

test('offline demo restart is resumable, but amount/token/order/provider mismatches are not accepted', async () => {
  const provider = new MockPaymentProvider('mock-iyzico');
  const intent = await provider.createPaymentIntent(charge);
  assert.equal(provider.isTest, true);
  assert.equal(intent.status, 'PENDING');
  assert.equal(intent.redirectUrl, undefined);
  const stored = { ...charge, providerRef: intent.providerRef };
  assert.equal((await new MockPaymentProvider('mock-iyzico').confirmPayment(stored)).status, 'SUCCESS');
  for (const diff of [{ amountMinor: 1349 }, { orderId: 'anotherOrder' }, { paymentId: 'anotherPay' }, { providerRef: token }]) {
    await assert.rejects(provider.confirmPayment({ ...stored, ...diff }), ProviderResultUncertain);
  }
  await assert.rejects(new MockPaymentProvider('mock-stripe').confirmPayment(stored), ProviderResultUncertain);
});
