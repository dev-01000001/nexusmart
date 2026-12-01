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

/**
 * Validates an optional Vietnamese phone field matching backend `Register` rules:
 * `raw.trim() === ""` means omitted; any non-blank input (including separator-only
 * values like `"---"` or `" . "`) must satisfy `isValidVietnamesePhone`.
 */
export function parseOptionalVietnamesePhone(
  raw: string
): { ok: true; phone: string } | { ok: false; error: string } {
  if (raw.trim() === "") {
    return { ok: true, phone: "" };
  }
  const normalized = normalizeVietnamesePhone(raw);
  if (!isValidVietnamesePhone(normalized)) {
    return { ok: false, error: VN_PHONE_ERROR_MESSAGE };
  }
  return { ok: true, phone: normalized };
}
