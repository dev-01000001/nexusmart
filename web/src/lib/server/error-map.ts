import type { GatewayErrorEnvelope } from "@/lib/gateway-types";

export const UNAVAILABLE_MESSAGE = "Hệ thống đang tạm bận. Vui lòng thử lại sau ít phút.";
export const PROVIDER_CIRCUIT_OPEN_MESSAGE =
  "Cổng thanh toán đang tạm gián đoạn. Vui lòng thử lại sau ít phút.";
export const PAYOUT_BLOCKED_BY_FEE_DEBT_MESSAGE =
  "Không thể duyệt chi trả do cửa hàng còn công nợ phí trả hàng lớn hơn số dư khả dụng. Vui lòng từ chối yêu cầu rút tiền này để người bán gửi lại yêu cầu sau khi trừ công nợ.";
const CODE_PATTERN = /^[A-Z0-9_]{2,64}$/;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/g;

/**
 * Real domain error prefixes emitted by services/order, services/promotion, services/product,
 * services/payment, services/cart, and services/gateway inside gRPC/HTTP status messages
 * (gateway maps gRPC FailedPrecondition -> HTTP 409 FAILED_PRECONDITION).
 */
const KNOWN_PREFIXED_ERROR_CODES = new Set<string>([
  "IDEMPOTENCY_KEY_CONFLICT",
  "MISSING_IDEMPOTENCY_KEY",
  "CHECKOUT_FAILED",
  "SHOP_PICKUP_ADDRESS_REQUIRED",
  "OWNER_NAME_CHANGED",
  "INSUFFICIENT_STOCK",
  "SKU_INACTIVE",
  "SKU_NOT_ACTIVE",
  "STOCK_VERSION_CONFLICT",
  "COD_LIMIT_EXCEEDED",
  "COD_REJECTED_LIMIT_EXCEEDED",
  "COD_PHONE_NOT_VERIFIED",
  "COD_AREA_NOT_SUPPORTED",
  "ADDRESS_WARD_REQUIRED",
  "ADDRESS_FEE_CHANGED",
  "ADDRESS_FEE_CONFIRMATION_REQUIRED",
  "ADDRESS_FEE_INCREASE_PREPAID",
  "ADDRESS_UPDATE_CARRIER_PICKED_UP",
  "ADDRESS_UPDATE_NOT_ALLOWED",
  "ADDRESS_UPDATE_SHIPMENT_IN_PROGRESS",
  "ORDER_LOOKUP_NOT_FOUND",
  "SHIPPING_QUOTE_UNAVAILABLE",
  "SHOP_NOT_ACTIVE",
  "PAYMENT_METHOD_NOT_CONFIGURED",
  "PAYMENT_METHOD_CONFIG_INVALID",
  "INVALID_SALES_CHANNEL",
  "INVALID_SITE_CONFIG",
  "STOREFRONT_COINS_NOT_ALLOWED",
  "STOREFRONT_PLATFORM_VOUCHER_NOT_ALLOWED",
  "STOREFRONT_FREESHIP_VOUCHER_NOT_ALLOWED",
  "STOREFRONT_SHOP_MISMATCH",
  "STOREFRONT_SHOP_REQUIRED",
  "STOREFRONT_VOUCHER_SHOP_MISMATCH",
  "STOREFRONT_VOUCHER_NOT_ALLOWED",
  "STOREFRONT_FLASH_SALE_SHOP_MISMATCH",
  "STOREFRONT_SHOP_PROGRAM_MISMATCH",
  "CART_NO_AVAILABLE_ITEMS",
  "CART_LIMIT_EXCEEDED",
  "NO_SELECTED_ITEMS",
  "INVALID_PRICE",
  "BANNED_CONTENT",
  "PROHIBITED_CATEGORY",
  "FLASH_SALE_COD_NOT_ALLOWED",
  "FLASH_SALE_QUEUE_FULL",
  "CHECKOUT_QUEUE_WAITING",
  "CHECKOUT_QUEUE_FULL",
  "FLASH_SALE_NOT_ACTIVE",
  "FLASH_SALE_ENDED",
  "FLASH_SOLD_OUT",
  "FLASH_SALE_SKU_MISMATCH",
  "FLASH_SALE_SHOP_MISMATCH",
  "FLASH_SALE_INVALID_PRICE",
  "FLASH_SALE_PRICE_CHANGED",
  "FLASH_UNAVAILABLE_ON_COMMIT",
  "FLASH_USER_LIMIT_EXCEEDED",
  "VOUCHER_NEW_USER_ONLY",
  "VOUCHER_UNAVAILABLE_ON_COMMIT",
  "VOUCHER_USER_LIMIT_EXCEEDED",
  "SHOP_PROGRAM_UNAVAILABLE_ON_COMMIT",
  "SHOP_PROG_USER_LIMIT_EXCEEDED",
  "SHOP_PROGRAM_PRICE_CHANGED",
  "SHOP_PROGRAM_ITEM_UNKNOWN",
  "INSUFFICIENT_COINS",
  "PROMOTION_BREAKDOWN_MISSING",
  "RESERVATION_ALREADY_RELEASED",
  "INVALID_COMMISSION_RATE",
  "FLASH_SALE_LOOKUP_FAILED",
  "SHOP_DISCOUNT_LOOKUP_FAILED",
  "PAYMENT_FEE_CONFIG_UNAVAILABLE",
  "PAYMENT_FEE_CONFIG_FAILED",
  "PAYMENT_FEE_CONFIG_INVALID",
  "PAYMENT_FEE_CONFIG_NOT_FOUND",
  "PAYMENT_NOT_INITIALIZED",
  "SHOP_SUSPENDED",
  "PAYMENT_METHOD_DISABLED",
  "DIRECT_PAYMENT_CLOSED",
  "NOT_DIRECT_PAYMENT",
  "ORDER_AMOUNT_OUT_OF_RANGE",
  "VERSION_CONFLICT",
  "MAKER_CHECKER_CONFLICT",
  "REINDEX_ALREADY_RUNNING",
  "INSUFFICIENT_BALANCE",
  "PAYOUT_PENDING_EXISTS",
  "PAYOUT_BLOCKED_BY_FEE_DEBT",
  "BANK_ACCOUNT_NOT_READY",
  "REFUND_EXCEEDS_PAID",
  "ZALOPAY_REFUND_AUTO_MANAGED",
  "COD_ALREADY_COLLECTED",
  "PROVIDER_UNSUPPORTED",
  "PROVIDER_CIRCUIT_OPEN",
  "IMPORT_JOB_NOT_READY",
  "IMPORT_JOB_IN_PROGRESS",
  "IMPORT_INVALID_HEADER",
  "IMPORT_TOO_MANY_ROWS",
  "IMPORT_FILE_TOO_LARGE",
  "IMPORT_INVALID_UTF8",
  "IMPORT_EMPTY_FILE",
  "RATE_LIMIT_EXCEEDED",
  "EXPORT_TOO_LARGE",
  "SITE_PAGE_RESERVED_SLUG",
  "COLLECTION_SLUG_TAKEN",
  "SITE_PAGE_SLUG_TAKEN",
  "COLLECTION_LIMIT_EXCEEDED",
  "SITE_PAGE_LIMIT_EXCEEDED",
  "SITE_PAGE_SYSTEM_PROTECTED",
  "SITE_SUSPENDED",
  "INVALID_CURRENT_PASSWORD",
  "BUYER_BLOCKED_BY_SHOP",
  "EXCHANGE_PRICE_HIGHER",
  "GUARDRAIL_BLOCKED",
  "SHOP_BUDGET_EXCEEDED",
  "INVOICE_NOT_AVAILABLE",
  "GIFT_CHANGED",
  "INVALID_GIFT_PROGRAM",
  "GIFT_PROGRAM_OVERLAP",
  "GIFT_PROGRAM_ENDED",
  "SHIPMENT_RETURN_NOT_ALLOWED",
]);

const PRODUCT_IMPORT_CODES = new Set<string>([
  "IMPORT_JOB_NOT_READY",
  "IMPORT_JOB_IN_PROGRESS",
  "IMPORT_INVALID_HEADER",
  "IMPORT_TOO_MANY_ROWS",
  "IMPORT_FILE_TOO_LARGE",
  "IMPORT_INVALID_UTF8",
  "IMPORT_EMPTY_FILE",
]);

function normalizeDomainErrorCode(rawCode: string, rawMessage: string): string {
  const prefixMatch = /^([A-Z][A-Z0-9_]+)(?:\s*\([^)]*\))?:/.exec(rawMessage.trim());
  if (prefixMatch) {
    if (prefixMatch[1] === "OUT_OF_STOCK") {
      return "INSUFFICIENT_STOCK";
    }
    if (KNOWN_PREFIXED_ERROR_CODES.has(prefixMatch[1])) {
      return prefixMatch[1];
    }
  }
  const lower = rawMessage.toLowerCase();
  if (
    lower.includes("not enough available stock") ||
    lower.includes("insufficient stock") ||
    lower.includes("out of stock") ||
    lower.includes("out_of_stock")
  ) {
    return "INSUFFICIENT_STOCK";
  }
  if (lower.includes("refund exceeds paid") || lower.includes("refund_exceeds_paid")) {
    return "REFUND_EXCEEDS_PAID";
  }
  return rawCode;
}

