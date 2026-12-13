import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  SELLER_TOTAL_EARNED_DEFAULT_HINT,
  evaluateSellerPayoutReadiness,
  extractCompletedOrderCount,
  formatLedgerAccountLabel,
  formatLedgerReferenceTypeLabel,
  formatSellerLedgerReferenceId,
  getSellerPayoutStatusMeta,
  mintClientPayoutIdempotencyKey,
  parseWithdrawAmountVnd,
  resolveSellerTotalEarnedHint,
  resolveWithdrawableHint,
  resolveWithdrawableVnd,
  summarizeSellerSettledDeductions,
  validateWithdrawAmountInput,
  withdrawableShortfallVnd,
} from "./SellerFinancePayoutHelpers.ts";

test("parseWithdrawAmountVnd accepts positive integers and rejects decimals/negatives/empty", () => {
  assert.equal(parseWithdrawAmountVnd("150000"), 150000);
  assert.equal(parseWithdrawAmountVnd(" 50000 "), 50000);
  assert.equal(parseWithdrawAmountVnd("0"), null);
  assert.equal(parseWithdrawAmountVnd("-1000"), null);
  assert.equal(parseWithdrawAmountVnd("100.5"), null);
  assert.equal(parseWithdrawAmountVnd("100,000"), null);
  assert.equal(parseWithdrawAmountVnd(""), null);
});

test("validateWithdrawAmountInput enforces integer VND > 0 and <= availableVnd", () => {
  assert.deepEqual(validateWithdrawAmountInput("250000", 250000), {
    ok: true,
    amountVnd: 250000,
  });
  const over = validateWithdrawAmountInput("250001", 250000);
  assert.equal(over.ok, false);
  if (!over.ok) {
    assert.ok(over.message.includes("250.000₫"));
  }
  const zeroInput = validateWithdrawAmountInput("0", 250000);
  assert.equal(zeroInput.ok, false);
  if (!zeroInput.ok) {
    assert.ok(zeroInput.message.includes("0₫"));
    assert.equal(zeroInput.message.includes("VND"), false);
  }
  assert.equal(validateWithdrawAmountInput("10000", 0).ok, false);
});

test("evaluateSellerPayoutReadiness prioritizes bank status, 24h lock, pending payout, and balance", () => {
  assert.deepEqual(
    evaluateSellerPayoutReadiness({
      bankAccountStatus: null,
      isPayoutLocked: false,
      availableVnd: 200000,
      payoutPendingVnd: 0,
      hasPendingPayoutRow: false,
    }),
    { ready: false, reason: "no_bank" }
  );

  assert.deepEqual(
    evaluateSellerPayoutReadiness({
      bankAccountStatus: "PENDING_OTP",
      isPayoutLocked: false,
      availableVnd: 200000,
      payoutPendingVnd: 0,
      hasPendingPayoutRow: false,
    }),
    { ready: false, reason: "bank_unverified" }
  );

  assert.deepEqual(
    evaluateSellerPayoutReadiness({
      bankAccountStatus: "VERIFIED",
      isPayoutLocked: true,
      availableVnd: 200000,
      payoutPendingVnd: 0,
      hasPendingPayoutRow: false,
    }),
    { ready: false, reason: "bank_locked" }
  );

  assert.deepEqual(
    evaluateSellerPayoutReadiness({
      bankAccountStatus: "VERIFIED",
      isPayoutLocked: false,
      availableVnd: 200000,
      payoutPendingVnd: 100000,
      hasPendingPayoutRow: false,
    }),
    { ready: false, reason: "pending_exists" }
  );

  assert.deepEqual(
    evaluateSellerPayoutReadiness({
      bankAccountStatus: "VERIFIED",
      isPayoutLocked: false,
      availableVnd: 0,
      payoutPendingVnd: 0,
      hasPendingPayoutRow: false,
    }),
    { ready: false, reason: "zero_balance" }
  );

  assert.deepEqual(
    evaluateSellerPayoutReadiness({
      bankAccountStatus: "VERIFIED",
      isPayoutLocked: false,
      availableVnd: 150000,
      payoutPendingVnd: 0,
      hasPendingPayoutRow: false,
    }),
    { ready: true }
  );
});

