// Pure confirmation summary builder for the buyer 3-step return request wizard (L5).
// Reuses `resolveBuyerReturnRefundSummary` from `orderMeta.ts` so step 3 matches the
// post-submit refund calculation and real backend rules (`services/order`, `services/payment`).
// Safe for client components and `node --test` (type stripping).
import { formatVnd } from "../../lib/format.ts";
import { normalizeEnumSuffix, resolveBuyerReturnRefundSummary } from "./orderMeta.ts";
import {
  isBuyerReturnReasonSelected,
  normalizeReturnType,
  type ReturnRequestType,
} from "./orderReturnExchangeB09.ts";

export type ReturnReasonCategory = "seller_fault" | "buyer_preference" | "unselected";

export type NormalizedOrderPaymentMethod = "COD" | "VIETQR" | "ZALOPAY";

export type ReturnFeePolicy =
  "seller_on_approval_or_admin_decides" | "exchange_no_return_unless_requested";

export type RefundDestinationKind =
  | "bank_transfer_cod"
  | "bank_transfer_vietqr"
  | "zalopay_wallet"
  | "exchange_no_refund"
  | "zero_refund";

export interface ReturnSummaryOrderInput {
  /** Total payable amount of the order in integer VND (`order.total` / `total_payable_vnd`). */
  total: number;
  /** Raw backend payment method (`"COD" | "VIETQR" | "ZALOPAY"`). */
  paymentMethodRaw?: string | null;
  /** Mapped UI payment method (`"cod" | "vietqr" | "vi_sandbox"`), used when raw is absent. */
  paymentMethod?: string | null;
}

export interface ReturnSummaryRefundRecord {
  amount_vnd?: number | null;
  status?: string | null;
  is_late_payment?: boolean | null;
}

export interface ReturnConfirmationSummaryInput {
  order: ReturnSummaryOrderInput;
  /** Selected return reason string (empty when none selected). */
  reason: string | null | undefined;
  /** `"REFUND"` (default) or `"EXCHANGE"`. */
  returnType?: ReturnRequestType | string | null;
  /** Existing refunds fetched for this order, used to compute remaining refundable balance. */
  refunds?: ReadonlyArray<ReturnSummaryRefundRecord> | null;
  /**
   * Optional explicit already-refunded amount in integer VND.
   * When omitted, derived from settled (`DONE`/`COMPLETED`), non-late-payment refunds in `refunds`,
   * matching `orders.refunded_vnd` in `services/order/internal/service/handlers.go`.
   */
  alreadyRefundedVnd?: number | null;
  /**
   * Optional partial return target in integer VND, capped at remaining refundable balance
   * (`ResolveReturnGrossRefundTarget` in `services/order/internal/store/return_partial.go`).
   */
  partialReturnAmountVnd?: number | null;
  /** Optional known return shipping fee & bearer (passed through to `resolveBuyerReturnRefundSummary`). */
  returnFeeVnd?: number | null;
  returnFeeBearer?: string | null;
}

export interface ReturnConfirmationSummary {
  returnType: ReturnRequestType;
  paymentMethod: NormalizedOrderPaymentMethod;
  hasSelectedReason: boolean;
  reasonCategory: ReturnReasonCategory;
  /** Expected net refund amount in integer VND, or `null` when `returnType === "EXCHANGE"`. */
  expectedRefundVnd: number | null;
  /** Formatted expected refund amount (e.g. `"473.500₫"` or `"0₫"`). */
  expectedRefundFormatted: string;
  /** Cumulative settled non-late refund amount already recorded on this order in integer VND. */
  alreadyRefundedVnd: number;
  /** True when returning a partial amount or when part of the order was previously refunded. */
  isPartialRefund: boolean;
  /** Optional clarification displayed beneath the expected refund amount. */
  refundAmountNote: string | null;
  returnFeePolicy: ReturnFeePolicy;
  returnFeeHeadline: string;
  returnFeeDetail: string;
  refundDestinationKind: RefundDestinationKind;
  refundDestinationHeadline: string;
  refundDestinationDetail: string;
}

const SELLER_FAULT_REASONS = new Set<string>([
  "sản phẩm lỗi hoặc hư hỏng",
  "giao sai sản phẩm hoặc phân loại",
  "không đúng mô tả",
  "thiếu hàng hoặc phụ kiện",
]);

function toNonNegativeIntVnd(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.trunc(value);
}

/**
 * Classifies a buyer return reason into seller-fault vs buyer-preference (change of mind / sizing / other).
 */
export function classifyReturnReason(reason: string | null | undefined): ReturnReasonCategory {
  if (!isBuyerReturnReasonSelected(reason)) {
    return "unselected";
  }
  const normalized = (reason ?? "").trim().toLowerCase();
  if (SELLER_FAULT_REASONS.has(normalized)) {
    return "seller_fault";
  }
  return "buyer_preference";
}

/**
 * Normalizes order payment method to `"COD" | "VIETQR" | "ZALOPAY"`.
 */
