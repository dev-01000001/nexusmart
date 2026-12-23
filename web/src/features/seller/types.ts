import type {
  GatewayOrder,
  GatewayOrderStatus,
  GatewayProduct,
  ProductStatus,
  ShopStatus,
} from "@/lib/gateway-types";
import {
  GATEWAY_ORDER_STATUS_LABELS,
  GATEWAY_PAYMENT_METHOD_LABELS,
  GATEWAY_SHIPMENT_STATUS_LABELS,
  formatCarrierLabel,
  formatInt,
  formatVnd,
} from "../../lib/format.ts";
import { resolveSubmitVnDatetimeLocal } from "../admin/adminMeta.ts";

export const EMPTY_DASH = "—";

export type UiStateOverride = "loading" | "empty" | "error" | null;

export function parseUiState(param: string | null | undefined): UiStateOverride {
  if (param === "loading" || param === "empty" || param === "error") return param;
  return null;
}

export type SellerPillTone = "neutral" | "warn" | "pos" | "neg";

export interface StatusMeta {
  label: string;
  tone: SellerPillTone;
}

export const SELLER_SHOP_STATUS_META: Record<ShopStatus | string, StatusMeta> = {
  ACTIVE: { label: "Đang hoạt động", tone: "pos" },
  PENDING: { label: "Chờ duyệt", tone: "warn" },
  REJECTED: { label: "Đã từ chối", tone: "neg" },
  SUSPENDED: { label: "Tạm khóa", tone: "neg" },
};

export const SELLER_PRODUCT_STATUS_META: Record<ProductStatus | string, StatusMeta> = {
  APPROVED: { label: "Đang bán", tone: "pos" },
  PENDING: { label: "Chờ duyệt", tone: "warn" },
  REJECTED: { label: "Đã từ chối", tone: "neg" },
  HIDDEN: { label: "Đang ẩn", tone: "neutral" },
  OUT_OF_STOCK: { label: "Hết hàng", tone: "neg" },
};

export const SELLER_ORDER_STATUS_META: Record<GatewayOrderStatus | string, StatusMeta> = {
  PENDING: { label: GATEWAY_ORDER_STATUS_LABELS.PENDING, tone: "warn" },
  PAID: { label: "Đã thanh toán", tone: "pos" },
  CONFIRMED: { label: GATEWAY_ORDER_STATUS_LABELS.CONFIRMED, tone: "warn" },
  PREPARING: { label: GATEWAY_ORDER_STATUS_LABELS.PREPARING, tone: "neutral" },
  SHIPPING: { label: GATEWAY_ORDER_STATUS_LABELS.SHIPPING, tone: "neutral" },
  DELIVERED: { label: GATEWAY_ORDER_STATUS_LABELS.DELIVERED, tone: "pos" },
  COMPLETED: { label: GATEWAY_ORDER_STATUS_LABELS.COMPLETED, tone: "pos" },
  CANCELLED: { label: GATEWAY_ORDER_STATUS_LABELS.CANCELLED, tone: "neg" },
  RETURN_REQUESTED: { label: GATEWAY_ORDER_STATUS_LABELS.RETURN_REQUESTED, tone: "warn" },
  RETURN_APPROVED: { label: "Đã duyệt trả hàng/hoàn tiền", tone: "warn" },
  RETURN_REJECTED: { label: "Từ chối trả hàng/hoàn tiền", tone: "neg" },
  RETURNING: { label: "Đang hoàn hàng", tone: "warn" },
  RETURNED: { label: GATEWAY_ORDER_STATUS_LABELS.RETURNED, tone: "neg" },
  REFUNDED: { label: "Đã hoàn tiền", tone: "pos" },
  EXPIRED: { label: "Hết hạn thanh toán", tone: "neg" },
  PAYMENT_FAILED: { label: "Thanh toán thất bại", tone: "neg" },
};

export const SHIPMENT_STATUS_LABELS = GATEWAY_SHIPMENT_STATUS_LABELS;

export const PAYMENT_METHOD_TEXT: Record<string, string> = {
  ...GATEWAY_PAYMENT_METHOD_LABELS,
};

export const CARRIER_OPTIONS: Array<{
  carrierCode: string;
  carrierLabel: string;
  services: Array<{ serviceCode: string; serviceLabel: string }>;
}> = [
  {
    carrierCode: "ghn",
    carrierLabel: formatCarrierLabel("ghn"),
    services: [
      { serviceCode: "STANDARD", serviceLabel: "GHN Tiêu chuẩn" },
      { serviceCode: "EXPRESS", serviceLabel: "GHN Nhanh" },
    ],
  },
  {
    carrierCode: "mock_express",
    carrierLabel: formatCarrierLabel("mock_express"),
    services: [
      { serviceCode: "STANDARD", serviceLabel: "Gói tiêu chuẩn" },
      { serviceCode: "FAST", serviceLabel: "Gói giao nhanh" },
    ],
  },
];

