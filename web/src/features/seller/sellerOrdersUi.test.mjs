// Unit tests for Seller Orders & Order Detail UI helpers (L2, L6, C2, C3, C4, C6).
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/sellerOrdersUi.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  SELLER_CANCEL_REASON_MAX_LENGTH,
  SELLER_CANCEL_REASON_OPTIONS,
  SELLER_CANCEL_REASON_OTHER,
  adjustStatusCountsOnTransition,
  aggregateSellerOrderTabCounts,
  applyShippedOrderInPlace,
  buildBulkConfirmDialogCopy,
  buildOrdersViewKey,
  buildSellerCancelReason,
  buildSellerOrdersApiQuery,
  buildSellerOrdersUrl,
  canPrintShippingLabel,
  collectPrintableBatchTrackingCodes,
  countActiveOrderFilters,
  formatBulkConfirmToast,
  formatOrderFilterButtonLabel,
  getBulkConfirmButtonState,
  mapStatusParamToFilter,
  mergeOrdersWithPinned,
  readOrderQueryParam,
  resolveShippedOrderRecord,
  selectConfirmableOrders,
  shouldHideStaleOrders,
  validateSellerCancelReason,
} from "./sellerOrdersUi.ts";

// ============================================================================
// L2: Bulk confirm eligibility, button state, dialog copy & toast
// ============================================================================

test("L2: selectConfirmableOrders only includes CONFIRMED orders without active shipment jobs", () => {
  const orders = [
    { id: "1", status: "CONFIRMED", shipment_job_status: "" },
    { id: "2", status: "CONFIRMED", shipment_job_status: "QUEUED" },
    { id: "3", status: "CONFIRMED", shipment_job_status: "FAILED" },
    { id: "4", status: "PREPARING", shipment_job_status: "" },
    { id: "5", status: "PENDING", shipment_job_status: "" },
    { id: "6", status: "SHIPPING", shipment_job_status: "" },
    { id: "7", status: "DELIVERED", shipment_job_status: "" },
    { id: "8", status: "COMPLETED", shipment_job_status: "" },
    { id: "9", status: "CANCELLED", shipment_job_status: "" },
    { id: "10", status: "RETURN_REQUESTED", shipment_job_status: "" },
    { id: "11", status: "confirmed", shipment_job_status: undefined },
  ];

  const eligible = selectConfirmableOrders(orders);
  assert.deepEqual(
    eligible.map((o) => o.id),
    ["1", "11"]
  );
});

test("L2: getBulkConfirmButtonState hides and locks button on empty page or when no CONFIRMED orders exist", () => {
  assert.deepEqual(getBulkConfirmButtonState([]), {
    count: 0,
    visible: false,
    label: "Chuẩn bị 0 đơn",
    disabled: true,
  });

  assert.deepEqual(
    getBulkConfirmButtonState([
      { status: "PREPARING" },
      { status: "CANCELLED" },
      { status: "CONFIRMED", shipment_job_status: "QUEUED" },
    ]),
    {
      count: 0,
      visible: false,
      label: "Chuẩn bị 0 đơn",
      disabled: true,
    }
  );

  assert.deepEqual(
    getBulkConfirmButtonState([
      { status: "CONFIRMED" },
      { status: "CONFIRMED" },
      { status: "SHIPPING" },
    ]),
    {
      count: 2,
      visible: true,
      label: "Chuẩn bị 2 đơn",
      disabled: false,
    }
  );

  assert.deepEqual(getBulkConfirmButtonState([{ status: "CONFIRMED" }], true), {
    count: 1,
    visible: true,
    label: "Đang cập nhật...",
    disabled: true,
  });
});

