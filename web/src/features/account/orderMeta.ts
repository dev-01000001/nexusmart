import type {
  GatewayOrder,
  GatewayOrderStatus,
  GatewayOrderTimelineEvent,
  GatewayPaymentMethod,
  GatewayReturnRequest,
  GatewayShipment,
  GatewayShop,
} from "@/lib/gateway-types";
import {
  GATEWAY_ORDER_STATUS_LABELS,
  GATEWAY_PAYMENT_METHOD_LABELS,
  GATEWAY_SHIPMENT_STATUS_LABELS,
  formatCarrierLabel,
  formatVnd,
  formatVoucherBenefit,
} from "../../lib/format.ts";
import { normalizeLegacyRelativeUrl } from "../../lib/legacyPaths.ts";
import { isPaymentDeadlinePassed } from "../checkout/helpers.ts";

export { formatVoucherBenefit };

export type BadgeTone = "neutral" | "warn" | "pos" | "neg";

export interface StatusMeta {
  label: string;
  tone: BadgeTone;
  description: string;
}

export const VALID_ORDER_STATUSES: readonly GatewayOrderStatus[] = [
  "PENDING",
  "CONFIRMED",
  "PREPARING",
  "SHIPPING",
  "DELIVERED",
  "COMPLETED",
  "CANCELLED",
  "RETURN_REQUESTED",
  "RETURNED",
];

export const ORDER_STATUS_INFO: Record<GatewayOrderStatus, StatusMeta> = {
  PENDING: {
    label: GATEWAY_ORDER_STATUS_LABELS.PENDING,
    tone: "warn",
    description: "Đơn hàng đang giữ chỗ sản phẩm, chờ bạn hoàn tất thanh toán.",
  },
  CONFIRMED: {
    label: GATEWAY_ORDER_STATUS_LABELS.CONFIRMED,
    tone: "neutral",
    description: "Đơn hàng đã được ghi nhận và chuyển tới cửa hàng để chuẩn bị.",
  },
  PREPARING: {
    label: GATEWAY_ORDER_STATUS_LABELS.PREPARING,
    tone: "warn",
    description: "Cửa hàng đang kiểm tra và đóng gói sản phẩm cho đơn hàng của bạn.",
  },
  SHIPPING: {
    label: GATEWAY_ORDER_STATUS_LABELS.SHIPPING,
    tone: "neutral",
    description: "Đơn vị vận chuyển đã nhận kiện hàng và đang giao tới địa chỉ của bạn.",
  },
  DELIVERED: {
    label: GATEWAY_ORDER_STATUS_LABELS.DELIVERED,
    tone: "pos",
    description:
      "Đơn hàng đã được giao thành công. Bạn có thể xác nhận đã nhận hoặc gửi yêu cầu trả hàng/hoàn tiền trong 7 ngày.",
  },
  COMPLETED: {
    label: GATEWAY_ORDER_STATUS_LABELS.COMPLETED,
    tone: "pos",
    description: "Đơn hàng đã hoàn tất. Cảm ơn bạn đã mua sắm tại NexusMart.",
  },
  CANCELLED: {
    label: GATEWAY_ORDER_STATUS_LABELS.CANCELLED,
    tone: "neg",
    description: "Đơn hàng đã được hủy theo yêu cầu hoặc do quá hạn thanh toán.",
  },
  RETURN_REQUESTED: {
    label: GATEWAY_ORDER_STATUS_LABELS.RETURN_REQUESTED,
    tone: "warn",
    description: "Yêu cầu trả hàng/hoàn tiền của bạn đã được gửi và đang chờ cửa hàng xử lý.",
  },
  RETURNED: {
    label: GATEWAY_ORDER_STATUS_LABELS.RETURNED,
    tone: "neutral",
    description: "Đơn hàng đã được xử lý trả hàng/hoàn tiền.",
  },
};

export const ORDER_FILTER_TABS: Array<{ key: "" | GatewayOrderStatus; label: string }> = [
  { key: "", label: "Tất cả" },
  { key: "PENDING", label: "Chờ thanh toán" },
  { key: "CONFIRMED", label: "Đã xác nhận" },
  { key: "PREPARING", label: "Đang chuẩn bị" },
  { key: "SHIPPING", label: "Đang giao" },
  { key: "DELIVERED", label: "Đã giao" },
  { key: "COMPLETED", label: "Hoàn tất" },
  { key: "RETURN_REQUESTED", label: "Yêu cầu trả hàng" },
  { key: "RETURNED", label: "Trả hàng/Hoàn tiền" },
  { key: "CANCELLED", label: "Đã hủy" },
];

export function isValidOrderStatus(value: string | undefined): value is GatewayOrderStatus {
  if (!value) return false;
  return (VALID_ORDER_STATUSES as readonly string[]).includes(value);
}

export function getOrderStatusInfo(status: string): StatusMeta {
  const key = (status ?? "").trim().toUpperCase();
  if (isValidOrderStatus(key)) {
    return ORDER_STATUS_INFO[key];
  }
  return {
    label: "Đang xử lý",
    tone: "neutral",
    description: "Đơn hàng đang được cập nhật trạng thái.",
  };
}

export function getPaymentMethodLabel(method: string): string {
  const key = (method ?? "").trim().toUpperCase() as GatewayPaymentMethod;
  return GATEWAY_PAYMENT_METHOD_LABELS[key] ?? "Thanh toán trực tuyến";
}

export interface PaymentRefundContext {
  returnStatus?: string | null;
  refunds?: ReadonlyArray<{
    status?: string | null;
    provider_m_refund_id?: string | null;
  }> | null;
}

export function hasPendingBankTransferRefund(
  refunds?: ReadonlyArray<{ status?: string | null; provider_m_refund_id?: string | null }> | null
): boolean {
  if (!refunds || refunds.length === 0) return false;
  return refunds.some((rf) => {
    const st = normalizeEnumSuffix(rf?.status ?? undefined, "REFUND_STATUS_");
    return st === "MANUAL_REVIEW" || (st === "PENDING" && !isWalletRefund(rf));
  });
}

export function hasPendingRefund(
  refunds?: ReadonlyArray<{ status?: string | null }> | null
): boolean {
  if (!refunds || refunds.length === 0) return false;
  return refunds.some((rf) => {
    const st = normalizeEnumSuffix(rf?.status ?? undefined, "REFUND_STATUS_");
    return st === "PENDING" || st === "MANUAL_REVIEW" || st === "PENDING_APPROVAL";
  });
}

/**
 * Buyer order-detail status badge & summary helper.
 * Never reports "Đã hoàn tiền" while a return is still `REFUNDING` or has a pending refund,
 * and avoids saying "Đã trả hàng" for refund-only orders where no goods are shipped back.
 */
export function getBuyerOrderDetailStatusMeta(
  orderStatus: string,
  opts?: {
    returnStatus?: string | null;
    isRefundOnly?: boolean;
    refunds?: ReadonlyArray<{
      status?: string | null;
      provider_m_refund_id?: string | null;
    }> | null;
  }
): StatusMeta {
  const base = getOrderStatusInfo(orderStatus);
  const ordStatus = (orderStatus ?? "").trim().toUpperCase();
  if (ordStatus !== "RETURNED") return base;

  const retStatus = normalizeEnumSuffix(opts?.returnStatus ?? undefined, "RETURN_STATUS_");
  const pendingBank = hasPendingBankTransferRefund(opts?.refunds);
  const pendingAny = pendingBank || hasPendingRefund(opts?.refunds);

  if (retStatus === "REFUNDING" || pendingAny) {
    if (opts?.isRefundOnly) {
      return {
        label: "Đang hoàn tiền",
        tone: "warn",
        description: pendingBank
          ? "Yêu cầu hoàn tiền không cần gửi trả hàng đã được duyệt và đang chờ chuyển khoản hoàn tiền."
          : "Yêu cầu hoàn tiền không cần gửi trả hàng đã được duyệt và đang xử lý hoàn tiền.",
      };
    }
    return {
      label: base.label,
      tone: base.tone,
      description: pendingBank
        ? "Hàng trả đã được xác nhận. Khoản hoàn tiền đang chờ chuyển khoản."
        : "Hàng trả đã được xác nhận và đang xử lý hoàn tiền.",
    };
  }

  if (retStatus === "REFUNDED" && opts?.isRefundOnly) {
    return {
      label: "Đã hoàn tiền",
      tone: "pos",
      description: "Đơn hàng đã hoàn tiền không cần gửi trả hàng.",
    };
  }

  return base;
}

/** Orders cancelled before any payment have no invoice (mirrors `OrderService.GetOrderInvoice`). */
export function hasOrderInvoice(orderStatus: string, paymentStatus?: string): boolean {
  return orderStatus !== "CANCELLED" || ["SUCCEEDED", "REFUNDED"].includes(paymentStatus ?? "");
}

