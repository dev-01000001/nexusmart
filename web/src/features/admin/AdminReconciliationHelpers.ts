// Pure validation helpers for Admin Reconciliation, Refunds & Needs-Review Orders (/admin/reconciliation).
// Zero I/O, zero DOM, safe for route handlers, client components, and Node tests.
import type {
  GatewayReconciliationAction,
  GatewayReconciliationQueueItem,
  GatewayRefund,
} from "../../lib/gateway-types.ts";
import { ApiError, getErrorMessage } from "../../lib/api.ts";
import { formatVnd } from "../../lib/format.ts";
import {
  isAmbiguousCheckoutSubmitError,
  resolveStableReferenceKey,
  type StableReferenceCache,
} from "../checkout/helpers.ts";
import { formatLedgerAccountLabel } from "../seller/SellerFinancePayoutHelpers.ts";
import { getAccountTypeLabelVi } from "./adminApiTypes.ts";
import type { ValidationResult } from "./adminComplaintsTypes.ts";
import { isValidAdminPathId } from "./AdminReturnsHelpers.ts";

export type { StableReferenceCache };

const IDEMPOTENCY_KEY_RE = /^[a-zA-Z0-9._:-]{4,128}$/;
const ADMIN_REFUND_ORDER_CODE_PREFIX_RE = /^nm-/i;

export function formatAdminRefundOrderLabel(refund: {
  order_code?: string | null;
  order_id?: string | null;
}): string {
  const code = (refund.order_code ?? "").trim();
  if (code) return code;
  const id = (refund.order_id ?? "").trim();
  return id ? id.slice(0, 10) : "";
}

export function buildAdminRefundOrderFilter(raw: string | null | undefined): {
  order_code?: string;
  order_id?: string;
} {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return {};
  if (ADMIN_REFUND_ORDER_CODE_PREFIX_RE.test(trimmed)) {
    return { order_code: trimmed };
  }
  return { order_id: trimmed };
}

/**
 * Builds a deterministic fingerprint for an admin money operation payload so the pinned
 * `Idempotency-Key` stays identical across retries of the same operation and rotates as soon
 * as any field changes.
 */
export function buildAdminMoneyFingerprint(
  scope: string,
  payload: Record<string, string | number | boolean | null | undefined>
): string {
  const sortedEntries = Object.keys(payload)
    .sort()
    .map((key) => {
      const raw = payload[key];
      const normalized = typeof raw === "string" ? raw.trim() : (raw ?? null);
      return [key, normalized] as const;
    });
  return JSON.stringify([scope.trim(), sortedEntries]);
}

/**
 * Returns true ONLY when the server definitively rejected the money mutation with a terminal 4xx
 * (e.g. 400/401/403/404/409 non-ABORTED/422), meaning no partial state is in flight and a fresh
 * `Idempotency-Key` should be minted on the next attempt. Ambiguous outcomes (network failure,
 * 5xx, 499, 408, 429, 409 ABORTED) return false so the caller keeps the pinned key.
 */
export function isDefinitiveAdminMoneyError(err: unknown): boolean {
  if (isAmbiguousCheckoutSubmitError(err)) {
    return false;
  }
  if (!err || typeof err !== "object") {
    return false;
  }
  const status = (err as { status?: unknown }).status;
  if (typeof status !== "number" || !Number.isFinite(status)) {
    return false;
  }
  return status >= 400 && status < 500 && status !== 408 && status !== 429 && status !== 499;
}

export function resolveAdminMoneyIdempotencyKey(input: {
  prefix: string;
  fingerprint: string;
  cache: StableReferenceCache | null;
  uuidFn?: () => string;
}): { key: string; cache: StableReferenceCache | null } {
  return resolveStableReferenceKey({
    prefix: input.prefix,
    fingerprint: input.fingerprint,
    cache: input.cache,
    uuidFn: input.uuidFn,
  });
}

export function nextAdminMoneyIdempotencyCacheAfterError(
  cache: StableReferenceCache | null,
  err: unknown
): StableReferenceCache | null {
  return isDefinitiveAdminMoneyError(err) ? null : cache;
}

