import { paceStaffSignIn } from './staff-sign-in-cadence';
import { expect, test } from '@playwright/test';

test('cashier review queue: keyboard, narrow-screen fit, unknown attempts, and a sandbox-only recheck control', async ({ page }, info) => {
  const password = process.env.E2E_PASSWORD!, site = process.env.E2E_SITE!;
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  const id = 'fixture_payment_' + 'x'.repeat(100);
  const now = new Date(), older = new Date(+now - 45 * 86_400_000);
  const asOf = now.toISOString();
  const oldDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(older);
  let rechecked = false, checks = 0, lists = 0, offline = false;
  // UI-state fixtures only; a separate real MariaDB + HTTP suite checks exactly who can re-query and which proof can close a bill.
  await page.route('**/api/admin/payment-review**', async route => {
    const req = route.request(), url = new URL(req.url());
    const headers = { 'Access-Control-Allow-Origin': site, 'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'content-type,x-requested-with,x-staff-view', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
    if (req.method() === 'OPTIONS') { await route.fulfill({ status: 204, headers }); return; }
    if (req.method() === 'POST') {
      expect(url.pathname).toBe('/api/admin/payment-review/' + id + '/recheck');
      expect(req.postDataJSON()).toEqual({});
      rechecked = true; checks++;
      await route.fulfill({ headers, json: { id, status: 'PENDING' } }); return;
    }
    lists++;
    if (offline) { await route.fulfill({ status: 503, headers, json: { message: 'Liste doğrulanamadı.' } }); return; }
    const past = url.searchParams.get('from') === oldDay;
    const base = { id, status: 'PENDING', type: 'FULL_BILL', currency: 'TRY', principal: '13.00', tip: '0.50', total: '13.50',
      provider: 'IYZICO', environment: 'TEST', tableCode: '12', ageMinutes: 62, createdAt: asOf };
    const entries = past ? [{ ...base, id: 'historical_fixture', ageMinutes: 64800, createdAt: older.toISOString(), reason: 'MANUAL_RECONCILIATION' }]
      : [{ ...base, reason: 'SANDBOX_RECHECK_AVAILABLE' }, { ...base, status: 'INITIATED', id: 'orphan_fixture', reason: 'INITIALIZATION_UNKNOWN' }];
    await route.fulfill({ headers, json: { from: url.searchParams.get('from'), to: url.searchParams.get('to'), asOf, timeZone: 'Europe/Istanbul',
      entries, nextCursor: null, olderOpenAt: past ? null : older.toISOString(), count: entries.length, totals: [{ currency: 'TRY', environment: 'TEST',
        total: past ? '13.50' : '27.00', count: entries.length }], sandboxConfigured: true } });
  });
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto('/admin/payment-review');
  await page.getByLabel('Restoran kodu').fill('demo-restaurant');
  await page.getByLabel('Kullanıcı adı').fill('test-kasa');
  await page.getByLabel('Parola').fill(password);
  await paceStaffSignIn(); await page.getByRole('button', { name: 'Giriş yap' }).click();
  await expect(page.getByRole('heading', { name: 'Bekleyen ödemeler' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '2 bekleyen kayıt' })).toBeVisible();
  await expect(page.getByText('Form açılışı doğrulanmadı')).toBeVisible();
  await expect(page.getByText('27,00 TL', { exact: true })).toBeVisible();
  const check = page.getByRole('button', { name: /için test sonucunu sorgula/ });
  await expect(check).toHaveCount(1);
  await expect(page.getByRole('button', { name: /ödendi|başarılı işaretle|serbest bırak|iade et/i })).toHaveCount(0);
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 840 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await info.attach('bekleyen-odemeler-telefon-test-verisi', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
  await page.getByLabel('Bitiş').focus();
  const apply = page.getByRole('button', { name: 'Listele', exact: true });
  // Native date inputs expose separate day/month/year keyboard stops in Chromium.
  for (let n = 0; n < 8 && !(await apply.evaluate(el => el === document.activeElement)); n++) await page.keyboard.press('Tab');
  await expect(apply).toBeFocused();
  // In keyboard order: date filter, older-date shortcut, existing test checkout. Enter only posts the ID, no amounts/tokens.
  await page.keyboard.press('Tab'); await page.keyboard.press('Tab'); await expect(check).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status').filter({ hasText: 'Kesin sonuç alınamadı' })).toBeVisible();
  expect(rechecked).toBe(true); expect(checks).toBe(1);
  await page.getByRole('button', { name: oldDay + ' gününü göster' }).click();
  await expect(page.getByRole('heading', { name: '1 bekleyen kayıt' })).toBeVisible();
  await expect(page.getByText('Doğrulama bilgisi yetersiz')).toBeVisible(); await expect(check).toHaveCount(0);
  offline = true;
  await page.getByRole('button', { name: 'Yenile', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Liste doğrulanamadı');
  await expect(page.getByRole('heading', { name: '1 bekleyen kayıt' })).toHaveCount(0);
  offline = false;
  await page.getByRole('button', { name: 'Yeniden yükle' }).click();
  await expect(page.getByRole('heading', { name: '1 bekleyen kayıt' })).toBeVisible();
  expect(lists).toBeGreaterThanOrEqual(5); expect(errors).toEqual([]);
});