export function getPaymentStatusInfo(
  paymentStatus: string,
  paymentMethod: string,
  orderStatus?: string,
  refundContext?: PaymentRefundContext | null
): { label: string; tone: BadgeTone } {
  const status = (paymentStatus ?? "").trim().toUpperCase();
  const method = (paymentMethod ?? "").trim().toUpperCase();
  const ordStatus = (orderStatus ?? "").trim().toUpperCase();
  const retStatus = normalizeEnumSuffix(refundContext?.returnStatus ?? undefined, "RETURN_STATUS_");
  const refunds = refundContext?.refunds ?? [];
  const pendingBankRefund = hasPendingBankTransferRefund(refunds);
  const pendingAnyRefund = pendingBankRefund || hasPendingRefund(refunds);

  if (retStatus === "REFUNDING" || pendingAnyRefund) {
    return pendingBankRefund
      ? { label: "Chờ chuyển khoản hoàn tiền", tone: "warn" }
      : { label: "Đang hoàn tiền", tone: "warn" };
  }

  const settledRefund = refunds.some((rf) => {
    const st = normalizeEnumSuffix(rf?.status ?? undefined, "REFUND_STATUS_");
    return st === "DONE" || st === "COMPLETED";
  });
  if (status === "REFUNDED" || (retStatus === "REFUNDED" && settledRefund)) {
    return { label: "Đã hoàn tiền", tone: "neutral" };
  }
  if (method === "COD" || status === "COD_PENDING") {
    if (
      ordStatus === "DELIVERED" ||
      ordStatus === "COMPLETED" ||
      ordStatus === "RETURN_REQUESTED"
    ) {
      return { label: "Đã thu hộ COD", tone: "pos" };
    }
    if (status === "SUCCEEDED" || status === "PAID") {
      if (ordStatus === "RETURNED") {
        return { label: "Đang hoàn tiền", tone: "warn" };
      }
      return { label: "Đã thanh toán", tone: "pos" };
    }
    if (ordStatus === "CANCELLED" || ordStatus === "RETURNED" || status === "CANCELLED") {
      return { label: "Không thu hộ", tone: "neutral" };
    }
    return { label: "Thu hộ khi giao", tone: "neutral" };
  }
  if (status === "SUCCEEDED" || status === "PAID") {
    if (ordStatus === "RETURNED" || ordStatus === "CANCELLED") {
      return { label: "Đang hoàn tiền", tone: "warn" };
    }
    return { label: "Đã thanh toán", tone: "pos" };
  }
  if (status === "FAILED") {
    return { label: "Thanh toán thất bại", tone: "neg" };
  }
  if (status === "EXPIRED") {
    return { label: "Hết hạn thanh toán", tone: "neg" };
  }
  if (status === "CANCELLED") {
    return { label: "Đã hủy thanh toán", tone: "neutral" };
  }
  if (status === "PENDING") {
    return { label: "Chờ thanh toán", tone: "warn" };
  }
  return { label: "Đang cập nhật", tone: "neutral" };
}

/**
 * Returns false when the payment status badge would repeat the exact same label as the
 * adjacent order status badge (e.g. both showing "Chờ thanh toán" for an unpaid PENDING order).
 */
export function shouldShowSeparatePaymentBadge(
  orderStatusLabel: string | null | undefined,
  paymentStatusLabel: string | null | undefined
): boolean {
  const payLabel = (paymentStatusLabel ?? "").trim().toLowerCase();
  if (!payLabel) return false;
  const orderLabel = (orderStatusLabel ?? "").trim().toLowerCase();
  return payLabel !== orderLabel;
}

/**
 * State machine permissions per docs/contracts.md section 6:
 * - Cancel: PENDING, CONFIRMED, PREPARING
 * - Confirm received: DELIVERED
 * - Request return: DELIVERED
 * - VietQR retry/wait: PENDING + VIETQR + payment_id + not SUCCEEDED
 */
export function canCancelOrder(status: string): boolean {
  return status === "PENDING" || status === "CONFIRMED" || status === "PREPARING";
}

export function canConfirmReceived(status: string): boolean {
  return status === "DELIVERED";
}

export function canRequestReturn(status: string): boolean {
  return status === "DELIVERED";
}

export function isOnlinePaymentMethod(method: string | null | undefined): boolean {
  const key = (method ?? "").trim().toUpperCase();
  return key === "VIETQR" || key === "ZALOPAY";
}

/**
 * An unpaid online-payment order (VietQR or ZaloPay) is still PENDING and has not succeeded in payment.
 * Cancelling one unpaid sub-order cancels all remaining PENDING sub-orders in the same group.
 */
export function isUnpaidVietQrOrder(
  order: Pick<GatewayOrder, "status" | "payment_method" | "payment_status"> | null | undefined
): boolean {
  if (!order) return false;
  return (
    order.status.toUpperCase() === "PENDING" &&
    isOnlinePaymentMethod(order.payment_method) &&
    order.payment_status.toUpperCase() !== "SUCCEEDED"
  );
}

/**
 * Resolves all unpaid VietQR PENDING sub-orders sharing the same `checkout_group_id` as `target`.
 * Returns `isMultiShopGroup: true` only when cancelling `target` cancels multiple shops together.
 * Paid VietQR and COD orders always return `isMultiShopGroup: false`.
 */
export function resolveUnpaidVietQrCancelGroup<
  T extends Pick<
    GatewayOrder,
    | "id"
    | "order_code"
    | "checkout_group_id"
    | "shop_id"
    | "status"
    | "payment_method"
    | "payment_status"
  >,
>(
  target: T | null | undefined,
  candidateOrders: readonly T[]
): {
  isMultiShopGroup: boolean;
  shopCount: number;
  groupOrders: T[];
} {
  if (!target || !target.checkout_group_id || !isUnpaidVietQrOrder(target)) {
    return {
      isMultiShopGroup: false,
      shopCount: target ? 1 : 0,
      groupOrders: target ? [target] : [],
    };
  }

  const byId = new Map<string, T>();
  byId.set(target.id, target);
  for (const cand of candidateOrders) {
    if (cand.checkout_group_id === target.checkout_group_id && isUnpaidVietQrOrder(cand)) {
      byId.set(cand.id, cand);
    }
  }

  const groupOrders = Array.from(byId.values());
  const distinctShops = new Set(groupOrders.map((o) => o.shop_id).filter(Boolean)).size;
  const shopCount = distinctShops > 0 ? distinctShops : groupOrders.length;

  return {
    isMultiShopGroup: groupOrders.length > 1 && shopCount > 1,
    shopCount,
    groupOrders,
  };
}

/**
 * Natural Vietnamese confirmation copy when cancelling an unpaid multi-shop VietQR order.
 */
export function formatUnpaidGroupCancelWarning(shopCount: number): string {
  return `Hủy đơn hàng chưa thanh toán sẽ hủy toàn bộ lần đặt hàng gồm ${shopCount} cửa hàng.`;
}

export function needsVietQrPayment(
  order: Pick<
    GatewayOrder,
    "status" | "payment_method" | "payment_id" | "payment_status" | "payment_expires_at"
  >,
  nowMs = Date.now()
): boolean {
  const payStatus = order.payment_status.toUpperCase();
  if (isPaymentDeadlinePassed(order.payment_expires_at, nowMs)) {
    return false;
  }
  return (
    order.status === "PENDING" &&
    isOnlinePaymentMethod(order.payment_method) &&
    Boolean(order.payment_id) &&
    payStatus !== "SUCCEEDED" &&
    payStatus !== "EXPIRED" &&
    payStatus !== "CANCELLED"
  );
}

const SHIPMENT_TONES: Record<string, BadgeTone> = {
  PICKING: "warn",
  DELIVERED: "pos",
  FAILED: "neg",
  RETURNING: "warn",
  CANCELLED: "neg",
};

export function getShipmentStatusInfo(status: string): { label: string; tone: BadgeTone } {
  const key = status.toUpperCase();
  return {
    label: GATEWAY_SHIPMENT_STATUS_LABELS[key] ?? "Đang cập nhật vận chuyển",
    tone: SHIPMENT_TONES[key] ?? "neutral",
  };
}

function formatTimelinePaymentMethod(rawMethod: string): string {
  const key = rawMethod.trim().toUpperCase();
  return (GATEWAY_PAYMENT_METHOD_LABELS as Record<string, string>)[key] ?? rawMethod.trim();
}

function formatCancelActorPrefix(rawActor: string): string {
  const actor = rawActor.trim().toLowerCase();
  if (actor === "buyer") return "Khách hàng hủy đơn hàng";
  if (actor === "seller") return "Cửa hàng hủy đơn hàng";
  if (
    actor === "admin" ||
    actor === "super_admin" ||
    actor === "ops" ||
    actor === "cskh" ||
    actor === "moderator" ||
    actor === "accountant"
  ) {
    return "Quản trị viên hủy đơn hàng";
  }
  return "Hủy đơn hàng";
}

/**
 * Translates system-generated refund/cancellation reason codes and English literals to Vietnamese,
 * while preserving human-typed free text verbatim.
 */
export function localizeRefundReason(raw: string | null | undefined): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();

  if (lower === "late_payment") {
    return "Thanh toán đến trễ cho giao dịch đã hết hạn hoặc bị thay thế";
  }
  if (lower === "late payment succeeded for superseded checkout payment") {
    return "Thanh toán đến trễ cho giao dịch đã bị thay thế";
  }
  if (lower === "order return refund") {
    return "Hoàn tiền cho yêu cầu trả hàng";
  }
  if (lower === "order returned to seller") {
    return "Hoàn tiền do kiện hàng đã hoàn về cửa hàng";
  }
  if (lower === "order_cancelled_auto_refund" || lower === "order cancelled") {
    return "Tự động hoàn tiền do đơn hàng đã bị hủy";
  }
  if (lower === "payment_timeout_expired" || lower === "payment expired") {
    return "Đơn hàng quá hạn thanh toán";
  }
  if (lower === "seller_confirm_timeout" || lower === "seller confirm timeout") {
    return "Cửa hàng quá hạn xác nhận đơn hàng";
  }
  if (lower === "payment initialization failed") {
    return "Khởi tạo thanh toán thất bại";
  }
  if (lower === "checkout group orders cancelled") {
    return "Hủy nhóm đơn thanh toán";
  }
  if (lower === "retry payment db sync conflict") {
    return "Xung đột đồng bộ khi đổi phương thức thanh toán";
  }
  if (lower === "reconciliation_refund") {
    return "Hoàn tiền từ đối soát thanh toán";
  }
  if (lower === "reconciliation_overpayment") {
    return "Hoàn tiền chênh lệch thanh toán dư (đối soát)";
  }
  if (lower.startsWith("reconciliation_overpayment:")) {
    const note = trimmed.slice("reconciliation_overpayment:".length).trim();
    return note
      ? `Hoàn tiền chênh lệch thanh toán dư (đối soát): ${note}`
      : "Hoàn tiền chênh lệch thanh toán dư (đối soát)";
  }
  const cancelledMatch = /^cancelled\s+by\s+([a-z_]+)(?:\s*:\s*(.*))?$/i.exec(trimmed);
  if (cancelledMatch) {
    const prefix = formatCancelActorPrefix(cancelledMatch[1]);
    const detail = (cancelledMatch[2] ?? "").trim();
    return detail ? `${prefix}: ${detail}` : prefix;
  }
  if (lower === "buyer_cancelled") return "Khách hàng hủy đơn hàng";
  if (lower === "seller_cancelled") return "Cửa hàng hủy đơn hàng";
  if (lower === "admin_cancelled") return "Quản trị viên hủy đơn hàng";
  if (
    lower === "address update aborted surcharge refund" ||
    lower.startsWith("address update aborted:")
  ) {
    return "Hoàn phụ phí đổi địa chỉ do yêu cầu đổi địa chỉ bị hủy";
  }

  return trimmed.replace(/address-surcharge:[a-z0-9_-]+/gi, "phụ phí đổi địa chỉ");
}

