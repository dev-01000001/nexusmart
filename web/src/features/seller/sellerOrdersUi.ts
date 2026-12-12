// Pure UI helpers for Seller Orders & Order Detail (L2, L6, C2, C3, C4, C6).
// Zero React/Next runtime imports so unit tests can import directly under `node --test`.

import type { SellerOrderStatusCount } from "../../lib/a8-types.ts";
import { formatInt } from "../../lib/format.ts";
import { canSellerConfirmOrder } from "./types.ts";

export const SELLER_ORDERS_DEFAULT_PAGE_SIZE = 20;
export const SELLER_ORDERS_MAX_BATCH_SIZE = 50;
export const SELLER_ORDERS_FILTER_DESKTOP_MEDIA_QUERY = "(min-width: 768px)";

// ============================================================================
// L2: Bulk confirm eligible orders, button state, dialog copy & toast
// ============================================================================

export interface ConfirmableOrderCandidate {
  status?: string | null;
  shipment_job_status?: string | null;
}

/**
 * Returns only the orders that will actually transition from CONFIRMED -> PREPARING
 * when POST /api/seller/orders/{id}/confirm is invoked (matches `canSellerConfirmOrder`).
 */
export function selectConfirmableOrders<T extends ConfirmableOrderCandidate>(
  orders: readonly T[]
): T[] {
  return orders.filter((o) =>
    canSellerConfirmOrder(o.status ?? "", o.shipment_job_status ?? undefined)
  );
}

export interface BulkConfirmButtonState {
  count: number;
  visible: boolean;
  label: string;
  disabled: boolean;
}

export function getBulkConfirmButtonState(
  orders: readonly ConfirmableOrderCandidate[],
  busy = false
): BulkConfirmButtonState {
  const count = selectConfirmableOrders(orders).length;
  return {
    count,
    visible: count > 0,
    label: busy ? "Đang cập nhật..." : `Chuẩn bị ${formatInt(count)} đơn`,
    disabled: busy || count === 0,
  };
}

export interface BulkConfirmDialogCopy {
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel: string;
}

export function buildBulkConfirmDialogCopy(
  count: number,
  scope: "page" | "selected" = "page"
): BulkConfirmDialogCopy {
  const safeCount = Math.max(0, Math.trunc(count || 0));
  const formattedCount = formatInt(safeCount);
  const scopePhrase = scope === "selected" ? "đã chọn" : "trên trang này";
  return {
    title: `Chuẩn bị ${formattedCount} đơn hàng?`,
    description: `${formattedCount} đơn Đã xác nhận ${scopePhrase} sẽ chuyển sang Đang chuẩn bị. Khách hàng sẽ nhận thông báo.`,
    confirmLabel: "Chuẩn bị hàng",
    cancelLabel: "Hủy",
  };
}

const MAX_FAILED_CODES_IN_TOAST = 5;

export function formatBulkConfirmToast(result: {
  succeededCount: number;
  failedOrderCodes: readonly string[];
}): string {
  const ok = Math.max(0, Math.trunc(result.succeededCount || 0));
  const failedCodes = result.failedOrderCodes.map((code) => code.trim()).filter(Boolean);
  const failCount = failedCodes.length;
  if (failCount === 0) {
    return `Đã chuẩn bị ${formatInt(ok)} đơn.`;
  }
  const visibleCodes = failedCodes.slice(0, MAX_FAILED_CODES_IN_TOAST).join(", ");
  const overflowSuffix =
    failCount > MAX_FAILED_CODES_IN_TOAST
      ? ` và ${formatInt(failCount - MAX_FAILED_CODES_IN_TOAST)} đơn khác`
      : "";
  return `Đã chuẩn bị ${formatInt(ok)} đơn, ${formatInt(failCount)} đơn lỗi (${visibleCodes}${overflowSuffix}).`;
}

// ============================================================================
// L6: Shipping label print eligibility (PREPARING or SHIPPING + tracking_code)
// ============================================================================

const PRINTABLE_SHIPPING_LABEL_STATUSES = new Set(["PREPARING", "SHIPPING"]);

/**
 * Only PREPARING and SHIPPING orders with a non-empty tracking code may print a forward shipping label.
 * Cancelled, delivered, completed, pending, confirmed, and returned orders must never show print actions.
 */
export function canPrintShippingLabel(
  status: string | null | undefined,
  trackingCode: string | null | undefined
): boolean {
  const normalizedStatus = (status ?? "")
    .trim()
    .toUpperCase()
    .replace(/^ORDER_STATUS_/, "");
  if (!PRINTABLE_SHIPPING_LABEL_STATUSES.has(normalizedStatus)) {
    return false;
  }
  return Boolean((trackingCode ?? "").trim());
}

