// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/shell/sellerOverviewCounts.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { resolveSellerPendingOrdersCount } from "../../../lib/a8-types.ts";
import {
  applyOverviewOrderStatusTransition,
  normalizeOverviewOrderStatus,
  resolveOverviewOrdersCta,
  resolveSellerOverviewOrderCounts,
  shouldCollapseSetupGuideByDefault,
  shouldShowSetupGuide,
} from "./sellerOverviewCounts.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));

test("L1: resolveSellerOverviewOrderCounts prefers status_counts even when larger than loaded orders array", () => {
  // Reproduces L1 on Bạch Đằng: 100 loaded orders only contain 12 CONFIRMED + 7 PREPARING (19),
  // whereas server status_counts reports 50 CONFIRMED + 26 PREPARING (76) across 240 total orders.
  const loadedOrders = [
    ...Array.from({ length: 12 }, () => ({ status: "CONFIRMED" })),
    ...Array.from({ length: 7 }, () => ({ status: "PREPARING" })),
    ...Array.from({ length: 81 }, () => ({ status: "DELIVERED" })),
  ];
  const statusCounts = [
    { status: "CONFIRMED", count: 50 },
    { status: "PREPARING", count: 26 },
    { status: "DELIVERED", count: 150 },
    { status: "CANCELLED", count: 14 },
  ];

  const counts = resolveSellerOverviewOrderCounts(loadedOrders, statusCounts, 240);
  assert.deepEqual(counts, {
    confirmed: 50,
    preparing: 26,
    pendingTotal: 76,
    total: 240,
  });

  // Must match sidebar pendingOrdersCount derived via resolveSellerPendingOrdersCount
  const sidebarPending = resolveSellerPendingOrdersCount({
    items: loadedOrders,
    status_counts: statusCounts,
  });
  assert.equal(counts.confirmed + counts.preparing, sidebarPending);
});

test("L1: resolveSellerOverviewOrderCounts falls back to loaded orders when status_counts is missing or empty", () => {
  const orders = [
    { status: "confirmed" },
    { status: "CONFIRMED" },
    { status: "PREPARING" },
    { status: "SHIPPING" },
  ];
  assert.deepEqual(resolveSellerOverviewOrderCounts(orders, null), {
    confirmed: 2,
    preparing: 1,
    pendingTotal: 3,
    total: 4,
  });
  assert.deepEqual(resolveSellerOverviewOrderCounts(orders, [], 15), {
    confirmed: 2,
    preparing: 1,
    pendingTotal: 3,
    total: 15,
  });
});

test("L1: applyOverviewOrderStatusTransition updates counts cleanly on quick actions", () => {
  const base = [
    { status: "CONFIRMED", count: 50 },
    { status: "PREPARING", count: 26 },
  ];
  const afterConfirm = applyOverviewOrderStatusTransition(base, "CONFIRMED", "PREPARING");
  assert.deepEqual(afterConfirm, [
    { status: "CONFIRMED", count: 49 },
    { status: "PREPARING", count: 27 },
  ]);

  const afterShip = applyOverviewOrderStatusTransition(afterConfirm, "PREPARING", "SHIPPING");
  assert.deepEqual(afterShip, [
    { status: "CONFIRMED", count: 49 },
    { status: "PREPARING", count: 26 },
    { status: "SHIPPING", count: 1 },
  ]);

  assert.equal(applyOverviewOrderStatusTransition(null, "CONFIRMED", "PREPARING"), null);
});

test("L1: ORDER_STATUS_ prefixed statuses are normalized in counts and transitions", () => {
  assert.equal(normalizeOverviewOrderStatus("ORDER_STATUS_CONFIRMED"), "CONFIRMED");
  assert.equal(normalizeOverviewOrderStatus("  order_status_preparing  "), "PREPARING");

  const countsFromPrefixedStatusCounts = resolveSellerOverviewOrderCounts(
    [{ status: "ORDER_STATUS_DELIVERED" }],
    [
      { status: "ORDER_STATUS_CONFIRMED", count: 14 },
      { status: "ORDER_STATUS_PREPARING", count: 6 },
      { status: "ORDER_STATUS_DELIVERED", count: 30 },
    ],
    50
  );
  assert.deepEqual(countsFromPrefixedStatusCounts, {
    confirmed: 14,
    preparing: 6,
    pendingTotal: 20,
    total: 50,
  });

  const countsFromPrefixedOrders = resolveSellerOverviewOrderCounts(
    [
      { status: "ORDER_STATUS_CONFIRMED" },
      { status: "ORDER_STATUS_CONFIRMED" },
      { status: "ORDER_STATUS_PREPARING" },
    ],
    null
  );
  assert.deepEqual(countsFromPrefixedOrders, {
    confirmed: 2,
    preparing: 1,
    pendingTotal: 3,
    total: 3,
  });

  const transitioned = applyOverviewOrderStatusTransition(
    [
      { status: "ORDER_STATUS_CONFIRMED", count: 14 },
      { status: "ORDER_STATUS_PREPARING", count: 6 },
    ],
    "ORDER_STATUS_CONFIRMED",
    "ORDER_STATUS_PREPARING"
  );
  assert.deepEqual(transitioned, [
    { status: "CONFIRMED", count: 13 },
    { status: "PREPARING", count: 7 },
  ]);
});

