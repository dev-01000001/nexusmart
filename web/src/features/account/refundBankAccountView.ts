// Pure helpers for buyer refund legs, shared bank-account submission, and view modes (L10 / T27j).
// Safe for client components and `node --test` (type stripping).
import { formatVnd } from "../../lib/format.ts";
import { canSubmitBuyerRefundBankAccount, VN_BANK_OPTIONS } from "./orderMeta.ts";

export type RefundBankAccountMode = "form" | "received" | "readonly" | "none";

export interface RefundBankDraft {
  bankCode: string;
  accountNumber: string;
  accountName: string;
}

export interface RefundBankAccountPayload {
  bank_code: string;
  bank_account_number: string;
  bank_account_name: string;
}

export interface BuyerRefundLegLike {
  refund_id: string;
  order_id?: string | null;
  order_code?: string | null;
  amount_vnd: number;
  status?: string | null;
  idempotency_key?: string | null;
  bank_code?: string | null;
  bank_account_masked?: string | null;
  bank_account_name?: string | null;
  provider_m_refund_id?: string | null;
}

export interface BuyerOrderRefundsSummary<T extends BuyerRefundLegLike> {
  /** Primary order legs first, followed by address-surcharge legs (stable within each group). */
  legs: T[];
  totalCount: number;
  /** Integer VND sum of all active (non-FAILED, non-REJECTED) refund legs. */
  activeTotalVnd: number;
  /** VietQR / manual-bank legs still awaiting initial bank-account details from buyer. */
  pendingBankLegs: T[];
  /** Integer VND sum of `pendingBankLegs`. */
  pendingBankTotalVnd: number;
}

export interface RefundBankLegFailure {
  refundId: string;
  legLabel: string;
  amountVnd: number;
  message: string;
}

export interface SubmitRefundBankBatchResult<T extends BuyerRefundLegLike> {
  updatedById: Record<string, T>;
  succeededIds: string[];
  failed: RefundBankLegFailure[];
  allSucceeded: boolean;
  errorMessage: string | null;
}

const ADDRESS_SURCHARGE_PREFIX = "address-surcharge:";
const ADDRESS_SURCHARGE_REFUND_KEY_PREFIX = "address-surcharge-refund:";

export function isAddressSurchargeRefund(
  refund?: { order_id?: string | null; idempotency_key?: string | null } | null
): boolean {
  const oid = (refund?.order_id ?? "").trim().toLowerCase();
  if (oid.startsWith(ADDRESS_SURCHARGE_PREFIX)) {
    return true;
  }
  const key = (refund?.idempotency_key ?? "").trim().toLowerCase();
  return key.startsWith(ADDRESS_SURCHARGE_REFUND_KEY_PREFIX);
}

export function getBuyerRefundLegLabel(
  refund?: { order_id?: string | null; idempotency_key?: string | null } | null
): string {
  return isAddressSurchargeRefund(refund) ? "Hoàn phụ phí đổi địa chỉ" : "Hoàn tiền đơn hàng";
}

export function hasSavedRefundBankAccount(
  refund?: { bank_code?: string | null; bank_account_masked?: string | null } | null
): boolean {
  return Boolean((refund?.bank_code ?? "").trim() && (refund?.bank_account_masked ?? "").trim());
}

/**
 * Rebinds an `address-surcharge:<change_id>` refund leg to the verified parent `orderId` ONLY
 * when its `order_code` strictly matches the verified order's non-empty `order_code`.
 * Used by `POST /api/refunds/[id]/bank-account` before `verifySiteRefundAccess` checks `order_id`.
 */
export function bindSurchargeRefundToVerifiedOrder<
  T extends { order_id?: string | null; order_code?: string | null },
>(item: T, verifiedOrderId: string, verifiedOrderCode: string): T {
  const cleanOrderId = verifiedOrderId.trim();
  const cleanOrderCode = verifiedOrderCode.trim().toLowerCase();
  const itemOrderId = (item.order_id ?? "").trim();
  const itemOrderCode = (item.order_code ?? "").trim().toLowerCase();
  if (
    cleanOrderId &&
    cleanOrderCode &&
    itemOrderId.toLowerCase().startsWith(ADDRESS_SURCHARGE_PREFIX) &&
    itemOrderCode === cleanOrderCode
  ) {
    return { ...item, order_id: cleanOrderId };
  }
  return item;
}

function normalizeRefundStatusKey(rawStatus?: string | null): string {
  return (rawStatus ?? "")
    .trim()
    .toUpperCase()
    .replace(/^REFUND_STATUS_/, "");
}

