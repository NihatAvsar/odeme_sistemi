import { test, expect, type Route } from '@playwright/test';
import { paceStaffSignIn } from './staff-sign-in-cadence';

const staff = {
  id: 'fixture-owner', username: 'fixture', displayName: 'Masa Testi', role: 'OWNER',
  restaurantId: 'fixture-restaurant', restaurant: { name: 'Test Restoranı', slug: 'fixture' },
};
const table = (code: string, status = 'AVAILABLE') => ({
  id: 'fixture-table-' + code, code, name: 'Örnek ' + code, status,
  restaurantId: staff.restaurantId, qrToken: 'fixture-qr-' + code, sessions: [],
});

test('table list recovers from stale reads and interrupted mutations without duplicate batch creation', async ({ page, baseURL }) => {
  let tables = [table('10'), table('2'), table('Bahçe 12'), table('Bahçe 3')];
  let unavailable = true;
  let lostCreate = true;
  const writes: string[] = [];
  const errors: string[] = [];
  const reply = (route: Route, status: number, data: unknown) => route.fulfill({
    status, json: data, headers: {
      'access-control-allow-origin': new URL(baseURL!).origin,
      'access-control-allow-credentials': 'true',
      'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
      'access-control-allow-headers': 'Content-Type, X-Requested-With, X-Staff-View',
    },
  });
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/staff/session', route => reply(route, 200, { staff }));
  await page.route('**/api/admin/tables', async route => {
    const method = route.request().method();
    if (method === 'GET') return unavailable ? reply(route, 503, { message: 'Örnek kesinti' }) : reply(route, 200, tables);
    if (method !== 'POST') return reply(route, 200, {});
    writes.push('create');
    const input = route.request().postDataJSON() as { count: number; startCode: number };
    const added = Array.from({ length: input.count }, (_, i) => table(String(input.startCode + i)));
    tables.push(...added);
    if (lostCreate) {
      unavailable = true;
      lostCreate = false;
      return route.abort('connectionreset');
    }
    return reply(route, 201, { tables: added });
  });
  await page.route('**/api/admin/tables/*/status', async route => {
    if (route.request().method() !== 'PATCH') return reply(route, 200, {});
    const status = route.request().postDataJSON().status;
    writes.push(status);
    tables = tables.map(row => row.code === '2' ? { ...row, status } : row);
    if (status === 'RESERVED') {
      unavailable = true;
      return route.abort('connectionreset');
    }
    return reply(route, 200, tables.find(row => row.code === '2'));
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install();
  await page.goto('/admin/tables');
  const create = page.getByRole('button', { name: 'Masaları Çoğalt' });
  const reload = page.getByRole('button', { name: 'Listeyi yenile' });
  const cards = page.getByRole('article', { name: /^Masa / });
  const two = page.getByRole('article', { name: 'Masa 2', exact: true });
  await expect(page.getByText('Masa durumları henüz doğrulanamadı.', { exact: false })).toBeVisible();
  await expect(page.getByText('Toplam Masa', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Henüz masa yok.')).toHaveCount(0);
  await expect(create).toBeDisabled();
  unavailable = false;
  await reload.click();
  await expect(create).toBeEnabled();
  await expect(cards).toHaveCount(4);
  expect(await cards.evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label')))).toEqual(['Masa 2', 'Masa 10', 'Masa Bahçe 3', 'Masa Bahçe 12']);
  const reserve = two.getByRole('button', { name: 'Rezerve Et' });
  await expect(reserve).toBeEnabled();
  unavailable = true;
  await reload.click();
  await expect(page.getByText('Son alınan liste gösteriliyor;', { exact: false })).toBeVisible();
  await expect(cards).toHaveCount(4);
  await expect(reserve).toBeDisabled();
  await expect(create).toBeDisabled();
  unavailable = false;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(reserve).toBeEnabled();
  await reserve.click();
  await expect(page.getByText('İşlem sonucu doğrulanamadı.', { exact: false })).toBeVisible();
  await expect(reserve).toBeDisabled();
  expect(writes).toEqual(['RESERVED']);
  unavailable = false;
  await page.clock.fastForward(46_000);
  const open = two.getByRole('button', { name: 'Rezervasyonu Aç' });
  await expect(open).toBeEnabled();
  await open.click();
  await expect(page.getByText('Masa 2: rezervasyon kaldırıldı.')).toBeVisible();
  await expect(reserve).toBeEnabled();

  await page.getByLabel('Masa sayısı').fill('0');
  await create.click();
  await expect(page.getByText('Masa sayısı 1–50', { exact: false })).toBeVisible();
  expect(writes).toEqual(['RESERVED', 'AVAILABLE']);
  await page.getByLabel('Masa sayısı').fill('2');
  await page.getByLabel('Başlangıç kodu').fill('20');
  await create.click();
  await expect(page.getByText('İşlem sonucu doğrulanamadı.', { exact: false })).toBeVisible();
  await expect(create).toBeDisabled();
  expect(writes).toEqual(['RESERVED', 'AVAILABLE', 'create']);
  unavailable = false;
  await reload.click();
  await expect(cards).toHaveCount(6);
  await expect(page.getByRole('article', { name: 'Masa 20', exact: true })).toBeVisible();
  await expect(page.getByRole('article', { name: 'Masa 21', exact: true })).toBeVisible();
  // Confirmed, intentional second batch from a new code; no hidden retry of the first.
  await page.getByLabel('Masa sayısı').fill('1');
  await page.getByLabel('Başlangıç kodu').fill('22');
  await create.click();
  await expect(page.getByText('Oluşturulan masalar: 22')).toBeVisible();
  await expect(cards).toHaveCount(7);
  expect(writes).toEqual(['RESERVED', 'AVAILABLE', 'create', 'create']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

// Actual authenticated/DB-backed staff sockets. A second view updates before the periodic fallback.
test('new tables and reservations reach a second staff view', async ({ page, context }) => {
  await page.goto('/admin/tables');
  await page.getByLabel('Restoran kodu').fill('demo-restaurant');
  await page.getByLabel('Kullanıcı adı').fill('test-sahip');
  await page.getByLabel('Parola').fill(process.env.E2E_PASSWORD!);
  await paceStaffSignIn();
  await page.getByRole('button', { name: 'Giriş yap' }).click();
  await expect(page.getByRole('button', { name: 'Masaları Çoğalt' })).toBeEnabled();

  const second = await context.newPage();
  const received: string[] = [];
  second.on('websocket', ws => ws.on('framereceived', frame => received.push(String(frame.payload))));
  try {
    await second.goto('/admin/tables');
    await expect(second.getByRole('button', { name: 'Masaları Çoğalt' })).toBeEnabled();
    await expect.poll(() => received.some(frame => frame.startsWith('40'))).toBe(true);
    const code = '990000';
    const card = (p: typeof page) => p.getByRole('article', { name: 'Masa ' + code, exact: true });
    await expect(card(second)).toHaveCount(0);
    await page.getByLabel('Başlangıç kodu').fill(code);
    await page.getByRole('button', { name: 'Masaları Çoğalt' }).click();
    await expect(card(second)).toBeVisible();
    expect(received.some(frame => frame.includes('"tables.created"'))).toBe(true);
    await card(page).getByRole('button', { name: 'Rezerve Et' }).click();
    await expect(card(second).getByRole('button', { name: 'Rezervasyonu Aç' })).toBeEnabled();
    expect(received.some(frame => frame.includes('"table.updated"') && frame.includes('"RESERVED"'))).toBe(true);
    await card(second).getByRole('button', { name: 'Rezervasyonu Aç' }).click();
    await expect(card(page).getByRole('button', { name: 'Rezerve Et' })).toBeEnabled();
  } finally {
    await second.close();
  }
});
