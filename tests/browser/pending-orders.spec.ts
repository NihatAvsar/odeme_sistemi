import { test, expect, type Route } from '@playwright/test';

const staff = {
  id: 'fixture-waiter', username: 'fixture', displayName: 'Servis Testi', role: 'WAITER',
  restaurantId: 'fixture-restaurant', restaurant: { name: 'Test Restoranı', slug: 'fixture' },
};
function order(id: string, code: string, createdAt: string) {
  return {
    id, createdAt, status: 'PENDING_APPROVAL', tableSessionId: 'visit-' + id,
    tableSession: { table: { id: 'table-' + code, code } },
    requestedBy: 'Misafir', items: [{ menuItemId: 'ayran', label: 'Ayran', quantity: 1, unitPriceMinor: 2500 }],
  };
}

// Isolated synthetic HTTP responses exercise the real screen, including interrupted responses
// and stale snapshots. The ordinary checkout-close spec still covers actual DB-backed approvals.
test('approval queue recovers from stale list and ambiguous decision without resending', async ({ page, baseURL }) => {
  const older = order('older', '2', '2026-12-28T08:00:00Z');
  const newer = order('newer', '9', '2026-12-28T08:05:00Z');
  let queue = [newer, older];
  let unavailable = true;
  const decisions: string[] = [];
  const errors: string[] = [];
  const reply = (route: Route, status: number, data: unknown) => route.fulfill({
    status, json: data, headers: {
      'access-control-allow-origin': new URL(baseURL!).origin,
      'access-control-allow-credentials': 'true',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers': 'Content-Type, X-Requested-With, X-Staff-View',
    },
  });
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/staff/session', route => reply(route, 200, { staff }));
  await page.route('**/api/order-requests?status=PENDING_APPROVAL', route => {
    if (unavailable) return reply(route, 503, { message: 'Örnek kesinti' });
    return reply(route, 200, queue);
  });
  await page.route('**/api/order-requests/*/approve', async route => {
    decisions.push('approve:' + route.request().url().split('/').at(-2));
    queue = queue.filter(row => row.id !== older.id);
    // Server accepted the decision, but the client loses its response and the next GET fails.
    unavailable = true;
    await route.abort('connectionreset');
  });
  await page.route('**/api/order-requests/*/reject', route => {
    decisions.push('reject:' + route.request().url().split('/').at(-2));
    queue = queue.filter(row => row.id !== newer.id);
    return reply(route, 200, { id: newer.id, status: 'REJECTED' });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install();
  await page.goto('/admin/pending-orders');
  await expect(page.getByRole('alert')).toContainText('henüz doğrulanamadı');
  await expect(page.getByText('Onay bekleyen sipariş yok.', { exact: false })).toHaveCount(0);

  unavailable = false;
  await page.getByRole('button', { name: 'Listeyi yenile' }).click();
  const cards = page.getByRole('article');
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toContainText('Masa 2');
  await expect(cards.last()).toContainText('Masa 9');
  await expect(cards.first().locator('time')).toContainText('11:00');
  await expect(cards.first().getByRole('button', { name: 'Onayla' })).toBeEnabled();

  // A stale snapshot remains visible, but not actionable. Returning to the tab refreshes it.
  unavailable = true;
  await page.getByRole('button', { name: 'Listeyi yenile' }).click();
  await expect(page.getByRole('alert')).toContainText('onay ve ret kapalı');
  await expect(cards).toHaveCount(2);
  await expect(cards.first().getByRole('button', { name: 'Onayla' })).toBeDisabled();
  await expect(cards.last().getByRole('button', { name: 'Reddet' })).toBeDisabled();
  unavailable = false;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(cards.first().getByRole('button', { name: 'Onayla' })).toBeEnabled();

  await cards.first().getByRole('button', { name: 'Onayla' }).click();
  await expect(page.getByText('İşlem sonucu doğrulanamadı.', { exact: false })).toBeVisible();
  await expect(page.getByText('Son alınan liste gösteriliyor;', { exact: false })).toBeVisible();
  await expect(cards.first().getByRole('button', { name: 'Onayla' })).toBeDisabled();
  expect(decisions).toEqual(['approve:older']);

  // No socket event or manual retry: the periodic fallback discovers the committed decision.
  unavailable = false;
  await page.clock.fastForward(46_000);
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('Masa 9');
  await cards.first().getByRole('button', { name: 'Reddet' }).click();
  await expect(page.getByText('Masa 9: sipariş reddedildi.')).toBeVisible();
  await expect(page.getByText('Onay bekleyen sipariş yok.', { exact: false })).toBeVisible();
  expect(decisions).toEqual(['approve:older', 'reject:newer']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});