test("L2: buildBulkConfirmDialogCopy and formatBulkConfirmToast follow approved Vietnamese copy", () => {
  const pageCopy = buildBulkConfirmDialogCopy(5, "page");
  assert.equal(pageCopy.title, "Chuẩn bị 5 đơn hàng?");
  assert.equal(
    pageCopy.description,
    "5 đơn Đã xác nhận trên trang này sẽ chuyển sang Đang chuẩn bị. Khách hàng sẽ nhận thông báo."
  );
  assert.equal(pageCopy.confirmLabel, "Chuẩn bị hàng");
  assert.equal(pageCopy.cancelLabel, "Hủy");

  const selectedCopy = buildBulkConfirmDialogCopy(3, "selected");
  assert.equal(selectedCopy.title, "Chuẩn bị 3 đơn hàng?");
  assert.equal(
    selectedCopy.description,
    "3 đơn Đã xác nhận đã chọn sẽ chuyển sang Đang chuẩn bị. Khách hàng sẽ nhận thông báo."
  );

  // Zero failures branch: omit error clause completely
  assert.equal(
    formatBulkConfirmToast({ succeededCount: 4, failedOrderCodes: [] }),
    "Đã chuẩn bị 4 đơn."
  );
  assert.equal(
    formatBulkConfirmToast({ succeededCount: 1, failedOrderCodes: ["   "] }),
    "Đã chuẩn bị 1 đơn."
  );

  // Non-zero failures branch: include failed count and order codes
  assert.equal(
    formatBulkConfirmToast({
      succeededCount: 3,
      failedOrderCodes: ["NM-20261212-AAA11111", "NM-20261212-BBB22222"],
    }),
    "Đã chuẩn bị 3 đơn, 2 đơn lỗi (NM-20261212-AAA11111, NM-20261212-BBB22222)."
  );
  assert.equal(
    formatBulkConfirmToast({
      succeededCount: 0,
      failedOrderCodes: ["NM-1", "NM-2", "NM-3", "NM-4", "NM-5", "NM-6", "NM-7"],
    }),
    "Đã chuẩn bị 0 đơn, 7 đơn lỗi (NM-1, NM-2, NM-3, NM-4, NM-5 và 2 đơn khác)."
  );
});

// ============================================================================
// L6: Shipping label print eligibility across all order statuses
// ============================================================================

test("L6: canPrintShippingLabel returns true only for PREPARING and SHIPPING with tracking code", () => {
  // Printable statuses with valid tracking code
  assert.equal(canPrintShippingLabel("PREPARING", "MOCK-001"), true);
  assert.equal(canPrintShippingLabel("SHIPPING", "GHN-20261212-001"), true);
  assert.equal(canPrintShippingLabel("ORDER_STATUS_PREPARING", "MOCK-001"), true);
  assert.equal(canPrintShippingLabel("shipping", "  MOCK-002  "), true);

  // Missing or blank tracking code
  assert.equal(canPrintShippingLabel("PREPARING", ""), false);
  assert.equal(canPrintShippingLabel("PREPARING", "   "), false);
  assert.equal(canPrintShippingLabel("SHIPPING", null), false);
  assert.equal(canPrintShippingLabel("SHIPPING", undefined), false);

  // Non-printable statuses even when tracking code is present (reproduces L6 cancelled bug)
  const blockedStatuses = [
    "PENDING",
    "PENDING_PAYMENT",
    "CONFIRMED",
    "DELIVERED",
    "COMPLETED",
    "CANCELLED",
    "CANCELED",
    "RETURN_REQUESTED",
    "RETURNED",
    "REFUNDED",
    "EXPIRED",
    "PAYMENT_FAILED",
    "",
  ];
  for (const status of blockedStatuses) {
    assert.equal(
      canPrintShippingLabel(status, "MOCK-20261212-499EE3C3"),
      false,
      `expected status ${status || "(empty)"} to disallow printing shipping label`
    );
  }
  assert.equal(canPrintShippingLabel(null, "MOCK-001"), false);
  assert.equal(canPrintShippingLabel(undefined, "MOCK-001"), false);
});

test("L6: collectPrintableBatchTrackingCodes excludes CANCELLED/DELIVERED/RETURNED orders and deduplicates", () => {
  const codes = collectPrintableBatchTrackingCodes([
    { status: "CANCELLED", tracking_code: "MOCK-CANCEL-1" },
    { status: "DELIVERED", tracking_code: "MOCK-DONE-1" },
    { status: "RETURN_REQUESTED", tracking_code: "MOCK-RET-1" },
    { status: "PREPARING", tracking_code: "MOCK-PREP-1" },
    { status: "SHIPPING", tracking_code: "MOCK-SHIP-1" },
    { status: "SHIPPING", tracking_code: "MOCK-SHIP-1" },
    { status: "PREPARING", tracking_code: "   " },
  ]);
  assert.deepEqual(codes, ["MOCK-PREP-1", "MOCK-SHIP-1"]);
});