export type AdminReconciliationAction = GatewayReconciliationAction | "REQUEST_TOPUP";

export const RECON_QUEUE_ACTIONS: readonly AdminReconciliationAction[] = [
  "ASSIGN",
  "REQUEST_TOPUP",
  "REFUND",
  "SUSPEND",
] as const;

export const RECONCILIATION_TOPUP_NOT_APPLICABLE_MESSAGE =
  "Giao dịch này không đủ điều kiện yêu cầu chuyển bù (không phải giao dịch chuyển thiếu hoặc đơn hàng không còn chờ thanh toán).";

export interface AdminReconciliationTopupPayment {
  payment_id: string;
  amount_vnd: number;
  method: string;
  qr_url?: string;
  qr_code?: string;
  pay_url?: string;
  expires_at?: string | null;
}

export type AdminReconciliationQueueItem = GatewayReconciliationQueueItem & {
  status?: string;
  shortfall_vnd?: number;
  topup_payment_id?: string;
};

export interface AdminResolveReconciliationResponse {
  item: AdminReconciliationQueueItem;
  refund?: GatewayRefund | null;
  topup_payment?: AdminReconciliationTopupPayment | null;
  already_resolved: boolean;
}

export interface ValidatedQueueResolveInput {
  action: AdminReconciliationAction;
  payment_id: string;
  note: string;
}

export interface ReconciliationQueueResolveOptions {
  hasExpectedPayment?: boolean;
}

export function getReconciliationQueueItemStatus(
  item: Pick<AdminReconciliationQueueItem, "resolution_status" | "status"> | null | undefined
): string {
  return ((item?.resolution_status ?? "").trim() || (item?.status ?? "").trim()).toLowerCase();
}

export function normalizeReconciliationQueueItem(
  item: AdminReconciliationQueueItem
): AdminReconciliationQueueItem {
  const normalizedStatus = getReconciliationQueueItemStatus(item);
  return {
    ...item,
    resolution_status: normalizedStatus || item.resolution_status || "",
    ...(item.status
      ? { status: item.status }
      : normalizedStatus
        ? { status: normalizedStatus }
        : {}),
  };
}

/**
 * Returns the integer VND shortfall for an underpayment queue item (0 when not underpaid).
 */
export function computeReconciliationShortfallVnd(
  item:
    | Pick<
        AdminReconciliationQueueItem,
        "expected_amount_vnd" | "actual_amount_vnd" | "shortfall_vnd"
      >
    | null
    | undefined
): number {
  if (!item) return 0;
  if (
    typeof item.shortfall_vnd === "number" &&
    Number.isFinite(item.shortfall_vnd) &&
    item.shortfall_vnd > 0
  ) {
    return Math.trunc(item.shortfall_vnd);
  }
  const expected =
    typeof item.expected_amount_vnd === "number" && Number.isFinite(item.expected_amount_vnd)
      ? Math.trunc(item.expected_amount_vnd)
      : 0;
  const actual =
    typeof item.actual_amount_vnd === "number" && Number.isFinite(item.actual_amount_vnd)
      ? Math.trunc(item.actual_amount_vnd)
      : 0;
  if (expected > 0 && actual > 0 && expected > actual) {
    return expected - actual;
  }
  return 0;
}

/**
 * Mirrors server `reconciliation_provider_matches_method` (`services/payment/src/domain.rs`):
 * `zalopay*` and `cod*` transfers cannot match a `VIETQR` payment for `REQUEST_TOPUP`.
 * All other providers (including `payment_gateway` fallback and empty provider) remain eligible
 * on the UI; the server still verifies `payment.method == "VIETQR"`.
 */
function isTopupIneligibleReconciliationProvider(provider: string | null | undefined): boolean {
  const normalized = (provider ?? "").trim().toLowerCase();
  return normalized.startsWith("zalopay") || normalized.startsWith("cod");
}

/**
 * Eligible for UC-A14 REQUEST_TOPUP when the item is a non-COD, non-ZaloPay underpayment linked to
 * an expected order payment (`actual_amount_vnd < expected_amount_vnd`).
 */
