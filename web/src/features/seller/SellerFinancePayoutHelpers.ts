// Pure validation and view helpers for Seller Payouts (/seller/finance).
// Zero I/O, zero DOM — safe for client components, route handlers, and Node unit tests.

import { formatInt, formatVnd } from "../../lib/format.ts";
import {
  computeSellerOrderDeductions,
  type GwSellerBalance,
  type GwSellerOrder,
} from "./sellerApiTypes.ts";

export type SellerPayoutStatusTone = "attention" | "success" | "critical" | "neutral";

export interface SellerPayoutStatusMeta {
  label: string;
  tone: SellerPayoutStatusTone;
}

export function getSellerPayoutStatusMeta(
  status: string | null | undefined
): SellerPayoutStatusMeta {
  switch ((status ?? "").trim().toUpperCase()) {
    case "PENDING":
      return { label: "Chờ duyệt", tone: "attention" };
    case "PROCESSING":
      return { label: "Đang xử lý", tone: "attention" };
    case "APPROVED":
      return { label: "Đã duyệt", tone: "success" };
    case "COMPLETED":
      return { label: "Đã chi trả", tone: "success" };
    case "REJECTED":
      return { label: "Đã từ chối", tone: "critical" };
    case "FAILED":
      return { label: "Chi trả thất bại", tone: "critical" };
    default:
      return { label: "Không xác định", tone: "neutral" };
  }
}

/**
 * Parses an integer VND string entered by a seller (digits only; rejects decimals/negative/NaN).
 */
export function parseWithdrawAmountVnd(raw: string): number | null {
  const digits = raw.trim().replace(/\s+/g, "");
  if (!/^\d+$/.test(digits)) {
    return null;
  }
  const n = Number(digits);
  if (!Number.isSafeInteger(n) || n <= 0) {
    return null;
  }
  return n;
}

export type WithdrawValidationResult =
  { ok: true; amountVnd: number } | { ok: false; message: string };

function normalizeNonNegSafeInt(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    return value === 0 ? 0 : value;
  }
  return null;
}

export type SellerBalanceWithdrawableLike = Partial<
  Pick<GwSellerBalance, "available_vnd" | "withdrawable_vnd">
>;

/**
 * Resolves the effective payout cap in integer VND from `GET /api/v1/seller/balance`.
 * Uses server-computed `withdrawable_vnd` (`max(0, available_vnd - seller_fee_receivable)`)
 * when it is a non-negative safe integer; falls back to `available_vnd` for older gateways
 * that omit the field, and returns `0` when `balance` is absent.
 */
export function resolveWithdrawableVnd(
  balance: SellerBalanceWithdrawableLike | null | undefined
): number {
  if (!balance) return 0;
  const withdrawable = normalizeNonNegSafeInt(balance.withdrawable_vnd);
  if (withdrawable !== null) {
    return withdrawable;
  }
  return normalizeNonNegSafeInt(balance.available_vnd) ?? 0;
}

/**
 * Computes the fee-deduction shortfall `max(0, available_vnd - withdrawable_vnd)` in integer VND.
 * Returns `0` when `balance` is absent, when `withdrawable_vnd` is missing/invalid, or when
 * `withdrawable_vnd >= available_vnd`.
 */
export function withdrawableShortfallVnd(
  balance: SellerBalanceWithdrawableLike | null | undefined
): number {
  if (!balance) return 0;
  const available = normalizeNonNegSafeInt(balance.available_vnd) ?? 0;
  const withdrawable = resolveWithdrawableVnd(balance);
  return Math.max(0, available - withdrawable);
}

/**
 * Resolves the hint line under "Có thể rút" on `/seller/finance`.
 */