export function normalizeOrderPaymentMethod(
  order: Pick<ReturnSummaryOrderInput, "paymentMethodRaw" | "paymentMethod">
): NormalizedOrderPaymentMethod {
  const raw = (order.paymentMethodRaw ?? order.paymentMethod ?? "").trim().toUpperCase();
  if (raw === "VIETQR" || raw === "VIET_QR" || raw === "QR") {
    return "VIETQR";
  }
  if (raw === "ZALOPAY" || raw === "ZALO_PAY" || raw === "ZLP" || raw === "VI_SANDBOX") {
    return "ZALOPAY";
  }
  return "COD";
}

/**
 * Computes settled non-late refunded amount in integer VND from order refunds.
 * Matches `services/order/internal/service/handlers.go`: only settled (`DONE`/`COMPLETED`)
 * refunds with `is_late_payment !== true` accumulate into `orders.refunded_vnd`.
 */
export function computeAlreadyRefundedVnd(
  refunds: ReadonlyArray<ReturnSummaryRefundRecord> | null | undefined
): number {
  if (!Array.isArray(refunds) || refunds.length === 0) {
    return 0;
  }
  let sum = 0;
  for (const rf of refunds) {
    if (!rf || rf.is_late_payment === true) continue;
    const status = normalizeEnumSuffix(rf.status ?? undefined, "REFUND_STATUS_");
    if (status !== "DONE" && status !== "COMPLETED") continue;
    sum += toNonNegativeIntVnd(rf.amount_vnd);
  }
  return sum;
}

/**
 * Builds the 3-row confirmation summary for step 3 ("Xác nhận") of the return wizard:
 * 1. Expected refund amount (`Số tiền hoàn dự kiến`) — delegates to `resolveBuyerReturnRefundSummary`
 *    using the exact `max(0, total_payable_vnd - refunded_vnd)` and partial-cap backend rules.
 * 2. Return shipping fee & bearer (`Phí gửi trả và người chịu`) — reflects real `services/order`
 *    rules (`return_fee_vnd` calculated on return shipment creation; `return_fee_bearer` defaults
 *    to `SELLER` when store approves, or decided by admin on dispute with buyer deduction under SHIP08).
 * 3. Refund destination (`Tiền hoàn về đâu`) — reflects real `services/payment` rules (both COD
 *    and VietQR transfer to buyer-provided bank account; ZaloPay auto-refunds to original Ví ZaloPay).
 */