// ============================================================================
// C2: Filter counter & button label
// ============================================================================

test("C2: countActiveOrderFilters and formatOrderFilterButtonLabel count active collapsible filters", () => {
  assert.equal(countActiveOrderFilters({}), 0);
  assert.equal(
    countActiveOrderFilters({
      keyword: "  ",
      carrierCode: "all",
      paymentMethod: "all",
      salesChannel: "",
      dueBeforeDate: "",
    }),
    0
  );
  assert.equal(formatOrderFilterButtonLabel(0), "Bộ lọc");

  const active2 = countActiveOrderFilters({
    keyword: "NM-20261212-ECD4FF3D",
    carrierCode: "ghn",
    paymentMethod: "all",
    salesChannel: "",
    dueBeforeDate: "",
  });
  assert.equal(active2, 2);
  assert.equal(formatOrderFilterButtonLabel(active2), "Bộ lọc (2)");

  const activeAll5 = countActiveOrderFilters({
    keyword: "NM-1",
    carrierCode: "mock_express",
    paymentMethod: "COD",
    salesChannel: "STOREFRONT",
    dueBeforeDate: "2026-12-31",
  });
  assert.equal(activeAll5, 5);
  assert.equal(formatOrderFilterButtonLabel(activeAll5), "Bộ lọc (5)");
});

// ============================================================================
// C3: Split tabs, URL param mapping, API query & status count reconciliation
// ============================================================================

test("C3: mapStatusParamToFilter supports all current, legacy, and new URL status params", () => {
  // Current & new canonical values
  assert.equal(mapStatusParamToFilter("CONFIRMED"), "CONFIRMED");
  assert.equal(mapStatusParamToFilter("PREPARING"), "PREPARING");
  assert.equal(mapStatusParamToFilter("SHIPPING"), "SHIPPING");
  assert.equal(mapStatusParamToFilter("DONE"), "DONE");
  assert.equal(mapStatusParamToFilter("DELIVERED"), "DONE");
  assert.equal(mapStatusParamToFilter("COMPLETED"), "DONE");
  assert.equal(mapStatusParamToFilter("PENDING_PAYMENT"), "PENDING_PAYMENT");
  assert.equal(mapStatusParamToFilter("PENDING"), "PENDING_PAYMENT");
  assert.equal(mapStatusParamToFilter("CANCELLED"), "CANCELLED");
  assert.equal(mapStatusParamToFilter("RETURNS"), "RETURNS");
  assert.equal(mapStatusParamToFilter("RETURN_REQUESTED"), "RETURNS");
  assert.equal(mapStatusParamToFilter("RETURNED"), "RETURNS");

  // Legacy values
  assert.equal(mapStatusParamToFilter("cho_xac_nhan"), "CONFIRMED");
  assert.equal(mapStatusParamToFilter("dang_chuan_bi"), "PREPARING");
  assert.equal(mapStatusParamToFilter("dang_giao"), "SHIPPING");
  assert.equal(mapStatusParamToFilter("OTHER"), "all");
  assert.equal(mapStatusParamToFilter("other"), "all");
  assert.equal(mapStatusParamToFilter("tra_huy"), "CANCELLED");

  // Unknown / empty falls back to all
  assert.equal(mapStatusParamToFilter(null), "all");
  assert.equal(mapStatusParamToFilter(""), "all");
  assert.equal(mapStatusParamToFilter("unknown"), "all");
});