export function resolveWithdrawableHint(input: {
  hasBalance: boolean;
  withdrawableVnd: number;
  shortfallVnd: number;
  availableVnd: number;
}): string {
  if (!input.hasBalance) {
    return "Chờ đồng bộ từ dịch vụ thanh toán";
  }
  if (input.shortfallVnd > 0) {
    return `Đã trừ ${formatVnd(input.shortfallVnd)} phí còn nợ từ số dư khả dụng ${formatVnd(input.availableVnd)}`;
  }
  if (input.withdrawableVnd > 0) {
    return "Có thể tạo yêu cầu rút tiền về ngân hàng";
  }
  return "Chưa có số dư có thể rút";
}

export function validateWithdrawAmountInput(
  raw: string,
  withdrawableVnd: number
): WithdrawValidationResult {
  const amount = parseWithdrawAmountVnd(raw);
  if (amount === null) {
    return {
      ok: false,
      message: "Vui lòng nhập số tiền rút là số nguyên lớn hơn 0₫.",
    };
  }
  const safeMax = Number.isFinite(withdrawableVnd) ? Math.max(0, Math.trunc(withdrawableVnd)) : 0;
  if (safeMax <= 0) {
    return {
      ok: false,
      message: "Số dư có thể rút hiện bằng 0₫ nên chưa thể tạo yêu cầu rút tiền.",
    };
  }
  if (amount > safeMax) {
    return {
      ok: false,
      message: `Số tiền rút vượt quá số dư có thể rút (${formatVnd(safeMax)}). Vui lòng nhập số tiền nhỏ hơn hoặc bằng mức này.`,
    };
  }
  return { ok: true, amountVnd: amount };
}

const LEDGER_ACCOUNT_EXACT_LABELS: Record<string, string> = {
  gateway_clearing: "Trung gian thanh toán",
  refund_payable: "Hoàn tiền phải trả",
  escrow_liability: "Ký quỹ đơn hàng",
  cod_receivable: "Phải thu COD",
  platform_fee_revenue: "Phí nền tảng",
  platform_promo_expense: "Khuyến mãi nền tảng",
  shipping_fee_payable: "Phí vận chuyển",
};

/**
 * Translates internal double-entry ledger `account_code` values (e.g. `seller_pending:<shop_id>`)
 * into Vietnamese labels. Never leaks raw backend codes — unknown values map to "Khác".
 */
export function formatLedgerAccountLabel(accountCode: string | null | undefined): string {
  const normalized = (accountCode ?? "").trim().toLowerCase();
  if (!normalized) return "Khác";
  if (normalized === "seller_pending" || normalized.startsWith("seller_pending:")) {
    return "Tài khoản tạm giữ";
  }
  if (normalized === "seller_available" || normalized.startsWith("seller_available:")) {
    return "Tài khoản khả dụng";
  }
  if (normalized === "seller_payout_hold" || normalized.startsWith("seller_payout_hold:")) {
    return "Tạm giữ rút tiền";
  }
  if (normalized === "seller_fee_receivable" || normalized.startsWith("seller_fee_receivable:")) {
    return "Công nợ phí trả hàng";
  }
  return LEDGER_ACCOUNT_EXACT_LABELS[normalized] ?? "Khác";
}

const LEDGER_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ORDER_CODE_IN_DESC_RE = /\b((?:NM|ORD)-[A-Z0-9-]+)\b/i;

/**
 * Formats a seller ledger `reference_id` for display without exposing raw 36-char UUIDs.
 * When `reference_id` is a UUID and `description` already contains a human order code (`NM-...`),
 * displays that order code; otherwise shows a compact 8-char code `#xxxxxxxx`.
 */
export function formatSellerLedgerReferenceId(
  referenceId: string | null | undefined,
  description?: string | null
): string {
  const cleanId = (referenceId ?? "").trim();
  if (!cleanId) return "";
  if (!LEDGER_UUID_RE.test(cleanId)) {
    return cleanId;
  }
  const match = ORDER_CODE_IN_DESC_RE.exec((description ?? "").trim());
  if (match?.[1]) {
    return match[1].toUpperCase();
  }
  return `#${cleanId.slice(0, 8)}`;
}

