// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/admin/AdminReconciliationHelpers.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ESCROW_RELEASE_CONFLICT_MESSAGE,
  ESCROW_RELEASE_NOT_FOUND_MESSAGE,
  buildAdminMoneyFingerprint,
  buildAdminRefundOrderFilter,
  canRequestReconciliationTopup,
  computePendingPayoutTotalVnd,
  extractLedgerAccountShopId,
  filterAdminLedgerAccounts,
  filterReconciliationQueueItems,
  formatAdminLedgerAccountDisplay,
  formatAdminRefundOrderLabel,
  formatAdminShopDisplay,
  formatEscrowReleaseToastMessage,
  formatReconciliationQueueResolveToast,
  isDefinitiveAdminMoneyError,
  isUnmatchedReconciliationRefund,
  mapEscrowReleaseErrorMessage,
  nextAdminMoneyIdempotencyCacheAfterError,
  resolveAdminMoneyIdempotencyKey,
  validateEscrowReleaseOrderId,
  validateIdempotencyKeyHeader,
  validateManualRefundInput,
  validateReconciliationQueueResolveInput,
  validateRefundApprovalDecisionInput,
  validateSellerPayoutDecisionInput,
  validateSettleRefundInput,
} from "./AdminReconciliationHelpers.ts";
import {
  UTF8_BOM,
  buildCodCarrierOptions,
  buildCodReconciliationCsv,
  buildCodReconciliationCsvFilename,
  buildCsvDocument,
  buildOnlineReconciliationCsv,
  buildOnlineReconciliationCsvFilename,
  DEFAULT_COD_FALLBACK_CARRIER_CODES,
  formatReconciliationNote,
  formatReconciliationProviderLabel,
  formatReconciliationReason,
  formatReconciliationRefDisplay,
  getReconciliationSourceTypeLabelVi,
  sanitizeCsvCell,
} from "./codReconciliationHelper.ts";
import { getAdminPaymentMethodLabelVi, getReconciliationRunStatusMeta } from "./adminApiTypes.ts";
import { getReconciliationQueueStatusMeta } from "./types.ts";
import { GATEWAY_PAYMENT_METHOD_LABELS } from "../../lib/format.ts";
import { getOptionalSalesChannelMeta } from "../../lib/salesChannel.ts";

const WEB_SRC = resolve(fileURLToPath(new URL("../..", import.meta.url)));

test("validateIdempotencyKeyHeader accepts safe tokens and rejects blank/whitespace", () => {
  assert.equal(validateIdempotencyKeyHeader("settle-550e8400"), "settle-550e8400");
  assert.equal(validateIdempotencyKeyHeader("abc"), null);
  assert.equal(validateIdempotencyKeyHeader("has space"), null);
  assert.equal(validateIdempotencyKeyHeader(""), null);
});

test("validateReconciliationQueueResolveInput enforces payment_id for ASSIGN only", () => {
  const missingPayment = validateReconciliationQueueResolveInput({
    action: "ASSIGN",
    payment_id: "",
    note: "Gán khớp",
  });
  assert.equal(missingPayment.ok, false);
  if (!missingPayment.ok) assert.equal(missingPayment.code, "INVALID_PAYMENT_ID");

  const validAssign = validateReconciliationQueueResolveInput({
    action: "ASSIGN",
    payment_id: "pay-123",
    note: "Khớp giao dịch",
  });
  assert.equal(validAssign.ok, true);

  const validRefund = validateReconciliationQueueResolveInput({
    action: "REFUND",
    note: "Hoàn tiền chênh lệch",
  });
  assert.equal(validRefund.ok, true);
  if (validRefund.ok) assert.equal(validRefund.value.payment_id, "");

  const badAction = validateReconciliationQueueResolveInput({ action: "DELETE" });
  assert.equal(badAction.ok, false);
});

test("validateManualRefundInput requires positive integer VND and safe IDs", () => {
  const ok = validateManualRefundInput({
    payment_id: "pay-01",
    order_id: "ord-01",
    amount_vnd: 199000,
    reason: "Hoàn tiền đơn bị hủy",
  });
  assert.equal(ok.ok, true);

  const floatAmt = validateManualRefundInput({
    payment_id: "pay-01",
    order_id: "ord-01",
    amount_vnd: 199000.5,
    reason: "Số thực không hợp lệ",
  });
  assert.equal(floatAmt.ok, false);
  if (!floatAmt.ok) assert.equal(floatAmt.code, "INVALID_AMOUNT_VND");

  const badPathId = validateManualRefundInput({
    payment_id: "../other",
    order_id: "ord-01",
    amount_vnd: 50000,
    reason: "Chống path traversal",
  });
  assert.equal(badPathId.ok, false);
  if (!badPathId.ok) assert.equal(badPathId.code, "INVALID_PAYMENT_ID");
});

test("validateRefundApprovalDecisionInput and validateSettleRefundInput enforce required fields", () => {
  const rejectShort = validateRefundApprovalDecisionInput({ approve: false, note: "no" });
  assert.equal(rejectShort.ok, false);
  if (!rejectShort.ok) assert.equal(rejectShort.code, "NOTE_REQUIRED");

  const approveEmptyNote = validateRefundApprovalDecisionInput({ approve: true, note: "" });
  assert.equal(approveEmptyNote.ok, true);

  const badSettle = validateSettleRefundInput({ provider_refund_id: "X" });
  assert.equal(badSettle.ok, false);

  const okSettle = validateSettleRefundInput({
    provider_refund_id: "FT2611250001",
    note: "Đã chuyển khoản",
  });
  assert.equal(okSettle.ok, true);
});