test("C3: buildSellerOrdersApiQuery maps new tabs to real gateway status/statuses params", () => {
  const pendingQs = new URLSearchParams(
    buildSellerOrdersApiQuery({ page: 1, filter: "PENDING_PAYMENT" })
  );
  assert.equal(pendingQs.get("status"), "PENDING");
  assert.equal(pendingQs.get("statuses"), null);

  const cancelledQs = new URLSearchParams(
    buildSellerOrdersApiQuery({ page: 1, filter: "CANCELLED" })
  );
  assert.equal(cancelledQs.get("status"), "CANCELLED");
  assert.equal(cancelledQs.get("statuses"), null);

  const returnsQs = new URLSearchParams(buildSellerOrdersApiQuery({ page: 1, filter: "RETURNS" }));
  assert.equal(returnsQs.get("status"), null);
  assert.equal(returnsQs.get("statuses"), "RETURN_REQUESTED,RETURNED");

  const doneQs = new URLSearchParams(buildSellerOrdersApiQuery({ page: 1, filter: "DONE" }));
  assert.equal(doneQs.get("statuses"), "DELIVERED,COMPLETED");

  const allWithKeyword = new URLSearchParams(
    buildSellerOrdersApiQuery({
      page: 2,
      filter: "all",
      keyword: "  NM-20261212-ECD4FF3D  ",
      salesChannel: "STOREFRONT",
      carrierCode: "ghn",
      paymentMethod: "VIETQR",
      dueBeforeDate: "2026-12-20",
    })
  );
  assert.equal(allWithKeyword.get("status"), null);
  assert.equal(allWithKeyword.get("statuses"), null);
  assert.equal(allWithKeyword.get("keyword"), "NM-20261212-ECD4FF3D");
  assert.equal(allWithKeyword.get("sales_channel"), "STOREFRONT");
  assert.equal(allWithKeyword.get("carrier_code"), "ghn");
  assert.equal(allWithKeyword.get("payment_method"), "VIETQR");
  assert.equal(allWithKeyword.get("due_before"), "2026-12-20T23:59:59+07:00");
});

test("C3: aggregateSellerOrderTabCounts partitions all 9 proto OrderStatus values with sum === all", () => {
  const statusCounts = [
    { status: "PENDING", count: 4 },
    { status: "CONFIRMED", count: 76 },
    { status: "PREPARING", count: 2 },
    { status: "SHIPPING", count: 9 },
    { status: "DELIVERED", count: 15 },
    { status: "COMPLETED", count: 100 },
    { status: "CANCELLED", count: 663 },
    { status: "RETURN_REQUESTED", count: 3 },
    { status: "RETURNED", count: 3 },
  ];
  const counts = aggregateSellerOrderTabCounts(statusCounts);
  assert.deepEqual(counts, {
    all: 875,
    CONFIRMED: 76,
    PREPARING: 2,
    SHIPPING: 9,
    DONE: 115,
    PENDING_PAYMENT: 4,
    CANCELLED: 663,
    RETURNS: 6,
  });

  const tabSum =
    counts.CONFIRMED +
    counts.PREPARING +
    counts.SHIPPING +
    counts.DONE +
    counts.PENDING_PAYMENT +
    counts.CANCELLED +
    counts.RETURNS;
  assert.equal(tabSum, counts.all);
});

// ============================================================================
// C4: Structured cancel reason builder (5 choices + optional/required note, 500 cap)
// ============================================================================

test("C4: SELLER_CANCEL_REASON_OPTIONS defines all 5 required choices", () => {
  assert.deepEqual(
    SELLER_CANCEL_REASON_OPTIONS.map((o) => o.label),
    [
      "Hết hàng",
      "Khách hàng yêu cầu hủy",
      "Không liên lạc được khách hàng",
      "Sai giá hoặc sai thông tin sản phẩm",
      "Lý do khác",
    ]
  );
});

