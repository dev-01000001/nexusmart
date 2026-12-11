export interface PaginatedCountSource {
  items?: readonly unknown[];
  total?: number | null;
}

export interface AdminOverviewCapabilities {
  canShops?: boolean;
  canProducts?: boolean;
  canReturns?: boolean;
  canOrders?: boolean;
  canLedger?: boolean;
  canAudit?: boolean;
}

export interface AdminOverviewCountsInput {
  activeShops?: PaginatedCountSource | null;
  pendingShops?: PaginatedCountSource | null;
  pendingProducts?: PaginatedCountSource | null;
  escalatedReturns?: PaginatedCountSource | null;
  needsReviewOrders?: PaginatedCountSource | null;
  auditLogs?: PaginatedCountSource | null;
  isLedgerBalanced?: boolean;
  capabilities?: AdminOverviewCapabilities;
}

export interface AdminOverviewCounts {
  activeShopsTotal: number;
  pendingShopsTotal: number;
  pendingProductsTotal: number;
  escalatedReturnsTotal: number;
  needsReviewTotal: number;
  auditLogsTotal: number;
  ledgerIssueCount: number;
  pendingQueueTotal: number;
}

/**
 * Extracts the server-reported total from a paginated gateway response.
 * Never falls back to `items.length` so page sizes are never mistaken for totals.
 */
export function extractPaginatedTotal(source?: PaginatedCountSource | null): number {
  if (!source || typeof source.total !== "number" || !Number.isFinite(source.total)) {
    return 0;
  }
  if (source.total <= 0) {
    return 0;
  }
  return Math.trunc(source.total);
}

/**
 * Computes admin overview summary counts strictly from API `total` fields and role capabilities.
 */
export function computeAdminOverviewCounts(input: AdminOverviewCountsInput): AdminOverviewCounts {
  const caps = input.capabilities ?? {};
  const canShops = caps.canShops ?? true;
  const canProducts = caps.canProducts ?? true;
  const canReturns = caps.canReturns ?? true;
  const canOrders = caps.canOrders ?? true;
  const canLedger = caps.canLedger ?? true;
  const canAudit = caps.canAudit ?? true;

  const activeShopsTotal = canShops ? extractPaginatedTotal(input.activeShops) : 0;
  const pendingShopsTotal = canShops ? extractPaginatedTotal(input.pendingShops) : 0;
  const pendingProductsTotal = canProducts ? extractPaginatedTotal(input.pendingProducts) : 0;
  const escalatedReturnsTotal = canReturns ? extractPaginatedTotal(input.escalatedReturns) : 0;
  const needsReviewTotal = canOrders ? extractPaginatedTotal(input.needsReviewOrders) : 0;
  const auditLogsTotal = canAudit ? extractPaginatedTotal(input.auditLogs) : 0;
  const ledgerIssueCount = canLedger && input.isLedgerBalanced === false ? 1 : 0;

  const pendingQueueTotal =
    ledgerIssueCount +
    needsReviewTotal +
    escalatedReturnsTotal +
    pendingShopsTotal +
    pendingProductsTotal;

  return {
    activeShopsTotal,
    pendingShopsTotal,
    pendingProductsTotal,
    escalatedReturnsTotal,
    needsReviewTotal,
    auditLogsTotal,
    ledgerIssueCount,
    pendingQueueTotal,
  };
}

export interface AdminOverviewDailyPoint {
  label: string;
  gmv: number;
  netRevenue: number;
  commission: number;
  orderCount: number;
  completedCount: number;
  cancelledCount: number;
  newUsers: number;
  newShops: number;
}

export interface AdminReportDailyInput {
  date: string;
  gmv_vnd: number;
  net_revenue_vnd?: number;
  order_count: number;
  completed_count?: number;
  cancelled_count?: number;
  returned_count?: number;
  commission_vnd?: number;
  payment_fee_vnd?: number;
}

export interface AdminReportUserDailyInput {
  date: string;
  new_users?: number;
  new_shops?: number;
}

export type AdminChartMetricKey =
  | "gmv"
  | "net_revenue"
  | "commission"
  | "orders"
  | "completed_orders"
  | "cancelled_orders"
  | "new_users"
  | "new_shops";

export interface AdminChartMetricOption {
  key: AdminChartMetricKey;
  label: string;
  title: string;
  tooltip: string;
  unit: "vnd" | "count";
  unitSuffix: string;
  requiresUserStats?: boolean;
}

