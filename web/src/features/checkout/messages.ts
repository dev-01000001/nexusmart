import { ApiError, getErrorMessage } from "../../lib/api.ts";
import { formatVnd, formatVoucherBenefit } from "../../lib/format.ts";
import type { GatewayVoucher } from "@/lib/gateway-types";

export { formatVoucherBenefit };

export const DEFAULT_COD_MAX_VND = 5_000_000;
export const DEFAULT_COD_MAX_REJECTED = 3;

export const AMBIGUOUS_CHECKOUT_MESSAGE =
  "Đơn hàng có thể đã được ghi nhận. Vui lòng kiểm tra mục Đơn hàng của tôi trước khi đặt lại.";

export const CHECKOUT_FAILED_BUYER_MESSAGE =
  "Lần đặt hàng trước không thành công (các đơn cũ đã bị hủy). Hệ thống đã tạo phiên đặt mới để bạn thử đặt lại, hoặc bạn có thể kiểm tra mục Đơn hàng của tôi.";

export const SHOP_PICKUP_ADDRESS_REQUIRED_BUYER_MESSAGE =
  "Cửa hàng hiện chưa cấu hình đầy đủ địa chỉ lấy hàng nên chưa thể tạo đơn vận chuyển lúc này. Vui lòng liên hệ cửa hàng hoặc chọn sản phẩm khác.";

const AMBIGUOUS_CHECKOUT_ERROR_CODES = new Set<string>([
  "UNAVAILABLE",
  "DEADLINE_EXCEEDED",
  "ABORTED",
  "CANCELED",
  "CANCELLED",
  "INTERNAL_ERROR",
]);

/**
 * Forward-recovery rule for POST /checkout:
 * Gateway maps gRPC Unavailable -> 503 UNAVAILABLE, DeadlineExceeded -> 504 DEADLINE_EXCEEDED,
 * Aborted -> 409 ABORTED, Canceled -> 500 INTERNAL_ERROR (BFF -> 503 UNAVAILABLE) or 499 CANCELED.
 * Together with network/fetch rejections (non-HTTP errors), the order MAY already have been created
 * and will finish asynchronously. Callers must keep the same Idempotency-Key and guide users to /orders.
 */
export function isAmbiguousCheckoutSubmitError(err: unknown): boolean {
  if (!err || typeof err !== "object") return true;
  const e = err as { status?: unknown; code?: unknown };
  const hasNumericStatus = typeof e.status === "number" && Number.isFinite(e.status);
  const code = typeof e.code === "string" ? e.code.trim().toUpperCase() : "";

  if (!hasNumericStatus && !code) {
    // Raw fetch rejection (TypeError, AbortError, offline network failure)
    return true;
  }
  if (AMBIGUOUS_CHECKOUT_ERROR_CODES.has(code)) {
    return true;
  }
  if (hasNumericStatus) {
    const status = e.status as number;
    if (status <= 0 || status === 499 || status >= 500) {
      return true;
    }
  }
  return false;
}

export function formatVoucherCondition(voucher: GatewayVoucher): string {
  if (voucher.min_order_vnd > 0) {
    return `Đơn tối thiểu ${formatVnd(voucher.min_order_vnd)}`;
  }
  return "Áp dụng cho mọi đơn hàng";
}

/**
 * Translates backend promotion eligibility / warning strings into natural Vietnamese
 * without leaking raw English messages or internal identifiers.
 */