export function canRequestReconciliationTopup(
  item:
    | Pick<
        AdminReconciliationQueueItem,
        | "provider"
        | "expected_payment_id"
        | "expected_amount_vnd"
        | "actual_amount_vnd"
        | "shortfall_vnd"
        | "source_type"
      >
    | null
    | undefined
): boolean {
  if (!item) return false;
  if (isTopupIneligibleReconciliationProvider(item.provider)) return false;
  if (!(item.expected_payment_id ?? "").trim()) return false;
  if ((item.source_type ?? "").trim().toLowerCase() === "cod_file") return false;
  return computeReconciliationShortfallVnd(item) > 0;
}

export function isUnmatchedReconciliationRefund(
  action: string,
  expectedPaymentId?: string | null
): boolean {
  return action.trim().toUpperCase() === "REFUND" && !(expectedPaymentId ?? "").trim();
}

export function formatReconciliationQueueResolveToast(input: {
  action: AdminReconciliationAction;
  hasExpectedPayment: boolean;
  hasRefund: boolean;
  shortfallVnd?: number;
}): string {
  if (input.action === "REQUEST_TOPUP") {
    if (typeof input.shortfallVnd === "number" && input.shortfallVnd > 0) {
      return `Đã gửi yêu cầu chuyển bù ${formatVnd(Math.trunc(input.shortfallVnd))}.`;
    }
    return "Đã gửi yêu cầu chuyển bù cho khách hàng.";
  }
  if (input.action === "REFUND" && !input.hasExpectedPayment && !input.hasRefund) {
    return "Đã đánh dấu hoàn tiền.";
  }
  return "Đã cập nhật xử lý giao dịch không khớp.";
}

export interface ValidatedManualRefundInput {
  payment_id: string;
  order_id: string;
  amount_vnd: number;
  reason: string;
}

export interface ValidatedSettleRefundInput {
  provider_refund_id: string;
  note: string;
}

