// Client-safe Google OAuth error codes & Vietnamese messages (UC-B11).

export const GOOGLE_OAUTH_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  OAUTH_DISABLED: "Đăng nhập bằng Google hiện đang tạm tắt.",
  OAUTH_EMAIL_UNVERIFIED:
    "Tài khoản Google chưa xác thực email. Vui lòng xác thực email rồi thử lại.",
  ACCOUNT_LOCKED: "Tài khoản đang bị khóa. Vui lòng liên hệ hỗ trợ.",
  HANDOFF_INVALID: "Liên kết chuyển phiên đã hết hạn hoặc không hợp lệ. Vui lòng đăng nhập lại.",
  INVALID_STATE: "Phiên xác thực Google đã hết hạn hoặc không hợp lệ. Vui lòng thử lại.",
  ACCESS_DENIED: "Bạn đã hủy đăng nhập bằng Google.",
  GOOGLE_AUTH_FAILED: "Không thể đăng nhập bằng Google lúc này. Vui lòng thử lại sau.",
};

const KNOWN_CODES = new Set(Object.keys(GOOGLE_OAUTH_ERROR_MESSAGES));

export function normalizeGoogleOAuthErrorCode(
  rawCode: string | null | undefined,
  rawDetail?: string | null
): string {
  const code = (rawCode ?? "").trim().toUpperCase();
  if (KNOWN_CODES.has(code)) return code;

  const detail = (rawDetail ?? "").trim().toUpperCase();
  for (const known of KNOWN_CODES) {
    if (detail.includes(known)) return known;
  }
  return "GOOGLE_AUTH_FAILED";
}

export function getGoogleOAuthErrorMessage(code: string | null | undefined): string | null {
  const clean = (code ?? "").trim().toUpperCase();
  if (!clean) return null;
  return GOOGLE_OAUTH_ERROR_MESSAGES[clean] ?? GOOGLE_OAUTH_ERROR_MESSAGES.GOOGLE_AUTH_FAILED;
}
