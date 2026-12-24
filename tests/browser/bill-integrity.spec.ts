import { paceStaffSignIn } from './staff-sign-in-cadence';
import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';

test('cashier checks a single real bill without changing money, sees a clear read error and may retry', async ({
  page,
  browser,
}, info) => {
  const api = process.env.E2E_API!,
    origin = process.env.E2E_SITE!,
    headers = { 'X-Requested-With': 'restaurant-app', Origin: origin };
  await page.setViewportSize({ width: 428, height: 860 });
  await page.goto('/admin/tables/table-4');
  await page.getByLabel('Restoran kodu').fill('demo-restaurant');
  await page.getByLabel('Kullanıcı adı').fill('test-kasa');
  await page.getByLabel('Parola').fill(process.env.E2E_PASSWORD!);
  await paceStaffSignIn(); await page.getByRole('button', { name: 'Giriş yap' }).click();
  const qr = await page.getByRole('link', { name: 'Müşteri Ekranını Aç' }).getAttribute('href');
  expect(qr).toMatch(/^\/table\/[A-Za-z0-9_-]{43}$/);
  const token = qr!.split('/').at(-1)!;
  const guest = await browser.newContext({ baseURL: origin });
  let orderId = '';
  try {
    expect((await guest.request.get(api + '/api/tables/' + token, { headers })).ok()).toBe(true);
    const request = await guest.request.post(api + '/api/order-requests', {
      headers,
      data: { tableId: token, requestKey: randomUUID(), items: [{ menuItemId: 'menu-ayran', quantity: 1 }] },
    });
    expect(request.status()).toBe(201);
    const pending = await request.json();
    const approved = await page.request.post(api + '/api/order-requests/' + pending.id + '/approve', {
      headers,
      data: {},
    });
    expect(approved.ok()).toBe(true);
    orderId = (await approved.json()).id;
  } finally {
    await guest.close();
  }
  await page.reload();
  const region = page.getByRole('region', { name: 'Adisyon kontrolü' });
  await expect(region.getByRole('heading', { name: 'Adisyon kontrolü' })).toBeVisible();
  let changes = 0,
    reads = 0;
  page.on('request', (req) => {
    if (req.url().includes('/api/admin/tables/table-4/bills/') && req.method() === 'GET') reads++;
    if (req.method() !== 'GET' && /\/api\/(payments|admin\/tables\/[^/]+\/cash-settle)/.test(req.url()))
      changes++;
  });
  await region.getByRole('button', { name: 'Kayıtları karşılaştır' }).click();
  await expect(region.getByText('Kayıtlar birbiriyle uyumlu.')).toBeVisible();
  await expect(region.getByText('Tahsilatlarda ana para')).toBeVisible();
  const observed = await page.request.get(api + '/api/admin/tables/table-4/bills/' + orderId + '/integrity', {
    headers,
  });
  expect(observed.ok()).toBe(true);
  const live = await observed.json();
  expect(live.state).toBe('ALIGNED');
  expect(live.balance.postedPrincipalCents).toBe(0);
  expect(live.balance.remainingCents).toBeGreaterThan(0);
  if (process.env.E2E_SCREENSHOTS === '1')
    await region.screenshot({ path: info.outputPath('bill-integrity-panel.png') });
  // Intercept only this read to verify transient failures don't leave a stale green result.
  const route = '**/api/admin/tables/table-4/bills/*/integrity';
  await page.route(route, (r) =>
    r.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ message: 'Yerel kontrol kesildi.' }),
    }),
  );
  await region.getByRole('button', { name: 'Yeniden kontrol et' }).click();
  await expect(region.getByText('Yerel kontrol kesildi.')).toBeVisible();
  await expect(region.getByText('Kayıtlar birbiriyle uyumlu.')).toHaveCount(0);
  await page.unroute(route);
  await region.getByRole('button', { name: 'Kayıtları karşılaştır' }).click();
  await expect(region.getByText('Kayıtlar birbiriyle uyumlu.')).toBeVisible();
  expect(reads).toBe(3);
  expect(changes).toBe(0);
});