export function collectPrintableBatchTrackingCodes(
  orders: ReadonlyArray<{ status?: string | null; tracking_code?: string | null }>,
  maxItems = SELLER_ORDERS_MAX_BATCH_SIZE
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const ord of orders) {
    if (!canPrintShippingLabel(ord.status, ord.tracking_code)) continue;
    const code = (ord.tracking_code ?? "").trim();
    if (!code || seen.has(code)) continue;
    seen.add(code);
    out.push(code);
    if (out.length >= maxItems) break;
  }
  return out;
}

// ============================================================================
// C2: Active filter counter & toggle button label
// ============================================================================

export function countActiveOrderFilters(input: {
  keyword?: string | null;
  carrierCode?: string | null;
  paymentMethod?: string | null;
  salesChannel?: string | null;
  dueBeforeDate?: string | null;
}): number {
  let count = 0;
  if ((input.keyword ?? "").trim()) count += 1;
  const carrier = (input.carrierCode ?? "").trim();
  if (carrier && carrier.toLowerCase() !== "all") count += 1;
  const payment = (input.paymentMethod ?? "").trim().toUpperCase();
  if (payment && payment !== "ALL") count += 1;
  if ((input.salesChannel ?? "").trim()) count += 1;
  if ((input.dueBeforeDate ?? "").trim()) count += 1;
  return count;
}

export function formatOrderFilterButtonLabel(activeCount: number): string {
  const safeCount = Math.max(0, Math.trunc(activeCount || 0));
  return safeCount > 0 ? `Bộ lọc (${formatInt(safeCount)})` : "Bộ lọc";
}

// ============================================================================
// C3: Split status tabs (PENDING_PAYMENT, CANCELLED, RETURNS) & URL/API mapping
// ============================================================================

export type SellerOrderTabKey =
  | "all"
  | "CONFIRMED"
  | "PREPARING"
  | "SHIPPING"
  | "DONE"
  | "PENDING_PAYMENT"
  | "CANCELLED"
  | "RETURNS";

export const SELLER_ORDER_DONE_STATUSES = ["DELIVERED", "COMPLETED"] as const;
export const SELLER_ORDER_RETURN_STATUSES = ["RETURN_REQUESTED", "RETURNED"] as const;

const KNOWN_STATUS_TAB_MAP: Readonly<Record<string, Exclude<SellerOrderTabKey, "all">>> = {
  PENDING: "PENDING_PAYMENT",
  PENDING_PAYMENT: "PENDING_PAYMENT",
  CONFIRMED: "CONFIRMED",
  PREPARING: "PREPARING",
  SHIPPING: "SHIPPING",
  DELIVERED: "DONE",
  COMPLETED: "DONE",
  CANCELLED: "CANCELLED",
  CANCELED: "CANCELLED",
  RETURN_REQUESTED: "RETURNS",
  RETURNED: "RETURNS",
};

/**
 * Maps URL `?status=` query values (current + legacy aliases from contract.md §3)
 * onto the 8 Seller Orders tab keys.
 */
export function mapStatusParamToFilter(rawStatus: string | null | undefined): SellerOrderTabKey {
  const trimmed = (rawStatus ?? "").trim();
  if (!trimmed) return "all";
  const upper = trimmed.toUpperCase();
  const lower = trimmed.toLowerCase();

  if (upper === "CONFIRMED" || lower === "cho_xac_nhan") return "CONFIRMED";
  if (upper === "PREPARING" || lower === "dang_chuan_bi") return "PREPARING";
  if (upper === "SHIPPING" || lower === "dang_giao") return "SHIPPING";
  if (upper === "DONE" || upper === "DELIVERED" || upper === "COMPLETED") return "DONE";
  if (upper === "PENDING_PAYMENT" || upper === "PENDING") return "PENDING_PAYMENT";
  if (upper === "CANCELLED" || upper === "CANCELED" || lower === "tra_huy") {
    return "CANCELLED";
  }
  if (upper === "RETURNS" || upper === "RETURN_REQUESTED" || upper === "RETURNED") {
    return "RETURNS";
  }
  if (upper === "OTHER") return "all";
  return "all";
}

/**
 * Builds the BFF query string for GET /api/seller/orders.
 * Translates UI tab keys to real gateway `OrderStatus` enum values (`PENDING_PAYMENT` -> `PENDING`,
 * `RETURNS` -> `RETURN_REQUESTED,RETURNED`, `DONE` -> `DELIVERED,COMPLETED`).
 */
