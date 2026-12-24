/** Verify or collect only the documented PNGs from a passing, private fictional restaurant walkthrough. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url)),
  gallery = path.join(root, "docs", "screenshots");
const images = {
  "mobile-menu": "checkout-close",
  "mobile-checkout": "checkout-close",
  "operations-dashboard": "checkout-close",
  "kitchen-board": "checkout-close",
  "cashier-day-close": "checkout-close",
  "mobile-options": "menu-options",
  "mobile-register": "register-partial",
  "staff-roster": "staff-directory",
};
const outputs = Object.keys(images).map((name) => name + ".png");
const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const names = [];
async function find(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) await find(p);
    else if (entry.isFile() && outputs.includes(entry.name)) names.push(p);
  }
}
function facts(name, data) {
  assert.ok(
    data.length >= 1000 &&
      data.length < 8_000_000 &&
      data.subarray(0, 8).equals(signature) &&
      data.toString("ascii", 12, 16) === "IHDR" &&
      data.subarray(-8, -4).toString("ascii") === "IEND",
    "PNG doğrulanamadı: " + name,
  );
  const width = data.readUInt32BE(16),
    height = data.readUInt32BE(20);
  const mobile = name.startsWith("mobile-");
  assert.ok(
    width >= (mobile ? 250 : 1000) &&
      width <= (mobile ? 430 : 1600) &&
      height >= 200 &&
      height <= 8000,
    "Ekran boyutu beklenenden farklı: " + name,
  );
  return {
    file: name,
    width,
    height,
    sha256: createHash("sha256").update(data).digest("hex"),
    scenario: "tests/browser/" + images[name.slice(0, -4)] + ".spec.ts",
  };
}
async function main() {
  const args = process.argv.slice(2),
    collect = args.length === 1 && args[0] === "--collect";
  if (args.length && !collect)
    throw new Error("Kullanım: npm run docs:gallery [-- --collect]");
  const manifestFile = path.join(gallery, "capture.json");
  const expected = [];
  const bytes = new Map();
  if (collect) {
    const results = path.join(root, "test-results");
    const last = JSON.parse(
      await readFile(path.join(results, ".last-run.json"), "utf8"),
    );
    assert.ok(
      last.status === "passed" &&
        Array.isArray(last.failedTests) &&
        last.failedTests.length === 0,
      "Son Chromium doğrulaması geçmedi; galerinin üzerine yazılmadı.",
    );
    await find(results);
  }
  const readme = await readFile(path.join(root, "README.md"), "utf8");
  for (const name of outputs) {
    const matches = collect
      ? names.filter((p) => path.basename(p) === name)
      : [path.join(gallery, name)];
    assert.equal(matches.length, 1, "Eksik/çoklu ekran görüntüsü: " + name);
    const data = await readFile(matches[0]),
      row = facts(name, data);
    const spec = await readFile(path.join(root, row.scenario), "utf8");
    assert.ok(
      spec.includes(name),
      "Görselin yakalama testi bulunamadı: " + name,
    );
    assert.ok(
      readme.includes("docs/screenshots/" + name),
      "README bağlantısı yok: " + name,
    );
    bytes.set(name, data);
    expected.push(row);
  }
  if (collect) {
    for (const [name, data] of bytes)
      await writeFile(path.join(gallery, name), data);
    await writeFile(
      manifestFile,
      JSON.stringify(
        {
          source:
            "Real Chromium; isolated synthetic restaurant fixture; no live provider",
          screenshots: expected,
        },
        null,
        2,
      ) + "\n",
    );
  } else
    assert.deepEqual(
      JSON.parse(await readFile(manifestFile, "utf8")).screenshots,
      expected,
      "PNG ve yakalama kaydı uyuşmuyor.",
    );
  console.log(
    expected.length +
      " gerçek uygulama PNG dosyası, yakalama testleri ve README bağlantıları doğrulandı.",
  );
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