/**
 * Allowed seller product status transitions matching ProductService.resolveUpdatedProductStatus.
 * PENDING products cannot be hidden directly by seller (only APPROVED/OUT_OF_STOCK can be hidden).
 */
export function getAllowedSellerStatuses(
  currentStatus: string
): Array<{ value: string; label: string }> {
  switch (currentStatus) {
    case "APPROVED":
      return [
        { value: "APPROVED", label: "Đang bán" },
        { value: "HIDDEN", label: "Tạm ẩn khỏi cửa hàng" },
      ];
    case "OUT_OF_STOCK":
      return [
        { value: "OUT_OF_STOCK", label: "Hết hàng" },
        { value: "HIDDEN", label: "Tạm ẩn khỏi cửa hàng" },
      ];
    case "HIDDEN":
      return [
        { value: "HIDDEN", label: "Đang ẩn" },
        { value: "APPROVED", label: "Mở bán lại" },
      ];
    case "PENDING":
      return [{ value: "PENDING", label: "Chờ duyệt" }];
    case "REJECTED":
      return [
        { value: "REJECTED", label: "Bị từ chối" },
        { value: "PENDING", label: "Gửi duyệt lại" },
      ];
    default:
      return [{ value: currentStatus, label: getProductStatusMeta(currentStatus).label }];
  }
}

export function resolveOrderShippingDefaults(
  order?: { carrier_code?: string; service_code?: string } | null
): { carrierCode: string; serviceCode: string } {
  const rawCarrier = (order?.carrier_code ?? "").trim();
  const rawService = (order?.service_code ?? "").trim();

  if (!rawCarrier) {
    return {
      carrierCode: CARRIER_OPTIONS[0].carrierCode,
      serviceCode: rawService || CARRIER_OPTIONS[0].services[0].serviceCode,
    };
  }

  const matchedCarrier = CARRIER_OPTIONS.find(
    (c) => c.carrierCode.toLowerCase() === rawCarrier.toLowerCase()
  );
  if (!matchedCarrier) {
    return {
      carrierCode: rawCarrier,
      serviceCode: rawService || "STANDARD",
    };
  }

  const matchedService = rawService
    ? matchedCarrier.services.find((s) => s.serviceCode.toLowerCase() === rawService.toLowerCase())
    : undefined;

  return {
    carrierCode: matchedCarrier.carrierCode,
    serviceCode:
      matchedService?.serviceCode || rawService || matchedCarrier.services[0].serviceCode,
  };
}

/**
 * Carriers and services the seller may pick for an order. order-service rejects anything other than
 * the buyer's own choice, except when the buyer had no carrier or only a "fallback" quote.
 */
export function buildCarrierSelectOptions(
  order?: { carrier_code?: string; service_code?: string } | null
): typeof CARRIER_OPTIONS {
  const defaults = resolveOrderShippingDefaults(order);
  const buyerCarrier = (order?.carrier_code ?? "").trim().toLowerCase();
  if (buyerCarrier && buyerCarrier !== "fallback") {
    const known = CARRIER_OPTIONS.find((c) => c.carrierCode === defaults.carrierCode);
    const service = known?.services.find((s) => s.serviceCode === defaults.serviceCode) ?? {
      serviceCode: defaults.serviceCode,
      serviceLabel: defaults.serviceCode,
    };
    return [
      {
        carrierCode: defaults.carrierCode,
        carrierLabel: formatCarrierLabel(defaults.carrierCode),
        services: known && !order?.service_code?.trim() ? known.services : [service],
      },
    ];
  }
  const hasCarrier = CARRIER_OPTIONS.some((c) => c.carrierCode === defaults.carrierCode);
  if (!hasCarrier) {
    return [
      ...CARRIER_OPTIONS,
      {
        carrierCode: defaults.carrierCode,
        carrierLabel: formatCarrierLabel(defaults.carrierCode),
        services: [{ serviceCode: defaults.serviceCode, serviceLabel: defaults.serviceCode }],
      },
    ];
  }
  return CARRIER_OPTIONS.map((c) => {
    if (
      c.carrierCode === defaults.carrierCode &&
      Boolean(defaults.serviceCode) &&
      !c.services.some((s) => s.serviceCode === defaults.serviceCode)
    ) {
      return {
        ...c,
        services: [
          ...c.services,
          { serviceCode: defaults.serviceCode, serviceLabel: defaults.serviceCode },
        ],
      };
    }
    return c;
  });
}