const LEDGER_REFERENCE_TYPE_LABELS: Record<string, string> = {
  payment_vietqr: "Thanh toán VietQR",
  payment_cod: "Thanh toán COD",
  payment_zalopay: "Thanh toán ZaloPay",
  escrow_settle: "Ghi nhận tiền đơn hàng",
  escrow_release: "Giải ngân đơn hàng",
  refund: "Hoàn tiền",
  refund_settle: "Đối soát hoàn tiền",
  reconciliation_refund: "Hoàn tiền đối soát",
  payout: "Chi trả rút tiền",
  payout_hold: "Tạm giữ rút tiền",
  payout_reject: "Hoàn tiền từ chối rút",
  cod_reconcile: "Đối soát COD",
  return_shipping_fee: "Phí vận chuyển trả hàng",
  direct_settle: "Phí đơn hàng khách chuyển khoản thẳng",
  direct_refund: "Cửa hàng tự hoàn tiền",
  direct_return_fee: "Phí vận chuyển trả hàng",
};

/**
 * Translates internal double-entry ledger `reference_type` values into Vietnamese labels.
 * Empty input returns `""` so callers can fall back to `EMPTY_DASH` or account label;
 * non-empty unknown backend codes map to "Khác" so raw codes never surface in UI.
 */
export function formatLedgerReferenceTypeLabel(referenceType: string | null | undefined): string {
  const normalized = (referenceType ?? "").trim().toLowerCase();
  if (!normalized) return "";
  return LEDGER_REFERENCE_TYPE_LABELS[normalized] ?? "Khác";
}