export function buildSellerOrdersApiQuery(params: {
  page: number;
  pageSize?: number;
  filter: SellerOrderTabKey;
  carrierCode?: string;
  paymentMethod?: string;
  salesChannel?: string;
  keyword?: string;
  dueBeforeDate?: string;
  includeStatusCounts?: boolean;
}): string {
  const qs = new URLSearchParams();
  qs.set("page", String(Math.max(1, Math.trunc(params.page || 1))));
  qs.set(
    "page_size",
    String(
      Math.max(
        1,
        Math.min(
          SELLER_ORDERS_MAX_BATCH_SIZE,
          Math.trunc(params.pageSize ?? SELLER_ORDERS_DEFAULT_PAGE_SIZE)
        )
      )
    )
  );

  switch (params.filter) {
    case "CONFIRMED":
    case "PREPARING":
    case "SHIPPING":
    case "CANCELLED":
      qs.set("status", params.filter);
      break;
    case "PENDING_PAYMENT":
      qs.set("status", "PENDING");
      break;
    case "DONE":
      qs.set("statuses", SELLER_ORDER_DONE_STATUSES.join(","));
      break;
    case "RETURNS":
      qs.set("statuses", SELLER_ORDER_RETURN_STATUSES.join(","));
      break;
    default:
      break;
  }

  const carrier = (params.carrierCode ?? "").trim();
  if (carrier && carrier.toLowerCase() !== "all") {
    qs.set("carrier_code", carrier);
  }

  const payment = (params.paymentMethod ?? "").trim().toUpperCase();
  if (payment && payment !== "ALL") {
    qs.set("payment_method", payment);
  }

  const salesChannel = (params.salesChannel ?? "").trim().toUpperCase();
  if (salesChannel === "MARKETPLACE" || salesChannel === "STOREFRONT") {
    qs.set("sales_channel", salesChannel);
  }

  const keyword = (params.keyword ?? "").trim();
  if (keyword) {
    qs.set("keyword", keyword);
  }

  const dueDate = (params.dueBeforeDate ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
    qs.set("due_before", `${dueDate}T23:59:59+07:00`);
  }

  if (params.includeStatusCounts !== false) {
    qs.set("include_status_counts", "true");
  }

  return qs.toString();
}

export function aggregateSellerOrderTabCounts(
  statusCounts: readonly SellerOrderStatusCount[] | null | undefined,
  fallbackTotal = 0
): Record<SellerOrderTabKey, number> {
  const out: Record<SellerOrderTabKey, number> = {
    all: 0,
    CONFIRMED: 0,
    PREPARING: 0,
    SHIPPING: 0,
    DONE: 0,
    PENDING_PAYMENT: 0,
    CANCELLED: 0,
    RETURNS: 0,
  };

  if (!Array.isArray(statusCounts) || statusCounts.length === 0) {
    out.all = Math.max(0, Math.trunc(fallbackTotal));
    return out;
  }

  for (const row of statusCounts) {
    const count = Math.max(0, Math.trunc(row?.count ?? 0));
    const st = (row?.status ?? "")
      .trim()
      .toUpperCase()
      .replace(/^ORDER_STATUS_/, "");
    out.all += count;
    const bucket = KNOWN_STATUS_TAB_MAP[st];
    if (bucket) {
      out[bucket] += count;
    }
  }
  return out;
}

// ============================================================================
// C4: Structured cancel order reason builder (RadioGroup + note, max 500 chars)
// ============================================================================

export const SELLER_CANCEL_REASON_MIN_LENGTH = 3;
export const SELLER_CANCEL_REASON_MAX_LENGTH = 500;
export const SELLER_CANCEL_REASON_OTHER = "OTHER" as const;

export const SELLER_CANCEL_REASON_OPTIONS = [
  { value: "Hết hàng", label: "Hết hàng" },
  { value: "Khách hàng yêu cầu hủy", label: "Khách hàng yêu cầu hủy" },
  { value: "Không liên lạc được khách hàng", label: "Không liên lạc được khách hàng" },
  {
    value: "Sai giá hoặc sai thông tin sản phẩm",
    label: "Sai giá hoặc sai thông tin sản phẩm",
  },
  { value: SELLER_CANCEL_REASON_OTHER, label: "Lý do khác" },
] as const;

export type SellerCancelReasonChoice = (typeof SELLER_CANCEL_REASON_OPTIONS)[number]["value"];

export function isOtherCancelReasonChoice(choice: string | null | undefined): boolean {
  const clean = (choice ?? "").trim();
  return clean === SELLER_CANCEL_REASON_OTHER || clean === "Lý do khác";
}

