// Pure confirmation summary builder for the buyer 3-step return request wizard (L5).
// Reuses `resolveBuyerReturnRefundSummary` from `orderMeta.ts` so step 3 matches
// post-submit refund calculations and backend rules (`services/order`, `services/payment`).
// Safe for client components and `node --test` (type stripping).
import { formatVnd } from "../../lib/format.ts";
import { normalizeEnumSuffix, resolveBuyerReturnRefundSummary } from "./orderMeta.ts";
import {
  isBuyerReturnReasonSelected,
  normalizeReturnType,
  type ReturnRequestType,
} from "./orderReturnExchangeB09.ts";

export interface ReturnConfirmationSummaryInput {
  order: {
    total: number;
    paymentMethodRaw?: string | null;
    paymentMethod?: string | null;
  };
  reason: string | null | undefined;
  returnType?: ReturnRequestType | string | null;
  refunds?: ReadonlyArray<{
    amount_vnd?: number | null;
    status?: string | null;
    is_late_payment?: boolean | null;
  }> | null;
}

export interface ReturnConfirmationSummary {
  expectedRefundVnd: number | null;
  refundAmountNote: string | null;
  returnFeeHeadline: string;
  returnFeeDetail: string;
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
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0;
}

function sumSettledRefundsVnd(refunds: ReturnConfirmationSummaryInput["refunds"]): number {
  if (!Array.isArray(refunds) || refunds.length === 0) return 0;
  let sum = 0;
  for (const rf of refunds) {
    if (!rf || rf.is_late_payment === true) continue;
    const status = normalizeEnumSuffix(rf.status ?? undefined, "REFUND_STATUS_");
    if (status === "DONE" || status === "COMPLETED") {
      sum += toNonNegativeIntVnd(rf.amount_vnd);
    }
  }
  return sum;
}

export function buildReturnConfirmationSummary(
  input: ReturnConfirmationSummaryInput
): ReturnConfirmationSummary {
  const returnType = normalizeReturnType(input.returnType);
  const rawMethod = (input.order.paymentMethodRaw ?? input.order.paymentMethod ?? "")
    .trim()
    .toUpperCase();
  const isVietQr = rawMethod === "VIETQR" || rawMethod === "VIET_QR" || rawMethod === "QR";
  const isZaloPay =
    rawMethod === "ZALOPAY" ||
    rawMethod === "ZALO_PAY" ||
    rawMethod === "ZLP" ||
    rawMethod === "VI_SANDBOX";

  const totalPayableVnd = toNonNegativeIntVnd(input.order.total);
  const alreadyRefundedVnd = sumSettledRefundsVnd(input.refunds);
  const remainingVnd = Math.max(0, totalPayableVnd - alreadyRefundedVnd);

  // Reuse `resolveBuyerReturnRefundSummary` from `orderMeta.ts` (post-submit path).
  const resolved = resolveBuyerReturnRefundSummary(
    {
      status: "PENDING",
      return_type: returnType,
      refund_amount_vnd: remainingVnd,
      return_fee_vnd: 0,
      return_fee_bearer: "",
    },
    input.refunds
  );
  const expectedRefundVnd =
    returnType === "EXCHANGE" ? null : (resolved.netRefundAmountVnd ?? remainingVnd);

  let refundAmountNote: string | null = null;
  if (returnType === "EXCHANGE") {
    refundAmountNote = "Không hoàn tiền; tạo đơn thay thế 0₫ khi cửa hàng chấp nhận đổi hàng.";
  } else if (expectedRefundVnd === 0) {
    refundAmountNote = "Đơn hàng không phát sinh khoản tiền hoàn.";
  } else if (alreadyRefundedVnd > 0) {
    refundAmountNote = `Đã trừ ${formatVnd(alreadyRefundedVnd)} hoàn trước đó trên tổng đơn ${formatVnd(totalPayableVnd)}.`;
  }

  let returnFeeHeadline: string;
  let returnFeeDetail: string;
  if (returnType === "EXCHANGE") {
    returnFeeHeadline = "Ấn định sau khi cửa hàng duyệt";
    returnFeeDetail =
      "Nếu cửa hàng chấp nhận đổi trực tiếp thì tạo đơn thay thế 0₫, không phát sinh phí gửi trả. Nếu cần gửi hàng về trước, phí được tính khi tạo vận đơn và cửa hàng chịu khi duyệt, hoặc quản trị viên quyết định nếu có khiếu nại.";
  } else if (!isBuyerReturnReasonSelected(input.reason)) {
    returnFeeHeadline = "Chưa xác định";
    returnFeeDetail = "Chọn lý do trả hàng để xem quy định phí vận chuyển trả hàng.";
  } else if (SELLER_FAULT_REASONS.has((input.reason ?? "").trim().toLowerCase())) {
    returnFeeHeadline = "Cửa hàng chịu khi duyệt";
    returnFeeDetail =
      "Phí vận chuyển trả hàng được tính theo đơn vị vận chuyển khi tạo vận đơn. Nếu cửa hàng chấp nhận yêu cầu, cửa hàng chịu phí này; nếu có khiếu nại, quản trị viên quyết định.";
  } else {
    returnFeeHeadline = "Ấn định sau khi cửa hàng duyệt";
    returnFeeDetail =
      "Phí vận chuyển trả hàng được tính khi tạo vận đơn. Nếu cửa hàng chấp nhận, hệ thống mặc định cửa hàng chịu phí; nếu cửa hàng từ chối và bạn khiếu nại, quản trị viên có thể quyết định bạn chịu phí và trừ vào tiền hoàn.";
  }

  let refundDestinationHeadline: string;
  let refundDestinationDetail: string;
  if (returnType === "EXCHANGE") {
    refundDestinationHeadline = "Không áp dụng hoàn tiền";
    refundDestinationDetail =
      "Khi cửa hàng chấp nhận đổi hàng, hệ thống tạo đơn thay thế 0₫ với phân loại bạn đã chọn.";
  } else if (expectedRefundVnd === 0) {
    refundDestinationHeadline = "Không phát sinh hoàn tiền";
    refundDestinationDetail = "Đơn hàng 0₫ hoặc đã được hoàn hết số tiền đã thanh toán.";
  } else if (isZaloPay) {
    refundDestinationHeadline = "Ví ZaloPay đã thanh toán";
    refundDestinationDetail =
      "Hệ thống hoàn tự động về Ví ZaloPay sau khi cửa hàng nhận lại hàng và xác nhận hoàn tiền. Nếu không thể hoàn tự động, bạn cung cấp tài khoản ngân hàng để nhận chuyển khoản.";
  } else if (isVietQr) {
    refundDestinationHeadline = "Tài khoản ngân hàng bạn cung cấp";
    refundDestinationDetail =
      "Chuyển khoản vào tài khoản ngân hàng bạn cung cấp trên trang đơn hàng sau khi cửa hàng nhận lại hàng và xác nhận hoàn tiền (đơn VietQR không hoàn tự động về tài khoản gốc).";
  } else {
    refundDestinationHeadline = "Tài khoản ngân hàng bạn cung cấp";
    refundDestinationDetail =
      "Chuyển khoản vào tài khoản ngân hàng bạn cung cấp trên trang đơn hàng sau khi cửa hàng nhận lại hàng và xác nhận hoàn tiền.";
  }

  return {
    expectedRefundVnd,
    refundAmountNote,
    returnFeeHeadline,
    returnFeeDetail,
    refundDestinationHeadline,
    refundDestinationDetail,
  };
}
