// Pure error & warning message mappers for cart, voucher, checkout, and payment BFF routes.
// Converts internal gateway details into clean Vietnamese buyer-facing messages so raw
// gateway internals never reach the browser.

import { formatVnd } from "../../lib/format.ts";
import {
  FLASH_SALE_NOT_ACTIVE_MESSAGE,
  formatQueueRateLimitMessage,
  parseRetryAfterSeconds,
} from "../checkout/flashSaleQueue.ts";

const GENERIC_GATEWAY_ERROR_CODES = new Set<string>([
  "INVALID_ARGUMENT",
  "INVALID_JSON",
  "UNAUTHENTICATED",
  "PERMISSION_DENIED",
  "NOT_FOUND",
  "CONFLICT",
  "ALREADY_EXISTS",
  "FAILED_PRECONDITION",
  "ABORTED",
  "CANCELED",
  "CANCELLED",
  "RESOURCE_EXHAUSTED",
  "PAYLOAD_TOO_LARGE",
  "UNSUPPORTED_MEDIA_TYPE",
  "UNAVAILABLE",
  "DEADLINE_EXCEEDED",
  "BAD_REQUEST",
]);

const RATE_LIMIT_ERROR_CODES = new Set<string>(["RATE_LIMITED", "RATE_LIMIT_EXCEEDED"]);

const FLASH_SALE_QUEUE_FULL_MESSAGE = "Hàng chờ Flash Sale đã đầy. Vui lòng thử lại sau ít phút.";

const VOUCHER_NEW_USER_ONLY_MESSAGE =
  "Mã giảm giá này chỉ áp dụng cho đơn hàng đầu tiên tại cửa hàng. Vui lòng chọn mã giảm giá khác.";

/**
 * True when `error-map.ts` matched a specific domain rule for a canonical (non-generic) code,
 * so BFF route mappers should preserve its code and Vietnamese message rather than overwriting it.
 */
function hasSpecificGatewayMessage(err: {
  code: string;
  safeMessage?: string;
  safeMessageSpecific?: boolean;
}): err is { code: string; safeMessage: string; safeMessageSpecific: true } {
  const normCode = (err.code ?? "").trim().toUpperCase();
  return Boolean(
    err.safeMessageSpecific &&
    err.safeMessage &&
    normCode &&
    !GENERIC_GATEWAY_ERROR_CODES.has(normCode)
  );
}

export interface MappedClientError {
  code: string;
  message: string;
  status?: number;
}

const FLASH_SALE_ITEM_WARNING_RE = /\bflash\s+sale\s+item\s+([a-zA-Z0-9_-]+)\s+(.+)$/i;
const FLASH_SALE_REJECTION_REASON_RE =
  /(?:per-user|per\s+user|limit|sold\s+out|exhausted|not\s+found|not\s+approved|rejected|not\s+active|inactive|outside\s+active|ended|expired|suspended|does\s+not\s+match|does\s+not\s+belong|removed)/i;

/**
 * Extracts opaque `flash_sale_item_id` values rejected by `services/promotion` calculator warnings
 * (per-user limit, sold out, ended/not active, not found/unapproved, shop suspended, SKU/shop mismatch)
 * before translating warnings into Vietnamese. Ignores informational "takes precedence" warnings.
 */