const BUYER_UPDATED_ADDRESS_NOTE_RE =
  /^buyer\s+updated\s+shipping\s+address(?:\s*\((.+)\))?(?:;\s*shipping\s+fee\s+adjusted\s+from\s+(\d+)\s+to\s+(\d+)\s+vnd)?$/i;

const BRACKET_SHIPMENT_STATUS_RE = /^\[([a-z0-9_-]+)\]\s*(.*)$/i;

const SHIPMENT_TIMELINE_TITLES: Record<string, string> = {
  ...GATEWAY_SHIPMENT_STATUS_LABELS,
  FAILED: "Giao hàng thất bại",
  DELIVERING: "Đang giao hàng",
  IN_TRANSIT: "Đang giao hàng",
  DELIVERED: "Giao hàng thành công",
};

/**
 * Parses leading `[<shipment_status>] <note>` emitted by services/order when recording
 * shipment webhook updates (e.g. `[failed] Khách không nghe máy lần 1`).
 */
export function parseShipmentStatusTimelinePrefix(
  rawNote: string | null | undefined
): { status: string; title: string | null; rest: string } | null {
  const trimmed = (rawNote ?? "").trim();
  const match = BRACKET_SHIPMENT_STATUS_RE.exec(trimmed);
  if (!match) return null;
  const status = match[1].toUpperCase();
  return {
    status,
    title: SHIPMENT_TIMELINE_TITLES[status] ?? null,
    rest: match[2].trim(),
  };
}

/**
 * Sorts public order timeline events (newest first) and collapses consecutive entries
 * with the same `to_status` (e.g. seller confirming PREPARING then creating shipment
 * while still in PREPARING), keeping the latest timestamp in each consecutive run.
 */
export function collapseConsecutivePublicTimeline<
  T extends { to_status: string; created_at?: string },
>(events: readonly T[] | null | undefined): T[] {
  if (!events || events.length === 0) return [];
  const sorted = [...events].reverse().sort((a, b) => {
    const ta = a.created_at ? Date.parse(a.created_at) : 0;
    const tb = b.created_at ? Date.parse(b.created_at) : 0;
    return (Number.isNaN(tb) ? 0 : tb) - (Number.isNaN(ta) ? 0 : ta);
  });
  const collapsed: T[] = [];
  let prevStatus = "";
  for (const ev of sorted) {
    const status = (ev.to_status ?? "").trim().toUpperCase();
    if (status && status === prevStatus) continue;
    collapsed.push(ev);
    prevStatus = status;
  }
  return collapsed;
}

export function isAddressUpdatedTimelineNote(rawNote: string | null | undefined): boolean {
  return BUYER_UPDATED_ADDRESS_NOTE_RE.test((rawNote ?? "").trim());
}

