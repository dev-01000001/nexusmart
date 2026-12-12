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
import { buildReturnConfirmationSummary } from "./returnRequestSummary.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));

const FORBIDDEN_COPY_RE =
  /(?<!\p{L})(?:gian hàng|shop|phí ship|ship|size|chúng tôi|bấm|nhấn|khoá|huỷ|xoá|hoá|nhé|nha|ạ|VNĐ|VND|JWT|HMAC|saga|Redis|sandbox|return_fee_bearer|SettleRefund|ACCEPT_RETURN)(?!\p{L})/iu;

test("L5: unselected reason starts empty, locks step 1, and shows pending fee prompt", () => {
  assert.equal(INITIAL_BUYER_RETURN_REASON, "");
  assert.equal(SELECT_RETURN_REASON_HINT, "Chọn lý do trả hàng");
  assert.equal(isBuyerReturnReasonSelected(INITIAL_BUYER_RETURN_REASON), false);
  assert.equal(isBuyerReturnReasonSelected("   "), false);
  assert.equal(isBuyerReturnReasonSelected(BUYER_RETURN_REASONS[0]), true);

  assert.equal(canAdvanceReturnWizardStep({ step: 1, reason: INITIAL_BUYER_RETURN_REASON }), false);
  assert.equal(canAdvanceReturnWizardStep({ step: 1, reason: BUYER_RETURN_REASONS[0] }), true);
  assert.equal(canAdvanceReturnWizardStep({ step: 2, reason: "" }), true);

  const unselected = buildReturnConfirmationSummary({
    order: { total: 473500, paymentMethodRaw: "COD", paymentMethod: "cod" },
    reason: INITIAL_BUYER_RETURN_REASON,
  });
  assert.equal(unselected.expectedRefundVnd, 473500);
  assert.equal(unselected.returnFeeHeadline, "Chưa xác định");
  assert.match(unselected.returnFeeDetail, /Chọn lý do trả hàng/);
});

test("L5: COD order with seller-fault reason matches post-submit refund amount, fee rule, and bank destination", () => {
  const order = { total: 473500, paymentMethodRaw: "COD", paymentMethod: "cod" };
  const summary = buildReturnConfirmationSummary({
    order,
    reason: "Sản phẩm lỗi hoặc hư hỏng",
    returnType: "REFUND",
    refunds: [],
  });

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
  assert.equal(summary.refundAmountNote, null);
  assert.equal(summary.returnFeeHeadline, "Cửa hàng chịu khi duyệt");
  assert.match(summary.returnFeeDetail, /khi tạo vận đơn/i);
  assert.match(summary.returnFeeDetail, /quản trị viên quyết định/i);
  assert.equal(summary.refundDestinationHeadline, "Tài khoản ngân hàng bạn cung cấp");
  assert.match(summary.refundDestinationDetail, /cửa hàng nhận lại hàng/i);
  assert.doesNotMatch(summary.refundDestinationDetail, /VietQR/i);
});

test("L5: VietQR order distinguishes seller-fault vs sizing/other reasons and states bank-transfer destination", () => {
  const order = { total: 223000, paymentMethodRaw: "VIETQR", paymentMethod: "vietqr" };

  const sellerFault = buildReturnConfirmationSummary({
    order,
    reason: "Giao sai sản phẩm hoặc phân loại",
    returnType: "REFUND",
    refunds: [],
  });
  assert.equal(sellerFault.expectedRefundVnd, 223000);
  assert.equal(sellerFault.returnFeeHeadline, "Cửa hàng chịu khi duyệt");
  assert.equal(sellerFault.refundDestinationHeadline, "Tài khoản ngân hàng bạn cung cấp");
  assert.match(sellerFault.refundDestinationDetail, /không hoàn tự động về tài khoản gốc/i);

  for (const reason of ["Không vừa kích cỡ", "Lý do khác", "Đổi ý"]) {
    const buyerPref = buildReturnConfirmationSummary({
      order,
      reason,
      returnType: "REFUND",
      refunds: [],
    });
    assert.equal(buyerPref.expectedRefundVnd, 223000);
    assert.notEqual(buyerPref.returnFeeHeadline, sellerFault.returnFeeHeadline);
    assert.equal(buyerPref.returnFeeHeadline, "Ấn định sau khi cửa hàng duyệt");
    assert.match(buyerPref.returnFeeDetail, /bạn chịu phí/i);
    assert.match(buyerPref.returnFeeDetail, /trừ vào tiền hoàn/i);
  }
});

