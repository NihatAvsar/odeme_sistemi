import { paceStaffSignIn } from './staff-sign-in-cadence';
import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

test("restaurant owner manages an employee; rotation, lost terminal sign-out and offboarding through real pages", async ({
  browser,
  page,
  baseURL,
}, info) => {
  const ownerPassword = process.env.E2E_PASSWORD!;
  const first = "First-" + randomBytes(16).toString("hex"),
    next = "Next-" + randomBytes(16).toString("hex");
  const username = "servis-" + randomBytes(4).toString("hex"),
    site = baseURL!;
  const login = async (p: Page, name: string, pass: string) => {
    await p.getByLabel("Restoran kodu").fill("demo-restaurant");
    await p.getByLabel("Kullanıcı adı", { exact: true }).fill(name);
    await p.getByLabel("Parola", { exact: true }).fill(pass);
    await paceStaffSignIn(); await p.getByRole("button", { name: "Giriş yap", exact: true }).click();
  };
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/admin/staff");
  await login(page, "test-sahip", ownerPassword);
  await expect(
    page.getByRole("heading", { name: "Personel ve erişim" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Personel ekle" }).click();
  const add = page.getByRole("region", { name: "Yeni personel" });
  await add.getByLabel("Görünen ad", { exact: true }).fill("Örnek Takım Üyesi");
  await add.getByLabel("Kullanıcı adı", { exact: true }).fill(username);
  await add
    .getByRole("combobox", { name: "Görev", exact: true })
    .selectOption("WAITER");
  await add.getByLabel("İlk personel parolası").fill(first);
  await add.getByLabel("Sizin işletme sahibi parolanız").fill(ownerPassword);
  await add.getByRole("button", { name: "Hesabı aç", exact: true }).click();
  await expect(
    page.getByText("Personel hesabı açıldı.", { exact: false }),
  ).toBeVisible();
  const roster = page.getByRole("list", { name: "Personel listesi" });
  await expect(roster).toContainText("Örnek Takım Üyesi");
  await expect(roster).not.toContainText(username);
  if (process.env.E2E_SCREENSHOTS === "1") {
    await page.setViewportSize({ width: 1365, height: 920 });
    await page.reload();
    await expect(roster).toContainText("Örnek Takım Üyesi");
    // This is the actual seeded roster; the default view masks usernames. No credential form may be visible.
    await expect(page.locator('input[type="password"]')).toHaveCount(0);
    await page.screenshot({
      path: info.outputPath("staff-roster.png"),
      fullPage: true,
    });
  }
  await page.getByRole("button", { name: "Kullanıcı adlarını göster" }).click();
  await expect(roster).toContainText(username);
  const p = await browser.newContext({
    baseURL: site,
    viewport: { width: 390, height: 844 },
    locale: "tr-TR",
  });
  try {
    const phone = await p.newPage();
    phone.on("pageerror", (e) => errors.push(e.message));
    await phone.goto("/admin/account");
    await login(phone, username, first);
    await expect(phone.getByRole("heading", { name: "Hesabım" })).toBeVisible();
    await phone.getByLabel("Mevcut parola", { exact: true }).fill(first);
    await phone.getByLabel("Yeni parola", { exact: true }).fill(next);
    await phone.getByLabel("Yeni parola (tekrar)").fill(next);
    await phone
      .getByRole("button", { name: "Parolayı değiştir ve çıkış yap" })
      .click();
    await expect(
      phone.getByText("Parolanız değiştirildi.", { exact: false }),
    ).toBeVisible();
    await login(phone, username, next);
    await expect(phone.getByRole("heading", { name: "Hesabım" })).toBeVisible();
    const change = async (action: string, button: string) => {
      await page
        .getByRole("button", { name: username + " için erişimi yönet" })
        .click();
      await page
        .getByRole("combobox", { name: "İşlem", exact: true })
        .selectOption(action);
      if (action === "role")
        await page
          .getByRole("combobox", { name: "Yeni görev", exact: true })
          .selectOption("KITCHEN");
      await page
        .getByLabel("Sizin işletme sahibi parolanız")
        .fill(ownerPassword);
      await page.getByRole("button", { name: button }).click();
    };
    await change("role", "Görev değişikliğini onayla");
    await expect(
      page.getByText("Görev güncellendi; yeni giriş gerekli."),
    ).toBeVisible();
    await phone.reload();
    await expect(
      phone.getByRole("heading", { name: "Personel girişi" }),
    ).toBeVisible();
    await login(phone, username, next);
    await expect(
      phone.getByRole("link", { name: "Mutfak", exact: true }),
    ).toBeVisible();
    await expect(
      phone.getByRole("link", { name: "Personel", exact: true }),
    ).toHaveCount(0);
    await change("revoke", "Oturumları kapatmayı onayla");
    await expect(
      page.getByText("Personelin açık oturumları sonlandırıldı."),
    ).toBeVisible();
    await phone.reload();
    await expect(
      phone.getByRole("heading", { name: "Personel girişi" }),
    ).toBeVisible();
    await change("disable", "Hesabı kapatmayı onayla");
    await expect(
      page.getByText("Hesap kapatıldı; oturumlar sonlandırıldı."),
    ).toBeVisible();
    await page
      .getByRole("combobox", { name: "Hesap durumu", exact: true })
      .selectOption("disabled");
    await expect(
      page.getByRole("list", { name: "Personel listesi" }),
    ).toContainText(username);
    await login(phone, username, next);
    await expect(
      phone.getByText("Restoran, kullanıcı adı veya parola hatalı."),
    ).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(
      page.getByRole("heading", { name: "Personel ve erişim" }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await p.close();
  }
});