function localizeCoreTimelineNote(trimmed: string): string {
  const lower = trimmed.toLowerCase();

  // Buyer pre-pickup shipping address update notes (services/order/internal/store/store.go:381-392)
  const buyerAddrMatch = BUYER_UPDATED_ADDRESS_NOTE_RE.exec(trimmed);
  if (buyerAddrMatch) {
    const loc = (buyerAddrMatch[1] ?? "").trim();
    const oldFeeRaw = buyerAddrMatch[2];
    const newFeeRaw = buyerAddrMatch[3];
    const base = loc
      ? `Khách hàng đã cập nhật địa chỉ nhận hàng (${loc})`
      : "Khách hàng đã cập nhật địa chỉ nhận hàng";
    if (oldFeeRaw !== undefined && newFeeRaw !== undefined) {
      const oldFee = Number.parseInt(oldFeeRaw, 10);
      const newFee = Number.parseInt(newFeeRaw, 10);
      const oldText = Number.isFinite(oldFee) ? formatVnd(oldFee) : `${oldFeeRaw}₫`;
      const newText = Number.isFinite(newFee) ? formatVnd(newFee) : `${newFeeRaw}₫`;
      return `${base}; phí vận chuyển điều chỉnh từ ${oldText} sang ${newText}.`;
    }
    return `${base}.`;
  }

  // Shipment recreation / restoration notes after address update (services/order/internal/store/store.go:357-370)
  const addrShipDoneMatch =
    /^shipment\s+(recreation|restoration\s+to\s+the\s+original\s+address)\s+done\s+after\s+address\s+update(?:\s+was\s+rejected)?\s+via\s+([^\s(]+)(?:\s*\(tracking:\s*([^)]+)\))?$/i.exec(
      trimmed
    );
  if (addrShipDoneMatch) {
    const isRestore = addrShipDoneMatch[1].toLowerCase().startsWith("restoration");
    const carrierName = formatCarrierLabel(addrShipDoneMatch[2]);
    const track = (addrShipDoneMatch[3] ?? "").trim();
    const prefix = isRestore
      ? "Đã khôi phục vận đơn về địa chỉ cũ sau khi đổi địa chỉ bị từ chối"
      : "Đã tạo lại vận đơn sau khi cập nhật địa chỉ";
    return track
      ? `${prefix} qua ${carrierName} (mã vận đơn: ${track}).`
      : `${prefix} qua ${carrierName}.`;
  }
  if (lower === "shipment recreation queued for async retry after address update") {
    return "Đang chờ tạo lại vận đơn sau khi cập nhật địa chỉ.";
  }
  if (lower === "shipment recreation failed after address update; seller can recreate shipment") {
    return "Tạo lại vận đơn sau khi cập nhật địa chỉ thất bại; cửa hàng có thể tạo lại vận đơn.";
  }
  if (
    lower ===
    "shipment restoration to the original address queued for async retry after address update was rejected"
  ) {
    return "Đang chờ khôi phục vận đơn về địa chỉ cũ sau khi đổi địa chỉ bị từ chối.";
  }
  if (
    lower ===
    "shipment restoration to the original address failed after address update was rejected; seller can recreate shipment"
  ) {
    return "Khôi phục vận đơn về địa chỉ cũ thất bại; cửa hàng có thể tạo lại vận đơn.";
  }

  // [<shipment_status>] <inner note> (services/order/internal/store/postgres.go:2723,2744,2940)
  const bracketPrefix = parseShipmentStatusTimelinePrefix(trimmed);
  if (bracketPrefix) {
    return bracketPrefix.rest ? localizeCoreTimelineNote(bracketPrefix.rest) : "";
  }

  // Switched payment method notes emitted by services/order/internal/store/postgres.go
  const switchCodMatch =
    /^switched\s+payment\s+method\s+from\s+([a-z0-9_]+)\s+to\s+cod;\s*order\s+confirmed$/i.exec(
      trimmed
    );
  if (switchCodMatch) {
    const prevLabel = formatTimelinePaymentMethod(switchCodMatch[1]);
    return `Đã đổi phương thức thanh toán từ ${prevLabel} sang Thanh toán khi nhận hàng (COD); đơn hàng đã được xác nhận.`;
  }
  const switchMethodMatch =
    /^switched\s+payment\s+method\s+from\s+([a-z0-9_]+)\s+to\s+([a-z0-9_]+)$/i.exec(trimmed);
  if (switchMethodMatch) {
    const prevLabel = formatTimelinePaymentMethod(switchMethodMatch[1]);
    const nextLabel = formatTimelinePaymentMethod(switchMethodMatch[2]);
    return `Đã đổi phương thức thanh toán từ ${prevLabel} sang ${nextLabel}.`;
  }

  if (lower === "order created awaiting payment" || lower.includes("awaiting payment")) {
    return "Đơn hàng đã được tạo và đang chờ hoàn tất thanh toán.";
  }
  if (lower.includes("order created and confirmed (cod)")) {
    return "Đơn hàng thanh toán khi nhận hàng đã được xác nhận, chờ cửa hàng chuẩn bị.";
  }
  if (lower.includes("order created and confirmed (vietqr)")) {
    return "Đơn hàng VietQR đã được tạo và xác nhận.";
  }
  if (lower.includes("order created and confirmed (zalopay)")) {
    return "Đơn hàng ví điện tử ZaloPay đã được tạo và xác nhận.";
  }
  if (lower.includes("order created and confirmed")) {
    return "Đơn hàng đã được tạo và xác nhận, chờ cửa hàng chuẩn bị.";
  }
  if (lower.includes("awaiting vietqr payment") || lower.includes("order created (vietqr)")) {
    return "Đơn hàng đã được tạo và đang chờ hoàn tất chuyển khoản VietQR.";
  }
  if (lower.includes("awaiting zalopay payment") || lower.includes("order created (zalopay)")) {
    return "Đơn hàng đã được tạo và đang chờ hoàn tất thanh toán qua ví ZaloPay.";
  }
  if (lower.includes("switched to cod") || lower.includes("payment switched to cod")) {
    return "Khách hàng đã đổi sang thanh toán khi nhận hàng (COD) và đơn hàng được xác nhận.";
  }
  if (lower.includes("payment succeeded")) {
    return "Hệ thống đã xác nhận thanh toán.";
  }
  if (lower.includes("payment_timeout_expired") || lower.includes("payment expired")) {
    return "Đơn hàng tự động hủy do quá hạn thanh toán.";
  }
  if (trimmed === "FAILED") {
    return "Đơn hàng bị hủy do thanh toán không thành công.";
  }
  if (lower.includes("payment failed")) {
    return "Giao dịch thanh toán chưa thành công.";
  }

  // Refund processed note: Refund <id> processed: <amount> VND (<reason>)
  const refundProcessedMatch = /^refund\s+\S+\s+processed:\s*(\d+)\s*vnd(?:\s*\((.+)\))?$/i.exec(
    trimmed
  );
  if (refundProcessedMatch) {
    const amountVnd = Number.parseInt(refundProcessedMatch[1], 10);
    const localizedReason = localizeRefundReason(refundProcessedMatch[2]);
    const amountText = Number.isFinite(amountVnd)
      ? formatVnd(amountVnd)
      : `${refundProcessedMatch[1]}₫`;
    return localizedReason
      ? `Đã xử lý hoàn tiền ${amountText} (${localizedReason}).`
      : `Đã xử lý hoàn tiền ${amountText}.`;
  }
  if (lower === "return refund and compensations completed") {
    return "Đã hoàn tất xử lý hoàn tiền và hoàn khuyến mãi cho yêu cầu trả hàng.";
  }
  if (lower.startsWith("large refund approval rejected")) {
    const colonIdx = trimmed.indexOf(":");
    const rawDetail = colonIdx >= 0 ? trimmed.slice(colonIdx + 1).trim() : "";
    if (!rawDetail || rawDetail.toLowerCase() === "large refund approval rejected by checker") {
      return "Yêu cầu phê duyệt hoàn tiền lớn bị người duyệt từ chối.";
    }
    return `Yêu cầu phê duyệt hoàn tiền lớn bị từ chối: ${rawDetail}`;
  }
  if (lower.includes("payment refunded") || lower.startsWith("refund ")) {
    return "Hệ thống đã ghi nhận lệnh hoàn tiền cho đơn hàng.";
  }

  // Return flow notes emitted by services/order/internal/service/returns.go
  if (lower.startsWith("return requested:")) {
    return `Lý do yêu cầu trả hàng: ${trimmed.slice("return requested:".length).trim()}`;
  }
  if (lower === "buyer submitted additional evidence") {
    return "Khách hàng đã bổ sung bằng chứng cho yêu cầu trả hàng.";
  }
  if (lower === "seller accepted refund without return shipment") {
    return "Cửa hàng đã chấp thuận hoàn tiền không cần gửi trả hàng.";
  }
  if (lower === "seller accepted return; awaiting buyer return shipment") {
    return "Cửa hàng đã chấp thuận yêu cầu trả hàng và đang chờ khách hàng gửi lại hàng.";
  }
  if (lower === "auto-accepted return after seller response deadline expired") {
    return "Hệ thống tự động chấp thuận trả hàng do cửa hàng quá hạn phản hồi.";
  }
  if (lower === "auto-confirmed returned goods after seller inspection deadline expired") {
    return "Hệ thống tự động xác nhận nhận hàng trả do cửa hàng quá hạn kiểm tra.";
  }
  if (
    lower.includes("seller confirmed return") ||
    lower.includes("confirmed returned goods") ||
    lower.includes("confirmed receipt of returned")
  ) {
    return "Cửa hàng đã xác nhận nhận đủ hàng trả và chuyển bước hoàn tiền.";
  }
  if (lower === "admin requested additional evidence from buyer") {
    return "Quản trị viên đã yêu cầu khách hàng bổ sung bằng chứng.";
  }
  if (lower === "admin approved refund without return shipment") {
    return "Quản trị viên đã phê duyệt hoàn tiền không cần gửi trả hàng.";
  }
  if (lower === "admin approved refund") {
    return "Quản trị viên đã phê duyệt hoàn tiền cho yêu cầu trả hàng.";
  }
  if (lower === "admin approved return and refund") {
    return "Quản trị viên đã phê duyệt trả hàng và hoàn tiền.";
  }
  const adminRejectMatch = /^admin\s+rejected\s+return\s+dispute(?:\s+(\(.+\)))?$/i.exec(trimmed);
  if (adminRejectMatch) {
    return adminRejectMatch[1]
      ? `Quản trị viên đã từ chối khiếu nại trả hàng ${adminRejectMatch[1]}.`
      : "Quản trị viên đã từ chối khiếu nại trả hàng.";
  }
  if (lower === "escalated automatically: unable to create return shipment before deadline") {
    return "Hệ thống tự động chuyển khiếu nại do không thể tạo vận đơn hoàn trả trước hạn.";
  }
  if (lower === "closed automatically: buyer did not ship return within deadline") {
    return "Hệ thống tự động đóng yêu cầu do khách hàng quá hạn gửi hàng trả.";
  }
  const unsyncedEscMatch =
    /^escalated\s+automatically:\s+return\s+shipment\s+could\s+not\s+be\s+cancelled\s+and\s+remained\s+unsynced\s+after\s+(\d+)\s+deadline\s+extensions$/i.exec(
      trimmed
    );
  if (unsyncedEscMatch) {
    return `Hệ thống tự động chuyển khiếu nại do vận đơn hoàn trả không thể hủy sau ${unsyncedEscMatch[1]} lần gia hạn.`;
  }
  if (lower === "escalated automatically: return shipment exceeded transit deadline (14 days)") {
    return "Hệ thống tự động chuyển khiếu nại do vận đơn hoàn trả quá hạn vận chuyển (14 ngày).";
  }
  if (lower === "closed automatically: buyer did not escalate rejection within deadline") {
    return "Hệ thống tự động đóng yêu cầu do khách hàng không khiếu nại trong thời hạn.";
  }
  if (lower === "closed automatically: buyer did not provide requested evidence within deadline") {
    return "Hệ thống tự động đóng yêu cầu do khách hàng quá hạn bổ sung bằng chứng.";
  }

  // Forward / async shipment notes
  if (lower.includes("seller confirmed")) {
    return "Cửa hàng đã xác nhận và bắt đầu đóng gói sản phẩm.";
  }
  if (lower === "shipment creation queued for async retry") {
    return "Đang chờ tạo vận đơn tự động với đơn vị vận chuyển.";
  }
  const asyncShipFailMatch =
    /^async\s+shipment\s+creation\s+failed\s+after\s+(\d+)\s+attempts$/i.exec(trimmed);
  if (asyncShipFailMatch) {
    return `Tạo vận đơn tự động thất bại sau ${asyncShipFailMatch[1]} lần thử. Cửa hàng có thể tạo lại vận đơn.`;
  }
  const createdViaMatch =
    /^shipment\s+created\s+(asynchronously\s+)?via\s+([^\s(]+)(?:\s*\(tracking:\s*([^)]+)\))?/i.exec(
      trimmed
    );
  if (createdViaMatch) {
    const isAsync = Boolean(createdViaMatch[1]);
    const carrierName = formatCarrierLabel(createdViaMatch[2]);
    const track = createdViaMatch[3]?.trim();
    const subject = isAsync ? "Hệ thống đã tạo vận đơn tự động" : "Cửa hàng đã tạo vận đơn";
    return track
      ? `${subject} qua ${carrierName} (mã vận đơn: ${track}).`
      : `${subject} qua ${carrierName}.`;
  }
  const shippedMatch = /^shipped\s+via\s+([^\s(]+)(?:\s*\(tracking:\s*([^)]+)\))?/i.exec(trimmed);
  if (shippedMatch) {
    const carrierName = formatCarrierLabel(shippedMatch[1]);
    const track = shippedMatch[2]?.trim();
    return track
      ? `Cửa hàng đã tạo vận đơn qua ${carrierName} (mã vận đơn: ${track}).`
      : `Cửa hàng đã tạo vận đơn qua ${carrierName}.`;
  }
  if (lower === "synced live forward shipment after pending_shipment_cancel ttl expiry") {
    return "Đã đồng bộ lại vận đơn thực tế sau khi hết thời gian chờ hủy vận đơn.";
  }
  if (lower.startsWith("manual_review_required:")) {
    return "Cần vận hành rà soát: không thể hủy vận đơn do đơn vị vận chuyển đã lấy hàng.";
  }
  const transitMatch = /^shipment\s+in\s+transit\s*\(([^)]+)\)$/i.exec(trimmed);
  if (transitMatch) {
    return `Đơn hàng đang trên đường vận chuyển (${getShipmentStatusInfo(transitMatch[1]).label}).`;
  }
  if (lower.startsWith("return shipment update:")) {
    const st = trimmed.slice("return shipment update:".length).trim();
    return `Cập nhật vận đơn hoàn trả: ${getShipmentStatusInfo(st).label}.`;
  }
  if (lower.startsWith("cập nhật vận đơn trả hàng:")) {
    const st = trimmed.slice("cập nhật vận đơn trả hàng:".length).trim();
    return `Cập nhật vận đơn hoàn trả: ${getShipmentStatusInfo(st).label}.`;
  }
  if (lower.startsWith("shipment update:") || lower.startsWith("shipment status:")) {
    const st = trimmed.slice(trimmed.indexOf(":") + 1).trim();
    return `Cập nhật vận chuyển: ${getShipmentStatusInfo(st).label}.`;
  }
  if (lower.includes("shipment created")) {
    return "Cửa hàng đã tạo vận đơn và đang chờ đơn vị vận chuyển lấy hàng.";
  }
  if (lower.includes("seller shipped") || lower.includes("handed to carrier")) {
    return "Cửa hàng đã bàn giao kiện hàng cho đơn vị vận chuyển.";
  }
  if (lower.includes("buyer confirmed receipt")) {
    return "Khách hàng đã xác nhận nhận đủ hàng.";
  }
  if (lower.includes("seller_confirm_timeout") || lower.includes("seller confirm timeout")) {
    return "Đơn hàng tự động hủy do cửa hàng quá hạn xác nhận.";
  }
  if (lower.includes("auto-completed") || lower.includes("auto_complete")) {
    return "Đơn hàng tự động hoàn tất sau 7 ngày kể từ khi giao thành công.";
  }
  const cancelledMatch = /^cancelled\s+by\s+([a-z_]+)(?:\s*:\s*(.*))?$/i.exec(trimmed);
  if (cancelledMatch) {
    const prefix = formatCancelActorPrefix(cancelledMatch[1]);
    const detail = (cancelledMatch[2] ?? "").trim();
    return detail ? `${prefix}: ${detail}` : `${prefix}.`;
  }
  if (lower === "order delivered" || lower === "delivered") {
    return "Đơn vị vận chuyển đã giao hàng thành công.";
  }
  if (lower === "order returned to seller") {
    return "Kiện hàng đã được hoàn trả về cửa hàng.";
  }
  if (lower === "order returned" || lower === "returned") {
    return "Kiện hàng đã hoàn về cửa hàng.";
  }
  return trimmed;
}

