/** Start preconfigured fictional restaurant locally. This command never migrates, seeds, resets or performs a payment. */
import { spawn } from "node:child_process";
import { access } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { localDemoSettings } from "./demo-settings.mjs";
const root = fileURLToPath(new URL("../", import.meta.url)),
  server = path.join(root, "server");
const args = process.argv.slice(2);
const onlyCheck = args.length === 1 && args[0] === "--check";
const children = new Set();
const stop = new AbortController();
function finish() {
  if (!stop.signal.aborted) stop.abort();
  for (const child of children) child.kill("SIGTERM");
}
process.once("SIGINT", finish);
process.once("SIGTERM", finish);
async function bindable(port) {
  return await new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", () =>
      reject(
        new Error(
          "Port " +
            port +
            " kullanımda. Mevcut programa dokunulmadı; DEMO_API_PORT ve DEMO_SITE_PORT ile farklı portlar seçebilirsiniz.",
        ),
      ),
    );
    probe.listen(port, "127.0.0.1", () => probe.close(resolve));
  });
}
async function main() {
  if (args.length && !onlyCheck)
    throw new Error("Kullanım: npm run demo [-- --check]");
  try {
    process.loadEnvFile(path.join(server, ".env"));
  } catch (e) {
    if (e.code !== "ENOENT") throw new Error("server/.env okunamadı.");
  }
  const cfg = localDemoSettings(process.env);
  try {
    await Promise.all(
      [
        "node_modules/vite/bin/vite.js",
        "server/node_modules/tsx/package.json",
        "server/node_modules/.prisma/client/index.js",
      ].map((v) => access(path.join(root, v))),
    );
  } catch {
    throw new Error(
      "Bağımlılık/Prisma istemcisi eksik. README’deki npm ci ve prisma:generate adımlarını tamamlayın.",
    );
  }
  let db;
  try {
    const { connect } = await import("../server/scripts/db-connection.mjs");
    db = await connect(cfg.databaseUrl);
    const [row] = await db.query(
      "SELECT COUNT(*) AS total, SUM(id='restaurant-demo' AND slug='demo-restaurant') AS expected FROM restaurants",
    );
    if (Number(row.total) !== 1 || Number(row.expected) !== 1)
      throw new Error("DEMO_EXPECTED");
    const [counts] = await db.query(
      "SELECT COUNT(*) AS total FROM staff_accounts WHERE restaurantId='restaurant-demo' AND isActive=true",
    );
    if (!Number(counts.total)) throw new Error("STAFF_EXPECTED");
  } catch (e) {
    if (e.message === "DEMO_EXPECTED")
      throw new Error(
        "Bu komut yalnız tek sentetik Demo Restoran içeren bir şemayı başlatır. README’deki yerel demo kurulumuna bakın.",
      );
    if (e.message === "STAFF_EXPECTED")
      throw new Error(
        "Demo personeli yok. README’deki staff create adımıyla yerel hesabınızı oluşturun.",
      );
    throw new Error(
      "Demo veritabanı veya tabloları hazır değil. README’deki DATABASE_URL, geçişler ve seed:demo adımlarını kontrol edin.",
    );
  } finally {
    await db?.end();
  }
  if (onlyCheck) {
    console.log(
      "Hazır: yerel sentetik restoran, etkin personel ve uygulama bağımlılıkları bulundu. Hiçbir veri değişmedi.",
    );
    return;
  }
  await bindable(cfg.apiPort);
  await bindable(cfg.sitePort);
  if (stop.signal.aborted) return;
  const env = {
    ...process.env,
    NODE_ENV: "development",
    DATABASE_URL: cfg.databaseUrl,
    PAYMENT_PROVIDER: "mock-stripe",
    IYZICO_API_KEY: "",
    IYZICO_SECRET_KEY: "",
    BIND_ADDRESS: "127.0.0.1",
    PORT: String(cfg.apiPort),
    TRUST_PROXY: "false",
    CORS_ORIGIN: cfg.site,
    VITE_SOCKET_URL: cfg.api,
    VITE_API_BASE_URL: cfg.api,
    VITE_PUBLIC_APP_URL: cfg.site,
    LOG_LEVEL: "warn",
  };
  let failure;
  function run(argv, cwd, label) {
    const child = spawn(process.execPath, argv, {
      cwd,
      env,
      stdio: "inherit",
      shell: false,
    });
    children.add(child);
    child.once("error", () => {
      if (!stop.signal.aborted) {
        failure = new Error(label + " başlatılamadı.");
        finish();
      }
    });
    child.once("exit", (code) => {
      children.delete(child);
      if (!stop.signal.aborted) {
        failure = new Error(
          label + " beklenmedik biçimde kapandı (" + (code ?? "sinyal") + ").",
        );
        finish();
      }
    });
  }
  async function waitReady(url, expected) {
    for (let i = 0; i < 120 && !stop.signal.aborted; i++) {
      try {
        const resp = await fetch(url, { signal: AbortSignal.timeout(800) });
        if (resp.ok && (await expected(resp))) return true;
      } catch {}
      await delay(150);
    }
    if (stop.signal.aborted) return false;
    throw new Error(
      "Uygulama hazırlanamadı; port ve veritabanı ayarlarını kontrol edin.",
    );
  }
  run(["--import", "tsx", "src/index.ts"], server, "API");
  if (await waitReady(cfg.api + "/ready", async (r) => (await r.json()).ok)) {
    run(
      [
        "node_modules/vite/bin/vite.js",
        "--config",
        "vite.config.ts",
        "--host",
        "127.0.0.1",
        "--port",
        String(cfg.sitePort),
        "--strictPort",
      ],
      root,
      "Tarayıcı arayüzü",
    );
    if (
      await waitReady(cfg.site + "/admin/dashboard", async (r) =>
        (await r.text()).includes('id="root"'),
      )
    ) {
      console.log(
        "Yerel demo hazır: " +
          cfg.site +
          "/admin/dashboard\nKendi demo personel hesabınızla giriş yapın. Durdurmak için Ctrl+C. Gerçek ödeme yok.",
      );
      if (!stop.signal.aborted)
        await new Promise((r) =>
          stop.signal.addEventListener("abort", r, { once: true }),
        );
    }
  }
  if (failure) throw failure;
}
try {
  await main();
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  finish();
}