/**
 * Formats the final `reason` string sent to POST /api/seller/orders/{id}/cancel:
 * - Preset option without note -> "<option>"
 * - Preset option with note -> "<option>: <note>"
 * - "OTHER" ("Lý do khác") -> "<note>"
 * Always trimmed and capped at 500 characters to match the BFF contract.
 */
export function buildSellerCancelReason(
  choice: string | null | undefined,
  note?: string | null
): string {
  const selected = (choice ?? "").trim();
  if (!selected) return "";
  const cleanNote = (note ?? "").trim();
  if (isOtherCancelReasonChoice(selected)) {
    return cleanNote.slice(0, SELLER_CANCEL_REASON_MAX_LENGTH);
  }
  if (!cleanNote) {
    return selected.slice(0, SELLER_CANCEL_REASON_MAX_LENGTH);
  }
  return `${selected}: ${cleanNote}`.slice(0, SELLER_CANCEL_REASON_MAX_LENGTH);
}

export type SellerCancelReasonValidation =
  { ok: true; reason: string } | { ok: false; error: string };

export function validateSellerCancelReason(
  choice: string | null | undefined,
  note?: string | null
): SellerCancelReasonValidation {
  const selected = (choice ?? "").trim();
  if (!selected) {
    return { ok: false, error: "Vui lòng chọn lý do hủy đơn hàng." };
  }
  const reason = buildSellerCancelReason(selected, note);
  if (reason.length < SELLER_CANCEL_REASON_MIN_LENGTH) {
    return {
      ok: false,
      error: "Vui lòng nhập lý do hủy đơn hàng (tối thiểu 3 ký tự).",
    };
  }
  return { ok: true, reason };
}

// ============================================================================
// C6: URL query synchronization for `/seller/orders?q=...&status=...`
// ============================================================================

export function readOrderQueryParam(rawQ: string | null | undefined): string {
  return (rawQ ?? "").trim();
}

