import { type GatewayError, SAFE_MESSAGES } from "@/lib/server/errors";

export function resolveAdminSessionError(err: GatewayError): {
  title: string;
  description: string;
} {
  if (
    err.kind === "unauthenticated" ||
    err.kind === "forbidden" ||
    err.status === 401 ||
    err.status === 403
  ) {
    return {
      title: "Không thể xác minh phiên quản trị",
      description: SAFE_MESSAGES[err.kind],
    };
  }
  if (err.kind === "rate_limited" || err.status === 429) {
    return {
      title: "Hệ thống đang bận",
      description: "Hệ thống đang tiếp nhận nhiều yêu cầu. Vui lòng thử lại sau ít phút.",
    };
  }
  if (err.kind === "unavailable" || err.status === 503) {
    return {
      title: "Hệ thống đang bận",
      description: "Dịch vụ tạm thời gián đoạn. Vui lòng thử lại sau.",
    };
  }
  return {
    title: "Hệ thống đang bận",
    description: SAFE_MESSAGES[err.kind],
  };
}