export function summarizeBuyerOrderRefunds<T extends BuyerRefundLegLike>(
  refunds: ReadonlyArray<T>
): BuyerOrderRefundsSummary<T> {
  const primary: T[] = [];
  const surcharge: T[] = [];
  for (const rf of refunds) {
    if (isAddressSurchargeRefund(rf)) {
      surcharge.push(rf);
    } else {
      primary.push(rf);
    }
  }
  const legs = [...primary, ...surcharge];
  let activeTotalVnd = 0;
  const pendingBankLegs: T[] = [];
  let pendingBankTotalVnd = 0;

  for (const rf of legs) {
    const amount =
      typeof rf.amount_vnd === "number" && Number.isFinite(rf.amount_vnd) && rf.amount_vnd > 0
        ? Math.trunc(rf.amount_vnd)
        : 0;
    const statusKey = normalizeRefundStatusKey(rf.status);
    if (statusKey !== "FAILED" && statusKey !== "REJECTED") {
      activeTotalVnd += amount;
    }
    if (canSubmitBuyerRefundBankAccount(rf) && !hasSavedRefundBankAccount(rf)) {
      pendingBankLegs.push(rf);
      pendingBankTotalVnd += amount;
    }
  }

  return {
    legs,
    totalCount: legs.length,
    activeTotalVnd,
    pendingBankLegs,
    pendingBankTotalVnd,
  };
}

export async function submitRefundBankAccountForLegs<T extends BuyerRefundLegLike>(
  targetLegs: ReadonlyArray<T>,
  payload: RefundBankAccountPayload,
  submitOne: (leg: T, payload: RefundBankAccountPayload) => Promise<T | null | undefined>,
  formatError: (err: unknown) => string = (err) =>
    err instanceof Error && err.message.trim()
      ? err.message.trim()
      : "Không thể lưu tài khoản ngân hàng lúc này."
): Promise<SubmitRefundBankBatchResult<T>> {
  const updatedById: Record<string, T> = {};
  const succeededIds: string[] = [];
  const failed: RefundBankLegFailure[] = [];

  for (const leg of targetLegs) {
    try {
      const updated = await submitOne(leg, payload);
      if (updated && updated.refund_id) {
        updatedById[updated.refund_id] = updated;
      }
      succeededIds.push(leg.refund_id);
    } catch (err) {
      failed.push({
        refundId: leg.refund_id,
        legLabel: getBuyerRefundLegLabel(leg),
        amountVnd: Math.max(0, Math.trunc(leg.amount_vnd || 0)),
        message: formatError(err),
      });
    }
  }

  const allSucceeded = failed.length === 0 && succeededIds.length === targetLegs.length;
  let errorMessage: string | null = null;
  if (failed.length > 0) {
    const detail = failed
      .map((f) => `${f.legLabel} (${formatVnd(f.amountVnd)}): ${f.message}`)
      .join("; ");
    errorMessage =
      succeededIds.length > 0
        ? `Đã lưu tài khoản cho ${succeededIds.length}/${targetLegs.length} lệnh hoàn. Chưa lưu được cho ${detail}. Vui lòng thử lại.`
        : `Chưa lưu được tài khoản cho ${detail}. Vui lòng thử lại.`;
  }

  return {
    updatedById,
    succeededIds,
    failed,
    allSucceeded,
    errorMessage,
  };
}

export function resolveRefundBankAccountMode(input: {
  needsBank: boolean;
  hasAccount: boolean;
  editing: boolean;
}): RefundBankAccountMode {
  if (!input.needsBank) {
    return input.hasAccount ? "readonly" : "none";
  }
  if (!input.hasAccount || input.editing) {
    return "form";
  }
  return "received";
}

export function resolveRefundBankName(bankCode: string | null | undefined): string {
  const code = (bankCode ?? "").trim();
  if (!code) return "";
  const matched = VN_BANK_OPTIONS.find((opt) => opt.code.toUpperCase() === code.toUpperCase());
  return matched ? matched.label : code;
}

export function createRefundBankEditDraft(
  refund: { bank_code?: string | null; bank_account_name?: string | null } | null | undefined,
  fallbackAccountName?: string | null
): RefundBankDraft {
  const rawCode = (refund?.bank_code ?? "").trim();
  const matched = rawCode
    ? VN_BANK_OPTIONS.find((opt) => opt.code.toUpperCase() === rawCode.toUpperCase())
    : undefined;
  return {
    bankCode: matched ? matched.code : rawCode || VN_BANK_OPTIONS[0].code,
    accountNumber: "",
    accountName: (refund?.bank_account_name ?? "").trim() || (fallbackAccountName ?? "").trim(),
  };
}
