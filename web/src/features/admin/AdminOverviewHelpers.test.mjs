// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/admin/AdminOverviewHelpers.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildAdminChartMetricView,
  buildAdminDailyTableSummary,
  buildAdminReportDailySeries,
  computeAdminOverviewCounts,
  extractPaginatedTotal,
  getAvailableAdminChartMetrics,
  shouldUseOrderBarChart,
} from "./AdminOverviewHelpers.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));

test("extractPaginatedTotal reads API total and never falls back to page items.length", () => {
  assert.equal(extractPaginatedTotal({ items: Array(20).fill({}), total: 4956 }), 4956);
  assert.equal(extractPaginatedTotal({ items: [{}], total: 923 }), 923);
  assert.equal(extractPaginatedTotal({ items: [], total: 0 }), 0);
  // Missing or invalid total must return 0 rather than misreporting page length.
  assert.equal(extractPaginatedTotal({ items: Array(20).fill({}) }), 0);
  assert.equal(extractPaginatedTotal({ items: Array(5).fill({}), total: null }), 0);
  assert.equal(extractPaginatedTotal({ items: Array(5).fill({}), total: -3 }), 0);
  assert.equal(extractPaginatedTotal({ items: Array(5).fill({}), total: Number.NaN }), 0);
  assert.equal(extractPaginatedTotal(null), 0);
  assert.equal(extractPaginatedTotal(undefined), 0);
});

test("computeAdminOverviewCounts uses totals across multi-page datasets (F-02 regression)", () => {
  const counts = computeAdminOverviewCounts({
    activeShops: { items: [{ id: "s-1" }], total: 923 },
    pendingShops: { items: Array(9).fill({ id: "p" }), total: 9 },
    pendingProducts: { items: Array(20).fill({ id: "prod" }), total: 4956 },
    escalatedReturns: { items: Array(20).fill({ id: "ret" }), total: 37 },
    needsReviewOrders: { items: Array(20).fill({ id: "ord" }), total: 25 },
    auditLogs: { items: Array(20).fill({ id: "log" }), total: 312 },
    isLedgerBalanced: true,
    capabilities: {
      canShops: true,
      canProducts: true,
      canReturns: true,
      canOrders: true,
      canLedger: true,
      canAudit: true,
    },
  });

  assert.equal(counts.activeShopsTotal, 923);
  assert.equal(counts.pendingShopsTotal, 9);
  assert.equal(counts.pendingProductsTotal, 4956);
  assert.equal(counts.escalatedReturnsTotal, 37);
  assert.equal(counts.needsReviewTotal, 25);
  assert.equal(counts.auditLogsTotal, 312);
  assert.equal(counts.ledgerIssueCount, 0);
  assert.equal(counts.pendingQueueTotal, 9 + 4956 + 37 + 25);
});

test("computeAdminOverviewCounts respects role capabilities and unbalanced ledger", () => {
  const counts = computeAdminOverviewCounts({
    activeShops: { items: [{}], total: 923 },
    pendingShops: { items: [{}], total: 9 },
    pendingProducts: { items: [{}], total: 4956 },
    escalatedReturns: { items: [{}], total: 4 },
    needsReviewOrders: { items: [{}], total: 2 },
    auditLogs: { items: [{}], total: 50 },
    isLedgerBalanced: false,
    capabilities: {
      canShops: false,
      canProducts: false,
      canReturns: true,
      canOrders: true,
      canLedger: true,
      canAudit: false,
    },
  });

  assert.equal(counts.activeShopsTotal, 0);
  assert.equal(counts.pendingShopsTotal, 0);
  assert.equal(counts.pendingProductsTotal, 0);
  assert.equal(counts.escalatedReturnsTotal, 4);
  assert.equal(counts.needsReviewTotal, 2);
  assert.equal(counts.auditLogsTotal, 0);
  assert.equal(counts.ledgerIssueCount, 1);
  assert.equal(counts.pendingQueueTotal, 1 + 4 + 2);
});

