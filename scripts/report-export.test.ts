import test from "node:test";
import assert from "node:assert/strict";
import type { ReportOverviewDto } from "../src/api/admin-reports";
import {
  reportCsv,
  type ReportSection,
} from "../src/features/reports/report-csv";

const range = { from: "2026-12-01", to: "2026-12-26" };
const report: ReportOverviewDto = {
  summary: {
    from: "2026-11-30T21:00:00Z",
    to: "2026-12-26T20:59:59.999Z",
    totalRevenue: 100.29,
    tipTotal: 0.07,
    closedOrderCount: 1,
    paymentCount: 2,
    orderCount: 1,
    averageCheck: 100.29,
    discountTotal: 10.01,
    serviceFeeTotal: 0,
  },
  days: [
    {
      date: "2026-12-26",
      totalRevenue: 100.29,
      tipTotal: 0.07,
      paymentCount: 2,
    },
  ],
  methods: [
    {
      provider: "register-cash",
      type: "AMOUNT_SPLIT",
      label: "Nakit / kısmi ödeme",
      count: 2,
      total: 100.29,
    },
  ],
  products: [
    {
      menuItemId: "synthetic-item",
      name: 'Çay; "demli"',
      quantity: 3,
      revenue: 110.3,
    },
    { menuItemId: null, name: "\t=1+1", quantity: 1, revenue: 0 },
  ],
  tables: [
    {
      tableId: "synthetic-table",
      tableCode: "+1",
      tableName: "@formül",
      sessionCount: 1,
      paymentCount: 2,
      revenue: 100.29,
      averageCheck: 100.29,
    },
  ],
};
const sections: ReportSection[] = [
  "summary",
  "days",
  "methods",
  "products",
  "tables",
];
test("all five exports are distinct Excel-friendly files with loaded period and exact pennies", () => {
  const outputs = sections.map((section) => reportCsv(report, range, section));
  assert.equal(new Set(outputs.map((file) => file.filename)).size, 5);
  for (const { csv, filename } of outputs) {
    assert.ok(csv.startsWith("\uFEFF"));
    assert.ok(csv.includes("\r\n"));
    assert.match(filename, /^rapor-[a-z-]+-2026-12-01-2026-12-26\.csv$/);
    assert.ok(csv.includes('"2026-12-01";"2026-12-26"'));
    assert.ok(!csv.includes("synthetic-"));
  }
  assert.match(
    outputs[0].csv,
    /"100,29";"0,07";"2";"1";"100,29";"1";"10,01";"0,00"/,
  );
  assert.match(outputs[1].csv, /"2026-12-26";"2";"100,29";"0,07"/);
  assert.match(outputs[2].csv, /"Nakit \/ kısmi ödeme";"2";"100,29"/);
  assert.match(outputs[3].csv, /"Çay; ""demli""";"3";"110,30"/);
  assert.match(outputs[3].csv, /"'\t=1\+1";"1";"0,00"/);
  assert.match(outputs[4].csv, /"'\+1";"'@formül";"1";"2";"100,29";"100,29"/);
});
test("empty breakdowns contain just their real header, no synthetic zero row", () => {
  const empty = { ...report, days: [], methods: [], products: [], tables: [] };
  for (const section of sections.slice(1)) {
    const { csv } = reportCsv(empty, range, section);
    assert.equal(csv.split("\r\n").length, 1);
    assert.ok(csv.includes("Başlangıç"));
  }
});
test("malformed amounts cannot be exported as plausible currency", () => {
  for (const totalRevenue of [
    NaN,
    Infinity,
    -1,
    0.001,
    Number.MAX_SAFE_INTEGER,
  ]) {
    const invalid = { ...report, summary: { ...report.summary, totalRevenue } };
    assert.throws(() => reportCsv(invalid, range, "summary"), RangeError);
  }
});