export function localizeTimelineNote(rawNote: string): string {
  const trimmed = rawNote.trim();
  if (!trimmed) return "";

  const prevTrkMatch = /\s*\(previous\s+return\s+tracking:\s*([^)]+)\)\s*$/i.exec(trimmed);
  if (prevTrkMatch) {
    const core = trimmed.slice(0, prevTrkMatch.index).trim();
    const trk = prevTrkMatch[1].trim();
    return `${localizeCoreTimelineNote(core)} (mã vận đơn hoàn trả trước đó: ${trk})`;
  }

  return localizeCoreTimelineNote(trimmed);
}

export const MAX_EVIDENCE_URLS = 5;
export const MAX_EVIDENCE_URL_LENGTH = 500;
export const MAX_REDELIVERY_ATTEMPTS = 3;

export interface SafeExternalEvidenceLink {
  href: string;
  hostname: string;
}

/**
 * Parses an external evidence URL and allows only http/https with a valid hostname.
 * Returns normalized href + lowercase hostname so UI clearly warns before leaving the site.
 */
export function parseSafeEvidenceUrl(
  raw: string | null | undefined
): SafeExternalEvidenceLink | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    if (!parsed.hostname) return null;
    return {
      href: parsed.toString(),
      hostname: parsed.hostname.toLowerCase(),
    };
  } catch {
    return null;
  }
}

/**
 * Builds the same-origin BFF shipping label path so the browser sends HttpOnly session cookies
 * instead of navigating directly to the gateway origin without a Bearer token.
 * Passing `orderId` binds the label request to a specific order (required on tenant site hosts).
 */
export function buildShippingLabelHref(
  trackingCode: string | null | undefined,
  orderId?: string | null
): string | null {
  const clean = (trackingCode ?? "").trim();
  if (!clean) return null;
  const base = `/api/shipping/labels/${encodeURIComponent(clean)}`;
  const cleanOrderId = (orderId ?? "").trim();
  return cleanOrderId ? `${base}?order_id=${encodeURIComponent(cleanOrderId)}` : base;
}

export function validateEvidenceUrls(rawUrls: readonly string[]): {
  ok: boolean;
  urls: string[];
  error?: string;
} {
  const cleaned: string[] = [];
  for (const raw of rawUrls) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (trimmed.length > MAX_EVIDENCE_URL_LENGTH) {
      return {
        ok: false,
        urls: [],
        error: `Mỗi liên kết bằng chứng không được vượt quá ${MAX_EVIDENCE_URL_LENGTH} ký tự.`,
      };
    }
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return {
          ok: false,
          urls: [],
          error: "Liên kết bằng chứng phải bắt đầu bằng http:// hoặc https://.",
        };
      }
    } catch {
      return {
        ok: false,
        urls: [],
        error: `Liên kết bằng chứng chưa đúng định dạng: ${trimmed}`,
      };
    }
    cleaned.push(trimmed);
  }
  if (cleaned.length > MAX_EVIDENCE_URLS) {
    return {
      ok: false,
      urls: [],
      error: `Chỉ được đính kèm tối đa ${MAX_EVIDENCE_URLS} liên kết bằng chứng.`,
    };
  }
  return { ok: true, urls: cleaned };
}

export interface ShippingInTransitGuidance {
  title: string;
  summary: string;
  returnHint: string;
  carrierHint: string;
  trackingCode: string | null;
  carrierLabel: string | null;
}

/**
 * Concise buyer guidance shown when an order is already in `SHIPPING` (in-transit)
 * and both pre-pickup address edit and order cancellation are closed.
 */
export function resolveShippingInTransitGuidance(input: {
  orderStatus?: string | null;
  canCancel?: boolean;
  canUpdateAddress?: boolean;
  trackingCode?: string | null;
  carrierLabel?: string | null;
}): ShippingInTransitGuidance | null {
  const status = (input.orderStatus ?? "").trim().toUpperCase();
  if (status !== "SHIPPING") return null;
  if (input.canCancel || input.canUpdateAddress) return null;

  const trackingCode = (input.trackingCode ?? "").trim() || null;
  const carrierLabel = (input.carrierLabel ?? "").trim() || null;
  const carrierTarget = carrierLabel ? `đơn vị vận chuyển (${carrierLabel})` : "đơn vị vận chuyển";

  return {
    title: "Đơn hàng đang giao — không thể hủy hoặc sửa địa chỉ",
    summary:
      "Đơn hàng đã được bàn giao cho đơn vị vận chuyển nên hiện không thể hủy đơn hoặc thay đổi địa chỉ nhận hàng.",
    returnHint:
      "Nếu không còn nhu cầu, bạn có thể nhận hàng trước rồi gửi yêu cầu trả hàng/hoàn tiền ngay tại trang đơn hàng này.",
    carrierHint: trackingCode
      ? `Nếu cần hỗ trợ điều phối giao hàng, vui lòng liên hệ ${carrierTarget} kèm mã vận đơn ${trackingCode}.`
      : `Nếu cần hỗ trợ điều phối giao hàng, vui lòng liên hệ ${carrierTarget} khi có mã vận đơn.`,
    trackingCode,
    carrierLabel,
  };
}

function isStrictHttpsEvidenceUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

/**
 * Appends a single `https://` evidence link for return dispute escalation,
 * enforcing deduplication and the backend merged cap (`MAX_EVIDENCE_URLS` = 5).
 */
export function appendEscalateEvidenceUrl(
  currentUrls: readonly string[],
  rawInput: string,
  existingUrls: readonly string[] = []
): { ok: boolean; urls: string[]; error?: string } {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      ok: false,
      urls: [...currentUrls],
      error: "Vui lòng nhập đường dẫn https:// của ảnh hoặc video trước khi thêm.",
    };
  }
  const existingSet = new Set(existingUrls.map((u) => u.trim()).filter(Boolean));
  if (currentUrls.includes(trimmed) || existingSet.has(trimmed)) {
    return {
      ok: false,
      urls: [...currentUrls],
      error: "Liên kết này đã được thêm.",
    };
  }
  if (!isStrictHttpsEvidenceUrl(trimmed)) {
    return {
      ok: false,
      urls: [...currentUrls],
      error: "Liên kết bằng chứng phải là đường dẫn hợp lệ bắt đầu bằng https://.",
    };
  }
  const check = validateEvidenceUrls([...currentUrls, trimmed]);
  if (!check.ok) {
    return { ok: false, urls: [...currentUrls], error: check.error };
  }
  if (existingSet.size + check.urls.length > MAX_EVIDENCE_URLS) {
    return {
      ok: false,
      urls: [...currentUrls],
      error: `Tổng số liên kết bằng chứng (bao gồm liên kết đã gửi) tối đa ${MAX_EVIDENCE_URLS} liên kết.`,
    };
  }
  return { ok: true, urls: check.urls };
}

/**
 * Validates and builds the `POST /api/returns/[id]/escalate` request body,
 * including optional `https://` evidence links (auto-consuming any valid link left in the input).
 */
export function buildEscalateReturnPayload(input: {
  reason: string;
  evidenceUrls: readonly string[];
  existingEvidenceUrls?: readonly string[];
  pendingEvidenceInput?: string;
}):
  | { ok: true; payload: { reason: string; evidence_urls: string[] } }
  | { ok: false; error: string; field: "reason" | "evidence" } {
  const cleanReason = input.reason.trim();
  if (cleanReason.length < 10) {
    return {
      ok: false,
      field: "reason",
      error: "Vui lòng nhập lý do khiếu nại chi tiết (tối thiểu 10 ký tự).",
    };
  }

  let urls = [...input.evidenceUrls];
  const pending = (input.pendingEvidenceInput ?? "").trim();
  if (pending) {
    const appended = appendEscalateEvidenceUrl(urls, pending, input.existingEvidenceUrls);
    if (!appended.ok) {
      return {
        ok: false,
        field: "evidence",
        error: appended.error ?? "Liên kết bằng chứng không hợp lệ.",
      };
    }
    urls = appended.urls;
  } else {
    for (const raw of urls) {
      if (!isStrictHttpsEvidenceUrl(raw.trim())) {
        return {
          ok: false,
          field: "evidence",
          error: "Liên kết bằng chứng phải là đường dẫn hợp lệ bắt đầu bằng https://.",
        };
      }
    }
    const evCheck = validateEvidenceUrls(urls);
    if (!evCheck.ok) {
      return {
        ok: false,
        field: "evidence",
        error: evCheck.error ?? "Liên kết bằng chứng không hợp lệ.",
      };
    }
    const existingSet = new Set(
      (input.existingEvidenceUrls ?? []).map((u) => u.trim()).filter(Boolean)
    );
    if (existingSet.size + evCheck.urls.length > MAX_EVIDENCE_URLS) {
      return {
        ok: false,
        field: "evidence",
        error: `Tổng số liên kết bằng chứng (bao gồm liên kết đã gửi) tối đa ${MAX_EVIDENCE_URLS} liên kết.`,
      };
    }
    urls = evCheck.urls;
  }

  return {
    ok: true,
    payload: {
      reason: cleanReason,
      evidence_urls: urls,
    },
  };
}

