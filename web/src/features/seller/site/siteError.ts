// Pure error-mapping helper for Seller Site Editor and Admin Site routes (no Next.js server imports).
import { GatewayError, SAFE_MESSAGES } from "../../../lib/server/errors.ts";
import { bannedSiteContentMessage } from "../../../lib/site/review.ts";

/**
 * Inspect gateway error detail on the server (never leaking raw backend strings) to choose a
 * helpful Vietnamese validation message for the seller or admin UI.
 *
 * Only performs `err.detail` substring classification for client-facing validation/state errors
 * (`invalid`, `conflict`, `not_found`). Transport, auth, rate-limit, and payload-size errors
 * (`unauthenticated`, `forbidden`, `rate_limited`, `unavailable`, `payload_too_large`) preserve
 * their exact HTTP status and safe message so outages/429s/401s are never misclassified as 400 (M-37).
 */
export interface ResolveSiteErrorOptions {
  resource?: "site" | "page";
}

export function resolveSiteErrorMessage(
  err: unknown,
  opts?: ResolveSiteErrorOptions
): {
  status: number;
  code: string;
  message: string;
} {
  if (!(err instanceof GatewayError)) {
    return { status: 503, code: "UNAVAILABLE", message: SAFE_MESSAGES.unavailable };
  }

  if (err.kind === "invalid" && err.code === "BANNED_CONTENT") {
    return { status: 400, code: err.code, message: bannedSiteContentMessage(err.detail) };
  }

  if (err.safeMessageSpecific && err.safeMessage) {
    return { status: err.status, code: err.code, message: err.safeMessage };
  }

  if (err.kind !== "invalid" && err.kind !== "conflict" && err.kind !== "not_found") {
    return {
      status: err.status,
      code: err.code,
      message: SAFE_MESSAGES[err.kind],
    };
  }

  const detail = err.detail.toLowerCase();
  const code = err.code.toUpperCase();

  if (detail.includes("thư viện ảnh của cửa hàng")) {
    return {
      status: 400,
      code: "UNSAFE_IMAGE_URL",
      message:
        "Ảnh phải thuộc thư viện ảnh của cửa hàng. Vui lòng chọn ảnh trong thư viện hoặc tải ảnh lên.",
    };
  }
  if (
    code === "ALREADY_EXISTS" ||
    detail.includes("subdomain already") ||
    detail.includes("already exists")
  ) {
    return {
      status: 409,
      code: "SUBDOMAIN_TAKEN",
      message: "Tên miền phụ này đã có cửa hàng khác sử dụng. Vui lòng chọn tên miền khác.",
    };
  }
  if (
    code === "TEMPLATE_NOT_FOUND" ||
    (detail.includes("template") && (detail.includes("not found") || detail.includes("unknown")))
  ) {
    return {
      status: 404,
      code: "TEMPLATE_NOT_FOUND",
      message: "Không tìm thấy mẫu giao diện yêu cầu. Vui lòng tải lại danh sách mẫu.",
    };
  }
  if (
    code === "DUPLICATE_KEY" ||
    detail.includes("duplicate key") ||
    detail.includes("trùng lặp")
  ) {
    return {
      status: 400,
      code: "DUPLICATE_KEY",
      message:
        "Mã cấu hình có hai mục trùng tên trong cùng một nhóm. Vui lòng kiểm tra và xóa mục bị lặp rồi lưu lại.",
    };
  }
  if (
    code === "MAX_DEPTH_EXCEEDED" ||
    detail.includes("depth") ||
    detail.includes("nesting") ||
    detail.includes("độ sâu")
  ) {
    return {
      status: 400,
      code: "MAX_DEPTH_EXCEEDED",
      message:
        "Mã cấu hình lồng quá nhiều cấp (tối đa 8 cấp). Vui lòng rút gọn bớt các nhóm lồng nhau rồi lưu lại.",
    };
  }
  if (
    code === "CONFIG_TOO_LARGE" ||
    detail.includes("too large") ||
    detail.includes("131072") ||
    detail.includes("128 kib")
  ) {
    return {
      status: 400,
      code: "CONFIG_TOO_LARGE",
      message: "Cấu hình giao diện vượt quá giới hạn tối đa 128 KB. Vui lòng rút gọn nội dung.",
    };
  }
  if (
    code === "SVG_REJECTED" ||
    detail.includes(".svg") ||
    detail.includes("svg+xml") ||
    detail.includes("image/svg") ||
    detail.includes("svg")
  ) {
    return {
      status: 400,
      code: "SVG_REJECTED",
      message:
        "Định dạng ảnh này không được hỗ trợ vì lý do an toàn. Vui lòng chọn ảnh JPEG, PNG hoặc WebP rồi tải lại.",
    };
  }
  if (
    code === "SSRF_REJECTED" ||
    detail.includes("ssrf") ||
    detail.includes("loopback") ||
    detail.includes("private ip") ||
    detail.includes("metadata") ||
    detail.includes("internal host") ||
    detail.includes("ip literal")
  ) {
    return {
      status: 400,
      code: "SSRF_REJECTED",
      message:
        "Đường dẫn ảnh trỏ tới địa chỉ mạng nội bộ nên không dùng được. Vui lòng chọn Tải ảnh lên để tải ảnh từ máy, hoặc dùng liên kết ảnh công khai bắt đầu bằng https://.",
    };
  }
  if (
    code === "XSS_REJECTED" ||
    detail.includes("xss") ||
    detail.includes("<script") ||
    detail.includes("style injection") ||
    detail.includes("expression(") ||
    detail.includes("@import") ||
    detail.includes("vbscript:") ||
    detail.includes("event handler")
  ) {
    return {
      status: 400,
      code: "XSS_REJECTED",
      message:
        "Nội dung chứa mã định dạng hoặc đoạn lệnh không an toàn. Vui lòng chỉ nhập văn bản thuần rồi lưu lại.",
    };
  }
  if (
    code === "TOO_MANY_BLOCKS" ||
    (detail.includes("block") &&
      (detail.includes("12") || detail.includes("max") || detail.includes("too many")))
  ) {
    return {
      status: 400,
      code: "TOO_MANY_BLOCKS",
      message:
        "Mỗi khối nội dung hỗ trợ tối đa 12 thành phần con. Vui lòng bớt thành phần trước khi lưu.",
    };
  }
  if (detail.includes("contrast") || detail.includes("wcag")) {
    return {
      status: 400,
      code: "LOW_CONTRAST",
      message:
        "Độ tương phản giữa màu chữ và màu nền chưa đạt tối thiểu 4,5:1. Vui lòng điều chỉnh màu rõ nét hơn.",
    };
  }
  if (
    detail.includes("reserved") ||
    detail.includes("forbidden") ||
    detail.includes("impersonat")
  ) {
    return {
      status: 400,
      code: "SUBDOMAIN_RESERVED",
      message:
        "Tên miền phụ thuộc danh sách bảo vệ hệ thống hoặc nhãn hiệu. Vui lòng chọn tên khác.",
    };
  }
  if (detail.includes("subdomain")) {
    return {
      status: 400,
      code: "INVALID_SUBDOMAIN",
      message:
        "Tên miền phụ cần từ 3 đến 40 ký tự gồm chữ thường (a-z), số (0-9) và dấu gạch ngang (-).",
    };
  }
  if (
    detail.includes("url") ||
    detail.includes("href") ||
    detail.includes("javascript:") ||
    detail.includes("data:") ||
    detail.includes("scheme")
  ) {
    return {
      status: 400,
      code: "INVALID_URL",
      message:
        "Đường dẫn ảnh hoặc liên kết không hợp lệ. Chỉ chấp nhận đường dẫn nội bộ (/) hoặc https:// công khai.",
    };
  }
  if (
    detail.includes("section") &&
    (detail.includes("20") || detail.includes("32") || detail.includes("max"))
  ) {
    return {
      status: 400,
      code: "TOO_MANY_SECTIONS",
      message:
        "Số lượng khối nội dung vượt giới hạn (tối đa 20 khối trang chủ, 8 khối mỗi trang phụ, tổng 32 khối).",
    };
  }
  if (detail.includes("unknown field") || detail.includes("trailing")) {
    return {
      status: 400,
      code: "INVALID_SCHEMA",
      message: "Cấu hình giao diện chứa trường dữ liệu không được hỗ trợ. Vui lòng kiểm tra lại.",
    };
  }
  if (detail.includes("font")) {
    return {
      status: 400,
      code: "INVALID_FONT",
      message: "Phông chữ đã chọn không nằm trong danh sách được hỗ trợ.",
    };
  }
  if (detail.includes("suspended")) {
    return {
      status: 409,
      code: "SITE_SUSPENDED",
      message:
        "Quản trị viên NexusMart đã tạm khóa website cửa hàng nên chưa thể xuất bản hoặc khôi phục.",
    };
  }
  if (detail.includes("shop") && detail.includes("active")) {
    return {
      status: 409,
      code: "SHOP_NOT_ACTIVE",
      message: "Cửa hàng cần ở trạng thái đang hoạt động trước khi xuất bản website.",
    };
  }
  if (err.kind === "invalid") {
    return {
      status: 400,
      code: err.code || "INVALID_ARGUMENT",
      message:
        "Thông tin cấu hình website chưa hợp lệ. Vui lòng kiểm tra lại tên miền, màu sắc và các khối nội dung.",
    };
  }
  if (err.kind === "not_found") {
    return {
      status: 404,
      code: err.code || "NOT_FOUND",
      message:
        opts?.resource === "page"
          ? "Không tìm thấy trang nội dung này. Có thể trang đã bị xóa; tải lại danh sách trang để xem bản mới nhất."
          : "Không tìm thấy cấu hình website hoặc phiên bản yêu cầu.",
    };
  }
  return {
    status: 409,
    code: err.code || "CONFLICT",
    message:
      "Thao tác chưa thể thực hiện ở trạng thái hiện tại. Vui lòng tải lại trang và thử lại.",
  };
}