function defaultCodeForStatus(status: number): string {
  switch (status) {
    case 400:
      return "INVALID_ARGUMENT";
    case 401:
      return "UNAUTHENTICATED";
    case 403:
      return "PERMISSION_DENIED";
    case 404:
      return "NOT_FOUND";
    case 409:
      return "CONFLICT";
    case 412:
      return "FAILED_PRECONDITION";
    case 413:
      return "PAYLOAD_TOO_LARGE";
    case 415:
      return "UNSUPPORTED_MEDIA_TYPE";
    case 429:
      return "RESOURCE_EXHAUSTED";
    case 499:
      return "CANCELED";
    case 504:
      return "DEADLINE_EXCEEDED";
    default:
      return status >= 500 ? "UNAVAILABLE" : "BAD_REQUEST";
  }
}

function extractSafeLockReason(rawMessage: string): string {
  const cleaned = rawMessage.replace(CONTROL_CHAR_RE, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return "";

  // Match common lock-reason formats from services/user (English or Vietnamese).
  const reasonMatch =
    /(?:lý\s*do|reason)\s*[:\-]\s*(.+)$/i.exec(cleaned) ??
    /account\s+is\s+locked\s*[:\-]\s*(.+)$/i.exec(cleaned) ??
    /tài\s*khoản\s+(?:đang\s+|đã\s+)?bị\s+khóa\s*[:.\-]\s*(.+)$/i.exec(cleaned);

  if (!reasonMatch) return "";
  let reason = reasonMatch[1].trim();
  // Strip trailing parentheses or punctuation and ignore pure contact-support boilerplate.
  reason = reason
    .replace(/^[:.\-\s]+/, "")
    .replace(/\)+$/, "")
    .trim();
  if (
    !reason ||
    /^(?:vui\s*lòng\s+)?liên\s*hệ|^please\s+contact|^contact\s+support/i.test(reason)
  ) {
    return "";
  }
  if (reason.length > 260) {
    reason = `${reason.slice(0, 260).trim()}...`;
  }
  return reason;
}

