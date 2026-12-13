import { formatVnd } from "../../../../lib/format.ts";

export const INSUFFICIENT_BALANCE_FALLBACK_MESSAGE =
  "Số tiền rút vượt quá số dư có thể rút. Vui lòng nhập số tiền nhỏ hơn hoặc bằng số dư có thể rút.";

export interface InsufficientBalancePayoutError {
  message: string;
  availableVnd?: number;
}

/**
 * Resolves the Vietnamese message and optional validated `available_vnd` for HTTP 409
 * `INSUFFICIENT_BALANCE` returned by `POST /api/v1/seller/payouts`.
 * Only accepts non-negative safe integers (`>= 0`); any missing or invalid value falls back
 * to the generic message without `availableVnd`.
 */
export function resolveInsufficientBalancePayoutError(
  rawAvailableVnd: unknown
): InsufficientBalancePayoutError {
  if (
    typeof rawAvailableVnd === "number" &&
    Number.isSafeInteger(rawAvailableVnd) &&
    rawAvailableVnd >= 0
  ) {
    const availableVnd = rawAvailableVnd === 0 ? 0 : rawAvailableVnd;
    return {
      message: `Số tiền rút vượt quá số dư có thể rút (${formatVnd(availableVnd)}). Vui lòng nhập số tiền nhỏ hơn hoặc bằng mức này.`,
      availableVnd,
    };
  }
  return { message: INSUFFICIENT_BALANCE_FALLBACK_MESSAGE };
}