test("getSellerPayoutStatusMeta and mintClientPayoutIdempotencyKey", () => {
  assert.deepEqual(getSellerPayoutStatusMeta("PENDING"), {
    label: "Chờ duyệt",
    tone: "attention",
  });
  assert.deepEqual(getSellerPayoutStatusMeta("COMPLETED"), {
    label: "Đã chi trả",
    tone: "success",
  });
  assert.deepEqual(getSellerPayoutStatusMeta("REJECTED"), {
    label: "Đã từ chối",
    tone: "critical",
  });
  assert.deepEqual(getSellerPayoutStatusMeta("PROCESSING"), {
    label: "Đang xử lý",
    tone: "attention",
  });
  assert.deepEqual(getSellerPayoutStatusMeta("APPROVED"), {
    label: "Đã duyệt",
    tone: "success",
  });
  assert.deepEqual(getSellerPayoutStatusMeta("FAILED"), {
    label: "Chi trả thất bại",
    tone: "critical",
  });
  assert.deepEqual(getSellerPayoutStatusMeta("UNKNOWN_PAYOUT_STATE"), {
    label: "Không xác định",
    tone: "neutral",
  });
  assert.equal(
    mintClientPayoutIdempotencyKey(() => "abc-123"),
    "payout-abc-123"
  );
});

test("formatLedgerAccountLabel and formatLedgerReferenceTypeLabel translate backend codes and hide unknown raw codes", () => {
  assert.equal(formatLedgerAccountLabel("gateway_clearing"), "Trung gian thanh toán");
  assert.equal(formatLedgerAccountLabel("refund_payable"), "Hoàn tiền phải trả");
  assert.equal(formatLedgerAccountLabel("seller_pending:shop-123"), "Tài khoản tạm giữ");
  assert.equal(formatLedgerAccountLabel("seller_available:shop-123"), "Tài khoản khả dụng");
  assert.equal(formatLedgerAccountLabel("seller_payout_hold:shop-123"), "Tạm giữ rút tiền");
  assert.equal(formatLedgerAccountLabel("escrow_liability"), "Ký quỹ đơn hàng");
  assert.equal(formatLedgerAccountLabel("platform_fee_revenue"), "Phí nền tảng");
  assert.equal(formatLedgerAccountLabel("platform_promo_expense"), "Khuyến mãi nền tảng");
  assert.equal(formatLedgerAccountLabel("shipping_fee_payable"), "Phí vận chuyển");
  assert.equal(formatLedgerAccountLabel("cod_receivable"), "Phải thu COD");
  assert.equal(formatLedgerAccountLabel("escrow"), "Khác");
  assert.equal(formatLedgerAccountLabel("platform_commission"), "Khác");
  assert.equal(formatLedgerAccountLabel("unknown_internal_acct"), "Khác");
  assert.equal(formatLedgerAccountLabel(""), "Khác");
  assert.equal(formatLedgerAccountLabel(null), "Khác");

  assert.equal(formatLedgerReferenceTypeLabel("payment_vietqr"), "Thanh toán VietQR");
  assert.equal(formatLedgerReferenceTypeLabel("payment_cod"), "Thanh toán COD");
  assert.equal(formatLedgerReferenceTypeLabel("payment_zalopay"), "Thanh toán ZaloPay");
  assert.equal(formatLedgerReferenceTypeLabel("escrow_settle"), "Ghi nhận tiền đơn hàng");
  assert.equal(formatLedgerReferenceTypeLabel("escrow_release"), "Giải ngân đơn hàng");
  assert.equal(formatLedgerReferenceTypeLabel("refund"), "Hoàn tiền");
  assert.equal(formatLedgerReferenceTypeLabel("refund_settle"), "Đối soát hoàn tiền");
  assert.equal(formatLedgerReferenceTypeLabel("reconciliation_refund"), "Hoàn tiền đối soát");
  assert.equal(formatLedgerReferenceTypeLabel("payout_hold"), "Tạm giữ rút tiền");
  assert.equal(formatLedgerReferenceTypeLabel("payout_reject"), "Hoàn tiền từ chối rút");
  assert.equal(formatLedgerReferenceTypeLabel("payout"), "Chi trả rút tiền");
  assert.equal(formatLedgerReferenceTypeLabel("cod_reconcile"), "Đối soát COD");
  assert.equal(formatLedgerReferenceTypeLabel("adjustment"), "Khác");
  assert.equal(formatLedgerReferenceTypeLabel("mystery_tx_code"), "Khác");
  assert.equal(formatLedgerReferenceTypeLabel(""), "");
  assert.equal(formatLedgerReferenceTypeLabel(undefined), "");
});