function extractSafeBannedDetail(rawMessage: string): string {
  const cleaned = rawMessage.replace(CONTROL_CHAR_RE, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  const match =
    /banned\s+keywords?\s*[:\-]\s*(.+)$/i.exec(cleaned) ??
    /matched\s+banned\s+(?:keyword|term)s?\s*[:\-]\s*(.+)$/i.exec(cleaned) ??
    /^BANNED_CONTENT\s*[:\-]\s*matched\s*[:\-]?\s*(.+)$/i.exec(cleaned);
  if (!match) return "";
  const detail = match[1].trim();
  if (!detail || /^(?:review|product)\s+contains\b/i.test(detail)) return "";
  return detail.length > 140 ? `${detail.slice(0, 140).trim()}...` : detail;
}

function resolveSpecificVietnameseMessage(
  status: number,
  code: string,
  rawMessage: string,
  rawCodeLower = ""
): string | null {
  const lower = rawMessage.toLowerCase();

  switch (code) {
    // "Mua X tặng Y" programs (services/promotion/internal/service/gifts.go)
    case "GIFT_CHANGED":
      return "Quà tặng của đơn vừa thay đổi. Vui lòng xem lại quà rồi đặt hàng lại.";
    case "GIFT_PROGRAM_OVERLAP":
      return "Có sản phẩm đang thuộc một chương trình Mua X tặng Y khác trong cùng thời gian. Vui lòng bỏ sản phẩm đó hoặc đổi thời gian.";
    case "GIFT_PROGRAM_ENDED":
      return "Chương trình đã kết thúc nên không thể chỉnh sửa.";
    case "INVALID_GIFT_PROGRAM":
    case "SHIPMENT_RETURN_NOT_ALLOWED": // services/shipping/internal/service/ghn.go
      // The service writes this reason in Vietnamese for the seller; it holds no internal detail.
      return (
        rawMessage
          .replace(/^[A-Z_]+:/, "")
          .replace(CONTROL_CHAR_RE, " ")
          .trim()
          .slice(0, 200) || null
      );
  }

  // Seller AI assistant guardrail blocks (services/assistant/internal/service/seller.go)
  const isGuardrailCode = code === "GUARDRAIL_BLOCKED" || /^guardrail_blocked\b/.test(lower.trim());
  if (isGuardrailCode) {
    if (lower.includes("vượt ngoài phạm vi báo cáo")) {
      return "Câu hỏi nằm ngoài phạm vi báo cáo của cửa hàng. Vui lòng hỏi về doanh thu, đơn hàng hoặc sản phẩm của cửa hàng.";
    }
    if (lower.includes("chứa nội dung không hợp lệ")) {
      if (lower.includes("tên sản phẩm")) {
        return "Tên sản phẩm có nội dung không được phép. Vui lòng sửa tên rồi thử lại.";
      }
      if (lower.includes("danh mục")) {
        return "Danh mục có nội dung không được phép. Vui lòng chọn danh mục khác rồi thử lại.";
      }
      if (lower.includes("tên thuộc tính")) {
        return "Tên thuộc tính có nội dung không được phép. Vui lòng sửa lại rồi thử lại.";
      }
      if (lower.includes("giá trị thuộc tính")) {
        return "Giá trị thuộc tính có nội dung không được phép. Vui lòng sửa lại rồi thử lại.";
      }
    }
    return "Nội dung có từ ngữ không được phép. Vui lòng sửa lại rồi thử lại.";
  }

  // AI assistant per-shop daily cost limit (services/assistant/internal/service/assistant.go)
  if (code === "SHOP_BUDGET_EXCEEDED" || /^shop_budget_exceeded\b/.test(lower.trim())) {
    return "Trợ lý AI của cửa hàng đã đạt hạn mức chi phí trong ngày. Vui lòng thử lại vào ngày mai.";
  }

  // Auth, lock reason, password reset & OTP domain mappings (services/user)
  if (code === "INVALID_CURRENT_PASSWORD") {
    return "Mật khẩu hiện tại không đúng. Vui lòng kiểm tra lại.";
  }
  if (lower.includes("current password is incorrect")) {
    return "Mật khẩu hiện tại không đúng. Vui lòng kiểm tra lại.";
  }
  if (
    lower.includes("quá nhiều lần nhập sai mật khẩu hiện tại") ||
    lower.includes("too many failed password change")
  ) {
    return "Bạn đã nhập sai mật khẩu hiện tại quá nhiều lần. Vui lòng thử lại sau 15 phút.";
  }
  if (
    lower.includes("ảnh đại diện") ||
    lower.includes("avatar_url") ||
    lower.includes("avatar url")
  ) {
    if (lower.includes("khoảng trắng")) {
      return "Đường dẫn ảnh đại diện không được chứa khoảng trắng. Vui lòng kiểm tra lại.";
    }
    return "Ảnh đại diện không hợp lệ. Vui lòng tải ảnh từ thiết bị hoặc dùng liên kết ảnh hợp lệ.";
  }
  if (lower.includes("invalid email or password")) {
    return "Email hoặc mật khẩu không đúng. Vui lòng kiểm tra lại hoặc chọn Quên mật khẩu.";
  }
  if (lower.includes("too many failed login")) {
    return "Tài khoản tạm thời bị khóa do đăng nhập sai nhiều lần. Vui lòng thử lại sau ít phút.";
  }
  if (
    lower.includes("account is locked") ||
    lower.includes("tài khoản đang bị khóa") ||
    lower.includes("tài khoản đã bị khóa") ||
    lower.includes("tài khoản bị khóa")
  ) {
    const reason = extractSafeLockReason(rawMessage);
    if (reason) {
      if (/liên\s*hệ/i.test(reason)) {
        return `Tài khoản đang bị khóa. Lý do: ${reason}`;
      }
      return `Tài khoản đang bị khóa. Lý do: ${reason}. Vui lòng liên hệ bộ phận hỗ trợ NexusMart để được kiểm tra.`;
    }
    return "Tài khoản đang bị khóa. Vui lòng liên hệ bộ phận hỗ trợ NexusMart.";
  }
  if (lower.includes("account pending verification")) {
    return "Tài khoản chưa xác thực email. Vui lòng nhập mã OTP đã gửi đến email của bạn.";
  }
  if (lower.includes("account is not pending verification")) {
    return "Tài khoản này đã được xác thực trước đó. Vui lòng đăng nhập để tiếp tục.";
  }
  if (lower.includes("account is not active")) {
    return "Tài khoản hiện chưa hoạt động. Vui lòng liên hệ bộ phận hỗ trợ nếu cần kiểm tra.";
  }
  if (lower.includes("email is already registered")) {
    return "Địa chỉ email này đã được đăng ký. Vui lòng đăng nhập hoặc dùng email khác.";
  }
  if (lower.includes("phone is already registered") || lower.includes("phone is already in use")) {
    return "Số điện thoại này đã được sử dụng cho tài khoản khác. Vui lòng dùng số điện thoại khác.";
  }
  if (lower.includes("email or phone already registered")) {
    return "Email hoặc số điện thoại này đã được đăng ký. Vui lòng đăng nhập hoặc dùng thông tin khác.";
  }
  if (
    lower.includes("reset token") ||
    (lower.includes("reset") &&
      (lower.includes("expired") || lower.includes("invalid") || lower.includes("used")))
  ) {
    return "Liên kết đặt lại mật khẩu không hợp lệ, đã được sử dụng hoặc đã hết hạn. Vui lòng yêu cầu liên kết mới.";
  }
  if (lower.includes("no bank account pending otp")) {
    return "Yêu cầu xác thực OTP không còn hiệu lực hoặc đã hết hạn. Vui lòng nhập lại thông tin tài khoản ngân hàng để nhận mã mới.";
  }
  if (lower.includes("invalid or expired otp")) {
    return "Mã xác thực không đúng hoặc đã hết hạn. Vui lòng kiểm tra lại email hoặc yêu cầu gửi mã mới.";
  }
  if (lower.includes("otp not found") || lower.includes("otp expired")) {
    return "Mã xác thực đã hết hạn hoặc không tồn tại. Vui lòng yêu cầu gửi lại mã mới.";
  }
  if (lower.includes("too many invalid otp")) {
    return "Bạn đã nhập sai mã xác thực quá nhiều lần. Vui lòng yêu cầu gửi lại mã mới.";
  }
  if (lower.includes("invalid otp")) {
    return "Mã xác thực chưa chính xác. Vui lòng kiểm tra lại email.";
  }
  if (lower.includes("otp resend limit")) {
    return "Bạn đã yêu cầu gửi lại mã quá nhiều lần. Vui lòng thử lại sau ít phút.";
  }
  if (lower.includes("password must be at least") || lower.includes("weak password")) {
    return "Mật khẩu cần có ít nhất 8 ký tự. Vui lòng nhập mật khẩu dài hơn.";
  }
  if (lower.includes("valid email is required")) {
    return "Địa chỉ email chưa đúng định dạng. Vui lòng kiểm tra và nhập lại.";
  }
  if (lower.includes("full_name is required")) {
    return "Vui lòng nhập họ và tên đầy đủ.";
  }
  if (lower.includes("refresh token reuse")) {
    return "Phiên đăng nhập đã bị thu hồi để bảo vệ tài khoản. Vui lòng đăng nhập lại.";
  }
  if (lower.includes("refresh token expired") || lower.includes("invalid refresh token")) {
    return "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.";
  }

  // Shipping & Cancel shipment domain mappings
  if (lower.includes("does not match buyer's selected")) {
    return "Khách đã chọn đơn vị vận chuyển và gói dịch vụ khi đặt hàng nên không thể đổi. Vui lòng tạo vận đơn theo lựa chọn của khách.";
  }
  if (
    code === "ADDRESS_UPDATE_CARRIER_PICKED_UP" ||
    lower.includes("address_update_carrier_picked_up")
  ) {
    return "Đơn vị vận chuyển đã lấy hàng nên không thể thay đổi địa chỉ giao hàng. Vui lòng liên hệ cửa hàng nếu cần hỗ trợ.";
  }
  if (
    code === "ADDRESS_UPDATE_SHIPMENT_IN_PROGRESS" ||
    lower.includes("address_update_shipment_in_progress")
  ) {
    return "Đơn hàng đang xử lý thay đổi địa chỉ hoặc tạo vận đơn. Vui lòng chờ hoàn tất trước khi thay đổi lại.";
  }
  if (code === "ADDRESS_UPDATE_NOT_ALLOWED" || lower.includes("address_update_not_allowed")) {
    return "Đơn hàng ở trạng thái hiện tại không thể thay đổi địa chỉ giao hàng. Vui lòng tải lại trang để kiểm tra trạng thái mới nhất.";
  }
  if (code === "ADDRESS_FEE_INCREASE_PREPAID" || lower.includes("address_fee_increase_prepaid")) {
    return "Phí vận chuyển mới cao hơn đơn hàng đã thanh toán trước. Hệ thống chưa hỗ trợ thu thêm phụ phí, vui lòng giữ địa chỉ cũ hoặc hủy đơn hàng để đặt lại.";
  }
  if (code === "ADDRESS_FEE_CHANGED" || code === "ADDRESS_FEE_CONFIRMATION_REQUIRED") {
    return "Phí vận chuyển thay đổi theo địa chỉ mới. Vui lòng kiểm tra lại phí trước khi xác nhận.";
  }
  if (
    lower.includes("already picked") ||
    lower.includes("picked up") ||
    lower.includes("carrier has") ||
    lower.includes("đã lấy hàng") ||
    (lower.includes("cancel") && lower.includes("shipment") && status === 409)
  ) {
    return "Đơn vị vận chuyển đã lấy hàng nên không thể hủy đơn hàng. Vui lòng theo dõi vận đơn hoặc liên hệ cửa hàng nếu cần hỗ trợ.";
  }
  if (lower.includes("thất lạc hoặc hư hỏng")) {
    return "Kiện hàng bị thất lạc hoặc hư hỏng nên không thể giao lại. Vui lòng liên hệ cửa hàng.";
  }
  if (
    (lower.includes("redelivery") || lower.includes("giao lại")) &&
    (lower.includes("không hỗ trợ") ||
      lower.includes("unsupported") ||
      lower.includes("not supported"))
  ) {
    return "Đơn vị vận chuyển không hỗ trợ yêu cầu giao lại cho vận đơn này.";
  }
  if (
    lower.includes("đã có yêu cầu giao lại") ||
    ((lower.includes("redelivery") || lower.includes("giao lại")) && lower.includes("already"))
  ) {
    return "Bạn đã gửi yêu cầu giao lại cho lần giao thất bại hiện tại. Vui lòng chờ đơn vị vận chuyển xử lý.";
  }
  if (
    (lower.includes("redelivery") || lower.includes("giao lại")) &&
    (lower.includes("max") ||
      lower.includes("limit") ||
      lower.includes("tối đa") ||
      lower.includes("exceeded"))
  ) {
    return "Đơn hàng đã đạt số lần yêu cầu giao lại tối đa (3 lần). Vui lòng liên hệ cửa hàng hoặc đơn vị vận chuyển nếu cần hỗ trợ.";
  }
  if (lower.includes("không cho phép yêu cầu giao lại")) {
    return "Đơn vị vận chuyển chưa nhận yêu cầu giao lại cho vận đơn này. Có thể họ đang tự giao lại; vui lòng chờ hoặc nhắn cửa hàng.";
  }
  if (lower.includes("redelivery") || lower.includes("giao lại")) {
    return "Chỉ có thể yêu cầu giao lại khi vận đơn đang ở trạng thái giao thất bại.";
  }
  if (
    lower.includes("không thể tạo vận đơn hoàn trả") ||
    lower.includes("return shipment failed")
  ) {
    return "Không thể tạo vận đơn trả hàng. Vui lòng thử lại.";
  }
  if (
    lower.includes("không có đơn vị vận chuyển nào đang bật") ||
    lower.includes("no enabled carriers") ||
    (lower.includes("at least one") && lower.includes("carrier"))
  ) {
    return "Cửa hàng cần bật ít nhất một đơn vị vận chuyển.";
  }
  if (
    lower.includes("xác thực đơn vị vận chuyển thất bại") ||
    lower.includes("carrier auth failed") ||
    (lower.includes("carrier") && (lower.includes("token") || lower.includes("connection")))
  ) {
    return "Kiểm tra kết nối đơn vị vận chuyển thất bại hoặc mã kết nối chưa hợp lệ. Vui lòng kiểm tra lại thông tin kết nối.";
  }
  if (lower.includes("has no pickup address configured")) {
    return "Cửa hàng chưa thiết lập địa chỉ lấy hàng hợp lệ. Vui lòng cập nhật địa chỉ lấy hàng trong cài đặt cửa hàng.";
  }
  if (code === "SHIPPING_QUOTE_UNAVAILABLE" || lower.includes("shipping_quote_unavailable")) {
    return "Không thể tính phí vận chuyển cho địa chỉ này. Vui lòng thử lại sau.";
  }
  if (lower.includes("tạo vận đơn đã quá hạn")) {
    return "Lượt tạo vận đơn trước đã quá hạn. Vui lòng thử tạo lại vận đơn.";
  }
  if (lower.includes("vận đơn đang được tạo")) {
    return "Vận đơn đang được tạo. Vui lòng chờ trong giây lát.";
  }

  // Return request & AdminResolveReturn domain mappings
  if (lower.includes("return window") || (lower.includes("return") && lower.includes("7 day"))) {
    return "Đã quá thời hạn 7 ngày kể từ khi nhận hàng để gửi yêu cầu trả hàng/hoàn tiền. Nếu cần hỗ trợ thêm, vui lòng liên hệ cửa hàng.";
  }
  if (lower.includes("return request already exists") || lower.includes("already has a return")) {
    return "Đơn hàng này đã có yêu cầu trả hàng/hoàn tiền. Vui lòng theo dõi tiến độ trong chi tiết đơn hàng.";
  }
  if (lower.includes("vận đơn hoàn trả cũ vẫn đang hoạt động")) {
    return "Vận đơn trả hàng cũ vẫn đang hoạt động tại đơn vị vận chuyển nên không thể tạo vận đơn mới. Vui lòng chờ xử lý, chọn hoàn tiền hoặc từ chối.";
  }
  if (lower.includes("vận đơn hoàn trả cũ vẫn đang vận chuyển")) {
    return "Vận đơn trả hàng cũ vẫn đang vận chuyển nên không thể tạo vận đơn mới. Vui lòng chọn hoàn tiền hoặc từ chối.";
  }
  if (lower.includes("vận đơn hoàn trả cũ gặp sự cố")) {
    return "Vận đơn trả hàng cũ gặp sự cố mất hoặc hỏng tại đơn vị vận chuyển nên không thể tạo vận đơn mới. Vui lòng chọn hoàn tiền hoặc từ chối.";
  }
  if (lower.includes("vận đơn hoàn trả cũ đã quá hạn vận chuyển 14 ngày")) {
    return "Vận đơn trả hàng cũ đã quá hạn vận chuyển 14 ngày nên không thể tạo vận đơn mới. Vui lòng chọn hoàn tiền hoặc từ chối.";
  }
  if (
    lower.includes("goods already received") ||
    lower.includes("already received") ||
    lower.includes("hàng hoàn trả đã được giao") ||
    lower.includes("đã được giao về cửa hàng") ||
    lower.includes("hàng trả đã giao về cửa hàng")
  ) {
    return "Cửa hàng đã nhận hàng trả nên không thể gửi yêu cầu trả hàng lại.";
  }
  if (code === "EXCHANGE_PRICE_HIGHER" || lower.includes("exchange_price_higher")) {
    return "Phân loại bạn muốn đổi có giá cao hơn phân loại đã mua. Vui lòng chọn phân loại cùng giá hoặc gửi yêu cầu trả hàng/hoàn tiền.";
  }
  if (lower.includes("evidence") && (lower.includes("url") || lower.includes("5"))) {
    return "Tối đa 5 liên kết bằng chứng hợp lệ (mỗi liên kết tối đa 500 ký tự). Vui lòng kiểm tra lại trước khi gửi.";
  }

  // Phone OTP rate-limit / cooldown (services/user phone_otp.go)
  if (
    (status === 429 || code === "RESOURCE_EXHAUSTED") &&
    lower.includes("phone") &&
    lower.includes("otp")
  ) {
    const secMatch = /please\s+wait\s+(\d+)\s+seconds?/i.exec(rawMessage);
    if (secMatch) {
      return `Vui lòng chờ ${secMatch[1]} giây trước khi yêu cầu gửi lại mã OTP xác thực số điện thoại.`;
    }
    if (lower.includes("too many")) {
      return "Bạn đã yêu cầu gửi mã OTP xác thực số điện thoại quá số lần cho phép trong giờ. Vui lòng thử lại sau.";
    }
    return "Vui lòng chờ hết thời gian quy định trước khi yêu cầu gửi lại mã OTP xác thực số điện thoại.";
  }
  // Email OTP rate-limit / cooldown (services/user sessions_email.go)
  if (
    (status === 429 || code === "RESOURCE_EXHAUSTED") &&
    lower.includes("email") &&
    lower.includes("otp")
  ) {
    const secMatch = /please\s+wait\s+(\d+)\s+seconds?/i.exec(rawMessage);
    if (secMatch) {
      return `Vui lòng chờ ${secMatch[1]} giây trước khi yêu cầu gửi lại mã OTP xác thực email.`;
    }
    if (lower.includes("too many")) {
      return "Bạn đã yêu cầu gửi mã OTP xác thực email quá số lần cho phép. Vui lòng thử lại sau.";
    }
    return "Vui lòng chờ hết thời gian quy định trước khi yêu cầu gửi lại mã OTP xác thực email.";
  }
  if (
    lower.includes("valid vietnamese phone is required") ||
    lower.includes("valid vietnamese recipient_phone is required") ||
    lower.includes("valid vietnamese contact_phone is required") ||
    lower.includes("valid phone is required") ||
    lower.includes("invalid vietnamese phone") ||
    lower.includes("invalid phone")
  ) {
    return "Số điện thoại chưa đúng định dạng (ví dụ 0912345678).";
  }
  if (lower.includes("user email is required for phone otp delivery")) {
    return "Tài khoản cần có địa chỉ email hợp lệ để nhận mã OTP xác thực số điện thoại.";
  }
  if (lower.includes("phone verification service unavailable")) {
    return "Dịch vụ xác thực số điện thoại đang tạm bận. Vui lòng thử lại sau ít phút.";
  }
  if (lower.includes("otp is required")) {
    return "Vui lòng nhập mã OTP gồm 6 chữ số.";
  }

  // Refund, Bank Account, Payment & Reconciliation domain mappings
  if ((status === 429 || code === "RESOURCE_EXHAUSTED") && lower.includes("bank")) {
    return "Bạn đã gửi yêu cầu OTP tài khoản ngân hàng quá số lần cho phép. Vui lòng thử lại sau.";
  }
  if (
    lower.includes("payout locked") ||
    lower.includes("payout_locked") ||
    (lower.includes("24h") && lower.includes("bank"))
  ) {
    return "Tài khoản nhận tiền đang trong thời gian tạm khóa bảo mật 24 giờ sau khi thay đổi thông tin ngân hàng.";
  }
  if (code === "BANK_ACCOUNT_NOT_READY" || lower.includes("bank_account_not_ready")) {
    return "Tài khoản ngân hàng nhận tiền chưa được xác minh hoặc đang trong thời gian khóa bảo mật 24 giờ. Vui lòng kiểm tra trạng thái tài khoản ngân hàng và thử lại sau.";
  }
  if (code === "PAYOUT_PENDING_EXISTS" || lower.includes("payout_pending_exists")) {
    return "Cửa hàng đang có một yêu cầu rút tiền chờ duyệt. Vui lòng chờ xử lý xong trước khi tạo yêu cầu mới.";
  }
  if (code === "PAYOUT_BLOCKED_BY_FEE_DEBT" || lower.includes("payout_blocked_by_fee_debt")) {
    return PAYOUT_BLOCKED_BY_FEE_DEBT_MESSAGE;
  }
  if (code === "INSUFFICIENT_BALANCE" || lower.includes("insufficient_balance")) {
    return "Số tiền rút vượt quá số dư có thể rút. Vui lòng nhập số tiền nhỏ hơn hoặc bằng số dư có thể rút.";
  }
  if (lower.includes("reason is required when rejecting a payout")) {
    return "Vui lòng nhập lý do khi từ chối yêu cầu rút tiền.";
  }
  if (lower.includes("buyer receiving bank account or manual transfer note is required")) {
    return "Vui lòng cung cấp tài khoản ngân hàng nhận hoàn tiền hoặc ghi chú chuyển khoản thủ công trước khi tất toán.";
  }
  if (lower.includes("bank_account_id is required")) {
    return "Thiếu mã tài khoản ngân hàng cần thẩm định. Vui lòng tải lại trang và thử lại.";
  }
  if (
    (status === 400 || code === "INVALID_ARGUMENT") &&
    (lower.includes("account_number") ||
      lower.includes("bank_account") ||
      lower.includes("bank account"))
  ) {
    if (lower.includes("6 to 24") || lower.includes("account_number")) {
      return "Thông tin tài khoản ngân hàng chưa hợp lệ (số tài khoản gồm 6–24 chữ số).";
    }
    return "Thông tin tài khoản ngân hàng chưa hợp lệ (số tài khoản gồm 6–19 chữ số).";
  }
  if (
    code === "REFUND_EXCEEDS_PAID" ||
    lower.includes("refund_exceeds_paid") ||
    lower.includes("refund exceeds paid")
  ) {
    return "Số tiền hoàn vượt quá số tiền đơn hàng đã thanh toán. Vui lòng kiểm tra lại số tiền cần hoàn.";
  }
  if (code === "ZALOPAY_REFUND_AUTO_MANAGED" || lower.includes("zalopay_refund_auto_managed")) {
    return "Lệnh hoàn tiền qua Ví ZaloPay được hệ thống xử lý tự động, không cần tất toán thủ công.";
  }
  if (code === "COD_ALREADY_COLLECTED" || lower.includes("cod_already_collected")) {
    return "Giao dịch COD của đơn hàng này đã được đối soát và ghi nhận thu hộ trước đó.";
  }
  if (code === "PROVIDER_CIRCUIT_OPEN" || lower.includes("provider_circuit_open")) {
    return PROVIDER_CIRCUIT_OPEN_MESSAGE;
  }
  if (lower.includes("order already has a succeeded payment")) {
    return "Đơn hàng này đã được thanh toán. Vui lòng tải lại trang để xem trạng thái đơn hàng.";
  }
  if (lower.includes("cannot supersede")) {
    return "Không thể thay đổi giao dịch thanh toán ở trạng thái hiện tại. Vui lòng tải lại trang và kiểm tra lại.";
  }
  if (
    lower.includes("has a refund pending approval") ||
    (lower.includes("cannot release escrow") && lower.includes("refund"))
  ) {
    return "Không thể giải ngân do đơn hàng đang có lệnh hoàn tiền chờ phê duyệt.";
  }
  if (lower.includes("cod file reconciliation items cannot be resolved")) {
    return "Mục đối soát COD không hỗ trợ xử lý theo luồng gán khớp hoặc hoàn tiền VietQR.";
  }
  if (
    lower.includes("underpayment") ||
    lower.includes("less than expected") ||
    lower.includes("thiếu tiền")
  ) {
    return "Số tiền giao dịch thấp hơn giá trị đơn hàng nên không thể gán khớp.";
  }
  if (lower.includes("already resolved")) {
    return "Mục đối soát này đã được kết luận trước đó.";
  }
  if (
    code === "PROVIDER_UNSUPPORTED" ||
    lower.includes("provider_unsupported") ||
    lower.includes("cổng chưa có dữ liệu") ||
    lower.includes("payos") ||
    (lower.includes("not supported") &&
      (lower.includes("reconcil") ||
        lower.includes("đối soát") ||
        lower.includes("provider") ||
        lower.includes("gateway")))
  ) {
    return "Cổng thanh toán hiện chưa có dữ liệu giao dịch để chạy đối soát tự động.";
  }
  if (
    lower.includes("cannot be in the future") ||
    lower.includes("future date") ||
    (lower.includes("run_date") && lower.includes("yyyy-mm-dd")) ||
    (lower.includes("date") && lower.includes("invalid"))
  ) {
    return "Ngày đối soát không hợp lệ hoặc nằm trong tương lai.";
  }

  // Product CSV import domain mappings (must run BEFORE COD CSV reconciliation branch)
  if (code === "IMPORT_JOB_IN_PROGRESS" || lower.includes("import_job_in_progress")) {
    return "Cửa hàng đang có một đợt nhập chưa hoàn tất. Vui lòng chờ xử lý xong rồi thử lại.";
  }
  if (code === "IMPORT_JOB_NOT_READY" || lower.includes("import_job_not_ready")) {
    return "Đợt nhập chưa ở trạng thái sẵn sàng xác nhận hoặc không có dòng hợp lệ.";
  }
  if (code === "IMPORT_INVALID_HEADER" || lower.includes("import_invalid_header")) {
    return "Cấu trúc cột tiêu đề hoặc định dạng tệp CSV chưa đúng mẫu. Vui lòng tải tệp mẫu CSV mới nhất.";
  }
  if (code === "IMPORT_TOO_MANY_ROWS" || lower.includes("import_too_many_rows")) {
    return "Tệp CSV vượt quá giới hạn tối đa 1.000 dòng dữ liệu.";
  }
  if (code === "IMPORT_FILE_TOO_LARGE" || lower.includes("import_file_too_large")) {
    return "Dung lượng tệp CSV vượt quá giới hạn tối đa 1 MB.";
  }
  if (code === "IMPORT_INVALID_UTF8" || lower.includes("import_invalid_utf8")) {
    return "Tệp CSV bị lỗi phông chữ hoặc định dạng. Vui lòng lưu lại dưới dạng CSV (UTF-8) trong Excel hoặc Google Trang tính rồi tải lên lại.";
  }
  if (code === "IMPORT_EMPTY_FILE" || lower.includes("import_empty_file")) {
    return "Tệp CSV bị trống. Vui lòng kiểm tra lại dữ liệu.";
  }

  // Wave 2b: Reports, Categories, Products, Fees, Discount Programs & Flash Sale rules
  if (code === "EXPORT_TOO_LARGE" || lower.includes("export_too_large")) {
    return "Dữ liệu xuất báo cáo vượt quá giới hạn cho phép. Vui lòng thu hẹp khoảng thời gian.";
  }
  if (lower.includes("366") || (lower.includes("date range") && lower.includes("exceed"))) {
    return "Khoảng thời gian báo cáo tối đa là 366 ngày và ngày bắt đầu phải trước hoặc bằng ngày kết thúc.";
  }
  if (lower.includes("cod") && lower.includes("flash")) {
    return "Đơn hàng có sản phẩm Flash Sale không hỗ trợ COD. Vui lòng chọn chuyển khoản VietQR hoặc ví ZaloPay.";
  }
  if (lower.includes("30-day minimum price")) {
    return "Giá Flash Sale không hợp lệ theo quy định giá tham chiếu 30 ngày.";
  }
  if (lower.includes("category") && lower.includes("not eligible")) {
    return "Danh mục sản phẩm không thuộc diện áp dụng khung giờ Flash Sale này.";
  }
  if (lower.includes("exceeds sku available stock")) {
    return "Số suất đăng ký Flash Sale vượt quá tồn kho khả dụng của biến thể SKU.";
  }
  if (
    lower.includes("min_discount_percent") ||
    (lower.includes("discount") && lower.includes("minimum"))
  ) {
    return "Mức giảm giá chưa đạt tỷ lệ giảm tối thiểu của khung giờ Flash Sale.";
  }
  if (lower.includes("overlap") && lower.includes("flash")) {
    return "Biến thể SKU này đã nằm trong khung giờ Flash Sale bị trùng thời gian.";
  }
  if (
    lower.includes("overlap") &&
    (lower.includes("program") || lower.includes("discount") || lower.includes("sku"))
  ) {
    return "Một hoặc nhiều SKU đang nằm trong chương trình giảm giá khác bị trùng thời gian.";
  }
  if (lower.includes("cannot update an ended shop discount program")) {
    return "Không thể chỉnh sửa chương trình giảm giá đã kết thúc.";
  }
  if (lower.includes("cannot change starts_at of an already active program")) {
    return "Không thể thay đổi thời gian bắt đầu của chương trình giảm giá đang diễn ra.";
  }
  if (
    lower.includes("discounted_price_vnd") &&
    lower.includes("strictly less than original price")
  ) {
    return "Giá khuyến mãi phải nhỏ hơn giá gốc của sản phẩm.";
  }
  if (lower.includes("deleted voucher")) {
    return "Mã giảm giá đã bị xóa nên không thể thao tác.";
  }
  if (
    (lower.includes("voucher") &&
      (lower.includes("used_count") ||
        lower.includes("already used") ||
        lower.includes("has been used"))) ||
    lower.includes("cannot decrease quota") ||
    lower.includes("cannot shorten")
  ) {
    return "Mã giảm giá đã có lượt sử dụng nên chỉ được đổi tên, tăng hạn mức/ngân sách hoặc kéo dài thời gian kết thúc.";
  }
  if (
    lower.includes("past fee schedules cannot be created or modified") ||
    (lower.includes("effective_from") && (lower.includes("past") || lower.includes("future")))
  ) {
    return "Thời điểm áp dụng biểu phí phải hợp lệ và không nằm ở quá khứ.";
  }
  if (
    (lower.includes("category") &&
      (lower.includes("active products") ||
        lower.includes("soft-deleted products") ||
        lower.includes("child categories"))) ||
    lower.includes("category still has")
  ) {
    return "Không thể xóa danh mục đang có sản phẩm hoặc danh mục con. Vui lòng chuyển hoặc xóa các mục liên quan trước khi thử lại.";
  }
  if (lower.includes("own parent") || lower.includes("create a cycle")) {
    return "Danh mục không thể chọn chính nó hoặc danh mục con làm danh mục cha.";
  }
  if (
    lower.includes("product slug already exists") ||
    lower.includes("duplicate product slug or sku_code")
  ) {
    return "Mã SKU hoặc đường dẫn sản phẩm đã tồn tại.";
  }
  if (lower.includes("new_stock cannot be less than reserved_stock")) {
    return "Tồn kho mới không được nhỏ hơn số lượng đang giữ cho đơn hàng.";
  }
  if (lower.includes("cannot set product status to approved when all skus have zero stock")) {
    return "Không thể duyệt đăng bán khi tất cả biến thể SKU đều có tồn kho bằng 0. Vui lòng cập nhật tồn kho trước khi duyệt.";
  }
  if (lower.includes("cannot approve a product hidden by seller")) {
    return "Không thể duyệt sản phẩm đang bị người bán ẩn.";
  }
  if (lower.includes("min_price_vnd must not exceed max_price_vnd")) {
    return "Giá tối thiểu không được lớn hơn giá tối đa.";
  }
  if (lower.includes("not found in search index")) {
    return "Sản phẩm hiện chưa xuất hiện trong kết quả tìm kiếm. Vui lòng thử lại sau ít phút.";
  }

  // Wave 3a: D6 optimistic review conflicts & D11 checkout failure / shop pickup address
  if (code === "OWNER_NAME_CHANGED" || lower.includes("owner_name_changed")) {
    return "Dữ liệu đã thay đổi — họ tên chủ cửa hàng vừa được cập nhật. Vui lòng tải lại và kiểm tra trước khi phê duyệt.";
  }
  if (lower.includes("only pending_admin_review bank accounts can be reviewed")) {
    return "Dữ liệu đã thay đổi — tài khoản ngân hàng này không còn ở trạng thái chờ duyệt. Vui lòng tải lại trang để xem thông tin mới nhất.";
  }
  if (lower.includes("only pending shops can be reviewed")) {
    return "Dữ liệu đã thay đổi — hồ sơ cửa hàng này không còn ở trạng thái chờ duyệt. Vui lòng tải lại danh sách.";
  }

  // Wave 3b-1: Banned content, prohibited categories, phone OTP, COD eligibility & COD CSV import
  if (code === "BANNED_CONTENT" || lower.includes("banned_content")) {
    const matched = extractSafeBannedDetail(rawMessage);
    if (matched) {
      return `Nội dung chứa từ khóa không được phép (${matched}). Vui lòng chỉnh sửa trước khi gửi.`;
    }
    return "Nội dung chứa từ khóa không được phép trên nền tảng. Vui lòng chỉnh sửa trước khi gửi.";
  }
  if (code === "PROHIBITED_CATEGORY" || lower.includes("prohibited_category")) {
    return "Danh mục sản phẩm thuộc nhóm hàng không được phép kinh doanh trên nền tảng. Vui lòng chọn danh mục khác.";
  }
  if (code === "COD_PHONE_NOT_VERIFIED" || lower.includes("cod_phone_not_verified")) {
    return "Vui lòng xác thực số điện thoại trong mục Tài khoản trước khi đặt hàng thanh toán khi nhận hàng (COD).";
  }
  if (code === "COD_AREA_NOT_SUPPORTED" || lower.includes("cod_area_not_supported")) {
    return "Khu vực nhận hàng này hiện chưa hỗ trợ thanh toán khi nhận hàng (COD). Vui lòng đổi địa chỉ hoặc chọn chuyển khoản VietQR, ví ZaloPay.";
  }
  if (code === "ADDRESS_WARD_REQUIRED" || lower.includes("address_ward_required")) {
    return "Địa chỉ nhận hàng cần chọn đầy đủ Tỉnh/Thành phố và Phường/Xã cụ thể.";
  }
  if (code === "CART_LIMIT_EXCEEDED" || lower.includes("cart_limit_exceeded")) {
    const limitMatch = /(?:more\s+than|max(?:imum)?|limit(?:\s+of)?)\s+(\d+)/i.exec(rawMessage);
    if (limitMatch) {
      return `Giỏ hàng đã đạt giới hạn tối đa ${limitMatch[1]} mặt hàng. Vui lòng xóa bớt sản phẩm trước khi thêm mới.`;
    }
    return "Giỏ hàng đã đạt giới hạn số mặt hàng tối đa. Vui lòng xóa bớt sản phẩm trước khi thêm mới.";
  }
  if (code === "BUYER_BLOCKED_BY_SHOP" || lower.includes("buyer_blocked_by_shop")) {
    return "Cửa hàng đã chặn tin nhắn từ tài khoản của bạn. Nếu cần hỗ trợ về đơn hàng, vui lòng liên hệ bộ phận hỗ trợ.";
  }
  if (code === "CART_NO_AVAILABLE_ITEMS" || lower.includes("cart_no_available_items")) {
    return "Không còn sản phẩm khả dụng trong giỏ hàng để đặt hàng. Vui lòng kiểm tra lại giỏ hàng hoặc chọn sản phẩm khác.";
  }
  if (code === "NO_SELECTED_ITEMS" || lower.includes("no_selected_items")) {
    return "Vui lòng chọn ít nhất một sản phẩm trong giỏ hàng để đặt hàng.";
  }
  if (
    lower.includes("shopping cart is empty") ||
    lower.includes("shopping cart has no items for storefront shop")
  ) {
    return "Giỏ hàng hiện đang trống. Vui lòng thêm sản phẩm vào giỏ trước khi tiếp tục.";
  }
  if (lower.includes("payment window has expired")) {
    return "Đã quá thời hạn thanh toán. Vui lòng đặt hàng lại.";
  }
  if (code === "ORDER_LOOKUP_NOT_FOUND") {
    return "Không tìm thấy đơn hàng khớp mã đơn hàng và số điện thoại nhận hàng. Vui lòng kiểm tra lại thông tin.";
  }
  if (code === "SHOP_NOT_ACTIVE") {
    return "Cửa hàng hiện chưa ở trạng thái hoạt động. Vui lòng quay lại sau.";
  }
  if (code === "PAYMENT_METHOD_NOT_CONFIGURED" || code === "PAYMENT_METHOD_CONFIG_INVALID") {
    return "Phương thức thanh toán chưa được thiết lập đầy đủ. Vui lòng chọn phương thức khác.";
  }
  if (code === "INVALID_SALES_CHANNEL") {
    return "Kênh bán không hợp lệ. Vui lòng tải lại trang và đặt hàng trực tiếp trên website cửa hàng.";
  }
  if (
    code === "STOREFRONT_COINS_NOT_ALLOWED" ||
    code === "STOREFRONT_PLATFORM_VOUCHER_NOT_ALLOWED" ||
    code === "STOREFRONT_FREESHIP_VOUCHER_NOT_ALLOWED" ||
    code === "STOREFRONT_VOUCHER_NOT_ALLOWED"
  ) {
    return "Cửa hàng này chỉ hỗ trợ mã giảm giá riêng của cửa hàng. Vui lòng bỏ chọn ưu đãi khác và thử lại.";
  }
  if (
    code === "STOREFRONT_SHOP_MISMATCH" ||
    code === "STOREFRONT_SHOP_REQUIRED" ||
    code === "STOREFRONT_VOUCHER_SHOP_MISMATCH" ||
    code === "STOREFRONT_FLASH_SALE_SHOP_MISMATCH" ||
    code === "STOREFRONT_SHOP_PROGRAM_MISMATCH"
  ) {
    return "Dữ liệu đơn hàng hoặc khuyến mãi không thuộc cửa hàng bạn đang truy cập. Vui lòng tải lại trang và thử lại.";
  }
  if (code === "INVALID_PRICE" || /^invalid_price\b/.test(lower.trim())) {
    return "Giá sản phẩm không hợp lệ. Vui lòng tải lại trang và thử lại.";
  }
  if (lower.includes("only completed orders can be reviewed")) {
    return "Chỉ có thể đánh giá sản phẩm sau khi đơn hàng đã hoàn tất.";
  }
  if (lower.includes("already been reviewed")) {
    return "Bạn đã đánh giá sản phẩm này trong đơn hàng.";
  }
  if (lower.includes("rating must be between 1 and 5")) {
    return "Điểm đánh giá phải từ 1 đến 5 sao.";
  }
  if (lower.includes("comment exceeds maximum length")) {
    return "Nội dung đánh giá vượt quá giới hạn 2.000 ký tự.";
  }
  if (lower.includes("image_urls[") || (lower.includes("at most") && lower.includes("image url"))) {
    return "Liên kết ảnh đánh giá chưa hợp lệ (tối đa 5 ảnh, mỗi liên kết tối đa 500 ký tự).";
  }
  if (
    lower.includes("image url") &&
    (lower.includes("invalid") || lower.includes("must start") || lower.includes("not allowed"))
  ) {
    return "Đường dẫn hình ảnh sản phẩm không hợp lệ. Vui lòng kiểm tra lại.";
  }
  if (lower.includes("term must contain at least 2 alphanumeric")) {
    return "Cụm từ cấm cần có ít nhất 2 ký tự chữ hoặc số.";
  }
  if (lower.includes("banned keyword already exists")) {
    return "Từ khóa cấm này đã tồn tại trong danh sách.";
  }
  if (lower.includes("banned keyword not found")) {
    return "Không tìm thấy từ khóa cấm cần thao tác.";
  }
  if (
    lower.includes("action must be block or review") ||
    lower.includes("invalid banned keyword action")
  ) {
    return "Hành động xử lý từ khóa cấm chỉ chấp nhận Chặn hoặc Chuyển duyệt thủ công.";
  }
  if (lower.includes("legacy_province is required")) {
    return "Vui lòng nhập Tỉnh/Thành phố cũ để quy đổi địa chỉ.";
  }
  if (lower.includes("phone") && (lower.includes("changed") || lower.includes("mismatch"))) {
    return "Số điện thoại không khớp với mã OTP đã gửi. Vui lòng yêu cầu gửi lại mã mới.";
  }
  if (lower.includes("phone") && lower.includes("cooldown")) {
    return "Vui lòng chờ hết thời gian quy định trước khi yêu cầu gửi lại mã OTP xác thực số điện thoại.";
  }
  const csvLineMatch = /^line\s+(\d+)\s*:\s*(.+)$/i.exec(rawMessage.trim());
  if (csvLineMatch) {
    const lineNo = csvLineMatch[1];
    const detailLower = csvLineMatch[2].toLowerCase();
    if (detailLower.includes("cod_amount_vnd")) {
      if (detailLower.includes("range")) {
        return `Dòng ${lineNo}: số tiền thu hộ (cột cod_amount_vnd) vượt quá giới hạn cho phép. Vui lòng sửa tệp rồi tải lên lại.`;
      }
      return `Dòng ${lineNo}: số tiền thu hộ (cột cod_amount_vnd) phải là số tiền VND không âm, chỉ gồm chữ số. Vui lòng sửa tệp rồi tải lên lại.`;
    }
    if (detailLower.includes("tracking_code")) {
      return `Dòng ${lineNo}: mã vận đơn (cột tracking_code) không hợp lệ, bị bỏ trống hoặc chứa ký tự không được phép. Vui lòng sửa tệp rồi tải lên lại.`;
    }
    if (detailLower.includes("delivered_at")) {
      return `Dòng ${lineNo}: thời gian giao hàng (cột delivered_at) không hợp lệ hoặc vượt quá độ dài cho phép. Vui lòng sửa tệp rồi tải lên lại.`;
    }
    if (detailLower.includes("order_code")) {
      return `Dòng ${lineNo}: mã đơn hàng (cột order_code) không hợp lệ hoặc vượt quá độ dài cho phép. Vui lòng sửa tệp rồi tải lên lại.`;
    }
    if (detailLower.includes("column count")) {
      return `Dòng ${lineNo}: số lượng cột không khớp với dòng tiêu đề CSV. Vui lòng sửa tệp rồi tải lên lại.`;
    }
    return `Dòng ${lineNo}: dữ liệu CSV không hợp lệ. Vui lòng kiểm tra lại.`;
  }
  if (lower.includes("invalid carrier_code")) {
    return "Mã đơn vị vận chuyển không hợp lệ.";
  }
  if (lower.includes("invalid file_name")) {
    return "Tên tệp CSV không hợp lệ.";
  }
  if (
    status !== 413 &&
    status !== 415 &&
    !PRODUCT_IMPORT_CODES.has(code) &&
    lower.includes("csv") &&
    (lower.includes("empty") ||
      lower.includes("no data") ||
      lower.includes("5000") ||
      lower.includes("row") ||
      lower.includes("column") ||
      lower.includes("header") ||
      lower.includes("malformed") ||
      lower.includes("utf-8") ||
      lower.includes("formula") ||
      lower.includes("amount") ||
      lower.includes("2 mib") ||
      lower.includes("exceeds") ||
      lower.includes("content-type") ||
      lower.includes("multipart"))
  ) {
    return "Tệp CSV đối soát COD chưa đúng định dạng: cần mã hóa UTF-8, tối đa 2 MB và 5.000 dòng, có các cột tracking_code, cod_amount_vnd, delivered_at. Vui lòng sửa tệp rồi tải lên lại.";
  }

  // Domain lowercase codes from site domains handler
  if (rawCodeLower === "invalid_hostname") {
    return "Tên miền chưa đúng định dạng hợp lệ.";
  }
  if (rawCodeLower === "domain_taken") {
    return "Tên miền này đã được sử dụng cho cửa hàng khác.";
  }
  if (rawCodeLower === "domain_limit") {
    return "Cửa hàng đã đạt giới hạn số tên miền riêng cho phép.";
  }

  // Wave 2: Collections & Site Pages domain mappings (contract §4.4)
  if (code === "SITE_PAGE_RESERVED_SLUG" || lower.includes("site_page_reserved_slug")) {
    return "Đường dẫn này trùng với trang hệ thống. Vui lòng chọn đường dẫn khác.";
  }
  if (code === "COLLECTION_SLUG_TAKEN" || lower.includes("collection_slug_taken")) {
    return "Đường dẫn bộ sưu tập đã tồn tại trong cửa hàng. Vui lòng chọn đường dẫn khác.";
  }
  if (code === "SITE_PAGE_SLUG_TAKEN" || lower.includes("site_page_slug_taken")) {
    return "Đường dẫn trang nội dung đã tồn tại trên website. Vui lòng chọn đường dẫn khác.";
  }
  if (code === "COLLECTION_LIMIT_EXCEEDED" || lower.includes("collection_limit_exceeded")) {
    return "Cửa hàng đã đạt giới hạn tối đa 100 bộ sưu tập.";
  }
  if (code === "SITE_PAGE_LIMIT_EXCEEDED" || lower.includes("site_page_limit_exceeded")) {
    return "Website đã đạt giới hạn tối đa 30 trang nội dung.";
  }
  if (code === "SITE_PAGE_SYSTEM_PROTECTED" || lower.includes("site_page_system_protected")) {
    return "Trang hệ thống không thể xóa. Bạn có thể ẩn trang nếu không muốn hiển thị.";
  }
  if (code === "SITE_SUSPENDED" || lower.includes("site_suspended")) {
    return "Website cửa hàng hiện đang bị tạm khóa nên không thể chỉnh sửa hoặc xuất bản.";
  }

  // Commerce domain mappings (prioritize normalized domain codes from services/order, promotion, product)
  if (code === "CHECKOUT_FAILED") {
    return "Lần đặt hàng trước không hoàn tất và các đơn hàng liên quan đã bị hủy. Bạn có thể kiểm tra Đơn hàng của tôi hoặc thử đặt lại.";
  }
  if (code === "SHOP_PICKUP_ADDRESS_REQUIRED") {
    return "Cửa hàng chưa thiết lập đầy đủ địa chỉ lấy hàng hợp lệ nên không thể tính phí vận chuyển hoặc tạo vận đơn.";
  }
  if (
    code === "MISSING_IDEMPOTENCY_KEY" ||
    (lower.includes("idempotency") && (lower.includes("required") || lower.includes("missing")))
  ) {
    return "Không thể xác thực yêu cầu. Vui lòng tải lại trang và thử lại.";
  }
  if (
    code === "IDEMPOTENCY_KEY_CONFLICT" ||
    (lower.includes("idempotency") &&
      (lower.includes("conflict") ||
        lower.includes("already") ||
        lower.includes("in progress") ||
        lower.includes("reuse")))
  ) {
    return "Yêu cầu trước có thể đã tạo đơn hàng. Vui lòng kiểm tra mục Đơn hàng của tôi trước khi đặt lại.";
  }
  if (
    code === "INSUFFICIENT_STOCK" ||
    code === "OUT_OF_STOCK" ||
    lower.includes("insufficient stock") ||
    lower.includes("not enough available stock") ||
    lower.includes("out of stock") ||
    lower.includes("out_of_stock")
  ) {
    return "Sản phẩm không đủ số lượng tồn kho. Vui lòng giảm số lượng hoặc chọn phân loại khác.";
  }
  if (code === "SKU_INACTIVE" || code === "SKU_NOT_ACTIVE") {
    return "Phân loại sản phẩm hiện đã ngừng kinh doanh hoặc không khả dụng. Vui lòng xóa khỏi giỏ hàng hoặc chọn phân loại khác.";
  }
  if (code === "STOCK_VERSION_CONFLICT") {
    return "Tồn kho sản phẩm vừa thay đổi. Vui lòng tải lại và thử lại.";
  }
  if (code === "COD_REJECTED_LIMIT_EXCEEDED") {
    return "Tài khoản tạm không áp dụng thanh toán khi nhận hàng (COD) do vượt giới hạn từ chối nhận hàng. Vui lòng chọn chuyển khoản VietQR hoặc ví ZaloPay.";
  }
  if (code === "COD_LIMIT_EXCEEDED") {
    return "Đơn hàng vượt quá hạn mức thanh toán khi nhận hàng (COD). Vui lòng chọn chuyển khoản VietQR hoặc ví ZaloPay.";
  }
  if (code === "FLASH_SALE_COD_NOT_ALLOWED") {
    return "Đơn hàng có sản phẩm Flash Sale không hỗ trợ COD. Vui lòng chọn chuyển khoản VietQR hoặc ví ZaloPay.";
  }
  if (code === "CHECKOUT_QUEUE_WAITING") {
    return "Sản phẩm đang có nhiều người đặt cùng lúc. Bạn đã vào hàng chờ.";
  }
  if (code === "CHECKOUT_QUEUE_FULL") {
    return "Sản phẩm đang có quá nhiều người chờ đặt. Vui lòng thử lại sau ít phút.";
  }
  if (code === "FLASH_SALE_QUEUE_FULL" || lower.includes("flash_sale_queue_full")) {
    return "Hàng chờ Flash Sale đã đầy. Vui lòng thử lại sau ít phút.";
  }
  if (
    code === "FLASH_SALE_NOT_ACTIVE" ||
    code === "FLASH_SALE_ENDED" ||
    code === "FLASH_SOLD_OUT" ||
    code === "FLASH_UNAVAILABLE_ON_COMMIT" ||
    code === "FLASH_USER_LIMIT_EXCEEDED" ||
    code === "FLASH_SALE_PRICE_CHANGED" ||
    code === "FLASH_SALE_SKU_MISMATCH" ||
    code === "FLASH_SALE_SHOP_MISMATCH" ||
    code === "FLASH_SALE_INVALID_PRICE"
  ) {
    return "Suất Flash Sale đã hết lượt, kết thúc hoặc bạn đã đạt giới hạn mua. Vui lòng tải lại giỏ hàng để cập nhật giá mới.";
  }
  if (code === "VOUCHER_NEW_USER_ONLY" || lower.includes("voucher_new_user_only")) {
    return "Mã giảm giá này chỉ áp dụng cho đơn hàng đầu tiên tại cửa hàng. Vui lòng chọn mã giảm giá khác.";
  }
  if (code === "VOUCHER_USER_LIMIT_EXCEEDED") {
    return "Bạn đã dùng hết lượt áp dụng cho mã giảm giá này. Vui lòng chọn mã giảm giá khác.";
  }
  if (code === "VOUCHER_UNAVAILABLE_ON_COMMIT") {
    return "Mã giảm giá bạn chọn vừa hết lượt hoặc không còn hiệu lực. Vui lòng bỏ chọn mã hoặc chọn mã khác.";
  }
  if (
    code === "SHOP_PROGRAM_UNAVAILABLE_ON_COMMIT" ||
    code === "SHOP_PROG_USER_LIMIT_EXCEEDED" ||
    code === "SHOP_PROGRAM_PRICE_CHANGED" ||
    code === "SHOP_PROGRAM_ITEM_UNKNOWN"
  ) {
    return "Chương trình giảm giá của cửa hàng vừa thay đổi hoặc hết lượt. Vui lòng kiểm tra lại giá và thử đặt lại.";
  }
  if (code === "INSUFFICIENT_COINS") {
    return "Số dư Xu hiện không đủ để áp dụng cho đơn hàng này. Vui lòng giảm số Xu sử dụng hoặc bỏ chọn.";
  }
  if (code === "PAYMENT_NOT_INITIALIZED") {
    return "Đơn hàng đang khởi tạo thanh toán. Vui lòng thử lại sau ít phút.";
  }
  if (
    lower.includes("pending suspension approval already exists") ||
    (lower.includes("suspension approval") && lower.includes("already exists"))
  ) {
    return "Cửa hàng này đã có yêu cầu tạm khóa đang chờ duyệt.";
  }
  if (
    code === "SHOP_SUSPENDED" ||
    lower.includes("shop is currently suspended") ||
    lower.includes("shop is suspended") ||
    lower.includes("shop_suspended")
  ) {
    return "Cửa hàng hiện đang tạm khóa nên không thể tiếp tục thao tác. Vui lòng quay lại sau hoặc liên hệ bộ phận hỗ trợ.";
  }
  if (code === "DIRECT_PAYMENT_CLOSED" || lower.includes("direct_payment_closed")) {
    return "Đơn hàng đã hủy hoặc hết hạn thanh toán nên không thể xác nhận nhận tiền. Nếu tiền đã về tài khoản, vui lòng chuyển khoản hoàn lại cho khách.";
  }
  if (code === "NOT_DIRECT_PAYMENT" || lower.includes("not_direct_payment")) {
    return "Đơn hàng này không chuyển khoản thẳng vào tài khoản cửa hàng nên cửa hàng không cần xác nhận.";
  }
  if (
    code === "PAYMENT_METHOD_DISABLED" ||
    lower.includes("payment_method_disabled") ||
    (lower.includes("payment method") && lower.includes("disabled"))
  ) {
    return "Phương thức thanh toán bạn chọn hiện đang tạm tắt. Vui lòng chọn phương thức khác.";
  }
  if (
    code === "ORDER_AMOUNT_OUT_OF_RANGE" ||
    lower.includes("order_amount_out_of_range") ||
    lower.includes("exceeds max_order_vnd") ||
    lower.includes("below min_order_vnd")
  ) {
    return "Giá trị đơn hàng nằm ngoài hạn mức cho phép của phương thức thanh toán đã chọn. Vui lòng chọn phương thức thanh toán khác.";
  }
  if (
    code === "VERSION_CONFLICT" ||
    lower.includes("version_conflict") ||
    lower.includes("version conflict") ||
    lower.includes("expected_version")
  ) {
    return "Cấu hình đã được người khác cập nhật trước đó. Vui lòng tải lại dữ liệu mới nhất trước khi lưu.";
  }
  if (
    code === "REINDEX_ALREADY_RUNNING" ||
    lower.includes("reindex_already_running") ||
    lower.includes("another reindex")
  ) {
    return "Đang có tiến trình dựng lại chỉ mục tìm kiếm. Vui lòng chờ hoàn tất.";
  }
  if (
    code === "MAKER_CHECKER_CONFLICT" ||
    lower.includes("maker_checker_conflict") ||
    lower.includes("cannot approve own") ||
    lower.includes("self-approval") ||
    (lower.includes("maker") && lower.includes("checker"))
  ) {
    return "Người lập yêu cầu không thể tự phê duyệt (quy tắc phê duyệt 2 người).";
  }
  if (
    (lower.includes("cannot disable") || lower.includes("at least one")) &&
    lower.includes("payment method")
  ) {
    return "Phải giữ ít nhất một phương thức thanh toán đang bật.";
  }
  if (lower.includes("cannot modify own") || lower.includes("lock own account")) {
    return "Không thể tự khóa hoặc thay đổi vai trò của tài khoản đang đăng nhập.";
  }
  if (
    lower.includes("higher or equal role") ||
    lower.includes("equal or higher") ||
    lower.includes("equal to or higher") ||
    lower.includes("insufficient role rank")
  ) {
    return "Bạn không có quyền thao tác với tài khoản có vai trò ngang cấp hoặc cao hơn.";
  }
  if (code === "PROMOTION_BREAKDOWN_MISSING" || code === "RESERVATION_ALREADY_RELEASED") {
    return "Giá khuyến mãi vừa được cập nhật. Vui lòng kiểm tra lại và đặt hàng lại.";
  }
  if (
    lower.includes("flash") &&
    (lower.includes("sold_out") ||
      lower.includes("sold out") ||
      lower.includes("limit") ||
      lower.includes("exhausted") ||
      lower.includes("slot") ||
      lower.includes("ended") ||
      lower.includes("not active") ||
      lower.includes("not started"))
  ) {
    return "Suất Flash Sale đã hết lượt, kết thúc hoặc bạn đã đạt giới hạn mua. Vui lòng tải lại giỏ hàng để cập nhật giá mới.";
  }
  if (lower.includes("voucher")) {
    return "Mã giảm giá không hợp lệ hoặc đã hết lượt sử dụng. Vui lòng kiểm tra lại hoặc chọn mã khác.";
  }
  if (code === "RATE_LIMIT_EXCEEDED") {
    return "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.";
  }

  return null;
}

function resolveGenericVietnameseFallback(status: number, code: string): string {
  // Generic safe fallbacks by status/code — never echo raw internal gateway messages
  switch (code) {
    case "UNAUTHENTICATED":
      return "Vui lòng đăng nhập để tiếp tục.";
    case "PERMISSION_DENIED":
      return "Bạn không có quyền thực hiện thao tác này. Vui lòng kiểm tra lại tài khoản đang đăng nhập.";
    case "NOT_FOUND":
      return "Không tìm thấy thông tin yêu cầu. Vui lòng kiểm tra lại hoặc tải lại trang.";
    case "ALREADY_EXISTS":
      return "Thông tin đã tồn tại trong hệ thống. Vui lòng kiểm tra lại.";
    case "FAILED_PRECONDITION":
      return "Không thể thực hiện thao tác ở trạng thái hiện tại. Vui lòng tải lại trang và thử lại.";
    case "ABORTED":
      return "Dữ liệu vừa thay đổi. Vui lòng tải lại trang và thử lại.";
    case "CANCELED":
    case "CANCELLED":
      return "Yêu cầu bị gián đoạn. Vui lòng kiểm tra trạng thái trước khi thử lại.";
    case "PAYLOAD_TOO_LARGE":
      return "Tệp vượt quá dung lượng cho phép. Vui lòng chọn tệp nhỏ hơn.";
    case "UNSUPPORTED_MEDIA_TYPE":
      return "Định dạng tệp không được hỗ trợ. Vui lòng chọn ảnh JPG, PNG hoặc WebP.";
    case "RESOURCE_EXHAUSTED":
    case "RATE_LIMIT_EXCEEDED":
      return "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.";
    case "INVALID_ARGUMENT":
    case "INVALID_JSON":
      return "Thông tin chưa hợp lệ. Vui lòng kiểm tra lại.";
    default:
      if (status === 401) return "Vui lòng đăng nhập để tiếp tục.";
      if (status === 403)
        return "Bạn không có quyền thực hiện thao tác này. Vui lòng kiểm tra lại tài khoản đang đăng nhập.";
      if (status === 404)
        return "Không tìm thấy thông tin yêu cầu. Vui lòng kiểm tra lại hoặc tải lại trang.";
      if (status === 409) return "Dữ liệu vừa thay đổi. Vui lòng tải lại trang và thử lại.";
      if (status === 413) return "Tệp vượt quá dung lượng cho phép. Vui lòng chọn tệp nhỏ hơn.";
      if (status === 415)
        return "Định dạng tệp không được hỗ trợ. Vui lòng chọn ảnh JPG, PNG hoặc WebP.";
      if (status === 429) return "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.";
      return "Không thể xử lý yêu cầu. Vui lòng kiểm tra lại thông tin.";
  }
}

export function toSafeVietnameseMessage(status: number, code: string, rawMessage: string): string {
  return (
    resolveSpecificVietnameseMessage(status, code, rawMessage) ??
    resolveGenericVietnameseFallback(status, code)
  );
}

export function sanitizeGatewayError(
  status: number,
  body: unknown
): { status: number; code: string; message: string; specific: boolean } {
  if (status === 504) {
    return {
      status: 504,
      code: "DEADLINE_EXCEEDED",
      message: UNAVAILABLE_MESSAGE,
      specific: false,
    };
  }
  if (status >= 500 || status <= 0) {
    const envelope = body as Partial<GatewayErrorEnvelope> | null;
    const rawCode = typeof envelope?.error?.code === "string" ? envelope.error.code.trim() : "";
    if (status === 503 && rawCode === "PROVIDER_CIRCUIT_OPEN") {
      return {
        status: 503,
        code: "PROVIDER_CIRCUIT_OPEN",
        message: PROVIDER_CIRCUIT_OPEN_MESSAGE,
        specific: true,
      };
    }
    return { status: 503, code: "UNAVAILABLE", message: UNAVAILABLE_MESSAGE, specific: false };
  }

  const envelope = body as Partial<GatewayErrorEnvelope> | null;
  const rawCode = typeof envelope?.error?.code === "string" ? envelope.error.code.trim() : "";
  const baseCode = CODE_PATTERN.test(rawCode) ? rawCode : defaultCodeForStatus(status);
  const rawMessage = typeof envelope?.error?.message === "string" ? envelope.error.message : "";
  const code = normalizeDomainErrorCode(baseCode, rawMessage);
  const specificMessage = resolveSpecificVietnameseMessage(
    status,
    code,
    rawMessage,
    rawCode.toLowerCase()
  );

  return {
    status,
    code,
    message: specificMessage ?? resolveGenericVietnameseFallback(status, code),
    specific: specificMessage !== null,
  };
}
