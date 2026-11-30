// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/admin/AdminOverviewHelpers.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { computeAdminOverviewCounts, extractPaginatedTotal } from "./AdminOverviewHelpers.ts";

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