export function getShopStatusMeta(status: string): StatusMeta {
  const key = (status ?? "").trim().toUpperCase();
  return SELLER_SHOP_STATUS_META[key] ?? { label: "Không xác định", tone: "neutral" };
}

export function getProductStatusMeta(status: string): StatusMeta {
  const key = (status ?? "").trim().toUpperCase();
  return SELLER_PRODUCT_STATUS_META[key] ?? { label: "Không xác định", tone: "neutral" };
}

export function getOrderStatusMeta(status: string): StatusMeta {
  const key = (status ?? "")
    .trim()
    .toUpperCase()
    .replace(/^ORDER_STATUS_/, "");
  return SELLER_ORDER_STATUS_META[key] ?? { label: "Không xác định", tone: "neutral" };
}

/**
 * Seller-facing order status label honoring Wave 2a §1.1 & Wave 3b-1 E18:
 * - No tracking_code + shipment_job_status QUEUED -> "Đang chờ tạo lại với hãng"
 * - No tracking_code + shipment_job_status FAILED -> "Tạo vận đơn thất bại"
 * - PREPARING with tracking_code -> "Chờ hãng lấy hàng" (awaiting carrier pickup)
 */
export function getSellerOrderDisplayMeta(
  order: Pick<GatewayOrder, "status" | "tracking_code"> & {
    shipment_job_status?: string;
  }
): StatusMeta {
  const normStatus = (order.status ?? "").trim().toUpperCase();
  const hasTracking = Boolean((order.tracking_code ?? "").trim());
  const jobStatus = (order.shipment_job_status ?? "").trim().toUpperCase();
  if ((normStatus === "CONFIRMED" || normStatus === "PREPARING") && !hasTracking) {
    if (jobStatus === "QUEUED") {
      return { label: "Đang chờ tạo vận đơn", tone: "warn" };
    }
    if (jobStatus === "FAILED") {
      return { label: "Tạo vận đơn thất bại", tone: "neg" };
    }
  }
  if (normStatus === "PREPARING" && hasTracking) {
    return { label: "Chờ lấy hàng", tone: "warn" };
  }
  return getOrderStatusMeta(normStatus);
}

/**
 * Valid seller actions by order state machine (docs/contracts.md §6 & E18):
 * - PENDING: cancel
 * - CONFIRMED: confirm (→ PREPARING, unless async shipment job is already QUEUED/FAILED), ship (creates shipment, stays PREPARING with tracking_code), cancel
 * - PREPARING: ship (if no tracking_code yet — allowed even when QUEUED so orders never get stuck; server is idempotent), cancel
 */
export function canSellerConfirmOrder(status: string, shipmentJobStatus?: string): boolean {
  if ((status ?? "").trim().toUpperCase() !== "CONFIRMED") return false;
  const job = (shipmentJobStatus ?? "").trim().toUpperCase();
  return job !== "QUEUED" && job !== "FAILED";
}

export function canSellerShipOrder(status: string, trackingCode?: string): boolean {
  if (Boolean((trackingCode ?? "").trim())) {
    return false;
  }
  return status === "CONFIRMED" || status === "PREPARING";
}

export function canSellerCancelOrder(status: string): boolean {
  return status === "PENDING" || status === "CONFIRMED" || status === "PREPARING";
}

/**
 * Computes seller-borne deductions for a sub-order:
 * flash sale + shop discount program + shop voucher + shop freeship + platform commission + payment fee.
 */
export function computeOrderDeductionsVnd(
  order: Pick<
    GatewayOrder,
    "flash_sale_discount_vnd" | "shop_voucher_discount_vnd" | "commission_vnd"
  > &
    Partial<
      Pick<
        GatewayOrder,
        "shop_program_discount_vnd" | "shop_freeship_discount_vnd" | "payment_fee_vnd"
      >
    >
): number {
  return Math.trunc(
    (order.flash_sale_discount_vnd ?? 0) +
      (order.shop_program_discount_vnd ?? 0) +
      (order.shop_voucher_discount_vnd ?? 0) +
      (order.shop_freeship_discount_vnd ?? 0) +
      (order.commission_vnd ?? 0) +
      (order.payment_fee_vnd ?? 0)
  );
}

/**
 * Computes integer VND net receivable for a shop sub-order: subtotal - deductions.
 */
export function computeOrderNetVnd(
  order: Pick<
    GatewayOrder,
    "subtotal_vnd" | "flash_sale_discount_vnd" | "shop_voucher_discount_vnd" | "commission_vnd"
  > &
    Partial<
      Pick<
        GatewayOrder,
        "shop_program_discount_vnd" | "shop_freeship_discount_vnd" | "payment_fee_vnd"
      >
    >
): number {
  const net = order.subtotal_vnd - computeOrderDeductionsVnd(order);
  return Math.max(0, Math.trunc(net));
}

