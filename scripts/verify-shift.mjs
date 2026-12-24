/** Ordinary low-rate restaurant shift on a NEW loopback fixture. Not a benchmark, provider or bank test. */
import { spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, writeFile, rename } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { requireEmptyTestDb } from "./throwaway-db.mjs";

const root = fileURLToPath(new URL("../", import.meta.url)),
  serverRoot = path.join(root, "server");
const args = new Set(process.argv.slice(2));
if ([...args].some((a) => a !== "--sustained"))
  throw new Error("Kullanım: npm run verify:shift [-- --sustained]");
const sustained = args.has("--sustained"),
  visits = sustained ? 25 : 2,
  intervalMs = sustained ? 4 * 60_000 : 0;
const startedAt = new Date(),
  stamp = startedAt.toISOString().replaceAll(":", "-");
const output = path.join(
  root,
  "test-results",
  "shift",
  stamp + "-" + process.pid + ".json",
);
const state = {
  startedAt: startedAt.toISOString(),
  updatedAt: startedAt.toISOString(),
  state: "starting",
  simulatedData: true,
  liveProviderCalls: 0,
  mode: sustained ? "sustained" : "quick",
  target: visits,
  completed: 0,
  verifiedReceiptReplays: 0,
  reusedTablesAfterRealCooldown: 0,
  staffSessionRestarts: 0,
  checkpoints: [],
};
async function persist(status) {
  state.state = status;
  state.updatedAt = new Date().toISOString();
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output + ".tmp", JSON.stringify(state, null, 2) + "\n", {
    mode: 0o600,
  });
  await rename(output + ".tmp", output);
}
const stop = new AbortController();
let service;
const onStop = () => stop.abort();
process.once("SIGINT", onStop);
process.once("SIGTERM", onStop);
async function closeService() {
  if (!service || service.exitCode !== null || service.signalCode !== null)
    return;
  const child = service;
  const done = once(child, "exit");
  child.kill("SIGTERM");
  const t = setTimeout(() => child.kill("SIGKILL"), 6000);
  t.unref();
  try {
    await done;
  } finally {
    clearTimeout(t);
  }
}
const totals = () => ({ count: 0, principalCents: 0, tipCents: 0 });
const add = (bucket, principal, tip) => {
  bucket.count++;
  bucket.principalCents += principal;
  bucket.tipCents += tip;
};
const day = () =>
  new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Istanbul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
