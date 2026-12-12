// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/account/returnRequestSummary.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { resolveBuyerReturnRefundSummary } from "./orderMeta.ts";
import {
  BUYER_RETURN_REASONS,
  INITIAL_BUYER_RETURN_REASON,
  SELECT_RETURN_REASON_HINT,
  canAdvanceReturnWizardStep,
  isBuyerReturnReasonSelected,
} from "./orderReturnExchangeB09.ts";
import {
  buildReturnConfirmationSummary,
  classifyReturnReason,
  computeAlreadyRefundedVnd,
} from "./returnRequestSummary.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));

const FORBIDDEN_COPY_RE =
  /(?<!\p{L})(?:gian hàng|shop|phí ship|ship|size|chúng tôi|bấm|nhấn|khoá|huỷ|xoá|hoá|nhé|nha|ạ|VNĐ|VND|JWT|HMAC|saga|Redis|sandbox|return_fee_bearer|SettleRefund|ACCEPT_RETURN)(?!\p{L})/iu;

test("L5: initial return reason is empty and step 1 cannot advance until a reason is chosen", () => {
  assert.equal(INITIAL_BUYER_RETURN_REASON, "");
  assert.equal(SELECT_RETURN_REASON_HINT, "Chọn lý do trả hàng");
  assert.equal(isBuyerReturnReasonSelected(INITIAL_BUYER_RETURN_REASON), false);
  assert.equal(isBuyerReturnReasonSelected("   "), false);
  assert.equal(isBuyerReturnReasonSelected(null), false);
  assert.equal(isBuyerReturnReasonSelected(BUYER_RETURN_REASONS[0]), true);

  assert.equal(canAdvanceReturnWizardStep({ step: 1, reason: INITIAL_BUYER_RETURN_REASON }), false);
  assert.equal(canAdvanceReturnWizardStep({ step: 1, reason: "   " }), false);
  assert.equal(canAdvanceReturnWizardStep({ step: 1, reason: BUYER_RETURN_REASONS[0] }), true);
  assert.equal(canAdvanceReturnWizardStep({ step: 2, reason: "" }), true);

  assert.equal(classifyReturnReason(INITIAL_BUYER_RETURN_REASON), "unselected");
  const unselected = buildReturnConfirmationSummary({
    order: { total: 473500, paymentMethodRaw: "COD", paymentMethod: "cod" },
    reason: INITIAL_BUYER_RETURN_REASON,
  });
  assert.equal(unselected.hasSelectedReason, false);
  assert.equal(unselected.reasonCategory, "unselected");
});

test("L5: COD order with seller-fault reason matches post-submit refund amount, bearer rule, and bank destination", () => {
  const order = {
    total: 473500,
    paymentMethodRaw: "COD",
    paymentMethod: "cod",
  };
  const summary = buildReturnConfirmationSummary({
    order,
    reason: "Sản phẩm lỗi hoặc hư hỏng",
    returnType: "REFUND",
    refunds: [],
  });

  // Must match the exact post-submit formula used by OrderDetailClientView (`resolveBuyerReturnRefundSummary`)
  const postSubmit = resolveBuyerReturnRefundSummary(
    {
      status: "PENDING",
      return_type: "REFUND",
      refund_amount_vnd: order.total,
      return_fee_vnd: 0,
      return_fee_bearer: "",
    },
    []
  );
  assert.equal(summary.expectedRefundVnd, postSubmit.netRefundAmountVnd);
  assert.equal(summary.expectedRefundVnd, 473500);
  assert.equal(summary.expectedRefundFormatted, "473.500₫");
  assert.equal(summary.isPartialRefund, false);
  assert.equal(summary.alreadyRefundedVnd, 0);

  // Seller-fault reason classification and truthful backend fee rule
  assert.equal(summary.reasonCategory, "seller_fault");
  assert.equal(summary.returnFeePolicy, "seller_on_approval_or_admin_decides");
  assert.match(summary.returnFeeHeadline, /cửa hàng chịu khi duyệt/i);
  assert.match(summary.returnFeeDetail, /khi tạo vận đơn/i);
  assert.match(summary.returnFeeDetail, /quản trị viên quyết định/i);

  // COD refund destination: bank account submitted by buyer after return receipt
  assert.equal(summary.paymentMethod, "COD");
  assert.equal(summary.refundDestinationKind, "bank_transfer_cod");
  assert.match(summary.refundDestinationHeadline, /tài khoản ngân hàng bạn cung cấp/i);
  assert.match(summary.refundDestinationDetail, /cửa hàng nhận lại hàng/i);
});