export function normalizeEnumSuffix(raw: string | undefined, prefix: string): string {
  const upper = (raw ?? "").trim().toUpperCase();
  return upper.startsWith(prefix) ? upper.slice(prefix.length) : upper;
}

export const RETURN_STATUS_INFO: Record<string, StatusMeta> = {
  PENDING: {
    label: "Chờ cửa hàng phản hồi",
    tone: "warn",
    description:
      "Cửa hàng có 3 ngày để phản hồi. Nếu quá hạn chưa phản hồi, hệ thống tự động chấp thuận yêu cầu trả hàng/hoàn tiền.",
  },
  AWAITING_SHIPMENT: {
    label: "Chờ gửi trả hàng",
    tone: "warn",
    description:
      "Vui lòng đóng gói và bàn giao kiện hàng trả theo mã vận đơn trong vòng 5 ngày để tiếp tục hoàn tiền.",
  },
  IN_TRANSIT: {
    label: "Đang vận chuyển hàng trả",
    tone: "neutral",
    description: "Đơn vị vận chuyển đã lấy hàng trả và đang chuyển về kho cửa hàng.",
  },
  RECEIVED: {
    label: "Cửa hàng đã nhận",
    tone: "neutral",
    description:
      "Cửa hàng có 3 ngày để kiểm tra hàng trả và xác nhận hoàn tiền. Nếu quá hạn, hệ thống tự động xác nhận.",
  },
  REFUNDING: {
    label: "Đang hoàn tiền",
    tone: "warn",
    description:
      "Yêu cầu trả hàng/hoàn tiền đã được duyệt. Hệ thống đang xử lý hoàn tiền cho đơn hàng của bạn.",
  },
  REFUNDED: {
    label: "Đã hoàn tiền",
    tone: "pos",
    description: "Đơn hàng đã hoàn tất thủ tục trả hàng và hoàn tiền.",
  },
  EXCHANGED: {
    label: "Đã duyệt đổi hàng",
    tone: "pos",
    description: "Yêu cầu đổi hàng đã được duyệt và hệ thống đã tạo đơn thay thế cho bạn.",
  },
  REJECTED: {
    label: "Cửa hàng từ chối",
    tone: "neg",
    description:
      "Cửa hàng đã từ chối yêu cầu. Bạn có 3 ngày để gửi khiếu nại lên NexusMart nếu không đồng ý.",
  },
  ESCALATED: {
    label: "Đang khiếu nại",
    tone: "warn",
    description:
      "Quản trị viên NexusMart đang xem xét chứng từ hai bên để đưa ra quyết định phân xử.",
  },
  EVIDENCE_REQUESTED: {
    label: "Cần bổ sung bằng chứng",
    tone: "warn",
    description:
      "Quản trị viên yêu cầu bổ sung thêm thông tin hoặc liên kết bằng chứng trong vòng 3 ngày.",
  },
  CLOSED: {
    label: "Đã đóng",
    tone: "neutral",
    description: "Yêu cầu trả hàng/hoàn tiền đã đóng và đơn hàng chuyển sang trạng thái Hoàn tất.",
  },
};

export function getReturnStatusInfo(rawStatus: string | undefined): StatusMeta {
  const key = normalizeEnumSuffix(rawStatus, "RETURN_STATUS_");
  return (
    RETURN_STATUS_INFO[key] ?? {
      label: "Đang xử lý trả hàng",
      tone: "neutral",
      description: "Yêu cầu trả hàng/hoàn tiền đang được hệ thống cập nhật.",
    }
  );
}

const RETURN_SHIPPING_EVENT_STATUSES = new Set(["AWAITING_SHIPMENT", "IN_TRANSIT", "RECEIVED"]);

/**
 * True when a return request moved directly to REFUNDING/REFUNDED without requiring
 * physical return shipping (no goods received, no return tracking code, and no
 * return-shipping lifecycle events).
 */
export function isRefundOnlyReturn(
  rr:
    | (Pick<GatewayReturnRequest, "status" | "goods_received" | "return_tracking_code"> & {
        events?: ReadonlyArray<{ to_status?: string | null }> | null;
      })
    | null
    | undefined
): boolean {
  if (!rr) return false;
  const status = normalizeEnumSuffix(rr.status, "RETURN_STATUS_");
  if (status !== "REFUNDING" && status !== "REFUNDED") return false;
  if (rr.goods_received) return false;
  if ((rr.return_tracking_code ?? "").trim()) return false;
  const events = Array.isArray(rr.events) ? rr.events : [];
  return !events.some((e) =>
    RETURN_SHIPPING_EVENT_STATUSES.has(
      normalizeEnumSuffix(e?.to_status ?? undefined, "RETURN_STATUS_")
    )
  );
}

export interface ReturnLifecycleStep {
  key: string;
  label: string;
}

/** Main 6 progression milestones of the 10-status return machine (dispute/closed branches shown separately). */
export const RETURN_MAIN_MILESTONES: readonly ReturnLifecycleStep[] = [
  { key: "PENDING", label: "Chờ cửa hàng phản hồi" },
  { key: "AWAITING_SHIPMENT", label: "Chờ gửi trả hàng" },
  { key: "IN_TRANSIT", label: "Đang vận chuyển hàng trả" },
  { key: "RECEIVED", label: "Cửa hàng đã nhận" },
  { key: "REFUNDING", label: "Đang hoàn tiền" },
  { key: "REFUNDED", label: "Đã hoàn tiền" },
] as const;

/** Compact 3-step progression for refund-only returns (no physical return shipment). */
export const RETURN_REFUND_ONLY_MILESTONES: readonly ReturnLifecycleStep[] = [
  { key: "PENDING", label: "Chờ cửa hàng phản hồi" },
  { key: "REFUNDING", label: "Đang hoàn tiền" },
  { key: "REFUNDED", label: "Đã hoàn tiền" },
] as const;

/** Compact 2-step progression for exchange returns (UC-B09). */
export const RETURN_EXCHANGE_MILESTONES: readonly ReturnLifecycleStep[] = [
  { key: "PENDING", label: "Chờ cửa hàng phản hồi" },
  { key: "EXCHANGED", label: "Đã duyệt đổi hàng" },
] as const;

export function getReturnLifecycleProgress(
  rawStatus: string | undefined,
  opts?: { isRefundOnly?: boolean; returnType?: string | null }
): {
  milestones: readonly ReturnLifecycleStep[];
  stepIndex: number;
  percent: number;
  isDisputeBranch: boolean;
  isClosed: boolean;
} {
  const key = normalizeEnumSuffix(rawStatus, "RETURN_STATUS_");
  const isExchange =
    key === "EXCHANGED" ||
    normalizeEnumSuffix(opts?.returnType ?? undefined, "RETURN_TYPE_") === "EXCHANGE";
  const milestones = isExchange
    ? RETURN_EXCHANGE_MILESTONES
    : opts?.isRefundOnly
      ? RETURN_REFUND_ONLY_MILESTONES
      : RETURN_MAIN_MILESTONES;
  const idx = milestones.findIndex((m) => m.key === key);
  if (idx >= 0) {
    return {
      milestones,
      stepIndex: idx,
      percent: Math.round(((idx + 1) / milestones.length) * 100),
      isDisputeBranch: false,
      isClosed: false,
    };
  }
  if (key === "REJECTED" || key === "ESCALATED" || key === "EVIDENCE_REQUESTED") {
    return { milestones, stepIndex: 0, percent: 25, isDisputeBranch: true, isClosed: false };
  }
  return {
    milestones,
    stepIndex: milestones.length - 1,
    percent: 100,
    isDisputeBranch: false,
    isClosed: key === "CLOSED",
  };
}

export function getReturnFeeBearerLabel(rawBearer: string | undefined): string {
  switch ((rawBearer ?? "").trim().toUpperCase()) {
    case "SELLER":
      return "Cửa hàng chịu phí";
    case "BUYER":
      return "Khách hàng chịu phí";
    case "PLATFORM":
      return "Nền tảng hỗ trợ phí";
    default:
      return "Chưa ấn định";
  }
}

export interface OrderTotalRefundLeg {
  amount_vnd?: number | null;
  status?: string | null;
  idempotency_key?: string | null;
  is_late_payment?: boolean | null;
  affects_escrow?: boolean | null;
}

const NON_ORDER_TOTAL_REFUND_KEY_PREFIXES = [
  "address-surcharge-refund:",
  "recon-overpay:",
  "recon-refund:",
] as const;

/**
 * Returns true when a refund leg draws from the order's `total_payable_vnd` escrow.
 * Excludes late-payment refunds, non-escrow reconciliation refunds (`affects_escrow === false`,
 * `recon-overpay:*`, `recon-refund:*`), and aborted address-change surcharge refunds
 * (`idempotency_key` starting with `address-surcharge-refund:`).
 * Applied address-surcharge refund legs remain included because their surcharge is part of `order.total`.
 */
export function isOrderTotalRefundLeg(refund: OrderTotalRefundLeg | null | undefined): boolean {
  if (!refund) return false;
  if (refund.is_late_payment === true) return false;
  if (refund.affects_escrow === false) return false;
  const key = (refund.idempotency_key ?? "").trim().toLowerCase();
  if (key && NON_ORDER_TOTAL_REFUND_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))) {
    return false;
  }
  return true;
}

/**
 * Sums integer VND amounts across refund legs belonging to `order.total`.
 * - `mode: "settled"` counts only `DONE` / `COMPLETED` legs.
 * - `mode: "active"` counts all non-`FAILED` / non-`REJECTED` legs.
 */
