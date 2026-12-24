import test from "node:test";
import assert from "node:assert/strict";
import { localDemoSettings } from "./demo-settings.mjs";
const env = {
  DATABASE_URL: "mysql://demo:synthetic-local@127.0.0.1:3306/restaurant_demo",
};
test("only an intentional local demo name, simulator and valid distinct ports; no credentials in guard errors", () => {
  assert.equal(localDemoSettings(env).site, "http://127.0.0.1:5173");
  assert.equal(
    localDemoSettings({ ...env, DEMO_SITE_PORT: "4001" }).sitePort,
    4001,
  );
  for (const extra of [
    {
      DATABASE_URL: env.DATABASE_URL.replace("127.0.0.1", "elsewhere.example"),
    },
    { DATABASE_URL: env.DATABASE_URL.replace("restaurant_demo", "live") },
    { PAYMENT_PROVIDER: "iyzico" },
    { NODE_ENV: "production" },
    { DEMO_API_PORT: "5173" },
    { DEMO_SITE_PORT: "080" },
    { DEMO_SITE_PORT: "65536" },
    { DATABASE_URL: "wrong:synthetic-local" },
  ]) {
    assert.throws(
      () => localDemoSettings({ ...env, ...extra }),
      (e) => !e.message.includes("synthetic-local"),
    );
  }
});