export function buildReturnConfirmationSummary(
  input: ReturnConfirmationSummaryInput
): ReturnConfirmationSummary {
  const returnType = normalizeReturnType(input.returnType);
  const paymentMethod = normalizeOrderPaymentMethod(input.order);
  const reasonCategory = classifyReturnReason(input.reason);
  const hasSelectedReason = reasonCategory !== "unselected";

  const totalPayableVnd = toNonNegativeIntVnd(input.order.total);
  const alreadyRefundedVnd =
    input.alreadyRefundedVnd !== undefined && input.alreadyRefundedVnd !== null
      ? toNonNegativeIntVnd(input.alreadyRefundedVnd)
      : computeAlreadyRefundedVnd(input.refunds);
  const remainingRefundableVnd = Math.max(0, totalPayableVnd - alreadyRefundedVnd);

  const hasExplicitPartialTarget =
    input.partialReturnAmountVnd !== undefined && input.partialReturnAmountVnd !== null;
  const grossRefundTargetVnd = hasExplicitPartialTarget
    ? Math.min(toNonNegativeIntVnd(input.partialReturnAmountVnd), remainingRefundableVnd)
    : remainingRefundableVnd;

  // Reuse the exact same post-submit summary helper from `orderMeta.ts` (UC-SHIP08).
  const resolved = resolveBuyerReturnRefundSummary(
    {
      status: "PENDING",
      return_type: returnType,
      refund_amount_vnd: grossRefundTargetVnd,
      return_fee_vnd: input.returnFeeVnd ?? 0,
      return_fee_bearer: input.returnFeeBearer ?? "",
    },
    input.refunds
  );

  const expectedRefundVnd =
    returnType === "EXCHANGE" ? null : (resolved.netRefundAmountVnd ?? grossRefundTargetVnd);
  const expectedRefundFormatted = formatVnd(expectedRefundVnd ?? 0);
  const isPartialRefund =
    returnType === "REFUND" &&
    totalPayableVnd > 0 &&
    (alreadyRefundedVnd > 0 || grossRefundTargetVnd < totalPayableVnd);

  let refundAmountNote: string | null = null;
  if (returnType === "EXCHANGE") {
    refundAmountNote = "Không hoàn tiền; tạo đơn thay thế 0₫ khi cửa hàng chấp nhận đổi hàng.";
  } else if (resolved.buyerPaysReturnFee) {
    refundAmountNote = `Đã trừ phí vận chuyển trả hàng ${formatVnd(resolved.returnFeeVnd)}.`;
  } else if (expectedRefundVnd === 0) {
    refundAmountNote = "Đơn hàng không phát sinh khoản tiền hoàn.";
  } else if (alreadyRefundedVnd > 0) {
    refundAmountNote = `Đã trừ ${formatVnd(alreadyRefundedVnd)} hoàn trước đó trên tổng đơn ${formatVnd(totalPayableVnd)}.`;
  } else if (isPartialRefund) {
    refundAmountNote = `Hoàn một phần trên tổng đơn ${formatVnd(totalPayableVnd)}.`;
  }

  let returnFeePolicy: ReturnFeePolicy = "seller_on_approval_or_admin_decides";
  let returnFeeHeadline: string;
  let returnFeeDetail: string;

  if (returnType === "EXCHANGE") {
    returnFeePolicy = "exchange_no_return_unless_requested";
    returnFeeHeadline = "Ấn định sau khi cửa hàng duyệt";
    returnFeeDetail =
      "Nếu cửa hàng chấp nhận đổi trực tiếp thì tạo đơn thay thế 0₫, không phát sinh phí gửi trả. Nếu cần gửi hàng về trước, phí được tính khi tạo vận đơn và cửa hàng chịu khi duyệt, hoặc quản trị viên quyết định nếu có khiếu nại.";
  } else if (reasonCategory === "unselected") {
    returnFeeHeadline = "Chưa xác định";
    returnFeeDetail = "Chọn lý do trả hàng để xem quy định phí vận chuyển trả hàng.";
  } else if (reasonCategory === "seller_fault") {
    returnFeeHeadline = "Cửa hàng chịu khi duyệt";
    returnFeeDetail =
      "Phí vận chuyển trả hàng được tính theo đơn vị vận chuyển khi tạo vận đơn. Nếu cửa hàng chấp nhận yêu cầu, cửa hàng chịu phí này; nếu có khiếu nại, quản trị viên quyết định.";
  } else {
    returnFeeHeadline = "Ấn định sau khi cửa hàng duyệt";
    returnFeeDetail =
      "Phí vận chuyển trả hàng được tính khi tạo vận đơn. Nếu cửa hàng chấp nhận, hệ thống mặc định cửa hàng chịu phí; nếu cửa hàng từ chối và bạn khiếu nại, quản trị viên có thể quyết định bạn chịu phí và trừ vào tiền hoàn.";
  }

  let refundDestinationKind: RefundDestinationKind;
  let refundDestinationHeadline: string;
  let refundDestinationDetail: string;

  if (returnType === "EXCHANGE") {
    refundDestinationKind = "exchange_no_refund";
    refundDestinationHeadline = "Không áp dụng hoàn tiền";
    refundDestinationDetail =
      "Khi cửa hàng chấp nhận đổi hàng, hệ thống tạo đơn thay thế 0₫ với phân loại bạn đã chọn.";
  } else if (expectedRefundVnd === 0) {
    refundDestinationKind = "zero_refund";
    refundDestinationHeadline = "Không phát sinh hoàn tiền";
    refundDestinationDetail = "Đơn hàng 0₫ hoặc đã được hoàn hết số tiền đã thanh toán.";
  } else if (paymentMethod === "ZALOPAY") {
    refundDestinationKind = "zalopay_wallet";
    refundDestinationHeadline = "Ví ZaloPay đã thanh toán";
    refundDestinationDetail =
      "Hệ thống hoàn tự động về Ví ZaloPay sau khi cửa hàng nhận lại hàng và xác nhận hoàn tiền. Nếu không thể hoàn tự động, bạn cung cấp tài khoản ngân hàng để nhận chuyển khoản.";
  } else if (paymentMethod === "VIETQR") {
    refundDestinationKind = "bank_transfer_vietqr";
    refundDestinationHeadline = "Tài khoản ngân hàng bạn cung cấp";
    refundDestinationDetail =
      "Chuyển khoản vào tài khoản ngân hàng bạn cung cấp trên trang đơn hàng sau khi cửa hàng nhận lại hàng và xác nhận hoàn tiền (đơn VietQR không hoàn tự động về tài khoản gốc).";
  } else {
    refundDestinationKind = "bank_transfer_cod";
    refundDestinationHeadline = "Tài khoản ngân hàng bạn cung cấp";
    refundDestinationDetail =
      "Chuyển khoản vào tài khoản ngân hàng bạn cung cấp trên trang đơn hàng sau khi cửa hàng nhận lại hàng và xác nhận hoàn tiền.";
  }

  return {
    returnType,
    paymentMethod,
    hasSelectedReason,
    reasonCategory,
    expectedRefundVnd,
    expectedRefundFormatted,
    alreadyRefundedVnd,
    isPartialRefund,
    refundAmountNote,
    returnFeePolicy,
    returnFeeHeadline,
    returnFeeDetail,
    refundDestinationKind,
    refundDestinationHeadline,
    refundDestinationDetail,
  };
}