export interface ValidatedRefundDecisionInput {
  approve: boolean;
  note: string;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function validateIdempotencyKeyHeader(raw: string | null | undefined): string | null {
  const clean = (raw ?? "").trim();
  if (!IDEMPOTENCY_KEY_RE.test(clean)) return null;
  return clean;
}

export function validateReconciliationQueueResolveInput(
  input: unknown,
  options?: ReconciliationQueueResolveOptions
): ValidationResult<ValidatedQueueResolveInput> {
  const rec = asRecord(input);
  const rawAction = asString(rec.action).toUpperCase();
  if (!(RECON_QUEUE_ACTIONS as readonly string[]).includes(rawAction)) {
    return {
      ok: false,
      code: "INVALID_ACTION",
      message: "Hành động xử lý giao dịch lệch không hợp lệ.",
    };
  }
  const action = rawAction as AdminReconciliationAction;
  const paymentId = asString(rec.payment_id);
  if (action === "ASSIGN" && !isValidAdminPathId(paymentId)) {
    return {
      ok: false,
      code: "INVALID_PAYMENT_ID",
      message: "Vui lòng nhập mã giao dịch nội bộ hợp lệ để gán khớp.",
    };
  }
  if (action === "REQUEST_TOPUP" && !isValidAdminPathId(paymentId)) {
    return {
      ok: false,
      code: "INVALID_PAYMENT_ID",
      message: "Vui lòng chọn hoặc nhập mã giao dịch đơn hàng hợp lệ để yêu cầu chuyển bù.",
    };
  }
  if (paymentId && !isValidAdminPathId(paymentId)) {
    return {
      ok: false,
      code: "INVALID_PAYMENT_ID",
      message: "Mã giao dịch nội bộ không đúng định dạng.",
    };
  }

  const note = asString(rec.note);
  if (action === "REFUND" && options?.hasExpectedPayment === false && !note) {
    return {
      ok: false,
      code: "REFUND_TRANSFER_REF_REQUIRED",
      message: "Vui lòng nhập mã giao dịch chuyển trả trước khi đánh dấu hoàn tiền.",
    };
  }
  if (note.length > 1000) {
    return {
      ok: false,
      code: "NOTE_TOO_LONG",
      message: "Ghi chú xử lý không được vượt quá 1.000 ký tự.",
    };
  }

  return {
    ok: true,
    value: {
      action,
      payment_id: action === "ASSIGN" || action === "REQUEST_TOPUP" ? paymentId : "",
      note,
    },
  };
}

export function validateManualRefundInput(
  input: unknown
): ValidationResult<ValidatedManualRefundInput> {
  const rec = asRecord(input);
  const paymentId = asString(rec.payment_id);
  if (!isValidAdminPathId(paymentId)) {
    return {
      ok: false,
      code: "INVALID_PAYMENT_ID",
      message: "Mã thanh toán không hợp lệ.",
    };
  }
  const orderId = asString(rec.order_id);
  if (!isValidAdminPathId(orderId)) {
    return {
      ok: false,
      code: "INVALID_ORDER_ID",
      message: "Mã đơn hàng không hợp lệ.",
    };
  }
  const amount = rec.amount_vnd;
  if (typeof amount !== "number" || !Number.isInteger(amount) || amount <= 0) {
    return {
      ok: false,
      code: "INVALID_AMOUNT_VND",
      message: "Số tiền hoàn phải là số nguyên VND lớn hơn 0.",
    };
  }
  const reason = asString(rec.reason);
  if (reason.length < 3 || reason.length > 500) {
    return {
      ok: false,
      code: "INVALID_REASON",
      message: "Lý do hoàn tiền cần từ 3 đến 500 ký tự.",
    };
  }

  return {
    ok: true,
    value: {
      payment_id: paymentId,
      order_id: orderId,
      amount_vnd: amount,
      reason,
    },
  };
}

export function validateSettleRefundInput(
  input: unknown
): ValidationResult<ValidatedSettleRefundInput> {
  const rec = asRecord(input);
  const providerRefundId = asString(rec.provider_refund_id);
  if (providerRefundId.length < 2 || providerRefundId.length > 120) {
    return {
      ok: false,
      code: "INVALID_PROVIDER_REFUND_ID",
      message: "Mã giao dịch chuyển khoản hoàn tiền cần từ 2 đến 120 ký tự.",
    };
  }
  const note = asString(rec.note);
  if (note.length > 500) {
    return {
      ok: false,
      code: "NOTE_TOO_LONG",
      message: "Ghi chú tất toán không được vượt quá 500 ký tự.",
    };
  }
  return {
    ok: true,
    value: {
      provider_refund_id: providerRefundId,
      note,
    },
  };
}

export function validateRefundApprovalDecisionInput(
  input: unknown
): ValidationResult<ValidatedRefundDecisionInput> {
  const rec = asRecord(input);
  if (typeof rec.approve !== "boolean") {
    return {
      ok: false,
      code: "INVALID_DECISION",
      message: "Quyết định phê duyệt hoàn tiền không hợp lệ.",
    };
  }
  const note = asString(rec.note);
  if (!rec.approve && note.length < 4) {
    return {
      ok: false,
      code: "NOTE_REQUIRED",
      message: "Vui lòng nhập lý do từ chối phê duyệt (tối thiểu 4 ký tự).",
    };
  }
  if (note.length > 500) {
    return {
      ok: false,
      code: "NOTE_TOO_LONG",
      message: "Ghi chú phê duyệt không được vượt quá 500 ký tự.",
    };
  }
  return {
    ok: true,
    value: {
      approve: rec.approve,
      note,
    },
  };
}

export function validateResolveOrderReviewInput(
  input: unknown
): ValidationResult<{ note: string }> {
  const rec = asRecord(input);
  const note = asString(rec.note);
  if (note.length > 500) {
    return {
      ok: false,
      code: "NOTE_TOO_LONG",
      message: "Ghi chú rà soát đơn không được vượt quá 500 ký tự.",
    };
  }
  return { ok: true, value: { note } };
}

export interface ValidatedSellerPayoutDecisionInput {
  decision: "APPROVE" | "REJECT";
  reason: string;
}

export function validateSellerPayoutDecisionInput(
  input: unknown
): ValidationResult<ValidatedSellerPayoutDecisionInput> {
  const rec = asRecord(input);
  const decision = asString(rec.decision).toUpperCase();
  if (decision !== "APPROVE" && decision !== "REJECT") {
    return {
      ok: false,
      code: "INVALID_ARGUMENT",
      message: "Quyết định chi trả không hợp lệ.",
    };
  }
  const reason = asString(rec.reason);
  if (decision === "REJECT" && reason.length === 0) {
    return {
      ok: false,
      code: "INVALID_ARGUMENT",
      message: "Vui lòng nhập lý do từ chối yêu cầu rút tiền.",
    };
  }
  if (reason.length > 500) {
    return {
      ok: false,
      code: "INVALID_ARGUMENT",
      message: "Lý do không được vượt quá 500 ký tự.",
    };
  }
  return {
    ok: true,
    value: {
      decision,
      reason,
    },
  };
}

export const PAYOUT_BLOCKED_BY_FEE_DEBT_ADMIN_MESSAGE =
  "Không thể duyệt chi trả do cửa hàng còn công nợ phí trả hàng lớn hơn số dư khả dụng. Vui lòng từ chối yêu cầu rút tiền này để người bán gửi lại yêu cầu sau khi trừ công nợ.";

export const PAYOUT_FEE_DEBT_REJECT_REASON =
  "Cửa hàng còn công nợ phí trả hàng vượt quá số dư khả dụng. Vui lòng gửi lại yêu cầu rút tiền sau khi trừ công nợ.";

export interface ResolvedAdminPayoutDecisionError {
  code: string | null;
  message: string;
  requiresReject: boolean;
  suggestedRejectReason: string | null;
}

export function resolveAdminPayoutDecisionError(
  err: unknown,
  fallback = "Không thể cập nhật quyết định chi trả. Vui lòng thử lại."
): ResolvedAdminPayoutDecisionError {
  const rec =
    err && typeof err === "object" ? (err as { code?: unknown; message?: unknown }) : null;
  const code = typeof rec?.code === "string" ? rec.code.trim().toUpperCase() : "";
  const rawMessage = typeof rec?.message === "string" ? rec.message.trim() : "";
  const lower = rawMessage.toLowerCase();

  if (code === "PAYOUT_BLOCKED_BY_FEE_DEBT" || lower.includes("payout_blocked_by_fee_debt")) {
    const safeMessage =
      err instanceof ApiError && rawMessage && !lower.includes("payout_blocked_by_fee_debt")
        ? rawMessage
        : PAYOUT_BLOCKED_BY_FEE_DEBT_ADMIN_MESSAGE;
    return {
      code: "PAYOUT_BLOCKED_BY_FEE_DEBT",
      message: safeMessage,
      requiresReject: true,
      suggestedRejectReason: PAYOUT_FEE_DEBT_REJECT_REASON,
    };
  }

  return {
    code: err instanceof ApiError && code ? code : null,
    message: getErrorMessage(err, fallback),
    requiresReject: false,
    suggestedRejectReason: null,
  };
}

export function computePendingPayoutTotalVnd(
  items: ReadonlyArray<{ status: string; amount_vnd: number }>
): number {
  let sum = 0;
  for (const item of items) {
    if (
      item.status.toUpperCase() === "PENDING" &&
      Number.isFinite(item.amount_vnd) &&
      item.amount_vnd > 0
    ) {
      sum += Math.trunc(item.amount_vnd);
    }
  }
  return sum;
}

const CANONICAL_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AdminEscrowReleaseResponse {
  released: boolean;
  released_amount_vnd: number;
  already_released: boolean;
}

export function validateEscrowReleaseOrderId(input: unknown): ValidationResult<string> {
  const clean = asString(input);
  if (!CANONICAL_UUID_RE.test(clean)) {
    return {
      ok: false,
      code: "INVALID_ORDER_ID",
      message: "Vui lòng dán đúng mã định danh đơn hàng con (sao chép từ chi tiết đơn hàng).",
    };
  }
  return { ok: true, value: clean };
}

export const ESCROW_RELEASE_NOT_FOUND_MESSAGE =
  "Không tìm thấy đơn hàng con. Vui lòng nhập mã đơn hàng, không nhập mã thanh toán nhóm.";

export const ESCROW_RELEASE_CONFLICT_MESSAGE =
  "Đơn hàng hiện không ở trạng thái chờ giải ngân tiền ký quỹ (chưa hoàn tất, đã hủy hoặc đã hoàn tiền).";

export function formatEscrowReleaseToastMessage(
  result: AdminEscrowReleaseResponse,
  formatVndFn: (amountVnd: number) => string
): string {
  if (result.already_released) {
    return "Đơn hàng này đã được giải ngân trước đó.";
  }
  return `Đã giải ngân ${formatVndFn(result.released_amount_vnd)}.`;
}

export function mapEscrowReleaseErrorMessage(err: unknown, fallback: string): string {
  if (err && typeof err === "object") {
    const rec = err as { status?: unknown; code?: unknown; message?: unknown };
    const code = typeof rec.code === "string" ? rec.code.trim().toUpperCase() : "";
    if (rec.status === 404 || code === "NOT_FOUND") {
      return ESCROW_RELEASE_NOT_FOUND_MESSAGE;
    }
    if (rec.status === 409 || code === "FAILED_PRECONDITION" || code === "ALREADY_EXISTS") {
      if (typeof rec.message === "string" && rec.message.includes("hoàn tiền chờ phê duyệt")) {
        return rec.message.trim();
      }
      return ESCROW_RELEASE_CONFLICT_MESSAGE;
    }
  }
  return fallback;
}

const SELLER_LEDGER_PREFIX_LABELS: Record<string, string> = {
  seller_pending: "Chờ giải ngân",
  seller_available: "Khả dụng",
  seller_payout_hold: "Tạm giữ chi trả",
};

/** Extracts the shop ID suffix from shop-scoped ledger codes like `seller_pending:<shop_id>`. */
export function extractLedgerAccountShopId(accountCode: string | null | undefined): string | null {
  const raw = (accountCode ?? "").trim();
  const sep = raw.indexOf(":");
  if (sep <= 0) return null;
  const prefix = raw.slice(0, sep).toLowerCase();
  if (!(prefix in SELLER_LEDGER_PREFIX_LABELS)) return null;
  const shopId = raw.slice(sep + 1).trim();
  return shopId || null;
}

export interface AdminShopDisplay {
  label: string;
  shortId: string;
  fullId: string;
  hasName: boolean;
}

/**
 * Formats a shop identifier for admin reconciliation tables and dialogs.
 * Shows the shop name when available; otherwise displays an 8-char short code with full ID for tooltip.
 */
export function formatAdminShopDisplay(
  shopId: string | null | undefined,
  shopNames?: Readonly<Record<string, string>>
): AdminShopDisplay {
  const fullId = (shopId ?? "").trim();
  if (!fullId) {
    return { label: "Cửa hàng", shortId: "", fullId: "", hasName: false };
  }
  const shortId = fullId.slice(0, 8);
  const resolved = (shopNames?.[fullId] ?? "").trim();
  if (resolved) {
    return { label: resolved, shortId, fullId, hasName: true };
  }
  return { label: `Cửa hàng #${shortId}`, shortId, fullId, hasName: false };
}

export interface AdminLedgerAccountDisplay {
  label: string;
  subtitle: string | null;
  tooltip: string;
}

/**
 * Formats a double-entry ledger account for admin UI in Vietnamese.
 * Shop-scoped accounts render as `"Chờ giải ngân – <shop>"`, `"Khả dụng – <shop>"`,
 * or `"Tạm giữ chi trả – <shop>"` without leaking raw `seller_pending:<UUID>` codes.
 */
export function formatAdminLedgerAccountDisplay(
  accountCode: string | null | undefined,
  shopNames?: Readonly<Record<string, string>>
): AdminLedgerAccountDisplay {
  const raw = (accountCode ?? "").trim();
  const sep = raw.indexOf(":");
  if (sep > 0) {
    const prefix = raw.slice(0, sep).toLowerCase();
    const prefixLabel = SELLER_LEDGER_PREFIX_LABELS[prefix];
    const shopId = raw.slice(sep + 1).trim();
    if (prefixLabel && shopId) {
      const shop = formatAdminShopDisplay(shopId, shopNames);
      return {
        label: `${prefixLabel} – ${shop.label}`,
        subtitle: shop.hasName ? `Mã #${shop.shortId}` : null,
        tooltip: shop.fullId,
      };
    }
  }
  return {
    label: formatLedgerAccountLabel(raw),
    subtitle: null,
    tooltip: raw,
  };
}

export function filterAdminLedgerAccounts<T extends { account_code: string; account_type: string }>(
  accounts: readonly T[],
  query: string,
  accountTypeFilter: string,
  shopNames?: Readonly<Record<string, string>>
): T[] {
  const q = query.trim().toLowerCase();
  return accounts.filter((acc) => {
    if (accountTypeFilter !== "all" && acc.account_type.toUpperCase() !== accountTypeFilter) {
      return false;
    }
    if (!q) return true;
    const display = formatAdminLedgerAccountDisplay(acc.account_code, shopNames);
    return (
      display.label.toLowerCase().includes(q) ||
      formatLedgerAccountLabel(acc.account_code).toLowerCase().includes(q) ||
      getAccountTypeLabelVi(acc.account_type).toLowerCase().includes(q) ||
      acc.account_code.toLowerCase().includes(q) ||
      acc.account_type.toLowerCase().includes(q)
    );
  });
}

export interface ReconciliationQueueSearchable {
  id: string;
  provider?: string | null;
  provider_tx_id?: string | null;
  expected_payment_id?: string | null;
  order_ref?: string | null;
  expected_amount_vnd?: number | null;
  actual_amount_vnd?: number | null;
  notes?: string | null;
  tracking_code?: string | null;
}

function normalizeQueueSearchText(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/gi, "d")
    .toLowerCase()
    .trim();
}