export interface SellerOrderBreakdownLine {
  key: string;
  label: string;
  /** Positive for gross merchandise subtotal; negative for seller-funded discounts & fees. */
  amountVnd: number;
  isDeduction: boolean;
}

/**
 * Pure seller settlement breakdown lines that sum strictly to `computeOrderNetVnd(order)`
 * (clamped >= 0), including Wave 2b shop_program_discount_vnd, shop_freeship_discount_vnd, and payment_fee_vnd.
 */
export function buildSellerOrderBreakdownLines(
  order: Pick<
    GatewayOrder,
    "subtotal_vnd" | "flash_sale_discount_vnd" | "shop_voucher_discount_vnd" | "commission_vnd"
  > &
    Partial<
      Pick<
        GatewayOrder,
        "shop_program_discount_vnd" | "shop_freeship_discount_vnd" | "payment_fee_vnd"
      >
    >
): SellerOrderBreakdownLine[] {
  const lines: SellerOrderBreakdownLine[] = [
    {
      key: "subtotal",
      label: "Tổng tiền hàng",
      amountVnd: Math.trunc(order.subtotal_vnd ?? 0),
      isDeduction: false,
    },
  ];
  const flash = Math.trunc(order.flash_sale_discount_vnd ?? 0);
  if (flash > 0) {
    lines.push({
      key: "flash_sale",
      label: "Giảm giá Flash Sale",
      amountVnd: -flash,
      isDeduction: true,
    });
  }
  const shopProg = Math.trunc(order.shop_program_discount_vnd ?? 0);
  if (shopProg > 0) {
    lines.push({
      key: "shop_program",
      label: "Giảm giá chương trình cửa hàng",
      amountVnd: -shopProg,
      isDeduction: true,
    });
  }
  lines.push({
    key: "shop_voucher",
    label: "Mã giảm giá cửa hàng tài trợ",
    amountVnd: -Math.trunc(order.shop_voucher_discount_vnd ?? 0),
    isDeduction: true,
  });
  const shopFreeship = Math.trunc(order.shop_freeship_discount_vnd ?? 0);
  if (shopFreeship > 0) {
    lines.push({
      key: "shop_freeship",
      label: "Cửa hàng hỗ trợ phí vận chuyển",
      amountVnd: -shopFreeship,
      isDeduction: true,
    });
  }
  lines.push({
    key: "commission",
    label: "Hoa hồng nền tảng",
    amountVnd: -Math.trunc(order.commission_vnd ?? 0),
    isDeduction: true,
  });
  const payFee = Math.trunc(order.payment_fee_vnd ?? 0);
  if (payFee > 0) {
    lines.push({
      key: "payment_fee",
      label: "Phí thanh toán",
      amountVnd: -payFee,
      isDeduction: true,
    });
  }
  return lines;
}

export function parseSellerFreeshipSettings(input: {
  enabled: boolean;
  minOrderRaw: string;
  maxVndRaw: string;
}): { ok: true; minOrderVnd: number; maxVnd: number } | { ok: false; message: string } {
  if (!input.enabled) {
    return { ok: true, minOrderVnd: 0, maxVnd: 0 };
  }
  const minTrim = input.minOrderRaw.trim();
  const minNum = Number(minTrim);
  if (minTrim === "" || !Number.isFinite(minNum) || !Number.isInteger(minNum) || minNum < 0) {
    return {
      ok: false,
      message:
        "Đơn tối thiểu áp dụng miễn phí vận chuyển phải là số nguyên không âm (0₫ áp dụng cho mọi đơn).",
    };
  }
  const maxTrim = input.maxVndRaw.trim();
  const maxNum = Number(maxTrim);
  if (maxTrim === "" || !Number.isFinite(maxNum) || !Number.isInteger(maxNum) || maxNum <= 0) {
    return {
      ok: false,
      message:
        "Mức hỗ trợ phí vận chuyển tối đa mỗi đơn phải là số nguyên lớn hơn 0₫ khi bật miễn phí vận chuyển.",
    };
  }
  return { ok: true, minOrderVnd: minNum, maxVnd: maxNum };
}

/**
 * Translates English backend warnings from PromotionService shop discount create/update
 * into natural Vietnamese with product & SKU names instead of raw UUIDs.
 */
