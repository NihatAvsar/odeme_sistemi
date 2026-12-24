import { test, expect } from "@playwright/test";
test("missing guest and staff links recover locally without echoing query text or initiating a payment", async ({
  page,
}) => {
  const payments: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().includes("/api/payments/"))
      payments.push(r.url());
  });
  await page.setViewportSize({ width: 320, height: 690 });
  await page.goto("/gecersiz-sayfa/deneme?reference=synthetic-private-example");
  await expect(page).toHaveTitle("Masada Ödeme");
  await expect(
    page.getByRole("heading", { name: "Sayfa bulunamadı" }),
  ).toBeVisible();
  await expect(page.locator("body")).not.toContainText(
    "synthetic-private-example",
  );
  await page.getByRole("link", { name: "Başlangıca dön" }).focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Masadaki QR kodunu okutun" }),
  ).toBeVisible();
  await page.goto("/admin/eski-sayfa");
  await expect(
    page.getByRole("link", { name: "Personel paneline dön" }),
  ).toHaveAttribute("href", "/admin/dashboard");
  await expect(page.locator("body")).not.toContainText(
    "Unexpected Application Error",
  );
  expect(payments).toEqual([]);
});