const days = new Map();
const asCents = (n) => Math.round(Number(n) * 100);
async function main() {
  const url = await requireEmptyTestDb(
    process.env.SHIFT_DATABASE_URL,
    /^\/odeme_(team|shift)_test(?:_[A-Za-z0-9_]+)?$/,
  );
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise((r) => probe.close(r));
  const base = "http://127.0.0.1:" + port;
  const env = {
    ...process.env,
    DATABASE_URL: url,
    NODE_ENV: "test",
    BIND_ADDRESS: "127.0.0.1",
    PORT: String(port),
    PAYMENT_PROVIDER: "mock-stripe",
    IYZICO_API_KEY: "",
    IYZICO_SECRET_KEY: "",
    TRUST_PROXY: "false",
    CORS_ORIGIN: base,
    LOG_LEVEL: "warn",
    STAFF_PASSWORD: randomBytes(24).toString("base64url"),
  };
  // No DSNs, cookies, QR capabilities or credentials in output (including seed output).
  const run = (cwd, argv, label) => {
    const r = spawnSync(process.execPath, argv, {
      cwd,
      env,
      stdio: "ignore",
      timeout: 120_000,
    });
    if (r.error || r.status !== 0) throw new Error(label + " başarısız.");
  };
  run(
    root,
    ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    "Şema",
  );
  run(root, ["node_modules/prisma/build/index.js", "generate"], "Prisma");
  run(serverRoot, ["--import", "tsx", "src/seed.ts"], "Sentetik veri");
  run(
    serverRoot,
    [
      "--import",
      "tsx",
      "src/cli/staff.ts",
      "create",
      "demo-restaurant",
      "vardiya-kasa",
      "CASHIER",
      "Deneme Kasiyeri",
    ],
    "Kasa hesabı",
  );
  run(
    serverRoot,
    ["node_modules/typescript/bin/tsc", "-p", "tsconfig.json"],
    "API derleme",
  );
  async function startService() {
    service = spawn(process.execPath, ["dist/index.js"], {
      cwd: serverRoot,
      env,
      stdio: "ignore",
    });
    for (let n = 0; n < 120; n++) {
      if (service.exitCode !== null || service.signalCode !== null)
        throw new Error("API başlatılamadı.");
      try {
        const r = await fetch(base + "/ready", {
          signal: AbortSignal.timeout(1500),
        });
        if (r.status === 200 && (await r.json()).ok) return;
      } catch {}
      await wait(100, undefined, { signal: stop.signal });
    }
    throw new Error("API hazır değil.");
  }
  await startService();
  const client = () => ({ cookie: "" });
  async function req(
    c,
    p,
    {
      body,
      status = 200,
      label = "yerel istek",
      method = body ? "POST" : "GET",
    } = {},
  ) {
    const r = await fetch(base + p, {
      method,
      signal: AbortSignal.any([AbortSignal.timeout(15_000), stop.signal]),
      headers: {
        "X-Requested-With": "restaurant-app",
        Origin: base,
        ...(c.cookie ? { Cookie: c.cookie } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (r.status !== status)
      throw new Error(
        label + ": HTTP " + r.status + " (beklenen " + status + ").",
      );
    const cookie = r.headers.getSetCookie().find((s) => s.includes("="));
    if (cookie) c.cookie = cookie.split(";", 1)[0];
    return await r.json();
  }
  const staff = client();
  await req(staff, "/api/staff/login", {
    body: {
      restaurantSlug: "demo-restaurant",
      username: "vardiya-kasa",
      password: env.STAFF_PASSWORD,
    },
    label: "Personel girişi",
  });
  const used = new Set();
  let lastReceipt;
  const start = Date.now();
  state.firstVisitAt = new Date(start).toISOString();
  await persist("running");
  for (let n = 0; n < visits; n++) {
    const next = start + n * intervalMs;
    if (next > Date.now())
      await wait(next - Date.now(), undefined, { signal: stop.signal });
    assert.ok(!stop.signal.aborted);
    if (n === Math.floor(visits / 2)) {
      await closeService();
      await startService();
      const restored = await req(staff, "/api/staff/session", {
        label: "Yeniden başlatma sonrası personel",
      });
      assert.equal(restored.staff.username, "vardiya-kasa");
      state.staffSessionRestarts++;
    }
    if (lastReceipt) {
      const replay = await req(
        lastReceipt.guest,
        "/api/payments/" + lastReceipt.id + "/status",
        { label: "Kapalı ziyaret makbuzu" },
      );
      assert.equal(replay.status, "SUCCESS");
      assert.equal(replay.isTest, true);
      state.verifiedReceiptReplays++;
    }
    const today = day();
    if (!days.has(today))
      days.set(today, { cash: totals(), terminal: totals(), demo: totals() });
    const expected = days.get(today),
      tableId = "table-" + (sustained ? 1 : n + 1);
    const table = await req(staff, "/api/admin/tables/" + tableId, {
      label: "Masa durumu",
    });
    assert.equal(
      table.status,
      "AVAILABLE",
      "Normal temizlik süresinden sonra masa boş olmalı.",
    );
    if (used.has(tableId)) state.reusedTablesAfterRealCooldown++;
    used.add(tableId);
    const guest = client();
    await req(guest, "/api/tables/" + encodeURIComponent(table.qrToken), {
      label: "Yerel QR ziyareti",
    });
    const qty = 1 + (n % 3),
      subtotal = 6500 * qty;
    const request = await req(guest, "/api/order-requests", {
      status: 201,
      body: {
        tableId: table.qrToken,
        requestKey: randomUUID(),
        items: [{ menuItemId: "menu-lahmacun", quantity: qty }],
      },
      label: "Sipariş",
    });
    await req(staff, "/api/order-requests/" + request.id + "/approve", {
      body: {},
      label: "Sipariş onayı",
    });
    const { activeOrder } = await req(
      guest,
      "/api/tables/" + encodeURIComponent(table.qrToken),
      { label: "Adisyon" },
    );
    assert.equal(asCents(activeOrder.remaining), subtotal);
    const part = 1000 + n,
      tip = n % 2 ? 0 : 100;
    const quoteInput = {
      orderId: activeOrder.id,
      type: "AMOUNT_SPLIT",
      amount: part / 100,
      tipAmount: tip / 100,
    };
    const quote = await req(guest, "/api/payments/quote", {
      body: quoteInput,
      label: "Sunucu teklifi",
    });
    assert.equal(quote.checkoutMode, "TEST");
    assert.equal(quote.totalMinor, part + tip);
    const startPayment = await req(guest, "/api/payments/initiate", {
      status: 201,
      body: {
        ...quoteInput,
        checkoutMode: "TEST",
        idempotencyKey: randomUUID(),
      },
      label: "Yerel simülasyon",
    });
    const p = await req(guest, "/api/payments/confirm", {
      body: { paymentId: startPayment.payment.id },
      label: "Simüle onay",
    });
    assert.equal(p.status, "SUCCESS");
    assert.equal(p.isTest, true);
    add(expected.demo, part, tip);
    lastReceipt = { guest, id: p.id };
    const cashAmount = 2000 + n,
      posAmount = subtotal - part - cashAmount,
      cashTip = n % 3 === 0 ? 75 : 0;
    const postTender = (body) =>
      req(staff, "/api/admin/tables/" + tableId + "/cash-settle", {
        status: 201,
        body,
        label: "Sentetik kasa kaydı",
      });
    const payload = {
      orderId: activeOrder.id,
      method: "CASH",
      expectedRemainingCents: subtotal - part,
      amountCents: cashAmount,
      tipCents: cashTip,
      idempotencyKey: randomUUID(),
    };
    const cash = await postTender(payload);
    assert.equal(cash.status, "SUCCESS");
    assert.equal(asCents(cash.amount), cashAmount);
    assert.equal((await postTender(payload)).id, cash.id);
    add(expected.cash, cashAmount, cashTip);
    const pos = await postTender({
      orderId: activeOrder.id,
      method: "TERMINAL",
      expectedRemainingCents: posAmount,
      idempotencyKey: randomUUID(),
    });
    assert.equal(pos.status, "SUCCESS");
    add(expected.terminal, posAmount, 0);
    const closed = await req(staff, "/api/admin/tables/" + tableId, {
      label: "Masayı kapatma",
    });
    assert.equal(closed.status, "CLEANING");
    if (day() !== today)
      throw new Error(
        "Ziyaret Türkiye gece yarısını kesti; vardiyayı yeni güne ayrı başlatın.",
      );
    const report = await req(staff, "/api/admin/reports/closing?day=" + today, {
      label: "Kasa kanallarının uzlaşması",
    });
    const actual = Object.fromEntries(
      report.buckets.map((b) => [b.channel, b]),
    );
    for (const [ch, b] of Object.entries(expected)) {
      for (const f of ["count", "principalCents", "tipCents"])
        assert.equal(actual[ch][f], b[f], ch + " " + f);
    }
    assert.equal(report.openAttempts, 0);
    assert.equal(
      report.recordedGrossCents,
      expected.cash.principalCents +
        expected.cash.tipCents +
        expected.terminal.principalCents,
    );
    state.completed++;
    state.checkpoints.push({
      visit: n + 1,
      at: new Date().toISOString(),
      businessDay: today,
      recordedGrossCents: report.recordedGrossCents,
      demoGrossCents: actual.demo.grossCents,
      openAttempts: report.openAttempts,
    });
    await persist("running");
    console.log(
      "Vardiya: %d/%d ziyaret; kasa ve deneme toplamları ayrı doğrulandı.",
      state.completed,
      visits,
    );
  }
  await persist("passed");
}
try {
  await main();
  console.log("PASS: sentetik vardiya ve kayıt tutarlılığı.");
} catch (e) {
  await persist(stop.signal.aborted ? "interrupted" : "failed");
  console.error(e?.message ?? "Vardiya doğrulanamadı.");
  process.exitCode = 1;
} finally {
  await closeService();
  process.removeListener("SIGINT", onStop);
  process.removeListener("SIGTERM", onStop);
}
