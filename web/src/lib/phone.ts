// Vietnamese phone normalization and validation matching services/user/internal/service/helpers.go.

const VN_PHONE_REGEX = /^(?:0|\+?84)(?:[35789]\d{8}|2\d{9})$/;

export const VN_PHONE_ERROR_MESSAGE = "Số điện thoại chưa đúng định dạng (ví dụ 0912345678).";

/**
 * Strips spaces, hyphens, and dots after trimming, matching services/user `normalizeVNPhone`.
 */
export function normalizeVietnamesePhone(raw: string): string {
  return raw.trim().replace(/[ .-]+/g, "");
}

/**
 * Validates Vietnamese mobile (10 digits starting with 03/05/07/08/09) and landline
 * (11 digits starting with 02) numbers in 0..., 84..., or +84... form, matching services/user.
 */
export function isValidVietnamesePhone(raw: string): boolean {
  return VN_PHONE_REGEX.test(normalizeVietnamesePhone(raw));
}