export function translateShopDiscountWarning(
  rawWarning: string,
  skuLookup?: Map<string, { product: { name: string }; sku: { sku_code: string; name?: string } }>
): string {
  const clean = (rawWarning ?? "").trim();
  if (!clean) return "";

  const skuMatch = /^SKU\s+([0-9a-f-]{8,})\s+/i.exec(clean);
  const skuId = skuMatch?.[1] ?? "";
  const matched = skuId && skuLookup ? skuLookup.get(skuId) : undefined;
  const skuLabel = matched
    ? `${matched.product.name} (${matched.sku.sku_code})`
    : skuId
      ? `SKU ${skuId.slice(0, 8)}`
      : "Một SKU";

  const inflationMatch =
    /had a lower price\s*\((\d+)\s*VND\)\s*in the last 30 days than current price\s*\((\d+)\s*VND\)/i.exec(
      clean
    );
  if (inflationMatch) {
    const min30d = Number.parseInt(inflationMatch[1], 10);
    const orig = Number.parseInt(inflationMatch[2], 10);
    return `${skuLabel} từng có giá thấp hơn trong 30 ngày qua (${formatVnd(min30d)} so với giá gốc hiện tại ${formatVnd(orig)}) và đã được đánh dấu cảnh báo tăng giá gốc.`;
  }

  if (/overlaps with an approved flash sale/i.test(clean)) {
    return `${skuLabel} trùng lịch với một khung giờ Flash Sale đã duyệt; giá Flash Sale sẽ tự động được ưu tiên trong khung giờ đó.`;
  }

  return matched ? clean.replace(skuId, skuLabel) : clean;
}

export const PAYMENT_NOT_INITIALIZED_SHIP_MESSAGE =
  "Đơn hàng đang khởi tạo thanh toán. Vui lòng thử lại sau ít phút.";

export const SHOP_PICKUP_ADDRESS_REQUIRED_SELLER_MESSAGE =
  "Cửa hàng chưa thiết lập địa chỉ lấy hàng hợp lệ. Vui lòng cập nhật địa chỉ lấy hàng trong Hồ sơ cửa hàng trước khi tạo vận đơn.";

/**
 * Maps seller order ship errors into natural Vietnamese, explicitly handling
 * PAYMENT_NOT_INITIALIZED and SHOP_PICKUP_ADDRESS_REQUIRED (409 FAILED_PRECONDITION).
 */
export function translateSellerShipError(err: unknown): string {
  if (err && typeof err === "object") {
    const e = err as { code?: unknown; message?: unknown };
    const code = typeof e.code === "string" ? e.code.trim().toUpperCase() : "";
    if (code === "PAYMENT_NOT_INITIALIZED") {
      return PAYMENT_NOT_INITIALIZED_SHIP_MESSAGE;
    }
    if (code === "SHOP_PICKUP_ADDRESS_REQUIRED") {
      return SHOP_PICKUP_ADDRESS_REQUIRED_SELLER_MESSAGE;
    }
    if (typeof e.message === "string" && e.message.trim().length > 0) {
      return e.message.trim();
    }
  }
  return "Không thể tạo vận đơn. Vui lòng thử lại.";
}

export const VOUCHER_STATUS_META: Record<string, StatusMeta> = {
  ACTIVE: { label: "Đang hoạt động", tone: "pos" },
  PAUSED: { label: "Tạm dừng", tone: "warn" },
  DELETED: { label: "Đã xóa", tone: "neg" },
};

export const DISCOUNT_PROGRAM_STATUS_META: Record<string, StatusMeta> = {
  SCHEDULED: { label: "Sắp diễn ra", tone: "warn" },
  ACTIVE: { label: "Đang diễn ra", tone: "pos" },
  ENDED: { label: "Đã kết thúc", tone: "neutral" },
  CANCELLED: { label: "Đã hủy", tone: "neg" },
};

export const FLASH_ITEM_STATUS_META: Record<string, StatusMeta> = {
  PENDING: { label: "Chờ duyệt", tone: "warn" },
  APPROVED: { label: "Đã duyệt", tone: "pos" },
  REJECTED: { label: "Đã từ chối", tone: "neg" },
};

export const BANK_ACCOUNT_STATUS_META: Record<string, StatusMeta> = {
  PENDING_OTP: { label: "Chờ xác thực OTP", tone: "warn" },
  PENDING_ADMIN_REVIEW: { label: "Chờ duyệt", tone: "warn" },
  VERIFIED: { label: "Đã xác minh", tone: "pos" },
  REJECTED: { label: "Đã từ chối", tone: "neg" },
};

const SKU_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Display fallback when a Flash Sale or Shop Discount Program references a deleted SKU.
 * Avoids leaking raw 36-char UUIDs or repeating the same UUID across product name and SKU code.
 */