test("C4: buildSellerCancelReason formats preset, preset+note, OTHER, and slices cleanly at 500 chars", () => {
  assert.equal(buildSellerCancelReason("", "anything"), "");
  assert.equal(buildSellerCancelReason("Hết hàng", ""), "Hết hàng");
  assert.equal(buildSellerCancelReason("Hết hàng", "   "), "Hết hàng");
  assert.equal(
    buildSellerCancelReason("Hết hàng", "  Hết size M màu trắng  "),
    "Hết hàng: Hết size M màu trắng"
  );
  assert.equal(
    buildSellerCancelReason(SELLER_CANCEL_REASON_OTHER, "  Kho tạm đóng cửa bảo trì  "),
    "Kho tạm đóng cửa bảo trì"
  );

  // Exact 500-character truncation for preset + long note
  const longNote = "x".repeat(600);
  const presetCapped = buildSellerCancelReason("Hết hàng", longNote);
  assert.equal(presetCapped.length, SELLER_CANCEL_REASON_MAX_LENGTH);
  assert.equal(presetCapped.startsWith("Hết hàng: "), true);

  // Exact 500-character truncation for OTHER
  const otherCapped = buildSellerCancelReason(SELLER_CANCEL_REASON_OTHER, longNote);
  assert.equal(otherCapped.length, SELLER_CANCEL_REASON_MAX_LENGTH);
  assert.equal(otherCapped, "x".repeat(500));

  // Validation rules
  assert.equal(validateSellerCancelReason("", "").ok, false);
  assert.equal(validateSellerCancelReason(SELLER_CANCEL_REASON_OTHER, "").ok, false);
  assert.equal(validateSellerCancelReason(SELLER_CANCEL_REASON_OTHER, "ab").ok, false);
  assert.deepEqual(validateSellerCancelReason(SELLER_CANCEL_REASON_OTHER, "abc"), {
    ok: true,
    reason: "abc",
  });
  assert.deepEqual(validateSellerCancelReason("Khách hàng yêu cầu hủy", ""), {
    ok: true,
    reason: "Khách hàng yêu cầu hủy",
  });
});

// ============================================================================
// C6: URL query param parsing and replace builder
// ============================================================================

test("C6: readOrderQueryParam and buildSellerOrdersUrl sync ?q= and ?status= without dropping unrelated params", () => {
  assert.equal(readOrderQueryParam("  NM-20261212-ECD4FF3D  "), "NM-20261212-ECD4FF3D");
  assert.equal(readOrderQueryParam(null), "");

  assert.equal(
    buildSellerOrdersUrl("/seller/orders", "", { q: "NM-20261212-ECD4FF3D" }),
    "/seller/orders?q=NM-20261212-ECD4FF3D"
  );
  assert.equal(
    buildSellerOrdersUrl("/seller/orders", "status=CONFIRMED&sales_channel=STOREFRONT", {
      q: "NM-123",
    }),
    "/seller/orders?status=CONFIRMED&sales_channel=STOREFRONT&q=NM-123"
  );
  assert.equal(
    buildSellerOrdersUrl("/seller/orders", "q=NM-123&status=CONFIRMED", { q: "   " }),
    "/seller/orders?status=CONFIRMED"
  );
  assert.equal(
    buildSellerOrdersUrl("/seller/orders", "q=NM-123&status=CONFIRMED", {
      q: "",
      status: "all",
    }),
    "/seller/orders"
  );
  assert.equal(
    buildSellerOrdersUrl("/seller/orders", "q=NM-123", { status: "PENDING_PAYMENT" }),
    "/seller/orders?q=NM-123&status=PENDING_PAYMENT"
  );
});

