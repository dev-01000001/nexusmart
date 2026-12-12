import { mapMediaUploadError } from "../../../../components/app/mediaUploadUtils.ts";

const PASSTHROUGH_STATUSES = new Set([400, 401, 403, 409, 413, 415, 429]);

export const SHOP_SUSPENDED_MEDIA_MESSAGE =
  "Cửa hàng đang bị tạm khóa nên chưa tải ảnh lên được. Vui lòng xem thông báo của quản trị hoặc liên hệ hỗ trợ.";

export const MEDIA_CONFLICT_MESSAGE =
  "Không thể tải ảnh lên do trạng thái cửa hàng hiện tại. Vui lòng kiểm tra lại hoặc liên hệ hỗ trợ.";

export interface MappedMediaUpstreamError {
  status: number;
  code: string;
  message: string;
}

/**
 * Maps gateway error status + code from `POST /api/v1/seller/media` into a safe BFF response (L15).
 * Preserves 409 (e.g. `SHOP_SUSPENDED`) instead of collapsing it into 503 `UNAVAILABLE`.
 */
export function mapSellerMediaUpstreamError(
  upstreamStatus: number,
  upstreamCode?: unknown
): MappedMediaUpstreamError {
  const status = PASSTHROUGH_STATUSES.has(upstreamStatus) ? upstreamStatus : 503;
  const cleanUpstreamCode = typeof upstreamCode === "string" ? upstreamCode.trim() : "";
  const code =
    status === 503
      ? "UNAVAILABLE"
      : cleanUpstreamCode ||
        (status === 409
          ? "CONFLICT"
          : status === 413
            ? "PAYLOAD_TOO_LARGE"
            : status === 415
              ? "UNSUPPORTED_MEDIA_TYPE"
              : status === 429
                ? "RATE_LIMITED"
                : "INVALID_ARGUMENT");

  const normalizedCode = code.toUpperCase();
  let message: string;
  if (normalizedCode === "SHOP_SUSPENDED") {
    message = SHOP_SUSPENDED_MEDIA_MESSAGE;
  } else if (status === 409) {
    message = MEDIA_CONFLICT_MESSAGE;
  } else {
    message = mapMediaUploadError(status, code);
  }

  return { status, code, message };
}