export function sumOrderTotalRefundsVnd(
  refunds: ReadonlyArray<OrderTotalRefundLeg | null | undefined> | null | undefined,
  mode: "settled" | "active"
): number {
  if (!Array.isArray(refunds) || refunds.length === 0) return 0;
  let sum = 0;
  for (const rf of refunds) {
    if (!isOrderTotalRefundLeg(rf)) continue;
    const status = normalizeEnumSuffix(rf?.status ?? undefined, "REFUND_STATUS_");
    if (mode === "settled") {
      if (status !== "DONE" && status !== "COMPLETED") continue;
    } else if (status === "FAILED" || status === "REJECTED") {
      continue;
    }
    const rawAmt = rf?.amount_vnd;
    if (typeof rawAmt === "number" && Number.isFinite(rawAmt) && rawAmt > 0) {
      sum += Math.trunc(rawAmt);
    }
  }
  return sum;
}

export interface BuyerReturnRefundSummary {
  /** True when `return_fee_vnd > 0` and `return_fee_bearer` resolves to `"BUYER"`. */
  buyerPaysReturnFee: boolean;
  /** Positive integer return shipping fee in VND (0 when absent or non-positive). */
  returnFeeVnd: number;
  /** Normalized bearer code (`"BUYER" | "SELLER" | "PLATFORM" | ""`). */
  returnFeeBearer: string;
  /**
   * Net refund amount the buyer actually receives (integer VND), or `null` when no refund applies.
   * Pre-REFUNDING subtracts `return_fee_vnd` when buyer bears the fee; in REFUNDING/REFUNDED
   * trusts backend-net-adjusted `refund_amount_vnd` to avoid double deduction (UC-SHIP08).
   */
  netRefundAmountVnd: number | null;
  /** True once the return has entered `REFUNDING` or `REFUNDED`. */
  isNetFinalized: boolean;
}

export function resolveBuyerReturnRefundSummary(
  returnRequest:
    | {
        status?: string | null;
        return_type?: string | null;
        refund_amount_vnd?: number | null;
        return_fee_vnd?: number | null;
        return_fee_bearer?: string | null;
      }
    | null
    | undefined,
  refunds?: ReadonlyArray<OrderTotalRefundLeg> | null
): BuyerReturnRefundSummary {
  const rawFee = returnRequest?.return_fee_vnd;
  const returnFeeVnd =
    typeof rawFee === "number" && Number.isFinite(rawFee) && rawFee > 0 ? Math.trunc(rawFee) : 0;
  const returnFeeBearer = normalizeEnumSuffix(
    returnRequest?.return_fee_bearer ?? undefined,
    "RETURN_FEE_BEARER_"
  );
  const buyerPaysReturnFee = returnFeeVnd > 0 && returnFeeBearer === "BUYER";

  const statusNorm = normalizeEnumSuffix(returnRequest?.status ?? undefined, "RETURN_STATUS_");
  const isNetFinalized = statusNorm === "REFUNDING" || statusNorm === "REFUNDED";

  const returnType = (returnRequest?.return_type ?? "").trim().toUpperCase();
  const isExchange = returnType === "EXCHANGE" || returnType === "RETURN_TYPE_EXCHANGE";

  const rawRefund = returnRequest?.refund_amount_vnd;
  const hasExplicitRefundAmount =
    typeof rawRefund === "number" && Number.isFinite(rawRefund) && rawRefund >= 0;
  const refundAmountVnd = hasExplicitRefundAmount ? Math.trunc(rawRefund) : 0;

  if (isExchange) {
    return {
      buyerPaysReturnFee,
      returnFeeVnd,
      returnFeeBearer,
      netRefundAmountVnd: null,
      isNetFinalized,
    };
  }

  if (isNetFinalized) {
    if (hasExplicitRefundAmount) {
      return {
        buyerPaysReturnFee,
        returnFeeVnd,
        returnFeeBearer,
        netRefundAmountVnd: refundAmountVnd,
        isNetFinalized: true,
      };
    }
    const activeRefundTotal = sumOrderTotalRefundsVnd(refunds, "active");
    if (activeRefundTotal > 0) {
      return {
        buyerPaysReturnFee,
        returnFeeVnd,
        returnFeeBearer,
        netRefundAmountVnd: activeRefundTotal,
        isNetFinalized: true,
      };
    }
    return {
      buyerPaysReturnFee,
      returnFeeVnd,
      returnFeeBearer,
      netRefundAmountVnd: buyerPaysReturnFee ? 0 : null,
      isNetFinalized: true,
    };
  }

  if (hasExplicitRefundAmount && (refundAmountVnd > 0 || buyerPaysReturnFee)) {
    const netRefundAmountVnd = buyerPaysReturnFee
      ? Math.max(0, refundAmountVnd - returnFeeVnd)
      : refundAmountVnd;
    return {
      buyerPaysReturnFee,
      returnFeeVnd,
      returnFeeBearer,
      netRefundAmountVnd,
      isNetFinalized: false,
    };
  }

  return {
    buyerPaysReturnFee,
    returnFeeVnd,
    returnFeeBearer,
    netRefundAmountVnd: hasExplicitRefundAmount ? 0 : null,
    isNetFinalized: false,
  };
}

export function isWalletRefund(refund?: { provider_m_refund_id?: string | null } | null): boolean {
  return Boolean((refund?.provider_m_refund_id ?? "").trim());
}

export function canSubmitBuyerRefundBankAccount(
  refund?: { status?: string | null; provider_m_refund_id?: string | null } | null
): boolean {
  const key = normalizeEnumSuffix(refund?.status ?? undefined, "REFUND_STATUS_");
  if (key === "MANUAL_REVIEW") {
    return true;
  }
  if (key === "PENDING") {
    return !isWalletRefund(refund);
  }
  return false;
}

export function getRefundStatusInfo(
  rawStatus: string | undefined,
  refund?: { provider_m_refund_id?: string | null; bank_code?: string | null } | null
): {
  label: string;
  tone: BadgeTone;
} {
  const key = normalizeEnumSuffix(rawStatus, "REFUND_STATUS_");
  const wallet = isWalletRefund(refund);
  const settledViaBank = Boolean((refund?.bank_code ?? "").trim());
  if (key === "DONE" || key === "COMPLETED") {
    if (wallet && !settledViaBank) {
      return { label: "Đã hoàn về ví ZaloPay", tone: "pos" };
    }
    return { label: "Đã hoàn tiền", tone: "pos" };
  }
  if (key === "FAILED") {
    return { label: "Hoàn tiền thất bại", tone: "neg" };
  }
  if (key === "PENDING_APPROVAL") {
    return { label: "Chờ phê duyệt hoàn tiền", tone: "warn" };
  }
  if (key === "REJECTED") {
    return { label: "Từ chối hoàn tiền", tone: "neg" };
  }
  if (key === "MANUAL_REVIEW") {
    return { label: "Cần cung cấp tài khoản ngân hàng hoàn tiền", tone: "warn" };
  }
  if (key === "PENDING") {
    if (wallet) {
      return { label: "Đang hoàn về ví ZaloPay", tone: "warn" };
    }
    return { label: "Chờ chuyển khoản", tone: "warn" };
  }
  return { label: "Đang cập nhật hoàn tiền", tone: "neutral" };
}

export function isRefundPending(rawStatus: string | undefined): boolean {
  return normalizeEnumSuffix(rawStatus, "REFUND_STATUS_") === "PENDING";
}

export function validateBankAccountNumber(raw: string): boolean {
  const trimmed = raw.trim();
  return /^\d{6,19}$/.test(trimmed);
}

export const VN_BANK_OPTIONS: Array<{ code: string; label: string }> = [
  { code: "VCB", label: "Vietcombank (VCB)" },
  { code: "TCB", label: "Techcombank (TCB)" },
  { code: "MB", label: "MB Bank (MB)" },
  { code: "ACB", label: "ACB" },
  { code: "BIDV", label: "BIDV" },
  { code: "VTB", label: "VietinBank (VTB)" },
  { code: "TPB", label: "TPBank (TPB)" },
  { code: "VPB", label: "VPBank (VPB)" },
  { code: "STB", label: "Sacombank (STB)" },
  { code: "SHB", label: "SHB" },
  { code: "VIB", label: "VIB" },
  { code: "HDB", label: "HDBank (HDB)" },
  { code: "OCB", label: "OCB" },
  { code: "MSB", label: "MSB" },
];

export function canRequestRedelivery(
  shipment: Pick<GatewayShipment, "status" | "direction" | "redelivery_count"> | null | undefined
): boolean {
  if (!shipment) return false;
  const st = normalizeEnumSuffix(shipment.status, "SHIPMENT_STATUS_");
  const dir = normalizeEnumSuffix(shipment.direction || "FORWARD", "SHIPMENT_DIRECTION_");
  if (dir !== "FORWARD" || st !== "FAILED") return false;
  return (shipment.redelivery_count ?? 0) < MAX_REDELIVERY_ATTEMPTS;
}

const SWITCHED_TO_COD_NOTE_RE = /^switched\s+payment\s+method\s+from\s+[a-z0-9_]+\s+to\s+cod\b/i;

const SHIPMENT_CREATED_NOTE_RE =
  /^(?:shipment\s+created\b|shipped\s+via\b|shipment\s+(?:recreation|restoration\s+to\s+the\s+original\s+address)\s+done\b)/i;

export function isSwitchedToCodConfirmTimelineEvent(
  ev: Pick<GatewayOrderTimelineEvent, "from_status" | "to_status" | "note">,
  paymentMethod?: string | null
): boolean {
  const fromStatus = (ev.from_status ?? "").trim().toUpperCase();
  const toStatus = (ev.to_status ?? "").trim().toUpperCase();
  if (fromStatus !== "PENDING" || toStatus !== "CONFIRMED") return false;
  if ((paymentMethod ?? "").trim().toUpperCase() === "COD") return true;
  const trimmed = (ev.note ?? "").trim();
  const lower = trimmed.toLowerCase();
  return (
    SWITCHED_TO_COD_NOTE_RE.test(trimmed) ||
    lower.includes("switched to cod") ||
    lower.includes("payment switched to cod")
  );
}