test("buildAdminReportDailySeries preserves full 7/30/90-day windows without truncation (qa-ops-06)", () => {
  const makeDays = (startIso, count) => {
    const startMs = Date.parse(`${startIso}T00:00:00Z`);
    return Array.from({ length: count }, (_, idx) => {
      const date = new Date(startMs + idx * 86_400_000).toISOString().slice(0, 10);
      return { date, gmv_vnd: (idx + 1) * 100_000, order_count: idx % 4 };
    });
  };

  const s7 = buildAdminReportDailySeries(makeDays("2026-11-26", 7));
  assert.equal(s7.length, 7);
  assert.equal(s7[0].label, "26/11");
  assert.equal(s7[6].label, "02/12");
  assert.equal(shouldUseOrderBarChart(s7.length), true);

  const s30 = buildAdminReportDailySeries(makeDays("2026-11-03", 30));
  assert.equal(s30.length, 30);
  assert.equal(s30[0].label, "03/11");
  assert.equal(s30[29].label, "02/12");
  assert.equal(shouldUseOrderBarChart(s30.length), false);

  const s90 = buildAdminReportDailySeries(makeDays("2026-09-04", 90));
  assert.equal(s90.length, 90);
  assert.equal(s90[0].label, "04/09");
  assert.equal(s90[89].label, "02/12");
  assert.equal(
    s90.reduce((sum, p) => sum + p.orderCount, 0),
    makeDays("2026-09-04", 90).reduce((sum, d) => sum + d.order_count, 0)
  );
  assert.equal(shouldUseOrderBarChart(s90.length), false);

  assert.deepEqual(buildAdminReportDailySeries([]), []);
  assert.deepEqual(buildAdminReportDailySeries(null), []);
});

test("AdminOverviewClient renders full selected range without slicing 14d/7d (qa-ops-06)", () => {
  const src = readFileSync(resolve(__dirname, "AdminOverviewClient.tsx"), "utf8");
  assert.equal(src.includes("report.daily.slice(-14)"), false);
  assert.equal(src.includes("dailySeries.slice(-7)"), false);
  assert.ok(src.includes("buildAdminReportDailySeries("));
  assert.ok(src.includes("shouldUseOrderBarChart("));
});

test("buildAdminDailyTableSummary sorts newest-first, sums integer VND totals, and wires daily table (UC-A06)", () => {
  const summary = buildAdminDailyTableSummary([
    {
      date: "2026-11-30",
      gmv_vnd: 500_000,
      net_revenue_vnd: 450_000,
      order_count: 2,
      completed_count: 1,
      cancelled_count: 0,
      commission_vnd: 25_000,
      payment_fee_vnd: 10_000,
    },
    {
      date: "2026-12-02",
      gmv_vnd: 1_200_000,
      net_revenue_vnd: 1_000_000,
      order_count: 5,
      completed_count: 4,
      cancelled_count: 1,
      commission_vnd: 60_000,
      payment_fee_vnd: 24_000,
    },
    {
      date: "2026-12-01",
      gmv_vnd: 0,
      net_revenue_vnd: 0,
      order_count: 0,
      completed_count: 0,
      cancelled_count: 0,
      commission_vnd: 0,
      payment_fee_vnd: 0,
    },
  ]);

  assert.deepEqual(
    summary.rows.map((r) => r.dateLabel),
    ["02/12/2026", "01/12/2026", "30/11/2026"]
  );
  assert.equal(summary.totalOrders, 7);
  assert.equal(summary.totalCompleted, 5);
  assert.equal(summary.totalCancelled, 1);
  assert.equal(summary.totalGmvVnd, 1_700_000);
  assert.equal(summary.totalNetRevenueVnd, 1_450_000);
  assert.equal(summary.totalCommissionVnd, 85_000);
  assert.equal(summary.totalPaymentFeeVnd, 34_000);

  assert.equal(buildAdminDailyTableSummary([]).rows.length, 0);

  const src = readFileSync(resolve(__dirname, "AdminOverviewClient.tsx"), "utf8");
  assert.ok(src.includes("buildAdminDailyTableSummary("));
  assert.ok(src.includes("Số liệu chi tiết theo ngày"));
});