export function translateVoucherReason(rawReason?: string): string {
  const clean = (rawReason ?? "").trim();
  if (!clean) return "";

  const lower = clean.toLowerCase();

  if (lower.includes("shop_suspended") || lower.includes("is suspended")) {
    if (lower.includes("flash sale")) {
      return "Cửa hàng hiện đang tạm khóa nên ưu đãi Flash Sale không được áp dụng.";
    }
    if (lower.includes("shop discount") || lower.includes("discount program")) {
      return "Cửa hàng hiện đang tạm khóa nên chương trình giảm giá không được áp dụng.";
    }
    return "Cửa hàng hiện đang tạm khóa nên mã giảm giá của cửa hàng không thể áp dụng.";
  }

  if (lower.includes("not found")) {
    return "Mã giảm giá không tồn tại hoặc chưa được mở áp dụng.";
  }
  if (lower.includes("paused") || lower.includes("tạm dừng")) {
    return "Mã giảm giá hiện đang tạm dừng phát hành.";
  }
  if (lower.includes("deleted") || lower.includes("đã xóa")) {
    return "Mã giảm giá đã ngưng phát hành.";
  }
  if (lower.includes("inactive")) {
    return "Mã giảm giá hiện đang tạm ngưng.";
  }
  if (lower.includes("category") || lower.includes("categories") || lower.includes("danh mục")) {
    return "Mã giảm giá không áp dụng cho danh mục sản phẩm đang chọn.";
  }
  if (
    (lower.includes("shop discount") || lower.includes("discount program")) &&
    (lower.includes("per-user") || lower.includes("limit"))
  ) {
    return "Một sản phẩm đã vượt giới hạn lượt mua của chương trình giảm giá của cửa hàng và được tính theo giá thường.";
  }
  if (lower.includes("shop discount") || lower.includes("discount program")) {
    return "Chương trình giảm giá của cửa hàng không còn hiệu lực cho sản phẩm đang chọn.";
  }
  if (
    lower.includes("flash sale") &&
    (lower.includes("per-user") || lower.includes("limit") || lower.includes("exhausted"))
  ) {
    return "Sản phẩm đã vượt giới hạn suất Flash Sale cho mỗi tài khoản. Vui lòng giảm số lượng hoặc chọn Mua giá thường.";
  }
  if (lower.includes("not started")) {
    return "Mã giảm giá chưa đến thời gian bắt đầu.";
  }
  if (lower.includes("expired") || lower.includes("active time window")) {
    return "Mã giảm giá đã hết hạn sử dụng.";
  }
  if (lower.includes("out of quota") || lower.includes("quota")) {
    return "Mã giảm giá đã hết lượt sử dụng.";
  }
  if (lower.includes("budget exhausted") || lower.includes("budget")) {
    return "Ngân sách của mã giảm giá này đã được dùng hết.";
  }
  if (lower.includes("per-user") || lower.includes("limit reached")) {
    return "Bạn đã dùng hết số lượt cho phép của mã giảm giá này.";
  }
  if (lower.includes("minimum order") || lower.includes("shortfall")) {
    const minMatch = clean.match(/minimum order\s+(\d+)\s*VND/i);
    const shortMatch = clean.match(/shortfall\s+(\d+)\s*VND/i);
    const minVnd = minMatch ? Number.parseInt(minMatch[1], 10) : 0;
    const shortVnd = shortMatch ? Number.parseInt(shortMatch[1], 10) : 0;
    if (shortVnd > 0 && minVnd > 0) {
      return `Mua thêm ${formatVnd(shortVnd)} để đạt đơn tối thiểu ${formatVnd(minVnd)}.`;
    }
    if (minVnd > 0) {
      return `Chưa đạt giá trị đơn tối thiểu ${formatVnd(minVnd)}.`;
    }
    return "Đơn hàng chưa đạt giá trị tối thiểu để áp dụng mã giảm giá.";
  }
  if (lower.includes("does not belong to shop") || lower.includes("not present in items")) {
    return "Mã giảm giá không áp dụng cho cửa hàng đang chọn.";
  }
  if (lower.includes("scope")) {
    return "Loại mã giảm giá không khớp với mục đang chọn.";
  }
  if (lower.includes("coins exceeds") || lower.includes("insufficient coin")) {
    return "Số Xu áp dụng đã được điều chỉnh theo số dư khả dụng của bạn.";
  }
  if (lower.includes("flash sale")) {
    return "Ưu đãi Flash Sale không còn hiệu lực cho sản phẩm đã chọn.";
  }

  // Already Vietnamese text from backend or fallback
  if (/[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i.test(clean)) {
    return clean;
  }

  return "Mã giảm giá chưa đủ điều kiện áp dụng cho đơn hàng hiện tại.";
}

export type PromotionActionContext =
  "save_voucher" | "seller_voucher" | "seller_discount_program" | "seller_flash_sale";

const SHOP_SUSPENDED_PROMOTION_MESSAGES: Record<PromotionActionContext, string> = {
  save_voucher: "Cửa hàng hiện đang tạm khóa nên không thể lưu mã giảm giá này.",
  seller_voucher:
    "Cửa hàng hiện đang tạm khóa nên không thể tạo, chỉnh sửa hoặc thay đổi trạng thái mã giảm giá.",
  seller_discount_program:
    "Cửa hàng hiện đang tạm khóa nên không thể tạo hoặc cập nhật chương trình giảm giá.",
  seller_flash_sale: "Cửa hàng hiện đang tạm khóa nên không thể đăng ký suất Flash Sale.",
};

export function isShopSuspendedError(err: unknown): boolean {
  if (!(err instanceof ApiError)) return false;
  return (
    err.code === "SHOP_SUSPENDED" ||
    /\bSHOP_SUSPENDED\b/i.test(err.message) ||
    /shop\s+is\s+(?:currently\s+)?suspended/i.test(err.message)
  );
}

/**
 * Translates promotion-related API errors (buyer save-voucher & seller voucher / discount / flash sale)
 * with explicit Vietnamese copy when the shop is suspended (F12), never exposing raw error codes.
 */
export function formatPromotionErrorMessage(
  err: unknown,
  action: PromotionActionContext,
  fallback: string
): string {
  if (isShopSuspendedError(err)) {
    return SHOP_SUSPENDED_PROMOTION_MESSAGES[action];
  }
  return getErrorMessage(err, fallback);
}

export interface CheckoutErrorContext {
  paymentMethod?: "COD" | "VIETQR" | "ZALOPAY";
  totalPayableVnd?: number;
  codRejectedCount?: number;
  codMaxVnd?: number;
  hasVouchers?: boolean;
  isFlashSale?: boolean;
}

export function translateCheckoutError(err: unknown, ctx?: CheckoutErrorContext): string {
  if (err instanceof ApiError && (err.status === 401 || err.code === "UNAUTHENTICATED")) {
    return "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại để tiếp tục đặt hàng.";
  }

  if (err instanceof ApiError && err.code === "PROVIDER_CIRCUIT_OPEN") {
    return err.message || "Cổng thanh toán đang tạm gián đoạn. Vui lòng thử lại sau ít phút.";
  }

  if (isAmbiguousCheckoutSubmitError(err)) {
    return AMBIGUOUS_CHECKOUT_MESSAGE;
  }

  if (!(err instanceof ApiError)) {
    return AMBIGUOUS_CHECKOUT_MESSAGE;
  }

  if (err.code === "INSUFFICIENT_STOCK") {
    return "Một hoặc nhiều sản phẩm trong đơn vừa hết hàng hoặc không đủ số lượng tồn kho. Vui lòng kiểm tra lại giỏ hàng.";
  }

  if (err.code === "SKU_INACTIVE" || err.code === "SKU_NOT_ACTIVE") {
    return "Có sản phẩm trong giỏ hàng vừa ngừng bán. Giỏ hàng đã được cập nhật, vui lòng xóa sản phẩm đó khỏi giỏ trước khi đặt lại.";
  }

  if (err.code === "STOCK_VERSION_CONFLICT") {
    return "Tồn kho sản phẩm vừa thay đổi. Vui lòng thử đặt lại.";
  }

  if (err.code === "CHECKOUT_FAILED") {
    return CHECKOUT_FAILED_BUYER_MESSAGE;
  }

  if (err.code === "SHOP_PICKUP_ADDRESS_REQUIRED") {
    return SHOP_PICKUP_ADDRESS_REQUIRED_BUYER_MESSAGE;
  }

  if (err.code === "IDEMPOTENCY_KEY_CONFLICT") {
    return "Lần đặt hàng trước có thể đã tạo đơn hàng. Vui lòng kiểm tra mục Đơn hàng của tôi trước khi đặt lại.";
  }

  if (err.code === "COD_PHONE_NOT_VERIFIED") {
    return "Vui lòng xác minh số điện thoại trong mục Tài khoản trước khi đặt hàng thanh toán khi nhận hàng (COD).";
  }

  if (err.code === "COD_AREA_NOT_SUPPORTED") {
    return "Khu vực giao hàng hiện chưa hỗ trợ thanh toán khi nhận hàng (COD). Vui lòng đổi địa chỉ hoặc chọn phương thức thanh toán trực tuyến.";
  }

  if (err.code === "SHOP_SUSPENDED") {
    return "Cửa hàng hiện đang tạm khóa nên không thể đặt hàng từ cửa hàng này.";
  }

  if (err.code === "SHOP_ON_VACATION") {
    return "Cửa hàng đang tạm nghỉ, hiện chưa nhận đơn hàng mới.";
  }

  if (err.code === "PAYMENT_METHOD_DISABLED") {
    return "Phương thức thanh toán bạn chọn hiện đang tạm tắt. Vui lòng chọn phương thức khác.";
  }

  if (err.code === "ORDER_AMOUNT_OUT_OF_RANGE") {
    return "Giá trị đơn hàng nằm ngoài hạn mức cho phép của phương thức thanh toán đã chọn.";
  }

  if (err.code === "CART_NO_AVAILABLE_ITEMS") {
    return "Không còn sản phẩm khả dụng trong giỏ hàng để đặt hàng.";
  }

  if (err.code === "NO_SELECTED_ITEMS") {
    return "Vui lòng chọn ít nhất một sản phẩm trong giỏ hàng để đặt hàng.";
  }

  if (err.code === "COD_REJECTED_LIMIT_EXCEEDED") {
    return "Tài khoản tạm không áp dụng thanh toán khi nhận hàng (COD) do vượt giới hạn từ chối nhận hàng. Vui lòng chọn thanh toán trực tuyến.";
  }

  if (err.code === "COD_LIMIT_EXCEEDED") {
    const limitVnd = typeof ctx?.codMaxVnd === "number" && ctx.codMaxVnd > 0 ? ctx.codMaxVnd : 0;
    return limitVnd > 0
      ? `Đơn hàng vượt quá hạn mức thanh toán khi nhận hàng (tối đa ${formatVnd(limitVnd)}). Vui lòng chọn thanh toán trực tuyến.`
      : "Đơn hàng vượt quá hạn mức thanh toán khi nhận hàng (COD). Vui lòng chọn thanh toán trực tuyến.";
  }

  if (err.code === "FLASH_SALE_COD_NOT_ALLOWED") {
    return "Đơn hàng có sản phẩm Flash Sale không hỗ trợ COD. Vui lòng chọn thanh toán trực tuyến (VietQR hoặc ZaloPay).";
  }

  if (err.code === "CHECKOUT_QUEUE_FULL") {
    return "Sản phẩm đang có quá nhiều người chờ đặt. Vui lòng thử lại sau ít phút.";
  }

  if (err.code === "FLASH_SALE_ADMISSION_REQUIRED") {
    return "Chương trình Flash Sale đang có lượng truy cập lớn. Vui lòng xếp hàng chờ lượt mua.";
  }

  if (err.code === "FLASH_SALE_ADMISSION_INVALID") {
    return "Lượt mua Flash Sale đã hết hạn hoặc không hợp lệ. Vui lòng xếp hàng lại.";
  }

  if (
    err.code === "FLASH_SALE_NOT_ACTIVE" ||
    err.code === "FLASH_SALE_EXHAUSTED" ||
    err.code === "FLASH_UNAVAILABLE_ON_COMMIT" ||
    err.code === "FLASH_SALE_PRICE_CHANGED" ||
    err.code === "FLASH_SALE_SKU_MISMATCH" ||
    err.code === "FLASH_SALE_SHOP_MISMATCH" ||
    err.code === "FLASH_SALE_INVALID_PRICE"
  ) {
    return "Suất Flash Sale đã kết thúc, hết lượt hoặc bạn đã đạt giới hạn mua cho sản phẩm này.";
  }

  if (err.code === "VOUCHER_UNAVAILABLE_ON_COMMIT") {
    return "Mã giảm giá bạn chọn vừa hết lượt hoặc không còn hiệu lực. Vui lòng bỏ chọn mã hoặc chọn mã khác.";
  }

  if (
    err.code === "SHOP_PROGRAM_UNAVAILABLE_ON_COMMIT" ||
    err.code === "SHOP_PROGRAM_PRICE_CHANGED" ||
    err.code === "SHOP_PROGRAM_ITEM_UNKNOWN"
  ) {
    return "Chương trình giảm giá của cửa hàng vừa thay đổi hoặc hết lượt. Vui lòng kiểm tra lại tổng tiền và thử đặt lại.";
  }

  if (err.code === "INSUFFICIENT_COINS") {
    return "Số dư Xu hiện không đủ để áp dụng cho đơn hàng này. Vui lòng kiểm tra lại mức dùng Xu.";
  }

  if (err.code === "PROMOTION_BREAKDOWN_MISSING" || err.code === "RESERVATION_ALREADY_RELEASED") {
    return "Hệ thống khuyến mãi vừa cập nhật lại giá đơn hàng. Vui lòng kiểm tra lại và thử đặt lại.";
  }

  if (
    err.code === "RATE_LIMITED" ||
    err.code === "RATE_LIMIT_EXCEEDED" ||
    (err.status === 429 && err.code !== "RESOURCE_EXHAUSTED")
  ) {
    return err.message || "Bạn thao tác quá nhanh, vui lòng thử lại sau ít phút.";
  }

  if (err.code === "RESOURCE_EXHAUSTED") {
    if (/flash|suất|giới hạn/i.test(err.message)) {
      return "Suất ưu đãi Flash Sale đã hết lượt. Vui lòng bỏ suất Flash Sale hoặc chọn sản phẩm khác.";
    }
    if (ctx?.hasVouchers && /voucher|mã ưu đãi|mã giảm giá/i.test(err.message)) {
      return "Mã giảm giá bạn chọn vừa hết lượt sử dụng. Vui lòng bỏ chọn mã hoặc chọn mã khác.";
    }
    return err.message || "Bạn thao tác quá nhanh, vui lòng thử lại sau ít phút.";
  }

  if (err.code === "FAILED_PRECONDITION") {
    const isGeneric =
      !err.message || err.message === "Không thể thực hiện thao tác ở trạng thái hiện tại.";
    if (!isGeneric) {
      return err.message;
    }
    if (ctx?.paymentMethod === "COD") {
      if ((ctx.codRejectedCount ?? 0) >= DEFAULT_COD_MAX_REJECTED) {
        return "Tài khoản tạm không áp dụng thanh toán khi nhận hàng (COD). Vui lòng chọn chuyển khoản VietQR.";
      }
      if (
        typeof ctx.codMaxVnd === "number" &&
        ctx.codMaxVnd > 0 &&
        (ctx.totalPayableVnd ?? 0) > ctx.codMaxVnd
      ) {
        return `Đơn hàng vượt quá hạn mức thanh toán khi nhận hàng (tối đa ${formatVnd(ctx.codMaxVnd)}). Vui lòng chọn thanh toán trực tuyến.`;
      }
      return "Không thể đặt hàng COD lúc này (có thể do vượt hạn mức COD, tồn kho thay đổi hoặc ưu đãi không còn hiệu lực). Bạn có thể thử chọn phương thức thanh toán trực tuyến hoặc kiểm tra lại ưu đãi.";
    }
    if (ctx?.hasVouchers) {
      return "Mã giảm giá hoặc số lượng sản phẩm không còn đủ điều kiện đặt hàng. Vui lòng kiểm tra lại.";
    }
    return "Không thể tạo đơn hàng ở trạng thái hiện tại. Vui lòng kiểm tra lại địa chỉ, tồn kho và ưu đãi.";
  }

  if (err.code === "NOT_FOUND") {
    return "Địa chỉ giao hàng hoặc sản phẩm không còn tồn tại. Vui lòng tải lại trang và chọn lại.";
  }

  return err.message || "Không thể đặt hàng lúc này. Vui lòng kiểm tra lại thông tin.";
}

export interface PaymentStatusView {
  label: string;
  tone: "pos" | "warn" | "neg" | "neutral";
  description: string;
}

export function getPaymentStatusView(
  rawStatus: string,
  method?: string,
  directToShop = false
): PaymentStatusView {
  const isZaloPay = (method ?? "").trim().toUpperCase() === "ZALOPAY";
  switch (rawStatus.toUpperCase()) {
    case "SUCCEEDED":
      return {
        label: "Đã thanh toán",
        tone: "pos",
        description: "Đã xác nhận thanh toán. Đơn hàng đang được chuyển tới cửa hàng để chuẩn bị.",
      };
    case "PENDING":
      return {
        label: "Chờ thanh toán",
        tone: "warn",
        description: isZaloPay
          ? "Chọn Thanh toán qua ZaloPay bên dưới để mở cổng thanh toán. Hệ thống sẽ tự động xác nhận ngay khi nhận được kết quả."
          : directToShop
            ? "Mở ứng dụng ngân hàng để quét mã VietQR bên dưới. Tiền chuyển thẳng vào tài khoản của cửa hàng. Vui lòng giữ nguyên nội dung chuyển khoản để cửa hàng đối chiếu và xác nhận."
            : "Mở ứng dụng ngân hàng để quét mã VietQR bên dưới. Hệ thống sẽ tự động xác nhận ngay khi nhận được chuyển khoản.",
      };
    case "EXPIRED":
      return {
        label: "Hết hạn thanh toán",
        tone: "neg",
        description: directToShop
          ? "Đơn hàng đã tự động hủy vì cửa hàng chưa xác nhận nhận tiền trong thời hạn. Nếu bạn đã chuyển khoản, vui lòng nhắn tin cho cửa hàng để được hoàn tiền."
          : "Giao dịch thanh toán đã quá thời hạn giữ đơn và đơn hàng đã tự động hủy. Vui lòng đặt đơn hàng mới từ giỏ hàng hoặc trang sản phẩm.",
      };
    case "FAILED":
      return {
        label: "Thanh toán thất bại",
        tone: "neg",
        description:
          "Giao dịch trước đó chưa hoàn tất. Bạn có thể thử thanh toán lại hoặc đổi phương thức thanh toán mà không cần đặt lại giỏ hàng.",
      };
    case "CANCELLED":
      return {
        label: "Đã hủy thanh toán",
        tone: "neutral",
        description: "Giao dịch thanh toán này đã được hủy hoặc thay thế bằng giao dịch mới.",
      };
    case "REFUNDED":
      return {
        label: "Đã hoàn tiền",
        tone: "neutral",
        description: "Khoản thanh toán của giao dịch này đã được hoàn lại.",
      };
    default:
      return {
        label: "Đang xử lý",
        tone: "neutral",
        description: "Hệ thống đang cập nhật trạng thái thanh toán của đơn hàng.",
      };
  }
}

export function formatServiceDisplay(serviceName: string, serviceCode: string): string {
  const raw = (serviceName || serviceCode || "").trim();
  const lower = raw.toLowerCase();
  const code = serviceCode.trim().toUpperCase();
  if (!raw || lower.includes("mock")) {
    if (
      code === "STANDARD" ||
      lower.includes("tiêu chuẩn") ||
      lower.includes("tieu chuan") ||
      lower.includes("standard")
    ) {
      return "Giao tiêu chuẩn";
    }
    if (code === "EXPRESS" || lower.includes("nhanh") || lower.includes("fast")) {
      return "Giao nhanh";
    }
    return "Giao tiêu chuẩn";
  }
  return raw;
}

export function formatCountdown(remainingSeconds: number): string {
  const clamped = Math.max(0, Math.floor(remainingSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  const mm = mins < 10 ? `0${mins}` : String(mins);
  const ss = secs < 10 ? `0${secs}` : String(secs);
  return `${mm}:${ss}`;
}