export function buildSellerOrdersUrl(
  pathname: string,
  currentSearch: string,
  updates: {
    q?: string;
    status?: SellerOrderTabKey;
    salesChannel?: string;
  }
): string {
  const params = new URLSearchParams(currentSearch);

  if (updates.q !== undefined) {
    const cleanQ = updates.q.trim();
    if (cleanQ) {
      params.set("q", cleanQ);
    } else {
      params.delete("q");
    }
  }

  if (updates.status !== undefined) {
    if (updates.status === "all") {
      params.delete("status");
    } else {
      params.set("status", updates.status);
    }
  }

  if (updates.salesChannel !== undefined) {
    const cleanChannel = updates.salesChannel.trim();
    if (cleanChannel) {
      params.set("sales_channel", cleanChannel);
    } else {
      params.delete("sales_channel");
    }
  }

  const qs = params.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

// ============================================================================
// In-place post-ship update & temporary pinning (4-click order fulfillment)
// ============================================================================

export interface ShippedOrderLike {
  id: string;
  status: string;
  tracking_code?: string;
  label_url?: string;
  shipment_job_status?: string;
}

export interface PinnedShippedOrder<T extends ShippedOrderLike> {
  order: T;
  index: number;
}

export function buildOrdersViewKey(input: {
  page: number;
  filter: SellerOrderTabKey;
  carrierCode?: string;
  paymentMethod?: string;
  salesChannel?: string;
  keyword?: string;
  dueBeforeDate?: string;
}): string {
  return JSON.stringify([
    Math.max(1, Math.trunc(input.page || 1)),
    input.filter,
    (input.carrierCode ?? "").trim(),
    (input.paymentMethod ?? "").trim().toUpperCase(),
    (input.salesChannel ?? "").trim().toUpperCase(),
    (input.keyword ?? "").trim(),
    (input.dueBeforeDate ?? "").trim(),
  ]);
}

/**
 * Returns true when a non-silent fetch is in flight for a different view (tab/page/filter/search)
 * than the rows currently held in state, so stale rows are hidden behind a loading skeleton
 * while keeping same-view refreshes visible.
 */
export function shouldHideStaleOrders(input: {
  loading: boolean;
  shownViewKey: string;
  currentViewKey: string;
}): boolean {
  return Boolean(input.loading && input.shownViewKey !== input.currentViewKey);
}

/**
 * Merges a non-queued POST /api/seller/orders/{id}/ship response onto the existing row
 * so status (`PREPARING`) and `tracking_code` update immediately in place.
 */
export function resolveShippedOrderRecord<T extends ShippedOrderLike>(
  previous: T,
  response: {
    order?: T | null;
    tracking_code?: string;
    label_url?: string;
  }
): T {
  const base = response.order ? { ...previous, ...response.order } : { ...previous };
  const trackingCode = (
    response.order?.tracking_code ||
    response.tracking_code ||
    base.tracking_code ||
    ""
  ).trim();
  const labelUrl = response.order?.label_url || response.label_url || base.label_url;
  const prevStatus = (previous.status ?? "").trim().toUpperCase();
  const status =
    response.order?.status || (prevStatus === "CONFIRMED" ? "PREPARING" : previous.status);
  return {
    ...base,
    status,
    tracking_code: trackingCode,
    ...(labelUrl ? { label_url: labelUrl } : {}),
    shipment_job_status: response.order?.shipment_job_status ?? "",
  };
}

/**
 * Updates the shipped order in place inside `orders` and pins it so background/silent reloads
 * keep the row visible (with its "In vận đơn" action) until the seller changes tab/page/filter/search.
 */
export function applyShippedOrderInPlace<T extends ShippedOrderLike>(
  orders: readonly T[],
  pinnedById: Readonly<Record<string, PinnedShippedOrder<T>>>,
  updatedOrder: T
): {
  orders: T[];
  pinnedById: Record<string, PinnedShippedOrder<T>>;
} {
  const existingIndex = orders.findIndex((o) => o.id === updatedOrder.id);
  const nextOrders =
    existingIndex >= 0
      ? orders.map((o, idx) => (idx === existingIndex ? updatedOrder : o))
      : [updatedOrder, ...orders];
  const pinIndex = existingIndex >= 0 ? existingIndex : (pinnedById[updatedOrder.id]?.index ?? 0);
  return {
    orders: nextOrders,
    pinnedById: {
      ...pinnedById,
      [updatedOrder.id]: { order: updatedOrder, index: pinIndex },
    },
  };
}

/**
 * Re-applies temporarily pinned shipped orders during silent reloads/polling while the seller
 * stays on the same tab/page/filter/search. Clears naturally when `pinnedById` is empty.
 */
export function mergeOrdersWithPinned<T extends ShippedOrderLike>(
  fetchedOrders: readonly T[],
  pinnedById: Readonly<Record<string, PinnedShippedOrder<T>>>
): T[] {
  const pinnedEntries = Object.values(pinnedById);
  if (pinnedEntries.length === 0) {
    return [...fetchedOrders];
  }

  const fetchedIds = new Set<string>();
  const result = fetchedOrders.map((ord) => {
    fetchedIds.add(ord.id);
    const pin = pinnedById[ord.id];
    if (!pin) return ord;
    // Guard against a stale pre-ship snapshot overwriting the newly shipped order.
    const fetchedStatus = (ord.status ?? "").trim().toUpperCase();
    const fetchedHasTracking = Boolean((ord.tracking_code ?? "").trim());
    if (fetchedStatus === "CONFIRMED" && !fetchedHasTracking) {
      return pin.order;
    }
    return ord;
  });

  const missingPins = pinnedEntries
    .filter((entry) => !fetchedIds.has(entry.order.id))
    .sort((a, b) => a.index - b.index);

  for (const entry of missingPins) {
    const targetIndex = Math.max(0, Math.min(result.length, entry.index));
    result.splice(targetIndex, 0, entry.order);
  }
  return result;
}

/**
 * Adjusts cached tab `status_counts` locally when an order transitions status in place
 * (e.g. CONFIRMED -> PREPARING after creating a shipment without refetching the filtered list).
 */
export function adjustStatusCountsOnTransition(
  statusCounts: readonly SellerOrderStatusCount[],
  fromStatus: string | null | undefined,
  toStatus: string | null | undefined
): SellerOrderStatusCount[] {
  const from = (fromStatus ?? "")
    .trim()
    .toUpperCase()
    .replace(/^ORDER_STATUS_/, "");
  const to = (toStatus ?? "")
    .trim()
    .toUpperCase()
    .replace(/^ORDER_STATUS_/, "");
  if (!from || !to || from === to) {
    return [...statusCounts];
  }

  let sawTo = false;
  const next = statusCounts.map((row) => {
    const st = (row.status ?? "")
      .trim()
      .toUpperCase()
      .replace(/^ORDER_STATUS_/, "");
    if (st === from) {
      return { ...row, count: Math.max(0, Math.trunc(row.count) - 1) };
    }
    if (st === to) {
      sawTo = true;
      return { ...row, count: Math.max(0, Math.trunc(row.count)) + 1 };
    }
    return row;
  });

  if (!sawTo) {
    next.push({ status: to, count: 1 });
  }
  return next;
}