test("L5: VietQR order distinguishes seller-fault vs buyer-preference reasons and accurately states bank-transfer refund", () => {
  const order = {
    total: 223000,
    paymentMethodRaw: "VIETQR",
    paymentMethod: "vietqr",
  };

  const sellerFault = buildReturnConfirmationSummary({
    order,
    reason: "Giao sai sản phẩm hoặc phân loại",
    returnType: "REFUND",
    refunds: [],
  });
  assert.equal(sellerFault.expectedRefundVnd, 223000);
  assert.equal(sellerFault.expectedRefundFormatted, "223.000₫");
  assert.equal(sellerFault.reasonCategory, "seller_fault");
  assert.equal(sellerFault.paymentMethod, "VIETQR");
  assert.equal(sellerFault.refundDestinationKind, "bank_transfer_vietqr");
  assert.match(sellerFault.refundDestinationHeadline, /tài khoản ngân hàng bạn cung cấp/i);
  assert.match(
    sellerFault.refundDestinationDetail,
    /không hoàn tự động về tài khoản gốc/i,
    "VietQR refunds in services/payment require buyer bank account + manual bank transfer settlement"
  );

  // Change-of-mind / buyer-preference reasons must NOT promise free return shipping unconditionally
  for (const reason of ["Không vừa kích cỡ", "Lý do khác", "Đổi ý"]) {
    const buyerPref = buildReturnConfirmationSummary({
      order,
      reason,
      returnType: "REFUND",
      refunds: [],
    });
    assert.equal(buyerPref.reasonCategory, "buyer_preference", `reason=${reason}`);
    assert.notEqual(
      buyerPref.returnFeeHeadline,
      sellerFault.returnFeeHeadline,
      "buyer-preference reason must distinguish fee-bearer notice from seller-fault reason"
    );
    assert.match(buyerPref.returnFeeHeadline, /sau khi cửa hàng duyệt/i);
    assert.match(buyerPref.returnFeeDetail, /bạn chịu phí/i);
    assert.match(buyerPref.returnFeeDetail, /trừ vào tiền hoàn/i);
  }
});

test("L5: ZaloPay order states automatic refund to original Ví ZaloPay with bank-transfer fallback", () => {
  const summary = buildReturnConfirmationSummary({
    order: { total: 350000, paymentMethodRaw: "ZALOPAY", paymentMethod: "vi_sandbox" },
    reason: "Không đúng mô tả",
    returnType: "REFUND",
  });

  assert.equal(summary.paymentMethod, "ZALOPAY");
  assert.equal(summary.expectedRefundVnd, 350000);
  assert.equal(summary.refundDestinationKind, "zalopay_wallet");
  assert.match(summary.refundDestinationHeadline, /Ví ZaloPay/);
  assert.match(summary.refundDestinationDetail, /hoàn tự động về Ví ZaloPay/);
  assert.match(summary.refundDestinationDetail, /tài khoản ngân hàng/);
});

test("L5: partial return and prior partial refunds compute exact integer VND matching backend rules", () => {
  // 1. Prior settled partial refund reduces remaining refundable balance; ignores late/pending/failed refunds
  const refunds = [
    { amount_vnd: 150000, status: "DONE", is_late_payment: false },
    { amount_vnd: 50000, status: "PENDING", is_late_payment: false },
    { amount_vnd: 25000, status: "DONE", is_late_payment: true },
    { amount_vnd: 40000, status: "FAILED", is_late_payment: false },
    { amount_vnd: 30000, status: "REJECTED", is_late_payment: false },
  ];
  assert.equal(computeAlreadyRefundedVnd(refunds), 150000);

  const afterPriorRefund = buildReturnConfirmationSummary({
    order: { total: 473500, paymentMethodRaw: "COD" },
    reason: "Thiếu hàng hoặc phụ kiện",
    refunds,
  });
  assert.equal(afterPriorRefund.alreadyRefundedVnd, 150000);
  assert.equal(afterPriorRefund.expectedRefundVnd, 323500);
  assert.equal(afterPriorRefund.expectedRefundFormatted, "323.500₫");
  assert.equal(afterPriorRefund.isPartialRefund, true);
  assert.match(afterPriorRefund.refundAmountNote ?? "", /150\.000₫/);
  assert.match(afterPriorRefund.refundAmountNote ?? "", /473\.500₫/);

  // 2. Explicit partial return amount strictly below order total
  const partialTarget = buildReturnConfirmationSummary({
    order: { total: 473500, paymentMethodRaw: "VIETQR" },
    reason: "Không vừa kích cỡ",
    partialReturnAmountVnd: 180000,
  });
  assert.equal(partialTarget.expectedRefundVnd, 180000);
  assert.equal(partialTarget.expectedRefundFormatted, "180.000₫");
  assert.equal(partialTarget.isPartialRefund, true);
  assert.match(partialTarget.refundAmountNote ?? "", /Hoàn một phần/);

  // 3. Explicit partial return amount capped at remaining unrefunded balance
  const cappedPartial = buildReturnConfirmationSummary({
    order: { total: 473500, paymentMethodRaw: "COD" },
    reason: "Sản phẩm lỗi hoặc hư hỏng",
    refunds: [{ amount_vnd: 150000, status: "COMPLETED" }],
    partialReturnAmountVnd: 400000,
  });
  assert.equal(cappedPartial.expectedRefundVnd, 323500);
  assert.equal(cappedPartial.isPartialRefund, true);

  // 4. Partial return with known buyer-borne return shipping fee delegates to resolveBuyerReturnRefundSummary (SHIP08)
  const partialBuyerFee = buildReturnConfirmationSummary({
    order: { total: 473500, paymentMethodRaw: "COD" },
    reason: "Không vừa kích cỡ",
    partialReturnAmountVnd: 180000,
    returnFeeVnd: 30000,
    returnFeeBearer: "BUYER",
  });
  assert.equal(partialBuyerFee.expectedRefundVnd, 150000);
  assert.equal(partialBuyerFee.expectedRefundFormatted, "150.000₫");
  assert.match(partialBuyerFee.refundAmountNote ?? "", /30\.000₫/);
});

