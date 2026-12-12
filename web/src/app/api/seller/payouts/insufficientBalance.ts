import { formatVnd } from "../../../../lib/format.ts";

export const INSUFFICIENT_BALANCE_FALLBACK_MESSAGE =
  "Số dư khả dụng hiện không đủ cho số tiền rút bạn yêu cầu.";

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
      message: `Số tiền rút tối đa hiện là ${formatVnd(availableVnd)}, đã trừ các khoản phí còn nợ (nếu có).`,
      availableVnd,
    };
  }
  return { message: INSUFFICIENT_BALANCE_FALLBACK_MESSAGE };
}