test("resolveAdminMoneyIdempotencyKey pins key across ambiguous/5xx retries, rotates on payload change, and clears on definitive 4xx or success", () => {
  let seq = 0;
  const uuidFn = () => `uuid-${++seq}`;

  const fp1 = buildAdminMoneyFingerprint("refund", {
    payment_id: "pay-100",
    order_id: "ord-100",
    amount_vnd: 200000,
    reason: "Hoàn một phần",
  });

  // First click mints key #1
  const first = resolveAdminMoneyIdempotencyKey({
    prefix: "refund",
    fingerprint: fp1,
    cache: null,
    uuidFn,
  });
  assert.equal(first.key, "refund-uuid-1");
  assert.equal(validateIdempotencyKeyHeader(first.key), first.key);

  // Ambiguous failures (504 timeout, 503 unavailable, 500 internal, 409 ABORTED, 408, 429, network error) KEEP pinned key
  const nonDefinitiveErrors = [
    { status: 504, code: "DEADLINE_EXCEEDED" },
    { status: 503, code: "UNAVAILABLE" },
    { status: 500, code: "INTERNAL_ERROR" },
    { status: 499, code: "CANCELED" },
    { status: 409, code: "ABORTED" },
    { status: 408, code: "TIMEOUT" },
    { status: 429, code: "RESOURCE_EXHAUSTED" },
    { status: 0, code: "NETWORK" },
    new TypeError("Failed to fetch"),
  ];

  let cache = first.cache;
  for (const err of nonDefinitiveErrors) {
    assert.equal(
      isDefinitiveAdminMoneyError(err),
      false,
      `expected non-definitive for ${JSON.stringify(err)}`
    );
    cache = nextAdminMoneyIdempotencyCacheAfterError(cache, err);
    const retry = resolveAdminMoneyIdempotencyKey({
      prefix: "refund",
      fingerprint: fp1,
      cache,
      uuidFn,
    });
    assert.equal(retry.key, "refund-uuid-1", "must reuse pinned key on ambiguous retry");
    cache = retry.cache;
  }

  // Changing payload (e.g. amount_vnd 200000 -> 250000) MUST rotate key immediately
  const fp2 = buildAdminMoneyFingerprint("refund", {
    payment_id: "pay-100",
    order_id: "ord-100",
    amount_vnd: 250000,
    reason: "Hoàn một phần",
  });
  assert.notEqual(fp1, fp2);
  const changed = resolveAdminMoneyIdempotencyKey({
    prefix: "refund",
    fingerprint: fp2,
    cache,
    uuidFn,
  });
  assert.equal(changed.key, "refund-uuid-2");

  // Definitive 4xx errors (400, 403, 404, 409 FAILED_PRECONDITION, 422) CLEAR cache so next retry gets fresh key
  const definitive4xxErrors = [
    { status: 400, code: "INVALID_ARGUMENT" },
    { status: 403, code: "PERMISSION_DENIED" },
    { status: 404, code: "NOT_FOUND" },
    { status: 409, code: "FAILED_PRECONDITION" },
    { status: 422, code: "UNPROCESSABLE_ENTITY" },
  ];
  for (const err of definitive4xxErrors) {
    assert.equal(
      isDefinitiveAdminMoneyError(err),
      true,
      `expected definitive 4xx for ${JSON.stringify(err)}`
    );
    assert.equal(nextAdminMoneyIdempotencyCacheAfterError(changed.cache, err), null);
  }

  // After definitive 4xx cleared cache (null), retrying same payload mints new key #3
  const after4xxCache = nextAdminMoneyIdempotencyCacheAfterError(changed.cache, {
    status: 400,
    code: "INVALID_ARGUMENT",
  });
  const after4xx = resolveAdminMoneyIdempotencyKey({
    prefix: "refund",
    fingerprint: fp2,
    cache: after4xxCache,
    uuidFn,
  });
  assert.equal(after4xx.key, "refund-uuid-3");

  // Fingerprint key order does not matter (canonical)
  const fpOrderA = buildAdminMoneyFingerprint("settle", {
    refund_id: "rf-1",
    provider_refund_id: "FT01",
    note: "ok",
  });
  const fpOrderB = buildAdminMoneyFingerprint("settle", {
    note: "ok",
    refund_id: "rf-1",
    provider_refund_id: "FT01",
  });
  assert.equal(fpOrderA, fpOrderB);
});

