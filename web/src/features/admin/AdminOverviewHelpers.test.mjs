// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/admin/AdminOverviewHelpers.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildAdminReportDailySeries,
  computeAdminOverviewCounts,
  extractPaginatedTotal,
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