test("UC-A06: chart metric selector merges full daily metrics including user_stats and formats totals", () => {
  const daily = [
    {
      date: "2026-11-30",
      gmv_vnd: 500_000,
      net_revenue_vnd: 440_000,
      order_count: 3,
      completed_count: 2,
      cancelled_count: 1,
      commission_vnd: 25_000,
    },
    {
      date: "2026-12-01",
      gmv_vnd: 900_000,
      net_revenue_vnd: 820_000,
      order_count: 5,
      completed_count: 4,
      cancelled_count: 0,
      commission_vnd: 45_000,
    },
  ];
  const userDaily = [
    { date: "2026-11-30", new_users: 12, new_shops: 2 },
    { date: "2026-12-01", new_users: 18, new_shops: 3 },
  ];

  const series = buildAdminReportDailySeries(daily, userDaily);
  assert.equal(series.length, 2);
  assert.equal(series[0].netRevenue, 440_000);
  assert.equal(series[1].commission, 45_000);
  assert.equal(series[1].newUsers, 18);
  assert.equal(series[1].newShops, 3);

  const withoutUserStats = getAvailableAdminChartMetrics(null);
  assert.equal(
    withoutUserStats.some((m) => m.key === "new_users"),
    false
  );
  assert.equal(
    withoutUserStats.some((m) => m.key === "gmv" || m.key === "net_revenue"),
    true
  );

  const report = {
    gmv_vnd: 1_400_000,
    net_revenue_vnd: 1_260_000,
    commission_vnd: 70_000,
    total_orders: 8,
    completed_orders: 6,
    cancelled_orders: 1,
    user_stats: {
      new_users: 30,
      new_shops: 5,
      daily: userDaily,
    },
  };
  const withUserStats = getAvailableAdminChartMetrics(report);
  assert.equal(
    withUserStats.some((m) => m.key === "new_users"),
    true
  );
  assert.equal(
    withUserStats.some((m) => m.key === "new_shops"),
    true
  );

  const netView = buildAdminChartMetricView("net_revenue", series, report);
  assert.equal(netView.unit, "vnd");
  assert.equal(netView.totalValue, 1_260_000);
  assert.deepEqual(netView.values, [440_000, 820_000]);
  assert.equal(netView.useBar, false);

  const usersView = buildAdminChartMetricView("new_users", series, report);
  assert.equal(usersView.unit, "count");
  assert.equal(usersView.totalValue, 30);
  assert.deepEqual(usersView.values, [12, 18]);
  assert.equal(usersView.useBar, true);

  const src = readFileSync(resolve(__dirname, "AdminOverviewClient.tsx"), "utf8");
  assert.ok(src.includes("getAvailableAdminChartMetrics("));
  assert.ok(src.includes("buildAdminChartMetricView("));
  assert.ok(src.includes("Chọn chỉ số biểu đồ"));
});

test("Review #9: daily breakdown table renders <table> directly inside the scroll container so sticky header/footer work", () => {
  const src = readFileSync(resolve(__dirname, "AdminOverviewClient.tsx"), "utf8");
  const start = src.indexOf("UC-A06 Daily Platform Breakdown Table");
  const end = src.indexOf("</Card>", start);
  assert.ok(start > 0 && end > start, "locate daily platform breakdown card");
  const block = src.slice(start, end);

  assert.equal(
    block.includes("<Table "),
    false,
    "daily breakdown table must not wrap inside shadcn <Table> (whose inner overflow-x-auto breaks position: sticky)"
  );
  assert.ok(
    block.includes("<table") && block.includes('aria-label="Bảng số liệu vận hành theo ngày"'),
    "daily breakdown table should render a direct <table> inside the scroll container"
  );
  assert.ok(block.includes("max-h-[360px]") && block.includes("overflow-auto"));
  assert.ok(block.includes("sticky top-0") && block.includes("sticky bottom-0"));
});