test("every payment ledger.rs account_code and reference_type maps to a specific Vietnamese label (not Khác)", () => {
  const realAccountCodes = [
    "gateway_clearing",
    "refund_payable",
    "escrow_liability",
    "cod_receivable",
    "platform_fee_revenue",
    "platform_promo_expense",
    "shipping_fee_payable",
    "seller_pending:shop-1",
    "seller_available:shop-1",
    "seller_payout_hold:shop-1",
  ];
  for (const code of realAccountCodes) {
    const label = formatLedgerAccountLabel(code);
    assert.ok(label && label !== "Khác", `account_code ${code} must map to a specific label`);
  }

  const realReferenceTypes = [
    "payment_vietqr",
    "payment_cod",
    "payment_zalopay",
    "escrow_settle",
    "escrow_release",
    "refund",
    "refund_settle",
    "payout",
    "payout_hold",
    "payout_reject",
    "cod_reconcile",
    "reconciliation_refund",
  ];
  for (const refType of realReferenceTypes) {
    const label = formatLedgerReferenceTypeLabel(refType);
    assert.ok(label && label !== "Khác", `reference_type ${refType} must map to a specific label`);
  }
});

test("qa-ops3-10: formatSellerLedgerReferenceId prefers order code from description or shortens UUID", () => {
  assert.equal(
    formatSellerLedgerReferenceId(
      "9520a2b7-10ed-4c1d-81bd-f41f47d13c52",
      "Tiền đơn hàng NM-20261202-4DBEFAE7 (đã trừ phí nền tảng 12.000₫)"
    ),
    "NM-20261202-4DBEFAE7"
  );
  assert.equal(
    formatSellerLedgerReferenceId("9520a2b7-10ed-4c1d-81bd-f41f47d13c52", "Tạm giữ rút tiền"),
    "#9520a2b7"
  );
  assert.equal(formatSellerLedgerReferenceId("FT2612020001", ""), "FT2612020001");
  assert.equal(formatSellerLedgerReferenceId("", "Tiền đơn hàng NM-123"), "");
});

test("manager-11: summarizeSellerSettledDeductions sums deductions only for COMPLETED ledger-settled orders", () => {
  const sample = [
    { status: "COMPLETED", commission_vnd: 19500 },
    { status: "COMPLETED", commission_vnd: 16000, shop_voucher_discount_vnd: 30000 },
    { status: "completed", commission_vnd: 38000, shop_voucher_discount_vnd: 60000 },
    { status: "DELIVERED", commission_vnd: 18000 },
    { status: "SHIPPING", commission_vnd: 14250 },
    { status: "RETURN_REQUESTED", commission_vnd: 46500 },
    { status: "CONFIRMED", commission_vnd: 38000 },
    { status: "CANCELLED", commission_vnd: 25000 },
  ];
  assert.deepEqual(summarizeSellerSettledDeductions(sample), {
    orderCount: 3,
    deductionsVnd: 163500,
  });
  assert.deepEqual(
    summarizeSellerSettledDeductions([{ status: "DELIVERED", commission_vnd: 18000 }]),
    { orderCount: 0, deductionsVnd: 0 }
  );
});

test("L-20: extractCompletedOrderCount reads exact COMPLETED count from status_counts and distinguishes missing breakdown", () => {
  assert.equal(
    extractCompletedOrderCount([
      { status: "CONFIRMED", count: 76 },
      { status: "COMPLETED", count: 56 },
      { status: "CANCELLED", count: 663 },
    ]),
    56
  );
  assert.equal(extractCompletedOrderCount([{ status: "ORDER_STATUS_COMPLETED", count: 12 }]), 12);
  assert.equal(extractCompletedOrderCount([{ status: "CONFIRMED", count: 5 }]), 0);
  assert.equal(extractCompletedOrderCount([]), null);
  assert.equal(extractCompletedOrderCount(null), null);
  assert.equal(extractCompletedOrderCount(undefined), null);
});