export function formatDeletedSkuDisplay(skuId: string | null | undefined): {
  productName: string;
  shortCode: string;
} {
  const clean = (skuId ?? "").trim();
  const shortCode = !clean
    ? EMPTY_DASH
    : SKU_UUID_RE.test(clean)
      ? `#${clean.slice(0, 8)}`
      : clean.length > 16
        ? `${clean.slice(0, 8)}...`
        : clean;
  return {
    productName: "Phân loại đã xóa",
    shortCode,
  };
}

export function getDiscountProgramStatusMeta(status: string | null | undefined): StatusMeta {
  const key = (status ?? "").trim().toUpperCase();
  return DISCOUNT_PROGRAM_STATUS_META[key] ?? { label: "Không xác định", tone: "neutral" };
}

export function getFlashItemStatusMeta(status: string | null | undefined): StatusMeta {
  const key = (status ?? "").trim().toUpperCase();
  return FLASH_ITEM_STATUS_META[key] ?? { label: "Không xác định", tone: "neutral" };
}

export function getBankAccountStatusMeta(status: string | null | undefined): StatusMeta {
  const key = (status ?? "").trim().toUpperCase();
  return BANK_ACCOUNT_STATUS_META[key] ?? { label: "Chờ cập nhật", tone: "neutral" };
}

/**
 * Returns true when verify-otp fails with a terminal 409/FAILED_PRECONDITION
 * (OTP expired, too many invalid attempts, or no bank account pending OTP),
 * meaning the pending bank record has ended and the seller must re-submit bank details.
 */
export function isTerminalBankOtpError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { status?: number; code?: string; message?: string };
  const code = (e.code ?? "").toUpperCase();
  const msg = (e.message ?? "").toLowerCase();
  if (e.status === 409 || code === "FAILED_PRECONDITION") return true;
  return /otp expired|too many invalid otp|no bank account pending otp|không còn hiệu lực|đã hết hạn|nhập sai.*quá nhiều lần/.test(
    msg
  );
}

export type EditableVoucherField =
  | "code"
  | "name"
  | "discount_type"
  | "value_vnd"
  | "discount_percent"
  | "max_discount_vnd"
  | "min_order_vnd"
  | "quota"
  | "budget_vnd"
  | "per_user_limit"
  | "starts_at"
  | "ends_at"
  | "category_ids"
  | "new_user_only";

const USED_VOUCHER_EDITABLE_FIELDS = new Set<EditableVoucherField>([
  "name",
  "quota",
  "budget_vnd",
  "ends_at",
]);

/**
 * Matches PromotionService.UpdateVoucher rules:
 * - `code` is always immutable.
 * - Once `used_count > 0`, only `name`, raising `quota`/`budget_vnd`, and extending `ends_at` are allowed.
 */
export function canEditVoucherField(
  voucher: { used_count?: number },
  field: EditableVoucherField
): boolean {
  if (field === "code") return false;
  if ((voucher.used_count ?? 0) > 0) {
    return USED_VOUCHER_EDITABLE_FIELDS.has(field);
  }
  return true;
}

export interface SellerVoucherUpdateFormInput {
  name: string;
  discountType: "FIXED" | "PERCENT";
  value: number;
  maxDiscountVnd: number;
  minOrderVnd: number;
  quota: number;
  perUserLimit: number;
  budgetVnd: number;
  startsAtLocal: string;
  endsAtLocal: string;
  newUserOnly?: boolean;
}

export interface SellerVoucherUpdateReference {
  used_count: number;
  quota: number;
  budget_vnd?: number;
  starts_at?: string | null;
  ends_at?: string | null;
}

/**
 * Validates and builds the `PUT /api/seller/vouchers/[id]` payload.
 * Omits `starts_at`/`ends_at` when unchanged relative to the minute-resolution VN datetime-local
 * input so the backend preserves exact stored seconds/sub-seconds (prevents 409 on used vouchers).
 */