test("L5: exchange and zero-VND orders produce accurate non-monetary confirmation summaries", () => {
  const exchange = buildReturnConfirmationSummary({
    order: { total: 299000, paymentMethodRaw: "VIETQR" },
    reason: "Không vừa kích cỡ",
    returnType: "EXCHANGE",
  });
  assert.equal(exchange.expectedRefundVnd, null);
  assert.equal(exchange.expectedRefundFormatted, "0₫");
  assert.equal(exchange.returnFeePolicy, "exchange_no_return_unless_requested");
  assert.equal(exchange.refundDestinationKind, "exchange_no_refund");
  assert.match(exchange.refundAmountNote ?? "", /đơn thay thế 0₫/i);
  assert.match(exchange.refundDestinationDetail, /đơn thay thế 0₫/i);

  const zeroOrder = buildReturnConfirmationSummary({
    order: { total: 0, paymentMethodRaw: "COD" },
    reason: "Sản phẩm lỗi hoặc hư hỏng",
    returnType: "REFUND",
  });
  assert.equal(zeroOrder.expectedRefundVnd, 0);
  assert.equal(zeroOrder.expectedRefundFormatted, "0₫");
  assert.equal(zeroOrder.refundDestinationKind, "zero_refund");
});

test("L5: all confirmation summary copy follows approved glossary and tone guide", () => {
  const methods = ["COD", "VIETQR", "ZALOPAY"];
  const reasons = [...BUYER_RETURN_REASONS, ""];
  const types = ["REFUND", "EXCHANGE"];

  for (const method of methods) {
    for (const reason of reasons) {
      for (const returnType of types) {
        const s = buildReturnConfirmationSummary({
          order: { total: 473500, paymentMethodRaw: method },
          reason,
          returnType,
        });
        const allText = [
          s.expectedRefundFormatted,
          s.refundAmountNote ?? "",
          s.returnFeeHeadline,
          s.returnFeeDetail,
          s.refundDestinationHeadline,
          s.refundDestinationDetail,
        ].join(" | ");
        assert.equal(
          FORBIDDEN_COPY_RE.test(allText),
          false,
          `Forbidden glossary/tone wording found for method=${method} reason=${reason} type=${returnType}: ${allText}`
        );
      }
    }
  }
});

test("L5: OrderDetailClientView wires empty initial reason, locked Next button, hint, and 3-row confirmation summary", () => {
  const src = readFileSync(resolve(__dirname, "OrderDetailClientView.tsx"), "utf8");

  assert.equal(
    src.includes("useState(RETURN_REASONS[0])"),
    false,
    "returnReason must NOT preselect RETURN_REASONS[0]"
  );
  assert.equal(
    src.includes("useState(BUYER_RETURN_REASONS[0])"),
    false,
    "returnReason must NOT preselect BUYER_RETURN_REASONS[0]"
  );
  assert.ok(
    src.includes("useState<string>(INITIAL_BUYER_RETURN_REASON)") ||
      src.includes("useState(INITIAL_BUYER_RETURN_REASON)"),
    "returnReason must initialize from INITIAL_BUYER_RETURN_REASON"
  );
  assert.ok(
    src.includes("SELECT_RETURN_REASON_HINT"),
    "Step 1 must display SELECT_RETURN_REASON_HINT until a reason is chosen"
  );
  assert.ok(
    src.includes("canAdvanceReturnWizardStep"),
    "Return wizard Next button must be gated by canAdvanceReturnWizardStep"
  );
  assert.ok(
    src.includes("buildReturnConfirmationSummary"),
    "Step 3 must compute confirmation summary via buildReturnConfirmationSummary"
  );
  assert.ok(
    src.includes("Số tiền hoàn dự kiến") &&
      src.includes("Phí gửi trả và người chịu") &&
      src.includes("Tiền hoàn về đâu"),
    "Step 3 must render all three required confirmation rows"
  );
});