function stripQueueSearchSeparators(raw: string): string {
  return normalizeQueueSearchText(raw).replace(/[^a-z0-9]/g, "");
}

/**
 * Client-side filter for the loaded page of reconciliation mismatch items (UC-A14).
 * Gateway `GET /api/v1/admin/reconciliation/queue` currently only filters by `status`,
 * so UI filters loaded rows by amount (formatted/raw VND), Vietnamese phone (0 / +84),
 * or approximate order / tracking / provider reference code.
 */
export function filterReconciliationQueueItems<T extends ReconciliationQueueSearchable>(
  items: readonly T[],
  query: string
): T[] {
  const trimmed = query.trim();
  if (!trimmed) return [...items];

  const normalizedQuery = normalizeQueueSearchText(trimmed);
  const compactQuery = stripQueueSearchSeparators(trimmed);
  const queryDigits = trimmed.replace(/\D/g, "");
  const isNumericLike = queryDigits.length > 0 && /^[\d\s.,+\-()đ₫vnd]+$/i.test(trimmed);

  const phoneVariants: string[] = [];
  if (queryDigits.length >= 6) {
    phoneVariants.push(queryDigits);
    if (queryDigits.startsWith("84") && queryDigits.length >= 9) {
      phoneVariants.push(`0${queryDigits.slice(2)}`);
    } else if (queryDigits.startsWith("0") && queryDigits.length >= 9) {
      phoneVariants.push(`84${queryDigits.slice(1)}`);
    }
  }

  return items.filter((item) => {
    const textFields = [
      item.order_ref,
      item.tracking_code,
      item.provider_tx_id,
      item.expected_payment_id,
      item.notes,
      item.provider,
      item.id,
    ].filter((v): v is string => typeof v === "string" && v.trim().length > 0);

    for (const field of textFields) {
      const normalizedField = normalizeQueueSearchText(field);
      if (normalizedField.includes(normalizedQuery)) return true;
      if (compactQuery.length >= 2 && stripQueueSearchSeparators(field).includes(compactQuery)) {
        return true;
      }
      if (phoneVariants.length > 0) {
        const fieldDigits = field.replace(/\D/g, "");
        if (fieldDigits && phoneVariants.some((variant) => fieldDigits.includes(variant))) {
          return true;
        }
      }
    }

    if (isNumericLike) {
      const expectedStr =
        typeof item.expected_amount_vnd === "number" ? String(item.expected_amount_vnd) : "";
      const actualStr =
        typeof item.actual_amount_vnd === "number" ? String(item.actual_amount_vnd) : "";
      if (expectedStr.includes(queryDigits) || actualStr.includes(queryDigits)) {
        return true;
      }
    }

    return false;
  });
}