test("L1/L2: resolveOverviewOrdersCta renders navigation CTA without batch-confirm wording", () => {
  assert.deepEqual(resolveOverviewOrdersCta(76), {
    label: "Xem 76 đơn cần xử lý",
    href: "/seller/orders?status=CONFIRMED",
  });
  assert.deepEqual(resolveOverviewOrdersCta(1234), {
    label: "Xem 1.234 đơn cần xử lý",
    href: "/seller/orders?status=CONFIRMED",
  });
  assert.deepEqual(resolveOverviewOrdersCta(0), {
    label: "Xem đơn hàng",
    href: "/seller/orders",
  });
  assert.deepEqual(resolveOverviewOrdersCta(-5), {
    label: "Xem đơn hàng",
    href: "/seller/orders",
  });
});

test("C1: SetupGuide visibility and default-collapsed decision rules", () => {
  assert.equal(shouldShowSetupGuide(true, false), true);
  assert.equal(shouldShowSetupGuide(true, true), false);
  assert.equal(shouldShowSetupGuide(false, false), false);

  assert.equal(shouldCollapseSetupGuideByDefault(0, false), false);
  assert.equal(shouldCollapseSetupGuideByDefault(1, false), true);
  assert.equal(shouldCollapseSetupGuideByDefault(2, false), true);
  assert.equal(shouldCollapseSetupGuideByDefault(3, true), false);
});

test("L1 & C1: SellerOverviewPage requests status_counts and SellerOverviewClient places today queue first", () => {
  const pageSrc = readFileSync(resolve(__dirname, "../../../app/(seller)/seller/page.tsx"), "utf8");
  const clientSrc = readFileSync(resolve(__dirname, "../SellerOverviewClient.tsx"), "utf8");
  const setupGuideSrc = readFileSync(resolve(__dirname, "../../../components/app/SetupGuide.tsx"), "utf8");

  assert.ok(
    pageSrc.includes("loadSellerOrders(100, 1, true)"),
    "Overview page must load orders with includeStatusCounts=true"
  );
  assert.ok(
    pageSrc.includes("initialOrderStatusCounts"),
    "Overview page must pass initialOrderStatusCounts to SellerOverviewClient"
  );

  // Order check: PageHeader -> Hôm nay cần làm gì? -> SetupGuide -> SellerSiteStatus -> loading/error/empty
  const pageHeaderIdx = clientSrc.indexOf("<PageHeader");
  const todayIdx = clientSrc.indexOf("Hôm nay cần làm gì?");
  const setupIdx = clientSrc.indexOf('title="Hướng dẫn thiết lập"');
  const siteStatusIdx = clientSrc.indexOf("<SellerSiteStatus");
  const loadingStateIdx = clientSrc.indexOf('uiState === "loading"');
  const errorStateIdx = clientSrc.indexOf('uiState === "error"');
  assert.ok(pageHeaderIdx > 0 && todayIdx > pageHeaderIdx, "Today queue follows PageHeader");
  assert.ok(setupIdx > todayIdx, "SetupGuide appears after Today queue");
  assert.ok(siteStatusIdx > setupIdx, "SellerSiteStatus appears after SetupGuide");
  assert.ok(
    loadingStateIdx > siteStatusIdx && errorStateIdx > siteStatusIdx,
    "SellerSiteStatus renders outside loading/error/empty state branches"
  );

  // SetupGuide uses native optional defaultCollapsed prop (Overview never mutates localStorage directly)
  assert.equal(
    clientSrc.includes("localStorage"),
    false,
    "SellerOverviewClient must delegate SetupGuide persistence cleanly without writing localStorage"
  );
  assert.ok(
    clientSrc.includes("defaultCollapsed={collapseSetupByDefault}"),
    "SellerOverviewClient must pass defaultCollapsed prop to SetupGuide"
  );
  assert.ok(
    setupGuideSrc.includes("defaultCollapsed?: boolean"),
    "SetupGuide must expose optional defaultCollapsed prop"
  );
  assert.ok(
    setupGuideSrc.includes("defaultCollapsed = false"),
    "SetupGuide defaultCollapsed must default to false to preserve existing callers"
  );
  assert.ok(
    setupGuideSrc.includes('if (saved === "collapsed") return false;') &&
      setupGuideSrc.includes('if (saved === "expanded") return true;') &&
      setupGuideSrc.includes("return !defaultCollapsed;"),
    "SetupGuide must let saved user preference win over defaultCollapsed"
  );

  assert.equal(
    clientSrc.includes("Chuẩn bị hàng ("),
    false,
    "Overview primary CTA must not use 'Chuẩn bị hàng'"
  );
  assert.ok(
    clientSrc.includes("Yêu cầu trả hàng/hoàn tiền"),
    "Overview returns card uses standard glossary term"
  );
  assert.ok(
    clientSrc.includes('href: "/seller/chat"'),
    "Overview today queue includes unread chat card linking to /seller/chat"
  );
});
