import { test, expect, type Route } from '@playwright/test';

const staff = {
  id: 'fixture-waiter', username: 'fixture', displayName: 'Servis Testi', role: 'WAITER',
  restaurantId: 'fixture-restaurant', restaurant: { name: 'Test Restoranı', slug: 'fixture' },
};
const make = (code: string, type: string, status: string, createdAt: string) => ({
  id: 'fixture-action-' + code, restaurantId: staff.restaurantId, tableId: 'fixture-table-' + code,
  type, status, createdAt, updatedAt: createdAt, table: { id: 'fixture-table-' + code, code },
});

test('table request queue isolates slow filters and recovers interrupted updates', async ({ page, baseURL }) => {
  const rows = [
    make('10', 'CALL_WAITER', 'OPEN', '2026-12-30T12:10:00Z'),
    make('2', 'REQUEST_BILL', 'OPEN', '2026-12-30T12:00:00Z'),
    make('7', 'SEND_NOTE', 'RESOLVED', '2026-12-30T11:00:00Z'),
  ];
  let unavailable = true;
  let holdHistory: (() => void) | undefined;
  let historyStarted = false;
  let holdWrite: (() => void) | undefined;
  const writes: string[] = [];
  const errors: string[] = [];
  const reply = (route: Route, status: number, json: unknown) => route.fulfill({
    status, json, headers: {
      'access-control-allow-origin': new URL(baseURL!).origin,
      'access-control-allow-credentials': 'true',
      'access-control-allow-methods': 'GET, PATCH, OPTIONS',
      'access-control-allow-headers': 'Content-Type, X-Requested-With, X-Staff-View',
    },
  });
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/staff/session', route => reply(route, 200, { staff }));
  await page.route(/\/api\/admin\/table-actions(?:\?.*)?$/, async route => {
    if (route.request().method() !== 'GET') return reply(route, 200, {});
    const filter = new URL(route.request().url()).searchParams.get('status');
    if (filter === 'RESOLVED') {
      historyStarted = true;
      await new Promise<void>(resolve => { holdHistory = resolve; });
    }
    return unavailable ? reply(route, 503, { message: 'Test kesintisi' }) : reply(route, 200,
      rows.filter(row => !filter || row.status === filter));
  });
  await page.route('**/api/admin/table-actions/*', async route => {
    if (route.request().method() !== 'PATCH') return reply(route, 200, {});
    const id = new URL(route.request().url()).pathname.split('/').pop();
    const status = route.request().postDataJSON().status;
    writes.push(status);
    const row = rows.find(row => row.id === id)!;
    row.status = status;
    if (status === 'RESOLVED') {
      await new Promise<void>(resolve => { holdWrite = resolve; });
      unavailable = true;
      return route.abort('connectionreset');
    }
    return reply(route, 200, row);
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install();
  await page.goto('/admin/table-actions');
  const reload = page.getByRole('button', { name: 'Listeyi yenile' });
  const cards = page.getByRole('article');
  const bill = page.getByRole('article', { name: 'Masa 2 · Hesap İsteme' });
  const waiter = page.getByRole('article', { name: 'Masa 10 · Garson Çağırma' });
  const openFilter = page.getByRole('button', { name: 'Açık', exact: true });
  const seenFilter = page.getByRole('button', { name: 'Görüldü', exact: true }).and(page.locator('[aria-pressed]'));
  const history = page.getByRole('button', { name: 'Çözüldü', exact: true });
  const empty = page.getByText('Bu filtrede masa isteği yok.');
  await expect(page.getByText('İstekler henüz doğrulanamadı.', { exact: false })).toBeVisible();
  await expect(empty).toHaveCount(0);
  await expect(cards).toHaveCount(0);
  await expect(page.getByText('İsteği tamamlamak tahsilat yapmaz', { exact: false })).toBeVisible();

  unavailable = false;
  await reload.click();
  await expect(bill.getByRole('button', { name: 'Hesap isteğini tamamla' })).toBeEnabled();
  expect(await cards.evaluateAll(nodes => nodes.map(n => n.getAttribute('aria-label')))).toEqual([
    'Masa 2 · Hesap İsteme', 'Masa 10 · Garson Çağırma',
  ]);
  // Delayed history response must not replace freshly loaded OPEN rows.
  await history.click();
  await expect.poll(() => historyStarted).toBe(true);
  await expect(cards).toHaveCount(0);
  await openFilter.click();
  await expect(bill.getByRole('button', { name: 'Hesap isteğini tamamla' })).toBeEnabled();
  holdHistory!();
  await expect(page.getByRole('article', { name: 'Masa 7 · Not' })).toHaveCount(0);

  unavailable = true;
  await reload.click();
  await expect(page.getByText('Son alınan liste gösteriliyor;', { exact: false })).toBeVisible();
  await expect(bill.getByRole('button', { name: 'Hesap isteğini tamamla' })).toBeDisabled();
  await expect(waiter.getByRole('button', { name: 'Görüldü' })).toBeDisabled();

  unavailable = false;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  const resolveBill = bill.getByRole('button', { name: 'Hesap isteğini tamamla' });
  await expect(resolveBill).toBeEnabled();
  await resolveBill.click();
  await expect.poll(() => !!holdWrite).toBe(true);
  await expect(openFilter).toBeDisabled();
  await expect(waiter.getByRole('button', { name: 'Görüldü' })).toBeDisabled();
  holdWrite!();
  await expect(page.getByText('İşlem sonucu doğrulanamadı.', { exact: false })).toBeVisible();
  await expect(page.getByText('Son alınan liste gösteriliyor;', { exact: false })).toBeVisible();
  expect(writes).toEqual(['RESOLVED']);

  unavailable = false;
  await page.clock.fastForward(46_000);
  await expect(bill).toHaveCount(0);
  const acknowledge = waiter.getByRole('button', { name: 'Görüldü' });
  await expect(acknowledge).toBeEnabled();
  await acknowledge.click();
  await expect(page.getByText('Masa 10: istek görüldü.')).toBeVisible();
  await expect(empty).toBeVisible();
  await seenFilter.click();
  await expect(waiter.getByRole('button', { name: 'İsteği tamamla' })).toBeEnabled();
  await expect(waiter.getByRole('button', { name: 'Görüldü' })).toHaveCount(0);
  expect(writes).toEqual(['RESOLVED', 'ACKNOWLEDGED']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});