export const ADMIN_CHART_METRIC_OPTIONS: readonly AdminChartMetricOption[] = [
  {
    key: "gmv",
    label: "GMV",
    title: "Xu hướng GMV",
    tooltip: "Tổng giá trị đơn hàng hợp lệ ghi nhận theo ngày trong kỳ đang chọn.",
    unit: "vnd",
    unitSuffix: "",
  },
  {
    key: "net_revenue",
    label: "Doanh thu ròng",
    title: "Xu hướng doanh thu ròng",
    tooltip: "Doanh thu ròng sau hoàn tiền và phí của đơn hoàn tất theo ngày trong kỳ đang chọn.",
    unit: "vnd",
    unitSuffix: "",
  },
  {
    key: "commission",
    label: "Hoa hồng nền tảng",
    title: "Xu hướng hoa hồng",
    tooltip: "Phí hoa hồng nền tảng phát sinh từ đơn hoàn tất theo ngày trong kỳ đang chọn.",
    unit: "vnd",
    unitSuffix: "",
  },
  {
    key: "orders",
    label: "Số đơn hàng",
    title: "Xu hướng số đơn",
    tooltip: "Số lượng đơn hàng phát sinh mỗi ngày trong kỳ đang chọn.",
    unit: "count",
    unitSuffix: "đơn",
  },
  {
    key: "completed_orders",
    label: "Đơn hoàn tất",
    title: "Xu hướng đơn hoàn tất",
    tooltip: "Số đơn hàng hoàn tất đối soát theo ngày trong kỳ đang chọn.",
    unit: "count",
    unitSuffix: "đơn",
  },
  {
    key: "cancelled_orders",
    label: "Đơn hủy",
    title: "Xu hướng đơn hủy",
    tooltip: "Số đơn hàng bị hủy theo ngày trong kỳ đang chọn.",
    unit: "count",
    unitSuffix: "đơn",
  },
  {
    key: "new_users",
    label: "Người dùng mới",
    title: "Xu hướng người dùng mới",
    tooltip: "Số tài khoản người dùng đăng ký mới theo ngày trong kỳ đang chọn.",
    unit: "count",
    unitSuffix: "người dùng",
    requiresUserStats: true,
  },
  {
    key: "new_shops",
    label: "Cửa hàng mới",
    title: "Xu hướng cửa hàng mới",
    tooltip: "Số cửa hàng đăng ký mới theo ngày trong kỳ đang chọn.",
    unit: "count",
    unitSuffix: "cửa hàng",
    requiresUserStats: true,
  },
] as const;

export interface AdminChartMetricReportTotals {
  gmv_vnd?: number;
  net_revenue_vnd?: number;
  commission_vnd?: number;
  total_orders?: number;
  completed_orders?: number;
  cancelled_orders?: number;
  user_stats?: {
    new_users?: number;
    new_shops?: number;
    daily?: readonly AdminReportUserDailyInput[] | null;
  } | null;
}

export interface AdminChartMetricView {
  key: AdminChartMetricKey;
  label: string;
  title: string;
  tooltip: string;
  unit: "vnd" | "count";
  unitSuffix: string;
  totalValue: number;
  labels: string[];
  values: number[];
  useBar: boolean;
}

export interface AdminDailyTableRow {
  date: string;
  dateLabel: string;
  orderCount: number;
  completedCount: number;
  cancelledCount: number;
  gmvVnd: number;
  netRevenueVnd: number;
  commissionVnd: number;
  paymentFeeVnd: number;
}

export interface AdminDailyTableSummary {
  rows: AdminDailyTableRow[];
  totalOrders: number;
  totalCompleted: number;
  totalCancelled: number;
  totalGmvVnd: number;
  totalNetRevenueVnd: number;
  totalCommissionVnd: number;
  totalPaymentFeeVnd: number;
}

/** Max daily points rendered as discrete vertical bars before switching to a dense line chart. */
export const ADMIN_ORDER_BAR_MAX_POINTS = 7;

function formatIsoDayMonth(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate.trim());
  if (!m) return isoDate;
  return `${m[3]}/${m[2]}`;
}

function formatIsoFullDateVi(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate.trim());
  if (!m) return isoDate;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function safeInt(v: number | null | undefined): number {
  return typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : 0;
}

/**
 * Converts every daily point returned by `/api/admin/reports` into chart series points
 * without truncating the selected 7/30/90-day or custom window (up to 1,825 days).
 */