test("AdminReconciliationClient pins Idempotency-Key for refund, queue resolve, and settle (no generateIdempotencyKey per click)", () => {
  const clientSrc = readFileSync(
    resolve(WEB_SRC, "features/admin/AdminReconciliationClient.tsx"),
    "utf8"
  );
  assert.equal(
    clientSrc.includes("generateIdempotencyKey"),
    false,
    "must not mint a fresh random Idempotency-Key on every button click"
  );
  const resolveCalls = clientSrc.match(/resolveAdminMoneyIdempotencyKey\(/g) ?? [];
  assert.equal(
    resolveCalls.length,
    3,
    "must pin Idempotency-Key in all 3 admin money operations (queue resolve, settle refund, create manual refund)"
  );
  const errClears = clientSrc.match(/nextAdminMoneyIdempotencyCacheAfterError\(/g) ?? [];
  assert.equal(
    errClears.length,
    3,
    "must retain/clear Idempotency-Key cache according to error definitiveness in all 3 operations"
  );
});

test("buildCodCarrierOptions fallback includes ghn, ghtk, and mock_express for accountant without carriers.read", () => {
  assert.deepEqual(DEFAULT_COD_FALLBACK_CARRIER_CODES, ["ghn", "ghtk", "mock_express"]);

  const fallback = buildCodCarrierOptions([]);
  assert.deepEqual(
    fallback.map((c) => c.code),
    ["ghn", "ghtk", "mock_express"]
  );
  assert.equal(fallback.find((c) => c.code === "ghtk")?.label, "Giao Hàng Tiết Kiệm (GHTK)");
  assert.equal(fallback.find((c) => c.code === "ghn")?.label, "Giao Hàng Nhanh (GHN)");
  assert.equal(fallback.find((c) => c.code === "mock_express")?.label, "Chuyển phát Nexus");

  // Real gateway JSON shape from GET /api/v1/admin/carriers
  const fromApi = buildCodCarrierOptions([
    { carrier_code: "ghn", name: "Giao Hang Nhanh (GHN)" },
    { carrier_code: "ghtk", name: "Giao Hang Tiet Kiem (GHTK)" },
    { carrier_code: "mock_express", name: "Mock Express" },
  ]);
  assert.deepEqual(
    fromApi.map((c) => c.code),
    ["ghn", "ghtk", "mock_express"]
  );

  const clientSrc = readFileSync(
    resolve(WEB_SRC, "features/admin/AdminReconciliationClient.tsx"),
    "utf8"
  );
  assert.ok(clientSrc.includes("buildCodCarrierOptions(carriers)"));
});

test("getOptionalSalesChannelMeta keeps empty channel unattributed for provider-only reconciliation items", () => {
  assert.equal(getOptionalSalesChannelMeta(""), null);
  assert.equal(getOptionalSalesChannelMeta("   "), null);
  assert.equal(getOptionalSalesChannelMeta(undefined), null);
  assert.equal(getOptionalSalesChannelMeta("STOREFRONT")?.label, "Website cửa hàng");
  assert.equal(getOptionalSalesChannelMeta("MARKETPLACE")?.label, "Sàn NexusMart");

  const clientSrc = readFileSync(
    resolve(WEB_SRC, "features/admin/AdminReconciliationClient.tsx"),
    "utf8"
  );
  assert.ok(clientSrc.includes("getOptionalSalesChannelMeta("));
  assert.equal(clientSrc.includes("getSalesChannelMeta("), false);
});

test("validateSellerPayoutDecisionInput and computePendingPayoutTotalVnd", () => {
  assert.deepEqual(validateSellerPayoutDecisionInput({ decision: "APPROVE", reason: "" }), {
    ok: true,
    value: { decision: "APPROVE", reason: "" },
  });
  assert.deepEqual(
    validateSellerPayoutDecisionInput({ decision: "reject", reason: "  Sai thông tin TK  " }),
    {
      ok: true,
      value: { decision: "REJECT", reason: "Sai thông tin TK" },
    }
  );
  assert.equal(validateSellerPayoutDecisionInput({ decision: "REJECT", reason: "   " }).ok, false);
  assert.equal(validateSellerPayoutDecisionInput({ decision: "UNKNOWN", reason: "x" }).ok, false);

  assert.equal(
    computePendingPayoutTotalVnd([
      { status: "PENDING", amount_vnd: 120000 },
      { status: "COMPLETED", amount_vnd: 500000 },
      { status: "PENDING", amount_vnd: 80000 },
      { status: "REJECTED", amount_vnd: 30000 },
    ]),
    200000
  );
});

test("validateEscrowReleaseOrderId, formatEscrowReleaseToastMessage, mapEscrowReleaseErrorMessage, and UI wiring", () => {
  const validId = "11111111-2222-4333-8444-555555555555";
  assert.deepEqual(validateEscrowReleaseOrderId(`  ${validId}  `), {
    ok: true,
    value: validId,
  });
  for (const bad of ["", "not-a-uuid", "ord-123", "../etc/passwd"]) {
    const res = validateEscrowReleaseOrderId(bad);
    assert.equal(res.ok, false, `expected invalid for ${bad}`);
  }

  const fmt = (vnd) => `${vnd.toLocaleString("vi-VN")}₫`;
  assert.equal(
    formatEscrowReleaseToastMessage(
      { released: true, released_amount_vnd: 250000, already_released: false },
      fmt
    ),
    "Đã giải ngân 250.000₫."
  );
  assert.equal(
    formatEscrowReleaseToastMessage(
      { released: true, released_amount_vnd: 0, already_released: true },
      fmt
    ),
    "Đơn hàng này đã được giải ngân trước đó."
  );
  assert.equal(
    mapEscrowReleaseErrorMessage({ status: 404, code: "NOT_FOUND" }, "fallback"),
    ESCROW_RELEASE_NOT_FOUND_MESSAGE
  );
  assert.equal(
    ESCROW_RELEASE_NOT_FOUND_MESSAGE,
    "Không tìm thấy đơn hàng con. Vui lòng nhập mã đơn hàng, không nhập mã thanh toán nhóm."
  );
  assert.equal(
    mapEscrowReleaseErrorMessage({ status: 409, code: "FAILED_PRECONDITION" }, "fallback"),
    ESCROW_RELEASE_CONFLICT_MESSAGE
  );
  assert.equal(
    mapEscrowReleaseErrorMessage(
      {
        status: 409,
        code: "FAILED_PRECONDITION",
        message: "Không thể giải ngân do đơn hàng đang có lệnh hoàn tiền chờ phê duyệt.",
      },
      "fallback"
    ),
    "Không thể giải ngân do đơn hàng đang có lệnh hoàn tiền chờ phê duyệt."
  );
  assert.equal(
    mapEscrowReleaseErrorMessage({ status: 503, code: "UNAVAILABLE" }, "Lỗi hệ thống"),
    "Lỗi hệ thống"
  );

  const escrowRouteSrc = readFileSync(
    resolve(WEB_SRC, "app/api/admin/orders/[id]/escrow-release/route.ts"),
    "utf8"
  );
  assert.ok(escrowRouteSrc.includes("ESCROW_RELEASE_NOT_FOUND_MESSAGE"));
  assert.ok(escrowRouteSrc.includes("ESCROW_RELEASE_CONFLICT_MESSAGE"));

  const payoutDecisionRouteSrc = readFileSync(
    resolve(WEB_SRC, "app/api/admin/payouts/[id]/decision/route.ts"),
    "utf8"
  );
  assert.ok(
    payoutDecisionRouteSrc.includes(
      'MAKER_CHECKER_CONFLICT: "Người tạo yêu cầu rút tiền không thể tự duyệt."'
    ),
    "payout decision BFF route must map 403 MAKER_CHECKER_CONFLICT to Vietnamese message"
  );

  const adminProductsRouteSrc = readFileSync(
    resolve(WEB_SRC, "app/api/admin/products/route.ts"),
    "utf8"
  );
  assert.ok(
    adminProductsRouteSrc.includes("ALLOWED_PRODUCT_STATUSES"),
    "admin products BFF route must allowlist query status"
  );

  const clientSrc = readFileSync(
    resolve(WEB_SRC, "features/admin/AdminReconciliationClient.tsx"),
    "utf8"
  );
  assert.ok(
    clientSrc.includes('roleHasCapability(user.role, "escrow.release")'),
    "AdminReconciliationClient must gate early escrow release card on escrow.release capability"
  );
  assert.ok(clientSrc.includes("Giải ngân sớm"), "must render heading 'Giải ngân sớm'");
  assert.ok(clientSrc.includes("Mã đơn hàng"), "must render label 'Mã đơn hàng'");
  assert.ok(clientSrc.includes("Xác nhận giải ngân sớm"), "must render AlertDialog confirmation");
  assert.ok(clientSrc.includes("/escrow-release"), "must call BFF /escrow-release route");
});

test("formatReconciliationReason and formatReconciliationNote localize known codes and never leak raw English fallbacks", () => {
  assert.equal(formatReconciliationReason(""), "—");
  assert.equal(
    formatReconciliationReason("cod_missing_local"),
    "Không tìm thấy đơn COD trên hệ thống"
  );
  assert.equal(formatReconciliationReason("amount_mismatch"), "Lệch số tiền thanh toán");
  assert.equal(formatReconciliationReason("unknown_backend_code"), "Khác");
  assert.equal(formatReconciliationReason("provider timeout error"), "Khác");
  assert.equal(formatReconciliationReason("Sai mã đối soát"), "Sai mã đối soát");

  assert.equal(formatReconciliationNote(""), "");
  assert.equal(
    formatReconciliationNote("auto_closed:webhook_confirm"),
    "Tự đóng: đã xác nhận từ cổng thanh toán"
  );
  assert.equal(
    formatReconciliationNote("COD amount mismatch: local=150000 VND vs carrier=120000 VND"),
    "Lệch tiền COD: trên hệ thống 150.000₫ · tệp đơn vị vận chuyển 120.000₫"
  );
  assert.equal(
    formatReconciliationNote(
      "carrier mismatch: allocation carrier='ghn' vs file carrier='mock_express'"
    ),
    "Sai đơn vị vận chuyển: trên đơn là Giao Hàng Nhanh (GHN) · tệp tải lên là Chuyển phát Nexus"
  );
  assert.equal(
    formatReconciliationNote("Đã kiểm tra sao kê ngân hàng"),
    "Đã kiểm tra sao kê ngân hàng"
  );
  assert.equal(
    formatReconciliationNote("auto_closed:unexpected_provider_rule"),
    "Ghi chú từ hệ thống đối soát"
  );
  assert.equal(
    formatReconciliationNote("provider gateway timeout"),
    "Ghi chú từ hệ thống đối soát"
  );
});

test("getReconciliationRunStatusMeta, getReconciliationSourceTypeLabelVi, and getAdminPaymentMethodLabelVi translate backend codes safely", () => {
  assert.deepEqual(getReconciliationRunStatusMeta("COMPLETED"), {
    label: "Hoàn tất",
    tone: "positive",
  });
  assert.deepEqual(getReconciliationRunStatusMeta("running"), {
    label: "Đang chạy",
    tone: "warning",
  });
  assert.deepEqual(getReconciliationRunStatusMeta("PENDING"), {
    label: "Chờ xử lý",
    tone: "warning",
  });
  assert.deepEqual(getReconciliationRunStatusMeta("FAILED"), {
    label: "Thất bại",
    tone: "negative",
  });
  assert.deepEqual(getReconciliationRunStatusMeta("UNKNOWN_STATE"), {
    label: "Khác",
    tone: "neutral",
  });
  assert.deepEqual(getReconciliationRunStatusMeta(""), {
    label: "Khác",
    tone: "neutral",
  });

  assert.equal(getReconciliationSourceTypeLabelVi("webhook"), "Cổng thanh toán");
  assert.equal(getReconciliationSourceTypeLabelVi("reconciliation"), "Đối soát định kỳ");
  assert.equal(getReconciliationSourceTypeLabelVi("cod_file"), "Tệp COD CSV");
  assert.equal(getReconciliationSourceTypeLabelVi(""), "");
  assert.equal(getReconciliationSourceTypeLabelVi("mystery_source"), "Khác");

  assert.equal(getAdminPaymentMethodLabelVi("COD"), GATEWAY_PAYMENT_METHOD_LABELS.COD);
  assert.equal(getAdminPaymentMethodLabelVi("vietqr"), GATEWAY_PAYMENT_METHOD_LABELS.VIETQR);
  assert.equal(getAdminPaymentMethodLabelVi(" ZALOPAY "), GATEWAY_PAYMENT_METHOD_LABELS.ZALOPAY);
  assert.equal(getAdminPaymentMethodLabelVi("CRYPTO"), "Khác");
  assert.equal(getAdminPaymentMethodLabelVi(""), "Khác");
});

test("filterAdminLedgerAccounts matches Vietnamese account/type labels as well as raw codes", () => {
  const accounts = [
    { account_code: "gateway_clearing", account_type: "ASSET" },
    { account_code: "cod_receivable", account_type: "ASSET" },
    { account_code: "seller_pending:shop-alpha", account_type: "LIABILITY" },
    { account_code: "seller_pending:shop-beta", account_type: "LIABILITY" },
    { account_code: "platform_fee_revenue", account_type: "REVENUE" },
  ];

  // Match by Vietnamese ledger account label
  assert.deepEqual(
    filterAdminLedgerAccounts(accounts, "Tạm giữ", "all").map((a) => a.account_code),
    ["seller_pending:shop-alpha", "seller_pending:shop-beta"]
  );
  assert.deepEqual(
    filterAdminLedgerAccounts(accounts, "trung gian thanh toán", "all").map((a) => a.account_code),
    ["gateway_clearing"]
  );
  assert.deepEqual(
    filterAdminLedgerAccounts(accounts, "phải thu cod", "ASSET").map((a) => a.account_code),
    ["cod_receivable"]
  );

  // Match by Vietnamese account type label
  assert.deepEqual(
    filterAdminLedgerAccounts(accounts, "doanh thu nền tảng", "all").map((a) => a.account_code),
    ["platform_fee_revenue"]
  );

  // Still matches raw account_code (including shop_id disambiguation) and respects type filter
  assert.deepEqual(
    filterAdminLedgerAccounts(accounts, "shop-beta", "all").map((a) => a.account_code),
    ["seller_pending:shop-beta"]
  );
  assert.deepEqual(
    filterAdminLedgerAccounts(accounts, "tạm giữ", "ASSET").map((a) => a.account_code),
    []
  );
});

test("A14: validateReconciliationQueueResolveInput requires transfer reference note for unmatched REFUND only", () => {
  // Unmatched item (no expected_payment_id) + REFUND + blank/whitespace note => distinct validation error.
  const emptyNote = validateReconciliationQueueResolveInput(
    { action: "REFUND", payment_id: "", note: "" },
    { hasExpectedPayment: false }
  );
  assert.equal(emptyNote.ok, false);
  if (!emptyNote.ok) {
    assert.equal(emptyNote.code, "REFUND_TRANSFER_REF_REQUIRED");
  }

  const wsNote = validateReconciliationQueueResolveInput(
    { action: "REFUND", payment_id: "", note: "   " },
    { hasExpectedPayment: false }
  );
  assert.equal(wsNote.ok, false);
  if (!wsNote.ok) {
    assert.equal(wsNote.code, "REFUND_TRANSFER_REF_REQUIRED");
  }

  // Unmatched item + REFUND + transfer reference note => valid, payment_id stays empty.
  const withRef = validateReconciliationQueueResolveInput(
    { action: "REFUND", payment_id: "", note: "  FT261201000888  " },
    { hasExpectedPayment: false }
  );
  assert.equal(withRef.ok, true);
  if (withRef.ok) {
    assert.deepEqual(withRef.value, {
      action: "REFUND",
      payment_id: "",
      note: "FT261201000888",
    });
  }

  // Matched item (has expected_payment_id) + REFUND + empty note => keeps existing flow.
  const matchedNoNote = validateReconciliationQueueResolveInput(
    { action: "REFUND", payment_id: "", note: "" },
    { hasExpectedPayment: true }
  );
  assert.equal(matchedNoNote.ok, true);

  // Unmatched item + SUSPEND + empty note => still valid (requirement applies only to REFUND).
  const suspendNoNote = validateReconciliationQueueResolveInput(
    { action: "SUSPEND", payment_id: "", note: "" },
    { hasExpectedPayment: false }
  );
  assert.equal(suspendNoNote.ok, true);

  // Helper & UI status/toast messages match unmatched vs matched refund semantics.
  assert.equal(isUnmatchedReconciliationRefund("REFUND", ""), true);
  assert.equal(isUnmatchedReconciliationRefund("refund", "   "), true);
  assert.equal(isUnmatchedReconciliationRefund("REFUND", "pay-123"), false);
  assert.equal(isUnmatchedReconciliationRefund("ASSIGN", ""), false);

  assert.equal(
    formatReconciliationQueueResolveToast({
      action: "REFUND",
      hasExpectedPayment: false,
      hasRefund: false,
    }),
    "Đã đánh dấu hoàn tiền."
  );
  assert.equal(
    formatReconciliationQueueResolveToast({
      action: "REFUND",
      hasExpectedPayment: true,
      hasRefund: true,
    }),
    "Đã cập nhật xử lý giao dịch không khớp."
  );

  assert.equal(
    getReconciliationQueueStatusMeta("refunded", { expectedPaymentId: "" }).label,
    "Đã đánh dấu hoàn tiền"
  );
  assert.equal(
    getReconciliationQueueStatusMeta("refunded", { expectedPaymentId: "pay-123" }).label,
    "Đã tạo hoàn tiền"
  );
});

test("qa-ops-10: ledger accounts, payouts shop names, and early escrow release hide raw UUIDs", () => {
  const shopUuid = "290edd42-2eb7-4641-9bb6-997ed72765ef";
  const unknownUuid = "abcdef12-3456-4789-abcd-1234567890ef";
  const shopNames = { [shopUuid]: "Xưởng Dệt Bạch Đằng" };

  assert.equal(extractLedgerAccountShopId(`seller_pending:${shopUuid}`), shopUuid);
  assert.equal(extractLedgerAccountShopId(`seller_available:${shopUuid}`), shopUuid);
  assert.equal(extractLedgerAccountShopId(`seller_payout_hold:${shopUuid}`), shopUuid);
  assert.equal(extractLedgerAccountShopId("cod_receivable"), null);

  // Known shop => Vietnamese ledger label + shop name (no raw seller_pending:<UUID>)
  const pendingKnown = formatAdminLedgerAccountDisplay(`seller_pending:${shopUuid}`, shopNames);
  assert.equal(pendingKnown.label, "Chờ giải ngân – Xưởng Dệt Bạch Đằng");
  assert.equal(pendingKnown.label.includes(shopUuid), false);
  assert.equal(pendingKnown.tooltip, shopUuid);

  const availKnown = formatAdminLedgerAccountDisplay(`seller_available:${shopUuid}`, shopNames);
  assert.equal(availKnown.label, "Khả dụng – Xưởng Dệt Bạch Đằng");

  const holdKnown = formatAdminLedgerAccountDisplay(`seller_payout_hold:${shopUuid}`, shopNames);
  assert.equal(holdKnown.label, "Tạm giữ chi trả – Xưởng Dệt Bạch Đằng");

  // Unknown shop => 8-char truncated code + full UUID in tooltip
  const pendingUnknown = formatAdminLedgerAccountDisplay(
    `seller_pending:${unknownUuid}`,
    shopNames
  );
  assert.equal(pendingUnknown.label, "Chờ giải ngân – Cửa hàng #abcdef12");
  assert.equal(pendingUnknown.label.includes(unknownUuid), false);
  assert.equal(pendingUnknown.tooltip, unknownUuid);

  // Platform account => clean Vietnamese label with no raw code subtitle
  const codAcc = formatAdminLedgerAccountDisplay("cod_receivable", shopNames);
  assert.equal(codAcc.label, "Phải thu COD");
  assert.equal(codAcc.subtitle, null);

  // Shop display helper for Payouts table
  assert.deepEqual(formatAdminShopDisplay(shopUuid, shopNames), {
    label: "Xưởng Dệt Bạch Đằng",
    shortId: "290edd42",
    fullId: shopUuid,
    hasName: true,
  });
  const unknownShop = formatAdminShopDisplay(unknownUuid, shopNames);
  assert.equal(unknownShop.label, "Cửa hàng #abcdef12");
  assert.equal(unknownShop.fullId, unknownUuid);
  assert.equal(unknownShop.hasName, false);

  // Ledger search matches resolved shop name
  const accounts = [
    { account_code: `seller_pending:${shopUuid}`, account_type: "LIABILITY" },
    { account_code: "cod_receivable", account_type: "ASSET" },
  ];
  assert.deepEqual(
    filterAdminLedgerAccounts(accounts, "Bạch Đằng", "all", shopNames).map((a) => a.account_code),
    [`seller_pending:${shopUuid}`]
  );

  // Escrow validation message and placeholder must not contain technical "(UUID)" jargon
  const invalidEscrow = validateEscrowReleaseOrderId("NM-123");
  assert.equal(invalidEscrow.ok, false);
  if (!invalidEscrow.ok) {
    assert.equal(invalidEscrow.message.includes("UUID"), false);
  }

  const reconSrc = readFileSync(
    resolve(WEB_SRC, "features/admin/AdminReconciliationClient.tsx"),
    "utf8"
  );
  assert.equal(reconSrc.includes("Nhập mã đơn hàng (UUID)"), false);
  assert.ok(reconSrc.includes("formatAdminLedgerAccountDisplay("));
  assert.ok(reconSrc.includes("formatAdminShopDisplay("));
});

test("filterReconciliationQueueItems matches amount, phone, and approximate order code; UI shows timestamp & page-scope note (UC-A14)", () => {
  const sampleItems = [
    {
      id: "q-1",
      provider: "vietqr",
      provider_tx_id: "VCB-990011",
      expected_payment_id: "pay-111",
      order_ref: "CK NM-2026-102 SDT 0912345678",
      expected_amount_vnd: 229000,
      actual_amount_vnd: 220000,
      reason: "UNDERPAYMENT",
      notes: "Khách chuyển thiếu 9.000đ",
      tracking_code: "",
      created_at: "2026-12-01T08:30:00Z",
    },
    {
      id: "q-2",
      provider: "ghn",
      provider_tx_id: "GHN-882200",
      expected_payment_id: "",
      order_ref: "ORD_2026_999",
      expected_amount_vnd: 550000,
      actual_amount_vnd: 550000,
      reason: "UNMATCHED_PAYMENT",
      notes: "Lien he +84987654321",
      tracking_code: "GHN-TRACK-77",
      created_at: "2026-12-01T14:15:00Z",
    },
  ];

  // Empty query returns all items
  assert.equal(filterReconciliationQueueItems(sampleItems, "   ").length, 2);

  // Amount search (formatted VND with dots/currency or raw digits)
  assert.deepEqual(
    filterReconciliationQueueItems(sampleItems, "229.000₫").map((i) => i.id),
    ["q-1"]
  );
  assert.deepEqual(
    filterReconciliationQueueItems(sampleItems, "220000").map((i) => i.id),
    ["q-1"]
  );
  assert.deepEqual(
    filterReconciliationQueueItems(sampleItems, "550,000").map((i) => i.id),
    ["q-2"]
  );

  // Vietnamese phone search (spaces/dots/+84/0 normalization)
  assert.deepEqual(
    filterReconciliationQueueItems(sampleItems, "0912.345.678").map((i) => i.id),
    ["q-1"]
  );
  assert.deepEqual(
    filterReconciliationQueueItems(sampleItems, "+84 912 345 678").map((i) => i.id),
    ["q-1"]
  );
  assert.deepEqual(
    filterReconciliationQueueItems(sampleItems, "0987654321").map((i) => i.id),
    ["q-2"]
  );

  // Approximate order code / tracking / provider tx search (separator-insensitive)
  assert.deepEqual(
    filterReconciliationQueueItems(sampleItems, "NM2026102").map((i) => i.id),
    ["q-1"]
  );
  assert.deepEqual(
    filterReconciliationQueueItems(sampleItems, "ord-2026-999").map((i) => i.id),
    ["q-2"]
  );
  assert.deepEqual(
    filterReconciliationQueueItems(sampleItems, "GHNTRACK77").map((i) => i.id),
    ["q-2"]
  );
  assert.deepEqual(filterReconciliationQueueItems(sampleItems, "khong-ton-tai"), []);

  // UI wiring checks for UC-A14
  const reconSrc = readFileSync(
    resolve(WEB_SRC, "features/admin/AdminReconciliationClient.tsx"),
    "utf8"
  );
  assert.ok(reconSrc.includes("filterReconciliationQueueItems("));
  assert.ok(reconSrc.includes("Lọc trong trang hiện tại"));
  assert.ok(reconSrc.includes("Thời gian giao dịch"));
});

test("UC-PAY03 + UC-PAY07: reconciliation CSV builders emit UTF-8 BOM, integer VND, RFC4180 escaping, and formula injection guards", () => {
  // Cell escaping: commas, quotes, semicolons (vi-VN Excel), tabs, newlines
  assert.equal(sanitizeCsvCell('Ghi chú, có "ngoặc"'), '"Ghi chú, có ""ngoặc"""');
  assert.equal(sanitizeCsvCell("REF01;=1+1"), '"REF01;=1+1"');
  assert.equal(
    sanitizeCsvCell('REF01;=HYPERLINK("http://evil","x")'),
    '"REF01;=HYPERLINK(""http://evil"",""x"")"'
  );
  assert.equal(sanitizeCsvCell("REF01\t=1+1"), '"REF01\t=1+1"');
  assert.equal(sanitizeCsvCell("\t=1+1"), '"\'\t=1+1"');
  assert.equal(sanitizeCsvCell("=1+1;2"), '"\'=1+1;2"');
  assert.equal(sanitizeCsvCell("Dòng 1\nDòng 2"), '"Dòng 1\nDòng 2"');
  assert.equal(sanitizeCsvCell("Dòng 1\r\nDòng 2"), '"Dòng 1\r\nDòng 2"');

  // CSV injection guard for leading = + - @ (and leading whitespace before formula)
  assert.equal(sanitizeCsvCell("=CMD|' /C calc'!A0"), "'=CMD|' /C calc'!A0");
  assert.equal(sanitizeCsvCell("+1+2"), "'+1+2");
  assert.equal(sanitizeCsvCell("-100+200"), "'-100+200");
  assert.equal(sanitizeCsvCell("@SUM(A1:A2)"), "'@SUM(A1:A2)");
  assert.equal(sanitizeCsvCell('  =HYPERLINK("http://evil")'), '"\'  =HYPERLINK(""http://evil"")"');

  // Unformatted integer VND numbers
  assert.equal(sanitizeCsvCell(229000), "229000");
  assert.equal(sanitizeCsvCell(0), "0");

  // UTF-8 BOM + CRLF rows
  const doc = buildCsvDocument(["Cột A", "Số tiền"], [["=1+1", 150000]]);
  assert.equal(doc.startsWith(UTF8_BOM), true);
  assert.equal(doc, `${UTF8_BOM}Cột A,Số tiền\r\n'=1+1,150000\r\n`);

  // Online daily reconciliation CSV (UC-PAY07)
  const onlineCsv = buildOnlineReconciliationCsv({
    run_id: "run-online-99887766",
    items: [
      {
        payment_id: "pay-1",
        provider_tx_id: "=VCB-01",
        sales_channel: "STOREFRONT",
        local_amount_vnd: 250000,
        provider_amount_vnd: 240000,
        status: "AMOUNT_MISMATCH",
        note: 'Lệch tiền, "cần kiểm tra"',
      },
    ],
  });
  assert.equal(onlineCsv.startsWith(UTF8_BOM), true);
  assert.ok(onlineCsv.includes("250000,240000"));
  assert.equal(onlineCsv.includes("250.000"), false);
  assert.ok(onlineCsv.includes("'=VCB-01"));
  assert.ok(onlineCsv.includes("Website cửa hàng"));
  assert.ok(onlineCsv.includes("Lệch số tiền"));
  assert.ok(onlineCsv.includes('"Lệch tiền, ""cần kiểm tra"""'));
  assert.equal(
    buildOnlineReconciliationCsvFilename("2026-12-02", "run-online-99887766"),
    "doi-soat-online-2026-12-02-run-online-9.csv"
  );

  // COD per-session reconciliation CSV (UC-PAY03)
  const codCsv = buildCodReconciliationCsv({
    run: {
      run_id: "cod-run-1234567890",
      provider: "ghn",
      run_date: "2026-12-02",
    },
    items: [
      {
        line_number: 2,
        tracking_code: "GHN-001",
        provider_tx_id: "@EVIL",
        local_amount_vnd: 330000,
        provider_amount_vnd: 330000,
        status: "MATCHED",
        note: "matched and cleared cod_receivable into gateway_clearing",
      },
    ],
  });
  assert.equal(codCsv.startsWith(UTF8_BOM), true);
  assert.ok(codCsv.includes("2,GHN-001,'@EVIL,330000,330000,Khớp,"));
  assert.equal(
    buildCodReconciliationCsvFilename({
      run_id: "cod-run-1234567890",
      provider: "ghn",
      run_date: "2026-12-02",
    }),
    "doi-soat-cod-ghn-2026-12-02-cod-run-1234.csv"
  );

  // Client wiring check
  const reconSrc = readFileSync(
    resolve(WEB_SRC, "features/admin/AdminReconciliationClient.tsx"),
    "utf8"
  );
  assert.ok(reconSrc.includes("buildOnlineReconciliationCsv("));
  assert.ok(reconSrc.includes("buildCodReconciliationCsv("));
  assert.ok(reconSrc.includes("Xuất CSV"));
  assert.ok(reconSrc.includes("formatReconciliationProviderLabel("));

  // Item 37: formatReconciliationProviderLabel hides raw provider/carrier snake_case
  assert.equal(formatReconciliationProviderLabel("vietqr"), "Chuyển khoản VietQR");
  assert.equal(formatReconciliationProviderLabel("sepay"), "SePay (VietQR)");
  assert.equal(formatReconciliationProviderLabel("payos"), "payOS (VietQR)");
  assert.equal(formatReconciliationProviderLabel("zalopay"), "Ví ZaloPay");
  assert.equal(formatReconciliationProviderLabel("mock"), "Mô phỏng (Mock)");
  assert.equal(
    formatReconciliationProviderLabel("mock_express", "cod_file").includes("mock_express"),
    false
  );

  // qa-ops3-11: *_mock providers map to friendly Vietnamese labels and long/UUID refs shorten with full value kept
  assert.equal(formatReconciliationProviderLabel("vietqr_mock"), "VietQR (thử nghiệm)");
  assert.equal(formatReconciliationProviderLabel("zalopay_mock"), "ZaloPay (thử nghiệm)");
  assert.equal(formatReconciliationProviderLabel("sepay_mock"), "SePay (VietQR) (thử nghiệm)");

  assert.deepEqual(formatReconciliationRefDisplay("5a3a160b-5115-49b5-83d6-ead66c16d9d1"), {
    display: "#5a3a160b",
    full: "5a3a160b-5115-49b5-83d6-ead66c16d9d1",
    shortened: true,
  });
  assert.deepEqual(formatReconciliationRefDisplay("261202_3006b74f909f4fdd9b7c2af25dfc18db"), {
    display: "261202_3006b...18db",
    full: "261202_3006b74f909f4fdd9b7c2af25dfc18db",
    shortened: true,
  });
  assert.deepEqual(formatReconciliationRefDisplay("GHN-B05EDF2FEB56"), {
    display: "GHN-B05EDF2FEB56",
    full: "GHN-B05EDF2FEB56",
    shortened: false,
  });
});

test("manager-12: formatAdminRefundOrderLabel prefers order_code and falls back to 10-char order_id", () => {
  assert.equal(
    formatAdminRefundOrderLabel({
      order_code: "  NM-20261202-FF542E66  ",
      order_id: "132267b9-0bee-4f2d-8123-000000000001",
    }),
    "NM-20261202-FF542E66"
  );
  assert.equal(
    formatAdminRefundOrderLabel({
      order_code: "",
      order_id: "132267b9-0bee-4f2d-8123-000000000001",
    }),
    "132267b9-0"
  );
  assert.equal(
    formatAdminRefundOrderLabel({
      order_code: "   ",
      order_id: "132267b9-0bee-4f2d-8123-000000000001",
    }),
    "132267b9-0"
  );
  assert.equal(
    formatAdminRefundOrderLabel({
      order_id: "132267b9-0bee-4f2d-8123-000000000001",
    }),
    "132267b9-0"
  );
  assert.equal(formatAdminRefundOrderLabel({ order_code: "", order_id: "" }), "");
});

test("manager-12: buildAdminRefundOrderFilter routes NM-* codes to order_code and UUIDs to order_id", () => {
  assert.deepEqual(buildAdminRefundOrderFilter("NM-20261202-FF542E66"), {
    order_code: "NM-20261202-FF542E66",
  });
  assert.deepEqual(buildAdminRefundOrderFilter("  nm-20261202-ff542e66  "), {
    order_code: "nm-20261202-ff542e66",
  });
  assert.deepEqual(buildAdminRefundOrderFilter("  132267b9-0bee-4f2d-8123-000000000001  "), {
    order_id: "132267b9-0bee-4f2d-8123-000000000001",
  });
  assert.deepEqual(buildAdminRefundOrderFilter(""), {});
  assert.deepEqual(buildAdminRefundOrderFilter("   "), {});
  assert.deepEqual(buildAdminRefundOrderFilter(null), {});
  assert.deepEqual(buildAdminRefundOrderFilter(undefined), {});
});

test("T40: canRequestReconciliationTopup rejects zalopay/cod providers and mirrors server domain rule", () => {
  const baseUnderpaid = {
    expected_payment_id: "pay-100",
    expected_amount_vnd: 198000,
    actual_amount_vnd: 188000,
    source_type: "webhook",
  };

  // ZaloPay and COD providers are NOT eligible for VietQR top-up
  assert.equal(
    canRequestReconciliationTopup({ ...baseUnderpaid, provider: "zalopay_mock" }),
    false
  );
  assert.equal(
    canRequestReconciliationTopup({ ...baseUnderpaid, provider: "zalopay_sandbox" }),
    false
  );
  assert.equal(canRequestReconciliationTopup({ ...baseUnderpaid, provider: "zalopay" }), false);
  assert.equal(
    canRequestReconciliationTopup({ ...baseUnderpaid, provider: "  ZALOPAY_MOCK  " }),
    false
  );
  assert.equal(canRequestReconciliationTopup({ ...baseUnderpaid, provider: "cod" }), false);
  assert.equal(canRequestReconciliationTopup({ ...baseUnderpaid, provider: "cod_ghn" }), false);
  assert.equal(canRequestReconciliationTopup({ ...baseUnderpaid, provider: "  COD  " }), false);

  // VietQR, fallback payment_gateway, and blank/missing provider stay eligible (server checks VIETQR)
  assert.equal(canRequestReconciliationTopup({ ...baseUnderpaid, provider: "vietqr_mock" }), true);
  assert.equal(canRequestReconciliationTopup({ ...baseUnderpaid, provider: "vietqr" }), true);
  assert.equal(canRequestReconciliationTopup({ ...baseUnderpaid, provider: "VIETQR" }), true);
  assert.equal(
    canRequestReconciliationTopup({ ...baseUnderpaid, provider: "  VietQR_Mock  " }),
    true
  );
  assert.equal(canRequestReconciliationTopup({ ...baseUnderpaid, provider: "sepay" }), true);
  assert.equal(canRequestReconciliationTopup({ ...baseUnderpaid, provider: "payos" }), true);
  assert.equal(
    canRequestReconciliationTopup({ ...baseUnderpaid, provider: "payment_gateway" }),
    true
  );
  assert.equal(canRequestReconciliationTopup({ ...baseUnderpaid, provider: "" }), true);
  assert.equal(canRequestReconciliationTopup({ ...baseUnderpaid, provider: "   " }), true);
  assert.equal(canRequestReconciliationTopup({ ...baseUnderpaid }), true);
  assert.equal(canRequestReconciliationTopup({ ...baseUnderpaid, provider: undefined }), true);

  // Existing guards (cod_file including carrier codes like ghn, missing payment, no shortfall, null)
  assert.equal(
    canRequestReconciliationTopup({
      ...baseUnderpaid,
      provider: "ghn",
      source_type: "cod_file",
    }),
    false
  );
  assert.equal(
    canRequestReconciliationTopup({
      ...baseUnderpaid,
      provider: "vietqr_mock",
      source_type: "cod_file",
    }),
    false
  );
  assert.equal(
    canRequestReconciliationTopup({
      ...baseUnderpaid,
      provider: "vietqr_mock",
      expected_payment_id: "",
    }),
    false
  );
  assert.equal(
    canRequestReconciliationTopup({
      ...baseUnderpaid,
      provider: "vietqr_mock",
      actual_amount_vnd: 198000,
    }),
    false
  );
  assert.equal(canRequestReconciliationTopup(null), false);
});
