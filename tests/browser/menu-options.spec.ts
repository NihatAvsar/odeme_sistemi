import { paceStaffSignIn } from './staff-sign-in-cadence';
import { expect, test, type APIRequestContext } from "@playwright/test";

const api = process.env.E2E_API!;
const site = process.env.E2E_SITE!;
const markers = { Origin: site, "X-Requested-With": "restaurant-app" };

async function staffSession(request: APIRequestContext) {
  await paceStaffSignIn(); const login = await request.post(api + "/api/staff/login", {
    headers: markers,
    data: {
      restaurantSlug: "demo-restaurant",
      username: "test-sahip",
      password: process.env.E2E_PASSWORD,
    },
  });
  expect(login.ok()).toBe(true);
}

async function qr(request: APIRequestContext, n: number) {
  const response = await request.get(api + "/api/admin/tables/table-" + n, {
    headers: markers,
  });
  expect(response.ok()).toBe(true);
  return (await response.json()).qrToken as string;
}

test("real mobile menu: Turkish search, keyboard options, variant-level cart editing and approved option IDs", async ({
  page,
  request,
}, info) => {
  // Owner fixture inserts real menu data via the local API; the diner has separate browser cookies.
  await staffSession(request);
  const token = await qr(request, 9);
  const created = await request.post(api + "/api/admin/menu", {
    headers: markers,
    data: {
      name: "Fındıklı Sütlaç",
      price: 35,
      currency: "TRY",
      description: "Fırında tarçınlı tatlı",
      categoryId: "category-main",
    },
  });
  expect(created.status()).toBe(201);
  const { id } = await created.json();
  const options = await request.put(
    api + "/api/admin/menu/" + id + "/options",
    {
      headers: markers,
      data: {
        groups: [
          {
            name: "Porsiyon",
            type: "SINGLE",
            isRequired: true,
            minSelect: 1,
            maxSelect: 1,
            options: [
              { name: "Küçük", priceDelta: 0 },
              { name: "Büyük", priceDelta: 10 },
            ],
          },
          {
            name: "Üzeri",
            type: "MULTIPLE",
            isRequired: false,
            minSelect: 0,
            maxSelect: 1,
            options: [
              { name: "Fındık", priceDelta: 3 },
              { name: "Ceviz", priceDelta: 4 },
            ],
          },
        ],
      },
    },
  );
  expect(options.ok()).toBe(true);
  const meta = await options.json();
  const expectIds = meta.optionGroups.flatMap(
    (g: { options: Array<{ name: string; id: string }> }) =>
      g.options
        .filter((o) => o.name === "Büyük" || o.name === "Fındık")
        .map((o) => o.id),
  );

  const failures: string[] = [];
  page.on("pageerror", (e) => failures.push(e.message));
  await page.setViewportSize({ width: 320, height: 690 });
  await page.goto("/menu/" + token);
  const search = page.getByRole("searchbox", { name: "Menüde ara" });
  await search.fill("no_item_matches");
  await expect(
    page.getByRole("status").filter({ hasText: "0 ürün bulundu" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Filtreleri temizle" }).click();
  await expect(search).toBeFocused();
  await search.fill("FINDIKLI sutlac");
  const add = page.getByRole("button", {
    name: "Fındıklı Sütlaç sepete ekle",
    exact: true,
  });
  await expect(page.getByRole("article")).toHaveCount(1);
  await add.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Fındıklı Sütlaç" });
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole("heading", { name: "Fındıklı Sütlaç" }),
  ).toBeFocused();
  await expect(
    dialog.getByRole("button", { name: "Sepete ekle" }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(add).toBeFocused();
  await page.keyboard.press("Enter");
  await dialog.getByRole("radio", { name: /Büyük/ }).check();
  await dialog.getByRole("checkbox", { name: /Fındık/ }).check();
  await expect(dialog.getByRole("checkbox", { name: /Ceviz/ })).toBeDisabled();
  await expect(dialog.getByRole("status")).toContainText("48,00");
  expect(
    await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  if (process.env.E2E_SCREENSHOTS === "1") {
    // Use the actual rendered menu and option choices, not an HTML mockup, device frame or composite.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(
      dialog.getByRole("button", { name: "Sepete ekle" }),
    ).toBeInViewport();
    await page.screenshot({ path: info.outputPath("mobile-options.png") });
    await page.setViewportSize({ width: 320, height: 690 });
  }
  await dialog.getByRole("button", { name: "Sepete ekle" }).click();
  await add.click();
  await dialog.getByRole("radio", { name: /Küçük/ }).check();
  await dialog.getByRole("button", { name: "Sepete ekle" }).click();

  await page.getByRole("button", { name: /Sepeti gör/ }).click();
  const basket = page.getByRole("complementary", { name: "Sepet" });
  await expect(basket.getByRole("heading", { name: "Sepet" })).toBeFocused();
  const small = basket.getByRole("group", { name: /Porsiyon: Küçük/ });
  const large = basket.getByRole("group", { name: /Porsiyon: Büyük/ });
  await small.getByRole("button", { name: "Satırı çıkar" }).click();
  await expect(small).toHaveCount(0);
  await large.getByRole("button", { name: "Bir adet artır" }).click();
  await expect(large).toContainText("2 adet");
  await expect(basket).toContainText("96,00");
  await basket.getByRole("button", { name: "Sipariş İsteği Gönder" }).click();
  await expect(page).toHaveURL(/\/table\//);
  const pending = await request.get(
    api + "/api/order-requests?status=PENDING_APPROVAL",
    {
      headers: markers,
    },
  );
  expect(pending.ok()).toBe(true);
  const ticket = (await pending.json()).find(
    (r: { tableSession?: { table?: { id?: string } } }) =>
      r.tableSession?.table?.id === "table-9",
  );
  expect(ticket).toBeTruthy();
  expect(ticket.items).toHaveLength(1);
  expect(ticket.items[0]).toMatchObject({
    menuItemId: id,
    quantity: 2,
    unitPriceMinor: 4800,
  });
  expect(ticket.items[0].optionIds.sort()).toEqual(expectIds.sort());
  expect(failures).toEqual([]);
});

test("real menu: a failed load retries without reloading, a live price change requires fresh customer selection", async ({
  page,
  request,
}) => {
  await staffSession(request);
  const token = await qr(request, 10);
  // Create a dedicated fixture rather than mutating seeded prices used by checkout tests.
  const made = await request.post(api + "/api/admin/menu", {
    headers: markers,
    data: {
      name: "Fiyatı güncellenen çorba",
      price: 30,
      categoryId: "category-main",
    },
  });
  expect(made.ok()).toBe(true);
  const { id } = await made.json();
  let interrupted = false;
  await page.route("**/api/menu/*", async (route) => {
    if (!interrupted && route.request().method() === "GET") {
      interrupted = true;
      return route.abort("failed");
    }
    return route.continue();
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/menu/" + token);
  await expect(page.getByRole("alert")).toContainText("Menü yüklenemedi");
  await page.getByRole("button", { name: "Menüyü yeniden yükle" }).click();
  const add = page.getByRole("button", {
    name: "Fiyatı güncellenen çorba sepete ekle",
    exact: true,
  });
  await add.click();
  const basket = page.getByRole("complementary", { name: "Sepet" });
  await basket.getByLabel("Adınız").fill("Deneme müşteri");
  await expect(
    basket.getByRole("button", { name: "Sipariş İsteği Gönder" }),
  ).toBeEnabled();

  const change = await request.patch(api + "/api/admin/menu/" + id, {
    headers: markers,
    data: { price: 42.5 },
  });
  expect(change.ok()).toBe(true);
  await expect(basket.getByRole("alert")).toContainText("Menü güncellendi");
  await expect(basket.getByText(/Ürünün fiyatı değişti/)).toBeVisible();
  await expect(
    basket.getByRole("button", { name: "Sipariş İsteği Gönder" }),
  ).toBeDisabled();
  await basket.getByRole("button", { name: "Satırı çıkar" }).click();
  await add.click();
  await expect(basket.getByLabel("Adınız")).toHaveValue("Deneme müşteri");
  await expect(basket).toContainText("42,50");
  await expect(
    basket.getByRole("button", { name: "Sipariş İsteği Gönder" }),
  ).toBeEnabled();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test("a price changed after the last visible menu cannot submit an order until the diner reviews the new total", async ({
  page,
  request,
}) => {
  await staffSession(request);
  const token = await qr(request, 8);
  const made = await request.post(api + "/api/admin/menu", {
    headers: markers,
    data: {
      name: "Taze günlük tabak",
      price: 80,
      categoryId: "category-main",
    },
  });
  expect(made.ok()).toBe(true);
  const { id } = await made.json();
  // Hold only the first browser order long enough to update the genuine restaurant catalog. No payment or response is simulated.
  let sentOrders = 0;
  await page.route("**/api/order-requests", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const payload = route.request().postDataJSON();
    sentOrders++;
    if (sentOrders === 1) {
      expect(payload.items[0]).toMatchObject({
        menuItemId: id,
        unitPriceMinor: 8000,
        basketDiscountMinor: 0,
      });
      const changed = await request.patch(api + "/api/admin/menu/" + id, {
        headers: markers,
        data: { price: 90 },
      });
      expect(changed.ok()).toBe(true);
    } else expect(payload.items[0].unitPriceMinor).toBe(9000);
    return route.continue();
  });
  await page.setViewportSize({ width: 375, height: 740 });
  await page.goto("/menu/" + token);
  const add = page.getByRole("button", {
    name: "Taze günlük tabak sepete ekle",
  });
  const cart = page.getByRole("complementary", { name: "Sepet" });
  const send = cart.getByRole("button", { name: "Sipariş İsteği Gönder" });
  await add.click();
  await send.click();
  const confirm = cart.getByRole("button", { name: /Güncel sepeti onayla/ });
  await expect(
    cart.getByText(/Fiyat veya kupon bilgisi değişti/),
  ).toBeVisible();
  await expect(send).toBeDisabled();
  const pending = await request.get(
    api + "/api/order-requests?status=PENDING_APPROVAL",
    {
      headers: markers,
    },
  );
  expect(
    (await pending.json()).some(
      (r: { tableSession?: { table?: { id?: string } } }) =>
        r.tableSession?.table?.id === "table-8",
    ),
  ).toBe(false);
  await cart.getByRole("button", { name: "Satırı çıkar" }).click();
  await add.click();
  await expect(confirm).toContainText("90,00");
  await expect(send).toBeDisabled();
  await confirm.click();
  await expect(send).toBeEnabled();
  expect(sentOrders).toBe(1); // consenting to a price is not itself submission
  await send.click();
  await expect(page).toHaveURL(/\/table\//);
  expect(sentOrders).toBe(2);
});

test("a delivered order with a lost browser response is recovered exactly once with the same basket and key", async ({
  page,
  request,
}) => {
  await staffSession(request);
  const token = await qr(request, 6);
  const sent: Array<{ requestKey: string; items: unknown[] }> = [];
  const stored: () => Promise<string[]> = async () => {
    const response = await request.get(
      api + "/api/order-requests?status=PENDING_APPROVAL",
      { headers: markers },
    );
    expect(response.ok()).toBe(true);
    return (await response.json())
      .filter(
        (r: { tableSession: { table: { id: string } } }) =>
          r.tableSession.table.id === "table-6",
      )
      .map((r: { id: string }) => r.id);
  };
  await page.route("**/api/order-requests", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    sent.push(route.request().postDataJSON());
    if (sent.length === 1) {
      // The local server does persist this real request; lose only the reply on the way back to the browser.
      const persisted = await route.fetch({ maxRetries: 0 });
      expect(persisted.status()).toBe(201);
      return route.abort("failed");
    }
    return route.continue();
  });
  await page.goto("/menu/" + token);
  const add = page.getByRole("button", {
    name: "Ayran sepete ekle",
    exact: true,
  });
  const basket = page.getByRole("complementary", { name: "Sepet" });
  await add.click();
  await basket.getByLabel("Adınız").fill("Yerel deneme");
  await basket.getByRole("button", { name: "Sipariş İsteği Gönder" }).click();
  const pending = page.getByRole("region", {
    name: "Sipariş sonucu bekleniyor",
  });
  await expect(pending).toBeFocused();
  await expect(pending).toContainText("20,00");
  await expect(add).toBeDisabled();
  await expect(basket.getByLabel("Adınız")).toBeDisabled();
  const existing = await stored();
  expect(existing).toHaveLength(1);
  await pending
    .getByRole("button", { name: "Aynı siparişi yeniden kontrol et" })
    .click();
  await expect(page).toHaveURL(/\/table\//);
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
  expect(await stored()).toEqual(existing);
  const localNoteSeen = await page.evaluate(() =>
    Object.values({ ...sessionStorage }).some((v) =>
      v.includes("Yerel deneme"),
    ),
  );
  expect(localNoteSeen).toBe(false);
});

test("a promotion reduced after review cannot silently increase the diner total", async ({
  page,
  request,
}) => {
  await staffSession(request);
  const token = await qr(request, 7);
  const promo = await request.post(api + "/api/admin/promotions", {
    headers: markers,
    data: {
      name: "Gerçek tarayıcı örneği",
      code: "TADIM30",
      discountType: "FIXED",
      discountValue: 30,
    },
  });
  expect(promo.status()).toBe(201);
  const { id } = await promo.json();
  const expectedDiscount: number[] = [];
  await page.route("**/api/order-requests", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    expectedDiscount.push(
      route.request().postDataJSON().items[0].basketDiscountMinor,
    );
    if (expectedDiscount.length === 1) {
      const reduced = await request.patch(api + "/api/admin/promotions/" + id, {
        headers: markers,
        data: { discountValue: 10 },
      });
      expect(reduced.ok()).toBe(true);
    }
    return route.continue();
  });
  await page.goto("/menu/" + token);
  const cart = page.getByRole("complementary", { name: "Sepet" });
  const send = cart.getByRole("button", { name: "Sipariş İsteği Gönder" });
  await page
    .getByRole("button", { name: "Lahmacun sepete ekle", exact: true })
    .click();
  await cart.getByLabel("Kupon Kodu").fill("TADIM30");
  await expect(
    cart.getByRole("status").filter({ hasText: "Kupon aktif." }),
  ).toContainText("30,00");
  await send.click();
  const confirm = cart.getByRole("button", { name: /Güncel sepeti onayla/ });
  await expect(confirm).toBeEnabled();
  await expect(confirm).toContainText("55,00");
  await expect(send).toBeDisabled();
  await expect(
    cart.getByRole("status").filter({ hasText: "Kupon aktif." }),
  ).toContainText("10,00");
  await confirm.click();
  expect(expectedDiscount).toEqual([3000]);
  await send.click();
  await expect(page).toHaveURL(/\/table\//);
  expect(expectedDiscount).toEqual([3000, 1000]);
});
