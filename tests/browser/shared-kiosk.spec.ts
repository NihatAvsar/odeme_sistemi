import { paceStaffSignIn } from './staff-sign-in-cadence';
import { expect, test, type Page } from '@playwright/test';
import { newKioskFixture } from '../../server/test/shared-kiosk-fixture';
test('two real tabs on a shared terminal drop the old restaurant and role when staff changes', async ({
  context,
  page,
}) => {
  const password = process.env.E2E_PASSWORD!;
  const secondRestaurant = await newKioskFixture(password);
  const signin = async (p: Page, slug: string, name: string) => {
    await p.getByLabel('Restoran kodu').fill(slug);
    await p.getByLabel('Kullanıcı adı', { exact: true }).fill(name);
    await p.getByLabel('Parola', { exact: true }).fill(password);
    await paceStaffSignIn(); await p.getByRole('button', { name: 'Giriş yap', exact: true }).click();
  };
  try {
    await page.goto('/admin/staff');
    await signin(page, 'demo-restaurant', 'test-sahip');
    await expect(page.getByRole('heading', { name: 'Personel ve erişim' })).toBeVisible();
    await page.getByRole('button', { name: 'Personel ekle' }).click();
    await page.getByLabel('Görünen ad', { exact: true }).fill('Kaydedilmemiş örnek');
    const second = await context.newPage();
    await second.goto('/admin/account');
    await expect(second.getByRole('heading', { name: 'Hesabım' })).toBeVisible();
    await page.bringToFront();
    await expect(page.getByLabel('Görünen ad', { exact: true })).toHaveValue('Kaydedilmemiş örnek');
    await second.getByRole('button', { name: 'Çıkış yap', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Personel girişi' })).toBeVisible();
    await expect(page.getByLabel('Görünen ad')).toHaveCount(0);
    await signin(second, secondRestaurant.slug, secondRestaurant.username);
    await expect(second.getByRole('heading', { name: 'Hesabım' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Bu ekran rolünüze açık değil' })).toBeVisible();
    await expect(page.getByRole('banner')).toContainText('İkinci Örnek Restoran');
    await expect(page.getByRole('banner')).toContainText('Örnek Servis Görevlisi');
    await expect(page.getByRole('link', { name: 'Personel', exact: true })).toHaveCount(0);
    await expect(page.getByRole('list', { name: 'Personel listesi' })).toHaveCount(0);
    await page.getByRole('link', { name: 'Hesabım', exact: true }).click();
    await expect(page.getByRole('main')).toContainText(secondRestaurant.username);
    await page.getByRole('button', { name: 'Çıkış yap', exact: true }).click();
    await expect(second.getByRole('heading', { name: 'Personel girişi' })).toBeVisible();
  } finally {
    await secondRestaurant.clean();
  }
});