test("L-20: resolveSellerTotalEarnedHint hides partial fee sum when 100-order sample misses COMPLETED orders and keeps full-sample summary", () => {
  // Reproduces L-20: 100-order sample contains 10 COMPLETED, real completedTotal is 56
  const truncatedSample = [
    ...Array.from({ length: 10 }, () => ({
      status: "COMPLETED",
      commission_vnd: 15000,
      shop_voucher_discount_vnd: 10000,
    })),
    ...Array.from({ length: 90 }, () => ({ status: "CANCELLED", commission_vnd: 5000 })),
  ];
  const truncatedHint = resolveSellerTotalEarnedHint({
    orders: truncatedSample,
    completedTotal: 56,
    ordersTotal: 875,
  });
  assert.deepEqual(truncatedHint, {
    kind: "count_only",
    orderCount: 56,
    text: "56 đơn hoàn tất",
  });
  assert.equal(truncatedHint.text.includes("Chiết khấu"), false);
  assert.equal(truncatedHint.text.includes("₫"), false);

  // Full sample branch: all COMPLETED orders are in the loaded sample -> keep deduction summary
  const fullSample = [
    { status: "COMPLETED", commission_vnd: 19500 },
    { status: "COMPLETED", commission_vnd: 16000, shop_voucher_discount_vnd: 30000 },
    { status: "CONFIRMED", commission_vnd: 12000 },
  ];
  const fullHint = resolveSellerTotalEarnedHint({
    orders: fullSample,
    completedTotal: 2,
    ordersTotal: 3,
  });
  assert.deepEqual(fullHint, {
    kind: "deductions",
    orderCount: 2,
    deductionsVnd: 65500,
    text: "Chiết khấu & phí (2 đơn hoàn tất): 65.500₫",
  });

  // Zero completed orders with status_counts -> default neutral hint
  assert.deepEqual(
    resolveSellerTotalEarnedHint({
      orders: [{ status: "CONFIRMED", commission_vnd: 12000 }],
      completedTotal: 0,
      ordersTotal: 1,
    }),
    { kind: "default", text: SELLER_TOTAL_EARNED_DEFAULT_HINT }
  );

  // Missing status_counts when total > loaded orders -> do NOT claim sample count or partial fees
  const missingCountsTruncated = resolveSellerTotalEarnedHint({
    orders: truncatedSample,
    completedTotal: null,
    ordersTotal: 250,
  });
  assert.deepEqual(missingCountsTruncated, {
    kind: "default",
    text: SELLER_TOTAL_EARNED_DEFAULT_HINT,
  });

  // Missing status_counts when all orders fit in loaded sample -> preserve legacy summary
  const missingCountsComplete = resolveSellerTotalEarnedHint({
    orders: fullSample,
    completedTotal: null,
    ordersTotal: 3,
  });
  assert.deepEqual(missingCountsComplete, {
    kind: "deductions",
    orderCount: 2,
    deductionsVnd: 65500,
    text: "Chiết khấu & phí (2 đơn hoàn tất): 65.500₫",
  });

  // Wiring check: finance/page.tsx requests status_counts and SellerFinanceClient uses resolveSellerTotalEarnedHint
  const dir = dirname(fileURLToPath(import.meta.url));
  const pageSrc = readFileSync(resolve(dir, "../../app/(seller)/seller/finance/page.tsx"), "utf8");
  const clientSrc = readFileSync(resolve(dir, "SellerFinanceClient.tsx"), "utf8");
  assert.ok(pageSrc.includes("loadSellerOrders(100, 1, true)"));
  assert.ok(pageSrc.includes("extractCompletedOrderCount("));
  assert.ok(clientSrc.includes("resolveSellerTotalEarnedHint("));
});

test("resolveWithdrawableVnd prefers non-negative safe integer withdrawable_vnd and falls back to available_vnd", () => {
  assert.equal(
    resolveWithdrawableVnd({ available_vnd: 1_000_000, withdrawable_vnd: 750_000 }),
    750_000
  );
  assert.equal(resolveWithdrawableVnd({ available_vnd: 1_000_000 }), 1_000_000);
  assert.equal(resolveWithdrawableVnd({ available_vnd: 300_000, withdrawable_vnd: 0 }), 0);
  assert.equal(
    Object.is(resolveWithdrawableVnd({ available_vnd: 300_000, withdrawable_vnd: -0 }), 0),
    true
  );
  assert.equal(
    resolveWithdrawableVnd({ available_vnd: 1_000_000, withdrawable_vnd: -1 }),
    1_000_000
  );
  assert.equal(
    resolveWithdrawableVnd({ available_vnd: 1_000_000, withdrawable_vnd: 1.5 }),
    1_000_000
  );
  assert.equal(
    resolveWithdrawableVnd({ available_vnd: 1_000_000, withdrawable_vnd: "750000" }),
    1_000_000
  );
  assert.equal(
    resolveWithdrawableVnd({ available_vnd: 1_000_000, withdrawable_vnd: Number.NaN }),
    1_000_000
  );
  assert.equal(resolveWithdrawableVnd(null), 0);
  assert.equal(resolveWithdrawableVnd(undefined), 0);
});

