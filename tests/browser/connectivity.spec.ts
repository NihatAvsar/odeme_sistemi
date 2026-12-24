import { test, expect } from "@playwright/test";
test("offline and reconnected browsers show careful financial wording without sending an order or payment", async ({
  context,
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Masadaki QR kodunu okutun" }),
  ).toBeVisible();
  const writes: string[] = [];
  page.on("request", (r) => {
    if (
      r.method() === "POST" &&
      (/\/api\/(payments|order-requests)\//.test(r.url()) ||
        r.url().endsWith("/api/order-requests"))
    )
      writes.push(r.url());
  });
  await context.setOffline(true);
  const notice = page.getByRole("status");
  await expect(notice).toContainText("İnternet bağlantısı kesildi.");
  await context.setOffline(false);
  await expect(notice).toContainText("tamamlandığı anlamına gelmez");
  await notice.getByRole("button", { name: "Bildirimi kapat" }).click();
  await expect(notice).toHaveCount(0);
  expect(writes).toEqual([]);
});