export function buildAdminReportDailySeries(
  daily: readonly AdminReportDailyInput[] | null | undefined,
  userStatsDaily?: readonly AdminReportUserDailyInput[] | null
): AdminOverviewDailyPoint[] {
  if (!daily || daily.length === 0) return [];
  const userByDate = new Map<string, AdminReportUserDailyInput>();
  for (const row of userStatsDaily ?? []) {
    if (row?.date) userByDate.set(row.date, row);
  }
  return daily.map((d) => {
    const u = userByDate.get(d.date);
    return {
      label: formatIsoDayMonth(d.date),
      gmv: safeInt(d.gmv_vnd),
      netRevenue: safeInt(d.net_revenue_vnd),
      commission: safeInt(d.commission_vnd),
      orderCount: safeInt(d.order_count),
      completedCount: safeInt(d.completed_count),
      cancelledCount: safeInt(d.cancelled_count),
      newUsers: safeInt(u?.new_users),
      newShops: safeInt(u?.new_shops),
    };
  });
}

/**
 * Lists chart metrics backed by the active report payload.
 * User/shop growth metrics are included only when `report.user_stats.daily` is present.
 */
export function getAvailableAdminChartMetrics(
  report: AdminChartMetricReportTotals | null | undefined
): AdminChartMetricOption[] {
  const hasUserDaily = Boolean(report?.user_stats?.daily && report.user_stats.daily.length > 0);
  return ADMIN_CHART_METRIC_OPTIONS.filter((opt) => !opt.requiresUserStats || hasUserDaily);
}

/**
 * Extracts series values, period total, and chart mode for the selected UC-A06 metric.
 */
export function buildAdminChartMetricView(
  metric: AdminChartMetricKey,
  points: readonly AdminOverviewDailyPoint[],
  report?: AdminChartMetricReportTotals | null
): AdminChartMetricView {
  const meta =
    ADMIN_CHART_METRIC_OPTIONS.find((opt) => opt.key === metric) ?? ADMIN_CHART_METRIC_OPTIONS[0];

  const values = points.map((p) => {
    switch (meta.key) {
      case "gmv":
        return p.gmv;
      case "net_revenue":
        return p.netRevenue;
      case "commission":
        return p.commission;
      case "orders":
        return p.orderCount;
      case "completed_orders":
        return p.completedCount;
      case "cancelled_orders":
        return p.cancelledCount;
      case "new_users":
        return p.newUsers;
      case "new_shops":
        return p.newShops;
    }
  });

  const sumValues = values.reduce((acc, v) => acc + v, 0);
  let totalValue = sumValues;
  if (report) {
    switch (meta.key) {
      case "gmv":
        totalValue = safeInt(report.gmv_vnd);
        break;
      case "net_revenue":
        totalValue = safeInt(report.net_revenue_vnd);
        break;
      case "commission":
        totalValue = safeInt(report.commission_vnd);
        break;
      case "orders":
        totalValue = safeInt(report.total_orders);
        break;
      case "completed_orders":
        totalValue = safeInt(report.completed_orders);
        break;
      case "cancelled_orders":
        totalValue = safeInt(report.cancelled_orders);
        break;
      case "new_users":
        totalValue = safeInt(report.user_stats?.new_users ?? sumValues);
        break;
      case "new_shops":
        totalValue = safeInt(report.user_stats?.new_shops ?? sumValues);
        break;
    }
  }

  return {
    key: meta.key,
    label: meta.label,
    title: meta.title,
    tooltip: meta.tooltip,
    unit: meta.unit,
    unitSuffix: meta.unitSuffix,
    totalValue,
    labels: points.map((p) => p.label),
    values,
    useBar: meta.unit === "count" && shouldUseOrderBarChart(points.length),
  };
}

/**
 * Builds newest-first daily breakdown rows and integer totals for the UC-A06 daily stats table.
 */