test("withdrawableShortfallVnd returns fee-deduction shortfall or 0 when missing/equal", () => {
  assert.equal(
    withdrawableShortfallVnd({ available_vnd: 1_000_000, withdrawable_vnd: 750_000 }),
    250_000
  );
  assert.equal(withdrawableShortfallVnd({ available_vnd: 1_000_000 }), 0);
  assert.equal(
    withdrawableShortfallVnd({ available_vnd: 1_000_000, withdrawable_vnd: 1_000_000 }),
    0
  );
  assert.equal(withdrawableShortfallVnd({ available_vnd: 300_000, withdrawable_vnd: 0 }), 300_000);
  assert.equal(withdrawableShortfallVnd({ available_vnd: 1_000_000, withdrawable_vnd: -100 }), 0);
  assert.equal(withdrawableShortfallVnd(null), 0);
  assert.equal(withdrawableShortfallVnd(undefined), 0);
});

test("evaluateSellerPayoutReadiness blocks withdrawal when resolved withdrawable_vnd is 0 despite positive available_vnd", () => {
  const withdrawableZero = resolveWithdrawableVnd({
    available_vnd: 300_000,
    withdrawable_vnd: 0,
  });
  assert.equal(withdrawableZero, 0);
  assert.deepEqual(
    evaluateSellerPayoutReadiness({
      bankAccountStatus: "VERIFIED",
      isPayoutLocked: false,
      availableVnd: withdrawableZero,
      payoutPendingVnd: 0,
      hasPendingPayoutRow: false,
    }),
    { ready: false, reason: "zero_balance" }
  );

  const withdrawablePositive = resolveWithdrawableVnd({
    available_vnd: 1_000_000,
    withdrawable_vnd: 750_000,
  });
  assert.deepEqual(
    evaluateSellerPayoutReadiness({
      bankAccountStatus: "VERIFIED",
      isPayoutLocked: false,
      availableVnd: withdrawablePositive,
      payoutPendingVnd: 0,
      hasPendingPayoutRow: false,
    }),
    { ready: true }
  );
});

test("resolveWithdrawableHint covers missing balance, fee shortfall, positive balance, and zero balance", () => {
  assert.equal(
    resolveWithdrawableHint({
      hasBalance: false,
      withdrawableVnd: 0,
      shortfallVnd: 0,
      availableVnd: 0,
    }),
    "Chờ đồng bộ từ dịch vụ thanh toán"
  );

  assert.equal(
    resolveWithdrawableHint({
      hasBalance: true,
      withdrawableVnd: 750_000,
      shortfallVnd: 250_000,
      availableVnd: 1_000_000,
    }),
    "Đã trừ 250.000₫ phí còn nợ từ số dư khả dụng 1.000.000₫"
  );

  assert.equal(
    resolveWithdrawableHint({
      hasBalance: true,
      withdrawableVnd: 0,
      shortfallVnd: 300_000,
      availableVnd: 300_000,
    }),
    "Đã trừ 300.000₫ phí còn nợ từ số dư khả dụng 300.000₫"
  );

  assert.equal(
    resolveWithdrawableHint({
      hasBalance: true,
      withdrawableVnd: 500_000,
      shortfallVnd: 0,
      availableVnd: 500_000,
    }),
    "Có thể tạo yêu cầu rút tiền về ngân hàng"
  );

  const zeroNoDebtHint = resolveWithdrawableHint({
    hasBalance: true,
    withdrawableVnd: 0,
    shortfallVnd: 0,
    availableVnd: 0,
  });
  assert.equal(zeroNoDebtHint, "Chưa có số dư có thể rút");
  assert.equal(zeroNoDebtHint.includes("Có thể tạo"), false);
});

test("SellerFinanceClient wires withdrawableVnd to payout validation and displays Có thể rút", () => {
  const dir = dirname(fileURLToPath(import.meta.url));
  const clientSrc = readFileSync(resolve(dir, "SellerFinanceClient.tsx"), "utf8");
  assert.ok(clientSrc.includes("resolveWithdrawableVnd(balance)"));
  assert.ok(clientSrc.includes("withdrawableShortfallVnd(balance)"));
  assert.ok(clientSrc.includes("resolveWithdrawableHint("));
  assert.ok(clientSrc.includes("availableVnd: withdrawableVnd"));
  assert.ok(clientSrc.includes("validateWithdrawAmountInput(withdrawAmountRaw, withdrawableVnd)"));
  assert.ok(clientSrc.includes('label: "Có thể rút"'));
  assert.ok(clientSrc.includes("Rút tối đa {formatVnd(withdrawableVnd)}"));
  assert.ok(clientSrc.includes('<span className="tabular-nums">{withdrawableHint}</span>'));
});
