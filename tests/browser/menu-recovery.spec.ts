import { paceStaffSignIn } from './staff-sign-in-cadence';
import { expect, test, type APIRequestContext } from '@playwright/test';

const api = process.env.E2E_API!,
  site = process.env.E2E_SITE!;
const marker = { Origin: site, 'X-Requested-With': 'restaurant-app' };
async function tableQr(request: APIRequestContext, n: number) {
  await paceStaffSignIn(); const login = await request.post(api + '/api/staff/login', {
    headers: marker,
    data: { restaurantSlug: 'demo-restaurant', username: 'test-sahip', password: process.env.E2E_PASSWORD },
  });
  expect(login.ok()).toBe(true);
  const table = await request.get(api + '/api/admin/tables/table-' + n, { headers: marker });
  expect(table.ok()).toBe(true);
  return (await table.json()).qrToken as string;
}

test('reload reconciles a confirmed write read-only, with no guest details in storage and no second order', async ({
  page,
  request,
  browser,
}) => {
  const token = await tableQr(request, 4);
  let writes = 0;
  let key = '',
    id = '';
  let expectedPayload: Record<string, unknown> = {};
  await page.route('**/api/order-requests', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    writes++;
    expectedPayload = route.request().postDataJSON();
    key = String(expectedPayload.requestKey);
    expect(expectedPayload.recoverable).toBe(true);
    const result = await route.fetch({ maxRetries: 0 });
    expect(result.status()).toBe(201);
    id = (await result.json()).id;
    expect(id).not.toContain(key);
    await route.abort('failed');
  });
  await page.goto('/menu/' + token);
  await page.getByRole('button', { name: 'Künefe sepete ekle', exact: true }).click();
  const cart = page.getByRole('complementary', { name: 'Sepet' });
  await cart.getByLabel('Adınız').fill('Sentetik Misafir');
  await cart.getByLabel('Not', { exact: true }).fill('Yerel test notu');
  await cart.getByRole('button', { name: 'Sipariş İsteği Gönder' }).click();
  await expect(page.getByRole('region', { name: 'Sipariş sonucu bekleniyor' })).toBeVisible();
  const before = await page.evaluate(() => JSON.stringify({ ...sessionStorage, ...localStorage }));
  expect(before).not.toContain('Sentetik Misafir');
  expect(before).not.toContain('Yerel test notu');
  expect(before).not.toContain('Künefe');

  // An independent device is a different guest despite physically scanning the very same synthetic QR.
  const second = await browser.newContext({ baseURL: site });
  try {
    const secondQR = await second.request.get(api + '/api/tables/' + token, { headers: marker });
    expect(secondQR.ok()).toBe(true);
    const scopeRead = await second.request.get(api + '/api/order-requests/status', {
      headers: { ...marker, 'X-Order-Request-Key': key },
    });
    expect(scopeRead.status()).toBe(404);
    const scopeReplay = await second.request.post(api + '/api/order-requests', {
      headers: marker,
      data: expectedPayload,
    });
    expect(scopeReplay.status()).toBe(409);
    expect((await scopeReplay.json()).code).toBe('ORDER_REQUEST_KEY_CONFLICT');
    const { recoverable: _, ...legacyBody } = expectedPayload;
    const olderClient = await second.request.post(api + '/api/order-requests', {
      headers: marker,
      data: legacyBody,
    });
    expect(olderClient.status()).toBe(409); // switching the protocol version cannot create another ticket
  } finally {
    await second.close();
  }

  await page.reload();
  const recovery = page.getByRole('region', { name: 'Önceki siparişi kontrol edin' });
  await expect(recovery).toBeFocused();
  await expect(page.getByRole('button', { name: 'Künefe sepete ekle', exact: true })).toBeDisabled();
  const lookup = page.waitForResponse(
    (r) => r.url().endsWith('/api/order-requests/status') && r.request().method() === 'GET',
  );
  await recovery.getByRole('button', { name: 'Sipariş durumunu kontrol et' }).click();
  const looked = await lookup;
  expect(looked.ok()).toBe(true);
  expect(Object.keys(await looked.json()).sort()).toEqual(['id', 'status', 'tableSessionId']);
  await expect(page.getByRole('status').filter({ hasText: 'Önceki siparişin kaydı bulundu.' })).toContainText(
    'Restoranın onayı bekleniyor',
  );
  await expect(recovery).toHaveCount(0);
  expect(writes).toBe(1);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Künefe sepete ekle', exact: true })).toBeEnabled();
  await expect(recovery).toHaveCount(0);
  const pending = await request.get(api + '/api/order-requests?status=PENDING_APPROVAL', { headers: marker });
  expect(
    (await pending.json())
      .filter((r: { tableSession: { table: { id: string } } }) => r.tableSession.table.id === 'table-4')
      .map((r: { id: string }) => r.id),
  ).toEqual([id]);
});

test('a missing record after reload is not interpreted as a failed order and never resubmits a basket', async ({
  page,
  request,
}) => {
  const token = await tableQr(request, 5);
  let count = 0;
  await page.route('**/api/order-requests', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    count++;
    return route.abort('failed'); // simulated offline before local backend receives this request
  });
  await page.goto('/menu/' + token);
  const add = page.getByRole('button', { name: 'Ayran sepete ekle', exact: true });
  await add.click();
  await page
    .getByRole('complementary', { name: 'Sepet' })
    .getByRole('button', { name: 'Sipariş İsteği Gönder' })
    .click();
  await expect(page.getByRole('region', { name: 'Sipariş sonucu bekleniyor' })).toBeVisible();
  await page.reload();
  const recovery = page.getByRole('region', { name: 'Önceki siparişi kontrol edin' });
  await recovery.getByRole('button', { name: 'Sipariş durumunu kontrol et' }).click();
  await expect(recovery.getByRole('status')).toContainText('isteğin ulaşmadığını kesinleştirmez');
  const newBasket = recovery.getByRole('button', { name: 'Yeni sepete geç' });
  await expect(newBasket).toBeDisabled();
  await recovery.getByRole('checkbox', { name: /restoran ekibiyle teyit ettim/ }).check();
  await newBasket.click();
  await expect(add).toBeEnabled();
  await expect(page.getByRole('status').filter({ hasText: 'Yeni bir sepet açıldı' })).toBeVisible();
  expect(count).toBe(1);
});