test("Component wiring: L2 AlertDialog, L6 label guard, C2 responsive filters, C3 split tabs, C4 RadioGroup, C6 URL sync, and copy", () => {
  const dir = dirname(fileURLToPath(import.meta.url));
  const ordersSrc = readFileSync(resolve(dir, "SellerOrdersClient.tsx"), "utf8");
  const detailSrc = readFileSync(resolve(dir, "SellerOrderDetailClient.tsx"), "utf8");
  const drawerSrc = readFileSync(resolve(dir, "SellerOrderQuickDrawer.tsx"), "utf8");
  const returnsSrc = readFileSync(resolve(dir, "SellerReturnsClient.tsx"), "utf8");

  // L2: AlertDialog confirmation wired before bulk confirm, and toast fires before reload
  assert.ok(ordersSrc.includes("<AlertDialog open={confirmBatchOpen}"));
  assert.ok(ordersSrc.includes("selectConfirmableOrders(orders)"));
  assert.ok(ordersSrc.includes("getBulkConfirmButtonState(orders, confirmBatchBusy)"));
  assert.ok(ordersSrc.includes("bulkConfirmBtn.visible"));
  assert.ok(ordersSrc.includes("formatBulkConfirmToast("));
  const confirmStart = ordersSrc.indexOf("const handleConfirmPagePending");
  const confirmEnd = ordersSrc.indexOf("const handleBatchShip", confirmStart);
  const confirmBody = ordersSrc.slice(confirmStart, confirmEnd);
  assert.ok(
    confirmBody.indexOf("showToast(formatBulkConfirmToast(") <
      confirmBody.indexOf("await loadOrders()"),
    "handleConfirmPagePending must show confirm result toast before reloading orders"
  );

  // L6: canPrintShippingLabel applied across table, mobile cards, batch PDF, detail, quick drawer
  assert.ok(ordersSrc.includes("canPrintShippingLabel(o.status, o.tracking_code)"));
  assert.ok(ordersSrc.includes("collectPrintableBatchTrackingCodes("));
  assert.ok(detailSrc.includes("canPrintShippingLabel(order.status, order.tracking_code)"));
  assert.ok(drawerSrc.includes("canPrintShippingLabel(order.status, order.tracking_code)"));

  // C2: filtersOpen starts closed for SSR hydration safety and opens via matchMedia >= 768px
  assert.ok(ordersSrc.includes("useState(false)"));
  assert.ok(ordersSrc.includes("SELLER_ORDERS_FILTER_DESKTOP_MEDIA_QUERY"));
  assert.ok(ordersSrc.includes("formatOrderFilterButtonLabel(activeFilterCount)"));

  // C3: split tabs & link to /seller/returns
  assert.ok(ordersSrc.includes('"PENDING_PAYMENT"'));
  assert.ok(ordersSrc.includes('"CANCELLED"'));
  assert.ok(ordersSrc.includes('"RETURNS"'));
  assert.ok(ordersSrc.includes("Xem yêu cầu trả hàng/hoàn tiền"));
  assert.equal(ordersSrc.includes("Chờ thanh toán / Hủy / Trả"), false);

  // C4: RadioGroup cancel form & locked submit button when unselected
  assert.ok(detailSrc.includes("<RadioGroup"));
  assert.ok(detailSrc.includes("SELLER_CANCEL_REASON_OPTIONS"));
  assert.ok(detailSrc.includes("validateSellerCancelReason(cancelChoice, cancelNote)"));
  assert.ok(detailSrc.includes("disabled={busy || !cancelChoice}"));

  // C6 & URL sync: ?q= / ?sales_channel= read, replaceState without server round-trip
  assert.ok(ordersSrc.includes('searchParams.get("q")'));
  assert.ok(ordersSrc.includes('searchParams.get("sales_channel")'));
  assert.ok(ordersSrc.includes("urlChannelParam !== lastUrlChannelRef.current"));
  assert.ok(ordersSrc.includes('window.history.replaceState(null, "", nextUrl)'));
  assert.equal(
    ordersSrc.includes("router.replace("),
    false,
    "SellerOrdersClient must use window.history.replaceState instead of router.replace for filter/search URL reflection"
  );

  // Copy rules: no "In nhãn", no "Ctrl+P", no "Yêu cầu trả hàng về"
  for (const [name, src] of [
    ["SellerOrdersClient.tsx", ordersSrc],
    ["SellerOrderDetailClient.tsx", detailSrc],
    ["SellerOrderQuickDrawer.tsx", drawerSrc],
    ["SellerReturnsClient.tsx", returnsSrc],
  ]) {
    assert.equal(src.includes("In nhãn"), false, `${name} must not contain 'In nhãn'`);
    assert.equal(src.includes("Ctrl+P"), false, `${name} must not contain 'Ctrl+P'`);
  }
  assert.ok(returnsSrc.includes("In vận đơn trả hàng"));
  assert.ok(returnsSrc.includes("Yêu cầu gửi hàng về"));
  assert.equal(returnsSrc.includes("Yêu cầu trả hàng về"), false);

  // Vòng sửa 6: non-queued ship updates in place & pins row instead of dropping it on CONFIRMED tab
  assert.ok(ordersSrc.includes("applyShippedOrderInPlace("));
  assert.ok(ordersSrc.includes("mergeOrdersWithPinned("));
  assert.ok(ordersSrc.includes("adjustStatusCountsOnTransition("));

  // Stale-rows guard during view-switch fetches keeps IndexTable mounted and renders inline status skeleton
  assert.ok(ordersSrc.includes("shouldHideStaleOrders({"));
  assert.ok(ordersSrc.includes("setShownViewKey(currentViewKey)"));
  const loadOrdersStart = ordersSrc.indexOf("const loadOrders = useCallback(");
  const loadOrdersCatch = ordersSrc.indexOf("} catch (err) {", loadOrdersStart);
  const loadOrdersFinally = ordersSrc.indexOf("} finally {", loadOrdersCatch);
  const loadOrdersEnd = ordersSrc.indexOf("  useEffect(() => {", loadOrdersFinally);
  assert.ok(loadOrdersStart > 0 && loadOrdersCatch > loadOrdersStart);
  assert.ok(loadOrdersFinally > loadOrdersCatch && loadOrdersEnd > loadOrdersFinally);
  const loadOrdersTryBody = ordersSrc.slice(loadOrdersStart, loadOrdersCatch);
  const loadOrdersFinallyBody = ordersSrc.slice(loadOrdersFinally, loadOrdersEnd);
  assert.equal(
    loadOrdersFinallyBody.includes("setShownViewKey("),
    false,
    "loadOrders finally block must not call setShownViewKey"
  );
  const setOrdersIdx = loadOrdersTryBody.indexOf("setOrders(mergedItems);");
  const setShownIdx = loadOrdersTryBody.indexOf("setShownViewKey(currentViewKey);");
  assert.ok(
    setOrdersIdx >= 0 && setShownIdx > setOrdersIdx,
    "loadOrders must call setShownViewKey right after setOrders(mergedItems) in the success branch"
  );
  assert.ok(ordersSrc.includes("{hideStaleOrders ? ("));
  const hideIdx = ordersSrc.indexOf("{hideStaleOrders ? (");
  const hideSlice = ordersSrc.slice(hideIdx, hideIdx + 500);
  assert.ok(
    hideSlice.includes('role="status"'),
    "stale-order loading placeholder must expose role=status"
  );
});

