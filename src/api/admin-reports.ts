import { fetchJSON } from './client';

export type ReportRange = { from: string; to: string };

export type ReportSummaryDto = {
  from: string;
  to: string;
  totalRevenue: number;
  tipTotal: number;
  closedOrderCount: number;
  paymentCount: number;
  orderCount: number;
  averageCheck: number;
  discountTotal: number;
  serviceFeeTotal: number;
};

export type DailyRevenueDto = {
  date: string;
  totalRevenue: number;
  tipTotal: number;
  paymentCount: number;
};

export type ProductSalesDto = {
  menuItemId?: string | null;
  name: string;
  quantity: number;
  revenue: number;
};

export type TablePerformanceDto = {
  tableId: string;
  tableCode: string;
  tableName?: string | null;
  sessionCount: number;
  paymentCount: number;
  revenue: number;
  averageCheck: number;
};

export type PaymentMethodDto = {
  provider: string;
  type: string;
  label: string;
  count: number;
  total: number;
};

export type ReportOverviewDto = {
  summary: ReportSummaryDto;
  days: DailyRevenueDto[];
  products: ProductSalesDto[];
  tables: TablePerformanceDto[];
  methods: PaymentMethodDto[];
};

export function getReportOverview(range: ReportRange,signal:AbortSignal) {
  return fetchJSON<ReportOverviewDto>('/api/admin/reports/overview'+buildQuery(range),{signal});
}

function buildQuery(range: ReportRange) {
  return `?fromDay=${encodeURIComponent(range.from)}&toDay=${encodeURIComponent(range.to)}`;
}


export async function getReportSummary(range: ReportRange) {
  return fetchJSON<ReportSummaryDto>(`/api/admin/reports/summary${buildQuery(range)}`);
}

export async function getDailyRevenue(range: ReportRange) {
  return fetchJSON<DailyRevenueDto[]>(`/api/admin/reports/daily-revenue${buildQuery(range)}`);
}

export async function getProductSales(range: ReportRange) {
  return fetchJSON<ProductSalesDto[]>(`/api/admin/reports/product-sales${buildQuery(range)}`);
}

export async function getTablePerformance(range: ReportRange) {
  return fetchJSON<TablePerformanceDto[]>(`/api/admin/reports/table-performance${buildQuery(range)}`);
}

export async function getPaymentMethods(range: ReportRange) {
  return fetchJSON<PaymentMethodDto[]>(`/api/admin/reports/payment-methods${buildQuery(range)}`);
}
