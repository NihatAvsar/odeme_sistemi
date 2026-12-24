import { paceStaffSignIn } from './staff-sign-in-cadence';
import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";

test("cashier records part in cash plus voluntary tip; a lost response and page reload do not add a second entry; terminal pays the balance", async ({
  page,
  browser,
}, testInfo) => {
  const api = process.env.E2E_API!,
    site = process.env.E2E_SITE!;
  const headers = { "X-Requested-With": "restaurant-app", Origin: site };
  // Arrange an independent test bill by taking the normal menu and staff approval paths. No seed mutation
  // or direct database access. Table 11 does not share orders with the screenshot walkthrough.
  await page.goto("/admin/tables/table-11");
  await page.getByLabel("Restoran kodu").fill("demo-restaurant");
  await page.getByLabel("Kullanıcı adı").fill("test-kasa");
  await page.getByLabel("Parola").fill(process.env.E2E_PASSWORD!);
  await paceStaffSignIn(); await page.getByRole("button", { name: "Giriş yap" }).click();
  const qr = await page
    .getByRole("link", { name: "Müşteri Ekranını Aç" })
    .getAttribute("href");
  expect(qr).toMatch(/^\/table\/[A-Za-z0-9_-]{43}$/);
  const token = qr!.split("/").at(-1)!;
  const guest = await browser.newContext({ baseURL: site });
  try {
    expect(
      (await guest.request.get(api + "/api/tables/" + token, { headers })).ok(),
    ).toBe(true);
    const order = await guest.request.post(api + "/api/order-requests", {
      headers,
      data: {
        tableId: token,
        requestKey: randomUUID(),
        items: [{ menuItemId: "menu-lahmacun", quantity: 2 }],
      },
    });
    expect(order.status()).toBe(201);
    const { id } = await order.json();
    expect(
      (
        await page.request.post(
          api + "/api/order-requests/" + id + "/approve",
          { headers, data: {} },
        )
      ).ok(),
    ).toBe(true);
  } finally {
    await guest.close();
  }
  async function buckets() {
    const response = await page.request.get(
      api + "/api/admin/reports/closing",
      { headers },
    );
    expect(response.ok()).toBe(true);
    const { buckets } = await response.json();
    return Object.fromEntries(
      buckets.map(
        (v: {
          channel: string;
          principalCents: number;
          tipCents: number;
          count: number;
        }) => [v.channel, v],
      ),
    );
  }
  const before = await buckets();
  await page.reload();
  await page.setViewportSize({ width: 390, height: 844 });
  const register = page.getByRole("region", { name: "Kasa tahsilatı" });
  await expect(register.getByRole("heading")).toContainText("130,00");
  await register.getByRole("button", { name: "Nakit aldım" }).click();
  await register.getByRole("radio", { name: "Kısmi tutar" }).check();
  await register.getByLabel("Alınan adisyon payı (TL)").fill("150,00");
  await expect(
    register.getByRole("button", { name: "Tahsilatı onayla" }),
  ).toBeDisabled();
  await register.getByLabel("Alınan adisyon payı (TL)").fill("35,50");
  await register.getByLabel("Gönüllü bahşiş alındı").check();
  await register.getByLabel("Alınan bahşiş (TL)").fill("4,50");
  await expect(register).toContainText("Kayıt sonrası kalan: ₺94,50");
  if (process.env.E2E_SCREENSHOTS === "1") {
    // Capture just the actual tender form. Other areas of the table screen may contain a real QR capability.
    await register.scrollIntoViewIfNeeded();
    await register.screenshot({
      path: testInfo.outputPath("mobile-register.png"),
      animations: "disabled",
    });
  }
  const requests: unknown[] = [];
  await page.route("**/cash-settle", async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    requests.push(route.request().postDataJSON());
    const response = await route.fetch();
    expect(response.status()).toBe(201);
    await route.abort("connectionfailed"); // backend committed but browser did not observe the response
  });
  await register.getByRole("button", { name: "Tahsilatı onayla" }).click();
  await expect(register.getByRole("alert")).toContainText(
    "Kaydın sonucu kesinleşmedi",
  );
  await page.unroute("**/cash-settle");
  await page.reload();
  await expect(register.getByRole("heading")).toContainText("94,50");
  await expect(
    register.getByRole("button", { name: "Nakit aldım" }),
  ).toHaveCount(0);
  await page.route("**/cash-settle", async (route) => {
    if (route.request().method() === "POST")
      requests.push(route.request().postDataJSON());
    await route.continue();
  });
  await register
    .getByRole("button", { name: "Aynı kasa kaydını kontrol et" })
    .click();
  await expect(register).toHaveCount(1); // A refreshed bill must never leave a second stale cashier panel.
  await expect(register).toContainText("Tahsilat kaydedildi.");
  expect(requests).toHaveLength(2);
  expect(requests[1]).toEqual(requests[0]);
  const after = await buckets();
  expect(after.cash.count - before.cash.count).toBe(1);
  expect(after.cash.principalCents - before.cash.principalCents).toBe(3550);
  expect(after.cash.tipCents - before.cash.tipCents).toBe(450);
  await register.getByRole("button", { name: "Kalan hesabı güncelle" }).click();
  await register.getByRole("button", { name: "POS slipi aldım" }).click();
  await expect(register).toContainText("Adisyon kapatılacak.");
  await register.getByRole("button", { name: "Tahsilatı onayla" }).click();
  await expect(
    page.getByText("Ödeme alındı, masa 3 dakika içinde boşalacak", {
      exact: false,
    }),
  ).toBeVisible();
  const end = await buckets();
  expect(end.terminal.principalCents - before.terminal.principalCents).toBe(
    9450,
  );
  expect(end.terminal.count - before.terminal.count).toBe(1);
});