export function extractRejectedFlashSaleItemIds(warnings?: readonly string[] | null): string[] {
  if (!Array.isArray(warnings) || warnings.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of warnings) {
    if (typeof raw !== "string") continue;
    const match = FLASH_SALE_ITEM_WARNING_RE.exec(raw.trim());
    if (!match) continue;
    const id = match[1].trim();
    const reason = match[2];
    if (!id || /takes\s+precedence/i.test(reason)) continue;
    if (!FLASH_SALE_REJECTION_REASON_RE.test(reason)) continue;
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

/** Map a promotion calculator warning string (English) to a clean Vietnamese buyer message. */
export function translatePromotionWarning(raw: string): string {
  const s = raw.toLowerCase();
  // Match Flash Sale warnings BEFORE generic voucher rules (not found / per-user / limit / shop mismatch)
  if (s.includes("flash sale")) {
    if (s.includes("shop_suspended") || s.includes("is suspended")) {
      return "Cửa hàng hiện đang tạm khóa nên ưu đãi Flash Sale không được áp dụng.";
    }
    if (s.includes("takes precedence")) {
      return "Ưu đãi Flash Sale đang được ưu tiên áp dụng thay cho chương trình giảm giá của cửa hàng.";
    }
    if (s.includes("per-user") || s.includes("per user") || s.includes("limit")) {
      return "Sản phẩm đã vượt giới hạn suất Flash Sale cho mỗi tài khoản.";
    }
    if (s.includes("sold out") || s.includes("exhausted")) {
      return "Suất ưu đãi Flash Sale cho một số sản phẩm đã hết lượt.";
    }
    return "Ưu đãi khung giờ Flash Sale cho một số sản phẩm không còn khả dụng.";
  }
  if (s.includes("voucher_new_user_only") || s.includes("new_user_only")) {
    return VOUCHER_NEW_USER_ONLY_MESSAGE;
  }
  if (s.includes("not found")) return "Mã giảm giá không tồn tại hoặc đã bị gỡ.";
  if (s.includes("inactive")) return "Mã giảm giá hiện không còn hiệu lực.";
  if (s.includes("expired") || s.includes("ended") || s.includes("not within active")) {
    return "Mã giảm giá đã hết hạn hoặc chưa đến thời gian áp dụng.";
  }
  if (s.includes("not started") || s.includes("starts")) {
    return "Mã giảm giá chưa đến thời gian áp dụng.";
  }
  if (s.includes("quota") || s.includes("exhausted") || s.includes("budget")) {
    return "Mã giảm giá đã hết lượt sử dụng.";
  }
  if (s.includes("per-user") || s.includes("per user") || s.includes("limit")) {
    return "Bạn đã dùng hết lượt áp dụng cho mã giảm giá này.";
  }
  if (s.includes("minimum") || s.includes("min_order") || s.includes("min order")) {
    const match = raw.match(/(\d[\d,]*)\s*vnd/i);
    if (match) {
      const amount = Number(match[1].replace(/,/g, ""));
      if (Number.isFinite(amount) && amount > 0) {
        return `Đơn hàng cần tối thiểu ${formatVnd(amount)} để dùng mã này.`;
      }
    }
    return "Đơn hàng chưa đạt giá trị tối thiểu để áp dụng mã này.";
  }
  if (s.includes("does not belong to shop") || s.includes("not present in items")) {
    return "Mã giảm giá của cửa hàng không áp dụng cho sản phẩm hiện có trong giỏ hàng.";
  }
  if (s.includes("scope")) {
    return "Loại mã giảm giá không khớp với vị trí đang chọn.";
  }
  if (s.includes("coin")) {
    return "Số dư Xu không đủ hoặc đã được điều chỉnh theo giới hạn đơn hàng.";
  }
  return "Một mã giảm giá chưa đủ điều kiện áp dụng cho đơn hàng hiện tại.";
}

/** Map a voucher save/apply gateway error detail into a safe Vietnamese message. */
export function mapVoucherError(code: string, detail: string): MappedClientError {
  const normCode = (code ?? "").trim().toUpperCase();
  const d = detail.toLowerCase();
  if (normCode === "VOUCHER_UNAVAILABLE_ON_COMMIT" || d.includes("voucher_unavailable_on_commit")) {
    return {
      code: "VOUCHER_UNAVAILABLE_ON_COMMIT",
      status: 409,
      message: "Mã giảm giá vừa hết lượt hoặc không còn hiệu lực.",
    };
  }
  if (
    normCode === "RESOURCE_EXHAUSTED" ||
    normCode === "VOUCHER_EXHAUSTED" ||
    normCode === "VOUCHER_OUT_OF_QUOTA" ||
    normCode === "VOUCHER_BUDGET_EXHAUSTED" ||
    d.includes("quota") ||
    d.includes("budget")
  ) {
    return {
      code: "VOUCHER_EXHAUSTED",
      status: 409,
      message: "Mã giảm giá đã hết lượt sử dụng.",
    };
  }
  if (normCode === "NOT_FOUND" || normCode === "VOUCHER_NOT_FOUND" || d.includes("not found")) {
    return {
      code: "VOUCHER_NOT_FOUND",
      status: 404,
      message: "Không tìm thấy mã giảm giá này. Vui lòng kiểm tra lại ký tự.",
    };
  }
  if (d.includes("not started")) {
    return {
      code: "VOUCHER_NOT_STARTED",
      status: 409,
      message: "Mã giảm giá chưa đến thời gian áp dụng.",
    };
  }
  if (normCode === "VOUCHER_EXPIRED" || d.includes("expired") || d.includes("active time window")) {
    return {
      code: "VOUCHER_EXPIRED",
      status: 409,
      message: "Mã giảm giá đã hết hạn sử dụng.",
    };
  }
  if (
    normCode === "VOUCHER_INACTIVE" ||
    d.includes("inactive") ||
    d.includes("paused") ||
    d.includes("deleted")
  ) {
    return {
      code: "VOUCHER_INACTIVE",
      status: 409,
      message: "Mã giảm giá hiện không còn hiệu lực.",
    };
  }
  if (
    normCode === "VOUCHER_LIMIT_REACHED" ||
    normCode === "VOUCHER_USER_LIMIT_EXCEEDED" ||
    d.includes("per-user") ||
    d.includes("limit")
  ) {
    return {
      code: "VOUCHER_LIMIT_REACHED",
      status: 409,
      message: "Bạn đã dùng hết lượt áp dụng cho mã giảm giá này.",
    };
  }
  if (normCode === "VOUCHER_MIN_ORDER" || d.includes("minimum") || d.includes("shortfall")) {
    return {
      code: "VOUCHER_MIN_ORDER",
      status: 409,
      message: "Đơn hàng chưa đạt giá trị tối thiểu để áp dụng mã này.",
    };
  }
  if (d.includes("category") || d.includes("categories")) {
    return {
      code: "VOUCHER_INVALID",
      status: 409,
      message: "Mã giảm giá không áp dụng cho danh mục sản phẩm đang chọn.",
    };
  }
  if (
    d.includes("does not belong to shop") ||
    d.includes("not present in items") ||
    d.includes("shop_mismatch")
  ) {
    return {
      code: "VOUCHER_INVALID",
      status: 409,
      message: "Mã giảm giá không áp dụng cho cửa hàng đang chọn.",
    };
  }
  return {
    code: normCode.startsWith("VOUCHER_") ? normCode : "VOUCHER_INVALID",
    status: 409,
    message: "Mã giảm giá chưa đủ điều kiện áp dụng lúc này.",
  };
}

/** Map a cart mutation gateway error detail into a safe Vietnamese message. */
export function mapCartError(code: string, detail: string): MappedClientError {
  const d = detail.toLowerCase();
  if (d.includes("out_of_stock") || d.includes("0 available stock") || d.includes("insufficient")) {
    return {
      code: "OUT_OF_STOCK",
      status: 409,
      message: "Phân loại sản phẩm này hiện đã hết hàng.",
    };
  }
  if (d.includes("sku_not_active") || d.includes("not active")) {
    return {
      code: "SKU_INACTIVE",
      status: 409,
      message: "Sản phẩm này hiện tạm ngừng bán.",
    };
  }
  if (code === "NOT_FOUND") {
    return {
      code: "NOT_FOUND",
      status: 404,
      message: "Không tìm thấy sản phẩm trong kho.",
    };
  }
  return {
    code: code || "CART_ERROR",
    message: "Không thể cập nhật giỏ hàng lúc này. Vui lòng thử lại sau.",
  };
}

/** Map a checkout gateway error detail into a safe Vietnamese message. */
export function mapCheckoutError(code: string, detail: string): MappedClientError {
  const d = detail.toLowerCase();
  if (code === "COD_PHONE_NOT_VERIFIED" || d.includes("cod_phone_not_verified")) {
    return {
      code: "COD_PHONE_NOT_VERIFIED",
      status: 409,
      message:
        "Vui lòng xác minh số điện thoại trong mục Tài khoản trước khi đặt hàng thanh toán khi nhận hàng (COD).",
    };
  }
  if (code === "COD_AREA_NOT_SUPPORTED" || d.includes("cod_area_not_supported")) {
    return {
      code: "COD_AREA_NOT_SUPPORTED",
      status: 409,
      message:
        "Khu vực nhận hàng này hiện chưa hỗ trợ thanh toán khi nhận hàng (COD). Vui lòng đổi địa chỉ hoặc chọn chuyển khoản VietQR.",
    };
  }
  if (
    code === "FLASH_SALE_COD_NOT_ALLOWED" ||
    d.includes("flash_sale_cod_not_allowed") ||
    (d.includes("cod") && d.includes("flash"))
  ) {
    return {
      code: "FLASH_SALE_COD_NOT_ALLOWED",
      status: 400,
      message:
        "Đơn hàng có sản phẩm Flash Sale không hỗ trợ COD. Vui lòng chọn chuyển khoản VietQR hoặc ví ZaloPay.",
    };
  }
  if (code === "ADDRESS_WARD_REQUIRED" || d.includes("address_ward_required")) {
    return {
      code: "ADDRESS_WARD_REQUIRED",
      status: 400,
      message: "Địa chỉ nhận hàng cần chọn đầy đủ tỉnh/thành phố và phường/xã.",
    };
  }
  if (code === "SHOP_PICKUP_ADDRESS_REQUIRED" || d.includes("shop_pickup_address_required")) {
    return {
      code: "SHOP_PICKUP_ADDRESS_REQUIRED",
      status: 409,
      message:
        "Cửa hàng chưa cấu hình đầy đủ địa chỉ lấy hàng hợp lệ nên chưa thể tính phí hoặc tạo đơn hàng lúc này.",
    };
  }
  if (
    code === "SHOP_SUSPENDED" ||
    d.includes("shop_suspended") ||
    d.includes("shop is suspended")
  ) {
    return {
      code: "SHOP_SUSPENDED",
      status: 409,
      message: "Cửa hàng hiện đang tạm khóa nên không thể tiếp tục đặt hàng.",
    };
  }
  if (code === "SHOP_NOT_ACTIVE" || d.includes("shop_not_active")) {
    return {
      code: "SHOP_NOT_ACTIVE",
      status: 409,
      message: "Cửa hàng hiện không hoạt động nên không thể đặt hàng.",
    };
  }
  if (code === "PAYMENT_METHOD_DISABLED" || d.includes("payment_method_disabled")) {
    return {
      code: "PAYMENT_METHOD_DISABLED",
      status: 409,
      message: "Phương thức thanh toán bạn chọn hiện đang tạm tắt. Vui lòng chọn phương thức khác.",
    };
  }
  if (
    code === "ORDER_AMOUNT_OUT_OF_RANGE" ||
    d.includes("order_amount_out_of_range") ||
    d.includes("exceeds max_order_vnd") ||
    d.includes("below min_order_vnd")
  ) {
    return {
      code: "ORDER_AMOUNT_OUT_OF_RANGE",
      status: 409,
      message: "Giá trị đơn hàng nằm ngoài hạn mức cho phép của phương thức thanh toán đã chọn.",
    };
  }
  if (code === "CART_NO_AVAILABLE_ITEMS" || d.includes("cart_no_available_items")) {
    return {
      code: "CART_NO_AVAILABLE_ITEMS",
      status: 409,
      message: "Không còn sản phẩm khả dụng trong giỏ hàng để đặt hàng.",
    };
  }
  if (code === "NO_SELECTED_ITEMS" || d.includes("no_selected_items")) {
    return {
      code: "NO_SELECTED_ITEMS",
      status: 409,
      message: "Vui lòng chọn ít nhất một sản phẩm trong giỏ hàng để đặt hàng.",
    };
  }
  if (
    code === "SHOP_PROGRAM_UNAVAILABLE_ON_COMMIT" ||
    code === "SHOP_PROGRAM_PRICE_CHANGED" ||
    d.includes("shop_program_")
  ) {
    return {
      code: code || "SHOP_PROGRAM_PRICE_CHANGED",
      status: 409,
      message:
        "Chương trình giảm giá của cửa hàng vừa thay đổi hoặc hết lượt. Vui lòng kiểm tra lại giá và thử đặt lại.",
    };
  }
  if (
    d.includes("insufficient_stock") ||
    d.includes("available, requested") ||
    d.includes("out_of_stock")
  ) {
    return {
      code: "OUT_OF_STOCK",
      status: 409,
      message:
        "Một số sản phẩm trong giỏ hàng vừa hết hàng hoặc không đủ số lượng. Vui lòng kiểm tra lại giỏ hàng.",
    };
  }
  if (d.includes("sku_inactive") || d.includes("not available for purchase")) {
    return {
      code: "SKU_INACTIVE",
      status: 409,
      message:
        "Có sản phẩm trong giỏ hàng hiện đã ngừng bán. Vui lòng xóa khỏi giỏ hàng trước khi đặt lại.",
    };
  }
  if (code === "COD_LIMIT_EXCEEDED" || d.includes("cod_limit_exceeded")) {
    return {
      code: "COD_LIMIT_EXCEEDED",
      status: 409,
      message:
        "Giá trị đơn hàng vượt hạn mức thanh toán khi nhận hàng (COD). Vui lòng chọn chuyển khoản VietQR.",
    };
  }
  if (code === "COD_REJECTED_LIMIT_EXCEEDED" || d.includes("cod_rejected_limit_exceeded")) {
    return {
      code: "COD_REJECTED_LIMIT_EXCEEDED",
      status: 409,
      message:
        "Tài khoản tạm hạn chế thanh toán khi nhận hàng (COD). Vui lòng chọn chuyển khoản VietQR để tiếp tục.",
    };
  }
  if (d.includes("shopping cart is empty") || d.includes("at least one item")) {
    return {
      code: "EMPTY_CART",
      status: 409,
      message: "Giỏ hàng đang trống. Vui lòng chọn ít nhất một sản phẩm để đặt hàng.",
    };
  }
  if (d.includes("address")) {
    return {
      code: "INVALID_ADDRESS",
      status: 400,
      message: "Địa chỉ nhận hàng chưa hợp lệ hoặc không tồn tại. Vui lòng chọn lại địa chỉ.",
    };
  }
  if (
    code.startsWith("FLASH_") ||
    d.includes("flash_sold_out") ||
    d.includes("flash_sale_sold_out") ||
    d.includes("flash sale")
  ) {
    return {
      code: code.startsWith("FLASH_") ? code : "FLASH_SALE_EXHAUSTED",
      status: 409,
      message: "Suất ưu đãi Flash Sale đã hết lượt hoặc vượt giới hạn mỗi tài khoản.",
    };
  }
  if (
    code.toUpperCase().startsWith("VOUCHER_") ||
    d.includes("voucher") ||
    d.includes("quota") ||
    d.includes("budget")
  ) {
    return mapVoucherError(code, detail);
  }
  if (code === "RATE_LIMITED" || code === "RATE_LIMIT_EXCEEDED" || code === "RESOURCE_EXHAUSTED") {
    return {
      code,
      status: 429,
      message: "Bạn thao tác quá nhanh, vui lòng thử lại sau ít phút.",
    };
  }
  if (d.includes("coin")) {
    return {
      code: "INSUFFICIENT_COINS",
      status: 409,
      message: "Số dư Xu không đủ để áp dụng cho đơn hàng này.",
    };
  }
  if (d.includes("concurrent checkout")) {
    return {
      code: "CHECKOUT_IN_PROGRESS",
      status: 409,
      message:
        "Đơn hàng của bạn đang được xử lý. Vui lòng đợi vài giây rồi kiểm tra danh sách đơn hàng.",
    };
  }
  if (d.includes("buyer account is not active")) {
    return {
      code: "ACCOUNT_INACTIVE",
      status: 403,
      message: "Tài khoản chưa sẵn sàng đặt hàng. Vui lòng xác thực tài khoản hoặc liên hệ hỗ trợ.",
    };
  }
  if (d.includes("storefront_")) {
    return {
      code: "INVALID_SALES_CHANNEL",
      status: 400,
      message: "Ưu đãi hoặc sản phẩm chưa hợp lệ cho kênh đặt hàng hiện tại.",
    };
  }
  return {
    code: code || "CHECKOUT_FAILED",
    message: "Không thể hoàn tất đặt hàng lúc này. Vui lòng kiểm tra lại giỏ hàng và thử lại.",
  };
}

export type CheckoutRouteErrorDecision =
  | { action: "rethrow" }
  | {
      action: "respond";
      status: number;
      code: string;
      message: string;
      retryAfter?: string;
    };

/**
 * Pure decision helper for POST /api/checkout BFF error handling:
 * - Preserves HTTP 429 (and Retry-After via apiRoute) for rate-limit responses instead of
 *   misclassifying them as 409 VOUCHER_EXHAUSTED.
 * - Keeps 429 with flash-specific Vietnamese copy when PromotionService Lua returns FLASH_SOLD_OUT.
 * - Preserves specific domain errors mapped by `error-map.ts` (e.g. `VOUCHER_NEW_USER_ONLY`, `INVALID_PRICE`)
 *   before falling back to `mapCheckoutError`.
 */
export function resolveCheckoutRouteError(err: {
  kind: string;
  status: number;
  code: string;
  detail: string;
  retryAfter?: string;
  safeMessage?: string;
  safeMessageSpecific?: boolean;
}): CheckoutRouteErrorDecision {
  if (err.kind === "rate_limited") {
    if (/flash/i.test(err.detail)) {
      return {
        action: "respond",
        status: 429,
        code: "RESOURCE_EXHAUSTED",
        message:
          "Suất ưu đãi Flash Sale đã hết lượt. Vui lòng bỏ suất Flash Sale hoặc chọn sản phẩm khác.",
        retryAfter: err.retryAfter,
      };
    }
    const normCode = (err.code ?? "").trim().toUpperCase();
    if (
      normCode !== "RATE_LIMITED" &&
      normCode !== "RATE_LIMIT_EXCEEDED" &&
      /voucher|quota|budget/i.test(err.detail)
    ) {
      const mapped = mapVoucherError(err.code, err.detail);
      return {
        action: "respond",
        status: mapped.status ?? 409,
        code: mapped.code,
        message: mapped.message,
      };
    }
    return { action: "rethrow" };
  }
  if (err.kind === "conflict" || err.kind === "invalid" || err.kind === "not_found") {
    if (hasSpecificGatewayMessage(err)) {
      return {
        action: "respond",
        status: err.status,
        code: err.code.trim().toUpperCase(),
        message: err.safeMessage,
      };
    }
    const mapped = mapCheckoutError(err.code, err.detail);
    return {
      action: "respond",
      status: mapped.status ?? err.status,
      code: mapped.code,
      message: mapped.message,
    };
  }
  return { action: "rethrow" };
}

/**
 * Pure decision helper for POST /api/cart/items and PATCH/PUT /api/cart/items/[skuId]:
 * - Preserves specific domain errors mapped by `error-map.ts` (e.g. `CART_LIMIT_EXCEEDED`, `INVALID_PRICE`)
 *   with their original HTTP status and code.
 * - Falls back to `mapCartError` for generic conflict/not_found responses.
 */
export function resolveCartRouteError(err: {
  kind: string;
  status: number;
  code: string;
  detail: string;
  safeMessage?: string;
  safeMessageSpecific?: boolean;
}): CheckoutRouteErrorDecision {
  if (err.kind === "conflict" || err.kind === "not_found") {
    if (hasSpecificGatewayMessage(err)) {
      return {
        action: "respond",
        status: err.status,
        code: err.code.trim().toUpperCase(),
        message: err.safeMessage,
      };
    }
    const mapped = mapCartError(err.code, err.detail);
    return {
      action: "respond",
      status: mapped.status ?? err.status,
      code: mapped.code,
      message: mapped.message,
    };
  }
  return { action: "rethrow" };
}

/**
 * Pure decision helper for POST/GET /api/checkout/flash-sales/[id]/queue:
 * - Maps `FLASH_SALE_NOT_ACTIVE` to 409 with queue-specific copy.
 * - Preserves specific 429 domain errors mapped by `error-map.ts` (e.g. `FLASH_SALE_QUEUE_FULL`)
 *   with their original HTTP status, code, Vietnamese copy, and `Retry-After`.
 * - Formats generic 429 rate-limit errors with `Retry-After` countdown copy.
 */
export function resolveFlashSaleQueueRouteError(err: {
  kind: string;
  status: number;
  code: string;
  detail: string;
  retryAfter?: string;
  safeMessage?: string;
  safeMessageSpecific?: boolean;
}): CheckoutRouteErrorDecision {
  const code = (err.code ?? "").trim().toUpperCase();
  const detailUpper = (err.detail ?? "").toUpperCase();

  if (code === "FLASH_SALE_NOT_ACTIVE" || detailUpper.includes("FLASH_SALE_NOT_ACTIVE")) {
    return {
      action: "respond",
      status: 409,
      code: "FLASH_SALE_NOT_ACTIVE",
      message: FLASH_SALE_NOT_ACTIVE_MESSAGE,
    };
  }

  if (err.kind === "rate_limited" || err.status === 429 || code === "RATE_LIMITED") {
    if (hasSpecificGatewayMessage(err) && !RATE_LIMIT_ERROR_CODES.has(code)) {
      return {
        action: "respond",
        status: err.status || 429,
        code,
        message: err.safeMessage,
        retryAfter: err.retryAfter,
      };
    }
    if (code === "FLASH_SALE_QUEUE_FULL" || detailUpper.includes("FLASH_SALE_QUEUE_FULL")) {
      return {
        action: "respond",
        status: 429,
        code: "FLASH_SALE_QUEUE_FULL",
        message:
          err.safeMessageSpecific && err.safeMessage
            ? err.safeMessage
            : FLASH_SALE_QUEUE_FULL_MESSAGE,
        retryAfter: err.retryAfter,
      };
    }
    const retrySeconds = parseRetryAfterSeconds(err.retryAfter);
    return {
      action: "respond",
      status: 429,
      code: "RATE_LIMITED",
      message: formatQueueRateLimitMessage(retrySeconds),
      retryAfter: err.retryAfter,
    };
  }

  return { action: "rethrow" };
}