export function isShipmentCreatedTimelineNote(rawNote: string | null | undefined): boolean {
  const trimmed = (rawNote ?? "").trim();
  if (!trimmed) return false;
  if (SHIPMENT_CREATED_NOTE_RE.test(trimmed)) return true;
  return /\bđã\s+tạo\s+(?:lại\s+)?vận\s+đơn\b/i.test(trimmed);
}

export function getReturnRequestedTimelineTitle(returnType?: string | null): string {
  const normalized = normalizeEnumSuffix(returnType ?? undefined, "RETURN_TYPE_");
  if (normalized === "EXCHANGE") {
    return "Đã gửi yêu cầu đổi hàng";
  }
  if (normalized === "REFUND") {
    return "Đã gửi yêu cầu trả hàng/hoàn tiền";
  }
  return "Đã gửi yêu cầu trả hàng/đổi hàng";
}

export function getTimelineEventTitle(
  ev: Pick<GatewayOrderTimelineEvent, "from_status" | "to_status" | "note">,
  paymentMethod?: string | null,
  returnType?: string | null
): string {
  if (isAddressUpdatedTimelineNote(ev.note)) {
    return "Đã cập nhật địa chỉ nhận hàng";
  }
  const shipmentPrefix = parseShipmentStatusTimelinePrefix(ev.note);
  if (shipmentPrefix?.title) {
    return shipmentPrefix.title;
  }
  const fromStatus = (ev.from_status ?? "").trim().toUpperCase();
  const toStatus = (ev.to_status ?? "").trim().toUpperCase();
  switch (toStatus) {
    case "PENDING":
      return "Đặt hàng thành công · Chờ thanh toán";
    case "CONFIRMED":
      if (fromStatus === "PENDING") {
        return isSwitchedToCodConfirmTimelineEvent(ev, paymentMethod)
          ? "Đơn hàng đã xác nhận"
          : "Thanh toán thành công · Đơn hàng đã xác nhận";
      }
      return "Đặt hàng thành công · Đã xác nhận";
    case "PREPARING":
      return isShipmentCreatedTimelineNote(ev.note)
        ? "Đã tạo vận đơn"
        : "Cửa hàng đang chuẩn bị đơn hàng";
    case "SHIPPING":
      return "Đã bàn giao cho đơn vị vận chuyển";
    case "DELIVERED":
      return "Đơn hàng đã giao thành công";
    case "COMPLETED":
      return "Khách hàng đã xác nhận nhận hàng";
    case "CANCELLED":
      return "Đơn hàng đã hủy";
    case "RETURN_REQUESTED":
      return getReturnRequestedTimelineTitle(returnType);
    case "RETURNED": {
      const trimmedNote = (ev.note ?? "").trim();
      const lowerNote = trimmedNote.toLowerCase();
      if (
        /^refund\s+\S+\s+processed:/i.test(trimmedNote) ||
        lowerNote === "return refund and compensations completed"
      ) {
        return "Đã hoàn tiền";
      }
      return "Đã chấp thuận trả hàng/hoàn tiền";
    }
    default:
      return "Cập nhật trạng thái đơn hàng";
  }
}

export { isValidVietnamesePhone, normalizeVietnamesePhone } from "../../lib/phone.ts";

/**
 * Admin `REQUEST_INFO` keeps shop status `PENDING` while setting `rejection_reason`.
 */
export function isShopInfoRequested(
  shop: Pick<GatewayShop, "status" | "rejection_reason"> | null | undefined
): boolean {
  if (!shop) return false;
  return shop.status.toUpperCase() === "PENDING" && Boolean((shop.rejection_reason ?? "").trim());
}

/**
 * Matches services/user `RegisterShop`: allowed when buyer has no shop yet,
 * when shop was `REJECTED`, or when admin sent `REQUEST_INFO` (`PENDING` + reason).
 */
export function canSubmitShopApplication(
  shop: Pick<GatewayShop, "status" | "rejection_reason"> | null | undefined
): boolean {
  if (!shop) return true;
  const status = shop.status.toUpperCase();
  if (status === "REJECTED") return true;
  return status === "PENDING" && Boolean((shop.rejection_reason ?? "").trim());
}

export function getShopStatusInfo(status: string, rejectionReason?: string): StatusMeta {
  switch (status.toUpperCase()) {
    case "PENDING":
      if (rejectionReason && rejectionReason.trim()) {
        return {
          label: "Yêu cầu bổ sung",
          tone: "warn",
          description:
            "Quản trị viên yêu cầu bổ sung hoặc chỉnh sửa hồ sơ cửa hàng. Vui lòng cập nhật hồ sơ để được xét duyệt lại.",
        };
      }
      return {
        label: "Chờ duyệt",
        tone: "warn",
        description: "Hồ sơ đăng ký cửa hàng đã được gửi và đang chờ quản trị viên xét duyệt.",
      };
    case "ACTIVE":
      return {
        label: "Đang hoạt động",
        tone: "pos",
        description: "Cửa hàng đã được duyệt. Vào Kênh Người Bán để quản lý sản phẩm và đơn hàng.",
      };
    case "REJECTED":
      return {
        label: "Đã từ chối",
        tone: "neg",
        description:
          "Hồ sơ cửa hàng chưa đạt yêu cầu. Vui lòng xem lý do và cập nhật hồ sơ đăng ký mới.",
      };
    case "SUSPENDED":
      return {
        label: "Tạm khóa",
        tone: "neg",
        description: "Cửa hàng hiện đang tạm khóa. Vui lòng liên hệ bộ phận hỗ trợ.",
      };
    default:
      return {
        label: "Đang xử lý",
        tone: "neutral",
        description: "Đang cập nhật trạng thái cửa hàng.",
      };
  }
}

export function getNotificationCategoryLabel(category: string): string {
  switch (category.toUpperCase()) {
    case "ORDER":
      return "Đơn hàng";
    case "PROMOTION":
      return "Khuyến mãi";
    case "SYSTEM":
      return "Hệ thống";
    default:
      return "Thông báo";
  }
}

/**
 * Normalizes backend notification links safely into internal storefront paths.
 */
export function normalizeNotificationHref(rawLink: string): string | null {
  const trimmed = rawLink.trim();
  if (!trimmed || !trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) {
    return null;
  }
  if (trimmed === "/verify-otp" || trimmed.startsWith("/verify-otp?")) {
    return "/register";
  }
  if (trimmed === "/seller/dashboard") {
    return "/seller";
  }
  if (trimmed === "/admin/returns" || trimmed.startsWith("/admin/returns/")) {
    return "/admin/disputes";
  }
  return normalizeLegacyRelativeUrl(trimmed, "auto");
}

export function getVoucherScopeLabel(scope: string, shopName?: string): string {
  switch (scope.toUpperCase()) {
    case "PLATFORM":
      return "Nền tảng";
    case "FREESHIP":
      return "Miễn phí vận chuyển";
    case "SHOP":
      return shopName || "Cửa hàng";
    default:
      return "Ưu đãi";
  }
}

export interface BuyerOrderBreakdownLine {
  key: string;
  label: string;
  /** Positive for subtotal & shipping; negative for discounts & coins. */
  amountVnd: number;
  isDiscount: boolean;
}

/**
 * Pure buyer order payment breakdown lines that sum strictly to `order.total_payable_vnd`
 * (clamped >= 0), including Wave 2b `shop_program_discount_vnd` and `shop_freeship_discount_vnd`.
 */
export function buildBuyerOrderBreakdownLines(
  order: Pick<
    GatewayOrder,
    | "subtotal_vnd"
    | "flash_sale_discount_vnd"
    | "shop_voucher_discount_vnd"
    | "platform_voucher_discount_vnd"
    | "shipping_fee_vnd"
    | "freeship_discount_vnd"
    | "coins_discount_vnd"
  > &
    Partial<Pick<GatewayOrder, "shop_program_discount_vnd" | "shop_freeship_discount_vnd">>
): BuyerOrderBreakdownLine[] {
  const lines: BuyerOrderBreakdownLine[] = [
    {
      key: "subtotal",
      label: "Tạm tính tiền hàng",
      amountVnd: Math.trunc(order.subtotal_vnd ?? 0),
      isDiscount: false,
    },
  ];
  const flash = Math.trunc(order.flash_sale_discount_vnd ?? 0);
  if (flash > 0) {
    lines.push({
      key: "flash_sale",
      label: "Giảm giá Flash Sale",
      amountVnd: -flash,
      isDiscount: true,
    });
  }
  const shopProg = Math.trunc(order.shop_program_discount_vnd ?? 0);
  if (shopProg > 0) {
    lines.push({
      key: "shop_program",
      label: "Giảm giá chương trình cửa hàng",
      amountVnd: -shopProg,
      isDiscount: true,
    });
  }
  lines.push({
    key: "shop_voucher",
    label: "Mã giảm giá của cửa hàng",
    amountVnd: -Math.trunc(order.shop_voucher_discount_vnd ?? 0),
    isDiscount: true,
  });
  lines.push({
    key: "platform_voucher",
    label: "Mã giảm giá của nền tảng",
    amountVnd: -Math.trunc(order.platform_voucher_discount_vnd ?? 0),
    isDiscount: true,
  });
  lines.push({
    key: "shipping",
    label: "Phí vận chuyển",
    amountVnd: Math.trunc(order.shipping_fee_vnd ?? 0),
    isDiscount: false,
  });
  const shopFreeship = Math.trunc(order.shop_freeship_discount_vnd ?? 0);
  if (shopFreeship > 0) {
    lines.push({
      key: "shop_freeship",
      label: "Cửa hàng hỗ trợ phí vận chuyển",
      amountVnd: -shopFreeship,
      isDiscount: true,
    });
  }
  lines.push({
    key: "freeship",
    label: "Giảm phí vận chuyển",
    amountVnd: -Math.trunc(order.freeship_discount_vnd ?? 0),
    isDiscount: true,
  });
  lines.push({
    key: "coins",
    label: "Trừ Xu NexusMart",
    amountVnd: -Math.trunc(order.coins_discount_vnd ?? 0),
    isDiscount: true,
  });
  return lines;
}
