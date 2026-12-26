import type { ReportOverviewDto, ReportRange } from "../../api/admin-reports";
import {
  csvDocument,
  decimalCents,
  spreadsheetText,
} from "../closing/closing-csv";

export type ReportSection =
  "summary" | "days" | "methods" | "products" | "tables";
const filenames: Record<ReportSection, string> = {
  summary: "ozet",
  days: "gunluk-tahsilat",
  methods: "odeme-turleri",
  products: "urunler",
  tables: "masa-performansi",
};
const cash = (lira: number) => {
  if (!Number.isFinite(lira) || lira < 0)
    throw new RangeError("Geçersiz rapor tutarı.");
  const cents = Math.round(lira * 100);
  if (cents / 100 !== lira) throw new RangeError("Geçersiz kuruş hassasiyeti.");
  return decimalCents(cents);
};

/** Export the already-loaded report, not the edited date controls or a second API query. */
export function reportCsv(
  data: ReportOverviewDto,
  range: ReportRange,
  section: ReportSection,
) {
  let columns: string[];
  let rows: (string | number)[][];
  switch (section) {
    case "summary": {
      const s = data.summary;
      columns = [
        "Adisyon tahsilatı (TL, bahşiş hariç)",
        "Gönüllü bahşiş (TL)",
        "Ödeme sayısı",
        "Ödeme alan adisyon sayısı",
        "Adisyon başına (TL)",
        "Kapanan adisyon sayısı",
        "Kapanan adisyonların indirimi (TL)",
        "Geçmiş servis bedeli (TL)",
      ];
      rows = [
        [
          cash(s.totalRevenue),
          cash(s.tipTotal),
          s.paymentCount,
          s.orderCount,
          cash(s.averageCheck),
          s.closedOrderCount,
          cash(s.discountTotal),
          cash(s.serviceFeeTotal),
        ],
      ];
      break;
    }
    case "days":
      columns = [
        "Gün (TSİ)",
        "Ödeme sayısı",
        "Adisyon tahsilatı (TL)",
        "Bahşiş (TL)",
      ];
      rows = data.days.map((r) => [
        spreadsheetText(r.date),
        r.paymentCount,
        cash(r.totalRevenue),
        cash(r.tipTotal),
      ]);
      break;
    case "methods":
      columns = ["Yöntem", "Ödeme sayısı", "Adisyona uygulanan (TL)"];
      rows = data.methods.map((r) => [
        spreadsheetText(r.label),
        r.count,
        cash(r.total),
      ]);
      break;
    case "products":
      columns = ["Ürün", "Adet", "İndirim öncesi tutar (TL)"];
      rows = data.products.map((r) => [
        spreadsheetText(r.name),
        r.quantity,
        cash(r.revenue),
      ]);
      break;
    case "tables":
      columns = [
        "Masa kodu",
        "Masa adı",
        "Ödeme alınan ziyaret",
        "Ödeme sayısı",
        "Adisyon tahsilatı (TL)",
        "Ziyaret başına (TL)",
      ];
      rows = data.tables.map((r) => [
        spreadsheetText(r.tableCode),
        spreadsheetText(r.tableName ?? ""),
        r.sessionCount,
        r.paymentCount,
        cash(r.revenue),
        cash(r.averageCheck),
      ]);
      break;
  }
  const header = ["Başlangıç (TSİ)", "Bitiş (TSİ, dahil)", ...columns];
  const period = [spreadsheetText(range.from), spreadsheetText(range.to)];
  return {
    csv: csvDocument([header, ...rows.map((row) => [...period, ...row])]),
    filename: `rapor-${filenames[section]}-${range.from}-${range.to}.csv`,
  };
}