export function buildSellerVoucherUpdatePayload(
  input: SellerVoucherUpdateFormInput,
  editingVoucher: SellerVoucherUpdateReference
): { ok: true; payload: Record<string, unknown> } | { ok: false; error: string } {
  const isUsed = editingVoucher.used_count > 0;
  const val = Math.trunc(Number(input.value) || 0);
  const minOrder = Math.max(0, Math.trunc(Number(input.minOrderVnd) || 0));
  const quota = Math.trunc(Number(input.quota) || 0);
  const perUser = Math.max(1, Math.trunc(Number(input.perUserLimit) || 1));
  const currentBudget = Math.max(0, Math.trunc(Number(editingVoucher.budget_vnd ?? 0) || 0));
  const rawBudget = Math.max(0, Math.trunc(Number(input.budgetVnd) || 0));
  const budgetVnd = isUsed && currentBudget === 0 ? 0 : rawBudget;
  const maxDisc =
    input.discountType === "PERCENT"
      ? Math.max(0, Math.trunc(Number(input.maxDiscountVnd) || 0))
      : 0;

  if (!isUsed && input.discountType === "FIXED" && val < 1000) {
    return { ok: false, error: "Mức giảm cố định tối thiểu 1.000₫." };
  }
  if (!isUsed && input.discountType === "PERCENT" && (val < 1 || val > 90)) {
    return { ok: false, error: "Mức giảm phần trăm hợp lệ từ 1% đến 90%." };
  }
  if (quota < 1) {
    return { ok: false, error: "Tổng lượt phát hành tối thiểu 1 suất." };
  }
  if (quota < editingVoucher.used_count) {
    return {
      ok: false,
      error: `Tổng lượt mới không được nhỏ hơn số lượt đã dùng (${formatInt(editingVoucher.used_count)}).`,
    };
  }
  if (isUsed && quota < editingVoucher.quota) {
    return {
      ok: false,
      error: `Mã đã có lượt sử dụng không thể giảm tổng lượt phát hành dưới mức hiện tại (${formatInt(editingVoucher.quota)}).`,
    };
  }
  if (isUsed && currentBudget > 0 && budgetVnd < currentBudget) {
    return {
      ok: false,
      error: `Mã đã có lượt sử dụng không thể giảm ngân sách tối đa dưới mức hiện tại (${formatVnd(currentBudget)}).`,
    };
  }

  const endsIso = resolveSubmitVnDatetimeLocal(input.endsAtLocal, editingVoucher.ends_at);
  if (endsIso === "") {
    return { ok: false, error: "Thời điểm kết thúc phải sau thời điểm bắt đầu." };
  }

  const origStartMs = editingVoucher.starts_at ? Date.parse(editingVoucher.starts_at) : Number.NaN;
  const origEndMs = editingVoucher.ends_at ? Date.parse(editingVoucher.ends_at) : Number.NaN;
  const discountLabel = input.discountType === "FIXED" ? formatVnd(val) : `${val}%`;
  const displayName = input.name.trim() || `Giảm ${discountLabel} đơn từ ${formatVnd(minOrder)}`;

  if (isUsed) {
    if (endsIso !== undefined) {
      const nextEndMs = Date.parse(endsIso);
      if (Number.isFinite(origEndMs) && nextEndMs < origEndMs) {
        return {
          ok: false,
          error: "Mã giảm giá đã có lượt sử dụng không thể rút ngắn thời điểm kết thúc.",
        };
      }
      if (Number.isFinite(origStartMs) && nextEndMs <= origStartMs) {
        return { ok: false, error: "Thời điểm kết thúc phải sau thời điểm bắt đầu." };
      }
    }
    return {
      ok: true,
      payload: {
        name: displayName,
        quota,
        budget_vnd: budgetVnd,
        ...(endsIso !== undefined ? { ends_at: endsIso } : {}),
      },
    };
  }

  const startsIso = resolveSubmitVnDatetimeLocal(input.startsAtLocal, editingVoucher.starts_at);
  if (startsIso === "") {
    return { ok: false, error: "Thời điểm kết thúc phải sau thời điểm bắt đầu." };
  }

  const effectiveStartMs = startsIso !== undefined ? Date.parse(startsIso) : origStartMs;
  const effectiveEndMs = endsIso !== undefined ? Date.parse(endsIso) : origEndMs;
  if (
    !Number.isFinite(effectiveStartMs) ||
    !Number.isFinite(effectiveEndMs) ||
    effectiveEndMs <= effectiveStartMs
  ) {
    return { ok: false, error: "Thời điểm kết thúc phải sau thời điểm bắt đầu." };
  }

  return {
    ok: true,
    payload: {
      name: displayName,
      discount_type: input.discountType,
      value_vnd: input.discountType === "FIXED" ? val : 0,
      discount_percent: input.discountType === "PERCENT" ? val : 0,
      max_discount_vnd: maxDisc,
      min_order_vnd: minOrder,
      quota,
      per_user_limit: perUser,
      budget_vnd: budgetVnd,
      ...(startsIso !== undefined ? { starts_at: startsIso } : {}),
      ...(endsIso !== undefined ? { ends_at: endsIso } : {}),
      ...(input.newUserOnly !== undefined ? { new_user_only: Boolean(input.newUserOnly) } : {}),
    },
  };
}

export interface SellerDiscountProgramUpdateItem {
  sku_id: string;
  discounted_price_vnd: number;
  per_user_limit: number;
}

export interface SellerDiscountProgramUpdateFormInput {
  name: string;
  startsAtLocal: string;
  endsAtLocal: string;
  items: SellerDiscountProgramUpdateItem[];
}