// ============================================================================
// Vòng sửa 6: Post-ship in-place update & temporary pinning (4-click fulfillment)
// ============================================================================

test("Vòng sửa 6: shipping a CONFIRMED order keeps row in place with PREPARING + tracking_code across silent reloads and drops pin on tab change", () => {
  const order1 = { id: "ord-1", status: "CONFIRMED", tracking_code: "" };
  const order2 = { id: "ord-2", status: "CONFIRMED", tracking_code: "" };
  const initialOrders = [order1, order2];

  const confirmedViewKey = buildOrdersViewKey({ page: 1, filter: "CONFIRMED" });
  const preparingViewKey = buildOrdersViewKey({ page: 1, filter: "PREPARING" });
  assert.notEqual(confirmedViewKey, preparingViewKey);

  // 1. POST /ship succeeds (non-queued) -> update in place + pin
  const updatedOrder1 = resolveShippedOrderRecord(order1, {
    order: { id: "ord-1", status: "PREPARING", tracking_code: "MOCK-20261212-001" },
    tracking_code: "MOCK-20261212-001",
  });
  const applied = applyShippedOrderInPlace(initialOrders, {}, updatedOrder1);
  assert.equal(applied.orders.length, 2);
  assert.equal(applied.orders[0].id, "ord-1");
  assert.equal(applied.orders[0].status, "PREPARING");
  assert.equal(applied.orders[0].tracking_code, "MOCK-20261212-001");
  assert.equal(
    canPrintShippingLabel(applied.orders[0].status, applied.orders[0].tracking_code),
    true
  );

  // 2. Silent poll refetches CONFIRMED tab (server no longer returns ord-1) -> pin keeps ord-1 at index 0
  const afterSilentPoll = mergeOrdersWithPinned([order2], applied.pinnedById);
  assert.deepEqual(
    afterSilentPoll.map((o) => ({ id: o.id, status: o.status, tracking_code: o.tracking_code })),
    [
      { id: "ord-1", status: "PREPARING", tracking_code: "MOCK-20261212-001" },
      { id: "ord-2", status: "CONFIRMED", tracking_code: "" },
    ]
  );

  // 3. Stale pre-ship snapshot from an in-flight silent poll cannot revert ord-1 back to CONFIRMED
  const afterStalePoll = mergeOrdersWithPinned([order1, order2], applied.pinnedById);
  assert.equal(afterStalePoll[0].status, "PREPARING");
  assert.equal(afterStalePoll[0].tracking_code, "MOCK-20261212-001");

  // 4. Seller switches tab (or page/filter/search) -> pins are cleared so ord-1 is no longer pinned
  const afterTabChange = mergeOrdersWithPinned([order2], {});
  assert.deepEqual(
    afterTabChange.map((o) => o.id),
    ["ord-2"]
  );

  // 5. Tab status_counts adjust CONFIRMED -1 and PREPARING +1 without refetching list
  const countsAfterShip = adjustStatusCountsOnTransition(
    [
      { status: "CONFIRMED", count: 5 },
      { status: "PREPARING", count: 2 },
    ],
    "CONFIRMED",
    "PREPARING"
  );
  assert.deepEqual(countsAfterShip, [
    { status: "CONFIRMED", count: 4 },
    { status: "PREPARING", count: 3 },
  ]);

  // Adds PREPARING row if shop had 0 PREPARING orders previously
  const countsWhenPreparingMissing = adjustStatusCountsOnTransition(
    [{ status: "CONFIRMED", count: 1 }],
    "CONFIRMED",
    "PREPARING"
  );
  assert.deepEqual(countsWhenPreparingMissing, [
    { status: "CONFIRMED", count: 0 },
    { status: "PREPARING", count: 1 },
  ]);
});