export function buildAdminDailyTableSummary(
  daily: readonly AdminReportDailyInput[] | null | undefined
): AdminDailyTableSummary {
  if (!daily || daily.length === 0) {
    return {
      rows: [],
      totalOrders: 0,
      totalCompleted: 0,
      totalCancelled: 0,
      totalGmvVnd: 0,
      totalNetRevenueVnd: 0,
      totalCommissionVnd: 0,
      totalPaymentFeeVnd: 0,
    };
  }

  const sorted = [...daily].sort((a, b) => b.date.localeCompare(a.date));
  let totalOrders = 0;
  let totalCompleted = 0;
  let totalCancelled = 0;
  let totalGmvVnd = 0;
  let totalNetRevenueVnd = 0;
  let totalCommissionVnd = 0;
  let totalPaymentFeeVnd = 0;

  const rows: AdminDailyTableRow[] = sorted.map((d) => {
    const orderCount = safeInt(d.order_count);
    const completedCount = safeInt(d.completed_count);
    const cancelledCount = safeInt(d.cancelled_count);
    const gmvVnd = safeInt(d.gmv_vnd);
    const netRevenueVnd = safeInt(d.net_revenue_vnd);
    const commissionVnd = safeInt(d.commission_vnd);
    const paymentFeeVnd = safeInt(d.payment_fee_vnd);

    totalOrders += orderCount;
    totalCompleted += completedCount;
    totalCancelled += cancelledCount;
    totalGmvVnd += gmvVnd;
    totalNetRevenueVnd += netRevenueVnd;
    totalCommissionVnd += commissionVnd;
    totalPaymentFeeVnd += paymentFeeVnd;

    return {
      date: d.date,
      dateLabel: formatIsoFullDateVi(d.date),
      orderCount,
      completedCount,
      cancelledCount,
      gmvVnd,
      netRevenueVnd,
      commissionVnd,
      paymentFeeVnd,
    };
  });

  return {
    rows,
    totalOrders,
    totalCompleted,
    totalCancelled,
    totalGmvVnd,
    totalNetRevenueVnd,
    totalCommissionVnd,
    totalPaymentFeeVnd,
  };
}

export function shouldUseOrderBarChart(pointCount: number): boolean {
  return pointCount <= ADMIN_ORDER_BAR_MAX_POINTS;
}

/** Max span accepted by GET /api/v1/admin/reports & /export per docs/contracts.md (UC-A06). */
export const MAX_ADMIN_REPORT_RANGE_DAYS = 1825;

export function formatAdminReportSeriesSubtitle(dayCount: number): string {
  const safeDays = Number.isFinite(dayCount) ? Math.max(0, Math.trunc(dayCount)) : 0;
  return `Hiển thị đủ chuỗi ${safeDays.toLocaleString("vi-VN")} ngày theo kỳ đã chọn (tối đa ${MAX_ADMIN_REPORT_RANGE_DAYS.toLocaleString("vi-VN")} ngày).`;
}

const ADMIN_ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseAdminIsoDateUtcMs(iso: string): number | null {
  const m = ADMIN_ISO_DATE_RE.exec(iso);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() + 1 !== month || dt.getUTCDate() !== day) {
    return null;
  }
  return dt.getTime();
}

export function validateAdminReportDateRange(
  fromDate: string,
  toDate: string
): { ok: true; days: number } | { ok: false; message: string } {
  const f = fromDate.trim();
  const t = toDate.trim();
  if (!ADMIN_ISO_DATE_RE.test(f) || !ADMIN_ISO_DATE_RE.test(t)) {
    return { ok: false, message: "Ngày báo cáo phải đúng định dạng YYYY-MM-DD." };
  }
  const fMs = parseAdminIsoDateUtcMs(f);
  const tMs = parseAdminIsoDateUtcMs(t);
  if (fMs === null || tMs === null) {
    return { ok: false, message: "Ngày báo cáo không hợp lệ." };
  }
  if (fMs > tMs) {
    return { ok: false, message: "Ngày bắt đầu phải trước hoặc bằng ngày kết thúc." };
  }
  const days = Math.floor((tMs - fMs) / (24 * 60 * 60 * 1000)) + 1;
  if (days > MAX_ADMIN_REPORT_RANGE_DAYS) {
    return {
      ok: false,
      message: `Khoảng thời gian báo cáo tối đa 1.825 ngày (~5 năm) (đang chọn ${days.toLocaleString("vi-VN")} ngày).`,
    };
  }
  return { ok: true, days };
}

export interface AdminPlatformProductStatsInput {
  active_products?: number | null;
  new_products_in_range?: number | null;
  pending_moderation?: number | null;
  total_products?: number | null;
}

export interface AdminPlatformProductStatsView {
  activeProducts: number;
  newProductsInRange: number;
  pendingModeration: number;
  totalProducts: number;
}

export function normalizePlatformProductStats(
  stats: AdminPlatformProductStatsInput | null | undefined
): AdminPlatformProductStatsView | null {
  if (!stats || typeof stats !== "object") return null;
  return {
    activeProducts: Math.max(0, safeInt(stats.active_products)),
    newProductsInRange: Math.max(0, safeInt(stats.new_products_in_range)),
    pendingModeration: Math.max(0, safeInt(stats.pending_moderation)),
    totalProducts: Math.max(0, safeInt(stats.total_products)),
  };
}