export interface SellerDiscountProgramUpdateReference {
  status?: string | null;
  starts_at?: string | null;
  ends_at?: string | null;
}

/**
 * Validates and builds the `PUT /api/seller/discount-programs/[id]` payload.
 * Omits `starts_at`/`ends_at` when unchanged on the minute-resolution VN datetime-local input
 * so editing an ACTIVE program (whose `starts_at` is immutable and may carry seconds) never trips 409.
 */
export function buildSellerDiscountProgramUpdatePayload(
  input: SellerDiscountProgramUpdateFormInput,
  editingProgram: SellerDiscountProgramUpdateReference
): { ok: true; payload: Record<string, unknown> } | { ok: false; error: string } {
  const cleanName = input.name.trim();
  if (cleanName.length < 3) {
    return { ok: false, error: "Tên chương trình giảm giá cần tối thiểu 3 ký tự." };
  }

  const isActive = (editingProgram.status ?? "").trim().toUpperCase() === "ACTIVE";
  const startsIso = resolveSubmitVnDatetimeLocal(input.startsAtLocal, editingProgram.starts_at);
  if (isActive && startsIso !== undefined) {
    return {
      ok: false,
      error: "Không thể thay đổi thời gian bắt đầu của chương trình giảm giá đang diễn ra.",
    };
  }
  const endsIso = resolveSubmitVnDatetimeLocal(input.endsAtLocal, editingProgram.ends_at);
  if (startsIso === "" || endsIso === "") {
    return { ok: false, error: "Thời điểm kết thúc phải sau thời điểm bắt đầu." };
  }

  const origStartMs = editingProgram.starts_at ? Date.parse(editingProgram.starts_at) : Number.NaN;
  const origEndMs = editingProgram.ends_at ? Date.parse(editingProgram.ends_at) : Number.NaN;
  const effectiveStartMs = startsIso !== undefined ? Date.parse(startsIso) : origStartMs;
  const effectiveEndMs = endsIso !== undefined ? Date.parse(endsIso) : origEndMs;
  if (
    !Number.isFinite(effectiveStartMs) ||
    !Number.isFinite(effectiveEndMs) ||
    effectiveEndMs <= effectiveStartMs
  ) {
    return { ok: false, error: "Thời điểm kết thúc phải sau thời điểm bắt đầu." };
  }

  return {
    ok: true,
    payload: {
      name: cleanName,
      ...(startsIso !== undefined ? { starts_at: startsIso } : {}),
      ...(endsIso !== undefined ? { ends_at: endsIso } : {}),
      items: input.items,
      replace_items: true,
    },
  };
}

const BANK_ACCOUNT_NUMBER_RE = /^[0-9]{6,19}$/;

export function validateBankAccountInput(input: {
  bankCode: string;
  bankName: string;
  accountNumber: string;
  accountHolderName: string;
}): { ok: true } | { ok: false; message: string } {
  if (!input.bankCode.trim()) {
    return { ok: false, message: "Vui lòng chọn hoặc nhập mã ngân hàng." };
  }
  if (!input.bankName.trim()) {
    return { ok: false, message: "Vui lòng nhập tên ngân hàng." };
  }
  if (!BANK_ACCOUNT_NUMBER_RE.test(input.accountNumber.trim())) {
    return { ok: false, message: "Số tài khoản ngân hàng phải gồm 6 đến 19 chữ số." };
  }
  if (input.accountHolderName.trim().length < 2) {
    return { ok: false, message: "Vui lòng nhập đầy đủ họ tên chủ tài khoản." };
  }
  return { ok: true };
}

export function getProductCoverImage(product: GatewayProduct): string {
  return (
    product.images?.[0] ||
    product.skus?.find((s) => Boolean(s.image_url))?.image_url ||
    "/products/ao-thun-cotton-trang.png"
  );
}

export function getProductTotalStock(product: GatewayProduct): number {
  return (product.skus ?? []).reduce((sum, s) => sum + (s.is_active ? Math.max(0, s.stock) : 0), 0);
}

export function getProductAvailableStock(product: GatewayProduct): number {
  return (product.skus ?? []).reduce(
    (sum, s) => sum + (s.is_active ? Math.max(0, s.available_stock) : 0),
    0
  );
}

export function mapShopSlugToMockId(slug?: string): string {
  switch (slug) {
    case "xuong-det-bach-dang":
      return "shop-bach-dang";
    case "kho-basic-sai-gon":
      return "shop-sai-gon";
    case "soi-tu-nhien-da-nang":
      return "shop-da-nang";
    case "det-kim-ha-noi":
      return "shop-ha-noi";
    default:
      return "shop-bach-dang";
  }
}