const PHONE_SUFFIX_RE = /^\d{4,10}$/;
const ORDER_CODE_PREFIX_RE = /^[A-Za-z0-9_-]{1,64}$/;

export interface ValidatedAdminOrdersLookupParams {
  amount_vnd?: string;
  buyer_phone_suffix?: string;
  order_code_prefix?: string;
  storefront_shop_id?: string;
}

export function isValidReconciliationRunId(raw: string | null | undefined): boolean {
  return CANONICAL_UUID_RE.test((raw ?? "").trim());
}

export function validateAdminOrdersLookupParams(input: {
  amount_vnd?: string | null;
  buyer_phone_suffix?: string | null;
  order_code_prefix?: string | null;
  storefront_shop_id?: string | null;
}): ValidationResult<ValidatedAdminOrdersLookupParams> {
  const out: ValidatedAdminOrdersLookupParams = {};

  const rawAmount = (input.amount_vnd ?? "").trim();
  if (rawAmount) {
    if (!/^\d+$/.test(rawAmount)) {
      return {
        ok: false,
        code: "INVALID_AMOUNT_VND",
        message: "Số tiền cần tìm phải là số nguyên VND dương.",
      };
    }
    const parsed = Number(rawAmount);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
      return {
        ok: false,
        code: "INVALID_AMOUNT_VND",
        message: "Số tiền cần tìm phải là số nguyên VND dương.",
      };
    }
    out.amount_vnd = String(parsed);
  }

  const rawPhone = (input.buyer_phone_suffix ?? "").trim();
  if (rawPhone) {
    if (!PHONE_SUFFIX_RE.test(rawPhone)) {
      return {
        ok: false,
        code: "INVALID_PHONE_SUFFIX",
        message: "Số cuối điện thoại phải gồm từ 4 đến 10 chữ số.",
      };
    }
    out.buyer_phone_suffix = rawPhone;
  }

  const rawPrefix = (input.order_code_prefix ?? "").trim();
  if (rawPrefix) {
    if (!ORDER_CODE_PREFIX_RE.test(rawPrefix)) {
      return {
        ok: false,
        code: "INVALID_ORDER_CODE_PREFIX",
        message:
          "Mã đơn hàng chỉ gồm chữ cái, chữ số, dấu gạch ngang hoặc gạch dưới (tối đa 64 ký tự).",
      };
    }
    out.order_code_prefix = rawPrefix;
  }

  const rawStorefrontShopId = (input.storefront_shop_id ?? "").trim();
  if (rawStorefrontShopId) {
    if (!isValidAdminPathId(rawStorefrontShopId)) {
      return {
        ok: false,
        code: "INVALID_FILTER",
        message: "Mã cửa hàng lọc đơn không hợp lệ.",
      };
    }
    out.storefront_shop_id = rawStorefrontShopId;
  }

  return { ok: true, value: out };
}

export function buildAssignOrderLookupQuery(input: {
  amount?: string;
  phoneSuffix?: string;
  orderCodePrefix?: string;
}): ValidationResult<ValidatedAdminOrdersLookupParams> {
  const rawAmount = (input.amount ?? "").trim();
  const normalizedAmount = rawAmount ? rawAmount.replace(/[\s.,₫đ]+/gi, "") : "";
  const phoneSuffix = (input.phoneSuffix ?? "").trim();
  const orderCodePrefix = (input.orderCodePrefix ?? "").trim();

  if (!normalizedAmount && !phoneSuffix && !orderCodePrefix) {
    return {
      ok: false,
      code: "EMPTY_LOOKUP",
      message: "Nhập số tiền, 4 số cuối số điện thoại hoặc mã đơn hàng để tìm kiếm.",
    };
  }

  return validateAdminOrdersLookupParams({
    amount_vnd: normalizedAmount || undefined,
    buyer_phone_suffix: phoneSuffix || undefined,
    order_code_prefix: orderCodePrefix || undefined,
  });
}