test("L5: ZaloPay order states automatic refund to Ví ZaloPay with bank-transfer fallback", () => {
  const summary = buildReturnConfirmationSummary({
    order: { total: 350000, paymentMethodRaw: "ZALOPAY", paymentMethod: "vi_sandbox" },
    reason: "Không đúng mô tả",
    returnType: "REFUND",
  });

  assert.equal(summary.expectedRefundVnd, 350000);
  assert.equal(summary.refundDestinationHeadline, "Ví ZaloPay đã thanh toán");
  assert.match(summary.refundDestinationDetail, /hoàn tự động về Ví ZaloPay/);
  assert.match(summary.refundDestinationDetail, /tài khoản ngân hàng/);
});

test("L5: previously partially refunded order subtracts only settled non-late refunds", () => {
  const summary = buildReturnConfirmationSummary({
    order: { total: 473500, paymentMethodRaw: "COD" },
    reason: "Thiếu hàng hoặc phụ kiện",
    refunds: [
      { amount_vnd: 150000, status: "DONE", is_late_payment: false },
      { amount_vnd: 50000, status: "PENDING", is_late_payment: false },
      { amount_vnd: 25000, status: "DONE", is_late_payment: true },
      { amount_vnd: 40000, status: "FAILED", is_late_payment: false },
      { amount_vnd: 30000, status: "REJECTED", is_late_payment: false },
    ],
  });

  assert.equal(summary.expectedRefundVnd, 323500);
  assert.match(summary.refundAmountNote ?? "", /150\.000₫/);
  assert.match(summary.refundAmountNote ?? "", /473\.500₫/);
});

test("L5: exchange and zero-VND orders show non-monetary confirmation copy", () => {
  const exchange = buildReturnConfirmationSummary({
    order: { total: 299000, paymentMethodRaw: "VIETQR" },
    reason: "Không vừa kích cỡ",
    returnType: "EXCHANGE",
  });
  assert.equal(exchange.expectedRefundVnd, null);
  assert.match(exchange.refundAmountNote ?? "", /đơn thay thế 0₫/i);
  assert.equal(exchange.returnFeeHeadline, "Ấn định sau khi cửa hàng duyệt");
  assert.match(exchange.returnFeeDetail, /đơn thay thế 0₫/i);
  assert.equal(exchange.refundDestinationHeadline, "Không áp dụng hoàn tiền");
  assert.match(exchange.refundDestinationDetail, /đơn thay thế 0₫/i);

  const zeroOrder = buildReturnConfirmationSummary({
    order: { total: 0, paymentMethodRaw: "COD" },
    reason: "Sản phẩm lỗi hoặc hư hỏng",
    returnType: "REFUND",
  });
  assert.equal(zeroOrder.expectedRefundVnd, 0);
  assert.equal(zeroOrder.refundAmountNote, "Đơn hàng không phát sinh khoản tiền hoàn.");
  assert.equal(zeroOrder.refundDestinationHeadline, "Không phát sinh hoàn tiền");
});

test("L5: all confirmation copy follows approved glossary and tone guide", () => {
  for (const method of ["COD", "VIETQR", "ZALOPAY"]) {
    for (const reason of [...BUYER_RETURN_REASONS, ""]) {
      for (const returnType of ["REFUND", "EXCHANGE"]) {
        const s = buildReturnConfirmationSummary({
          order: { total: 473500, paymentMethodRaw: method },
          reason,
          returnType,
        });
        const allText = [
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

  assert.equal(src.includes("useState(RETURN_REASONS[0])"), false);
  assert.equal(src.includes("useState(BUYER_RETURN_REASONS[0])"), false);
  assert.ok(
    src.includes("useState<string>(INITIAL_BUYER_RETURN_REASON)") ||
      src.includes("useState(INITIAL_BUYER_RETURN_REASON)")
  );
  assert.ok(src.includes("SELECT_RETURN_REASON_HINT"));
  assert.ok(src.includes("canAdvanceReturnWizardStep"));
  assert.ok(src.includes("buildReturnConfirmationSummary"));
  assert.ok(
    src.includes("Số tiền hoàn dự kiến") &&
      src.includes("Phí gửi trả và người chịu") &&
      src.includes("Tiền hoàn về đâu")
  );
});
