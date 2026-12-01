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
  orderCount: number;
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
 * without truncating the selected 7/30/90-day or custom window.
 */
export function buildAdminReportDailySeries(
  daily: readonly AdminReportDailyInput[] | null | undefined
): AdminOverviewDailyPoint[] {
  if (!daily || daily.length === 0) return [];
  return daily.map((d) => ({
    label: formatIsoDayMonth(d.date),
    gmv: d.gmv_vnd,
    orderCount: d.order_count,
  }));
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