export function mintClientPayoutIdempotencyKey(uuidFn?: () => string): string {
  const randomPart =
    uuidFn?.() ??
    (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
  return `payout-${randomPart}`;
}

export type SellerPayoutReadiness =
  | { ready: true }
  | {
      ready: false;
      reason: "no_bank" | "bank_unverified" | "bank_locked" | "pending_exists" | "zero_balance";
    };

export function evaluateSellerPayoutReadiness(input: {
  bankAccountStatus: string | null | undefined;
  isPayoutLocked: boolean;
  availableVnd: number;
  payoutPendingVnd: number;
  hasPendingPayoutRow: boolean;
}): SellerPayoutReadiness {
  const status = (input.bankAccountStatus ?? "").trim().toUpperCase();
  if (!status) {
    return { ready: false, reason: "no_bank" };
  }
  if (status !== "VERIFIED") {
    return { ready: false, reason: "bank_unverified" };
  }
  if (input.isPayoutLocked) {
    return { ready: false, reason: "bank_locked" };
  }
  if (input.hasPendingPayoutRow || input.payoutPendingVnd > 0) {
    return { ready: false, reason: "pending_exists" };
  }
  if (input.availableVnd <= 0) {
    return { ready: false, reason: "zero_balance" };
  }
  return { ready: true };
}

type SettledDeductionOrder = Pick<GwSellerOrder, "status"> & Partial<GwSellerOrder>;

/**
 * Sums seller deductions strictly for `COMPLETED` orders (the exact orders settled into
 * `total_earned_vnd` on `order.completed`), keeping card metric and hint in one scope (manager-11).
 */
export function summarizeSellerSettledDeductions(orders: readonly SettledDeductionOrder[]): {
  orderCount: number;
  deductionsVnd: number;
} {
  let orderCount = 0;
  let deductionsVnd = 0;
  for (const order of orders) {
    if ((order.status ?? "").trim().toUpperCase() !== "COMPLETED") continue;
    orderCount += 1;
    deductionsVnd += computeSellerOrderDeductions(order as GwSellerOrder);
  }
  return { orderCount, deductionsVnd };
}

export const SELLER_TOTAL_EARNED_DEFAULT_HINT = "Tổng tiền từ các đơn hoàn tất đã ghi sổ";

/**
 * Extracts exact shop-wide `COMPLETED` order count from gateway `status_counts`.
 * Returns `null` when `status_counts` is absent or empty so callers can distinguish
 * a missing status breakdown from an explicit zero count.
 */
export function extractCompletedOrderCount(
  statusCounts: ReadonlyArray<{ status?: string | null; count?: number | null }> | null | undefined
): number | null {
  if (!Array.isArray(statusCounts) || statusCounts.length === 0) {
    return null;
  }
  let completed = 0;
  for (const row of statusCounts) {
    const status = (row?.status ?? "")
      .trim()
      .toUpperCase()
      .replace(/^ORDER_STATUS_/, "");
    if (status === "COMPLETED") {
      const count =
        typeof row?.count === "number" && Number.isFinite(row.count)
          ? Math.max(0, Math.trunc(row.count))
          : 0;
      completed += count;
    }
  }
  return completed;
}

export interface SellerTotalEarnedHintInput {
  orders: readonly SettledDeductionOrder[];
  /** Exact shop-wide COMPLETED count from `status_counts`, or `null`/`undefined` when unavailable. */
  completedTotal?: number | null;
  /** Total orders across all statuses (`ordersRes.data.total`), used when `completedTotal` is absent. */
  ordersTotal?: number | null;
}

export type SellerTotalEarnedHint =
  | {
      kind: "deductions";
      orderCount: number;
      deductionsVnd: number;
      text: string;
    }
  | {
      kind: "count_only";
      orderCount: number;
      text: string;
    }
  | {
      kind: "default";
      text: string;
    };

/**
 * Resolves the hint line under "Tổng thu tích lũy" on `/seller/finance` (L-20):
 * - When exact `completedTotal` is known and all completed orders are present in `orders`,
 *   keeps the exact deduction summary `"Chiết khấu & phí (N đơn hoàn tất): <VND>"`.
 * - When `completedTotal` exceeds the loaded sample (truncated 100-order window), omits the
 *   misleading sample fee sum and displays only the true count `"{completedTotal} đơn hoàn tất"`.
 * - When `status_counts` is unavailable (`completedTotal == null`), preserves previous behavior
 *   only if the sample is complete (`ordersTotal <= orders.length`); otherwise falls back to the
 *   neutral default hint without claiming a partial count.
 */
export function resolveSellerTotalEarnedHint(
  input: SellerTotalEarnedHintInput
): SellerTotalEarnedHint {
  const sample = summarizeSellerSettledDeductions(input.orders);
  const hasExactCompleted =
    typeof input.completedTotal === "number" &&
    Number.isFinite(input.completedTotal) &&
    input.completedTotal >= 0;

  if (hasExactCompleted) {
    const exactCompleted = Math.trunc(input.completedTotal!);
    if (exactCompleted === 0) {
      return { kind: "default", text: SELLER_TOTAL_EARNED_DEFAULT_HINT };
    }
    if (sample.orderCount === exactCompleted) {
      return {
        kind: "deductions",
        orderCount: sample.orderCount,
        deductionsVnd: sample.deductionsVnd,
        text: `Chiết khấu & phí (${formatInt(sample.orderCount)} đơn hoàn tất): ${formatVnd(sample.deductionsVnd)}`,
      };
    }
    return {
      kind: "count_only",
      orderCount: exactCompleted,
      text: `${formatInt(exactCompleted)} đơn hoàn tất`,
    };
  }

  const hasKnownOrdersTotal =
    typeof input.ordersTotal === "number" &&
    Number.isFinite(input.ordersTotal) &&
    input.ordersTotal >= 0;
  const isTruncatedSample =
    hasKnownOrdersTotal && Math.trunc(input.ordersTotal!) > input.orders.length;

  if (isTruncatedSample || sample.orderCount === 0) {
    return { kind: "default", text: SELLER_TOTAL_EARNED_DEFAULT_HINT };
  }

  return {
    kind: "deductions",
    orderCount: sample.orderCount,
    deductionsVnd: sample.deductionsVnd,
    text: `Chiết khấu & phí (${formatInt(sample.orderCount)} đơn hoàn tất): ${formatVnd(sample.deductionsVnd)}`,
  };
}