test("shouldHideStaleOrders hides stale rows only while loading a different view key", () => {
  const confirmedPage1 = buildOrdersViewKey({ page: 1, filter: "CONFIRMED" });
  const cancelledPage1 = buildOrdersViewKey({ page: 1, filter: "CANCELLED" });
  const confirmedPage2 = buildOrdersViewKey({ page: 2, filter: "CONFIRMED" });
  const confirmedCarrier = buildOrdersViewKey({
    page: 1,
    filter: "CONFIRMED",
    carrierCode: "ghn",
  });
  const confirmedKeyword = buildOrdersViewKey({
    page: 1,
    filter: "CONFIRMED",
    keyword: "NM-20261212",
  });

  // 1. Different view key while loading -> hide stale rows (tab, page, filter, keyword)
  assert.equal(
    shouldHideStaleOrders({
      loading: true,
      shownViewKey: confirmedPage1,
      currentViewKey: cancelledPage1,
    }),
    true
  );
  assert.equal(
    shouldHideStaleOrders({
      loading: true,
      shownViewKey: confirmedPage1,
      currentViewKey: confirmedPage2,
    }),
    true
  );
  assert.equal(
    shouldHideStaleOrders({
      loading: true,
      shownViewKey: confirmedPage1,
      currentViewKey: confirmedCarrier,
    }),
    true
  );
  assert.equal(
    shouldHideStaleOrders({
      loading: true,
      shownViewKey: confirmedPage1,
      currentViewKey: confirmedKeyword,
    }),
    true
  );

  // 2. Same view key while loading (Refresh / same-view reload) -> keep rows visible
  assert.equal(
    shouldHideStaleOrders({
      loading: true,
      shownViewKey: confirmedPage1,
      currentViewKey: confirmedPage1,
    }),
    false
  );

  // 3. Not loading -> keep rows visible regardless of keys
  assert.equal(
    shouldHideStaleOrders({
      loading: false,
      shownViewKey: confirmedPage1,
      currentViewKey: confirmedPage1,
    }),
    false
  );
  assert.equal(
    shouldHideStaleOrders({
      loading: false,
      shownViewKey: confirmedPage1,
      currentViewKey: cancelledPage1,
    }),
    false
  );
});
