// Pure DTO normalizers and validation helpers for Seller Returns, Notifications,
// AI Review Summaries, and Auto-Reply settings.
// Zero Next.js/Node runtime imports so it runs in Server Components, Client Components, and node --test.
import { sanitizeSafeUrl } from "../../lib/site/theme.ts";

export type UiStateMode = "loading" | "empty" | "error" | null;

export function parseUiStateParam(value: string | null): UiStateMode {
  if (value === "loading" || value === "empty" || value === "error") {
    return value;
  }
  return null;
}

export interface SellerReturnItem {
  order_item_id: string;
  sku_id: string;
  product_name: string;
  sku_name: string;
  quantity: number;
  refund_amount_vnd: number;
}

export interface SellerReturnRequest {
  id: string;
  order_id: string;
  order_code: string;
  buyer_id: string;
  shop_id: string;
  status: string;
  reason: string;
  seller_note: string;
  reject_reason: string;
  refund_amount_vnd: number;
  items: SellerReturnItem[];
  photos: string[];
  created_at: string;
  updated_at: string;
}

export interface ReturnStatusMeta {
  label: string;
  tone: "neutral" | "warn" | "pos" | "neg";
  canDecide: boolean;
}

export interface SellerNotification {
  id: string;
  user_id: string;
  category: string;
  title: string;
  body: string;
  link: string;
  event_id: string;
  is_read: boolean;
  created_at: string;
}

export interface SellerNotificationListResult {
  items: SellerNotification[];
  unreadCount: number;
  total: number;
}

export interface SellerAddress {
  id: string;
  user_id: string;
  recipient_name: string;
  recipient_phone: string;
  province_code: string;
  province_name: string;
  ward_code: string;
  ward_name: string;
  street_address: string;
  is_default: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface SellerProductReviewSummary {
  product_id: string;
  review_count: number;
  average_rating: number;
  summary: string;
  pros: string[];
  cons: string[];
  ready: boolean;
  updated_at: string;
}

export interface SellerAutoReplyConfig {
  enabled: boolean;
  message: string;
  updated_at: string;
}

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as UnknownRecord;
}

function readStr(obj: UnknownRecord, ...keys: string[]): string {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === "string") {
      const trimmed = val.trim();
      if (trimmed) return trimmed;
    }
  }
  return "";
}

function readNonNegInt(obj: UnknownRecord, ...keys: string[]): number {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === "number" && Number.isFinite(val)) {
      return Math.max(0, Math.trunc(val));
    }
    if (typeof val === "string" && val.trim() !== "") {
      const parsed = Number(val);
      if (Number.isFinite(parsed)) {
        return Math.max(0, Math.trunc(parsed));
      }
    }
  }
  return 0;
}

function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item === "string") {
      const trimmed = item.trim();
      if (trimmed) out.push(trimmed);
    }
  }
  return out;
}

function normalizeReturnItem(raw: unknown): SellerReturnItem | null {
  const obj = asRecord(raw);
  if (!obj) return null;
  const orderItemId = readStr(obj, "order_item_id", "item_id", "id");
  const skuId = readStr(obj, "sku_id");
  const productName = readStr(obj, "product_name", "name");
  const skuName = readStr(obj, "sku_name", "variant_name");
  const quantity = Math.max(1, readNonNegInt(obj, "quantity", "qty") || 1);
  const refundAmountVnd = readNonNegInt(obj, "refund_amount_vnd", "line_refund_vnd", "amount_vnd");

  if (!orderItemId && !skuId && !productName) return null;
  return {
    order_item_id: orderItemId,
    sku_id: skuId,
    product_name: productName,
    sku_name: skuName,
    quantity,
    refund_amount_vnd: refundAmountVnd,
  };
}

/** Normalize a single seller return request record from gateway payloads. */
export function normalizeSellerReturn(raw: unknown): SellerReturnRequest | null {
  const obj = asRecord(raw);
  if (!obj) return null;

  const id = readStr(obj, "id", "return_id");
  if (!id) return null;

  const rawStatus = readStr(obj, "status") || "PENDING";
  const rawItems = Array.isArray(obj.items)
    ? obj.items
    : Array.isArray(obj.return_items)
      ? obj.return_items
      : [];
  const items = rawItems
    .map(normalizeReturnItem)
    .filter((it): it is SellerReturnItem => it !== null);

  const rawPhotos = Array.isArray(obj.photos)
    ? obj.photos
    : Array.isArray(obj.evidence_photos)
      ? obj.evidence_photos
      : Array.isArray(obj.evidence_urls)
        ? obj.evidence_urls
        : [];
  const photos = rawPhotos
    .map((u) => (typeof u === "string" ? sanitizeSafeUrl(u) : ""))
    .filter(Boolean);

  return {
    id,
    order_id: readStr(obj, "order_id"),
    order_code: readStr(obj, "order_code"),
    buyer_id: readStr(obj, "buyer_id", "user_id"),
    shop_id: readStr(obj, "shop_id"),
    status: rawStatus.toUpperCase(),
    reason: readStr(obj, "reason"),
    seller_note: readStr(obj, "seller_note", "note"),
    reject_reason: readStr(obj, "reject_reason", "rejection_reason"),
    refund_amount_vnd: readNonNegInt(obj, "refund_amount_vnd", "refund_vnd", "amount_vnd"),
    items,
    photos,
    created_at: readStr(obj, "created_at"),
    updated_at: readStr(obj, "updated_at"),
  };
}

/** Normalize a list or wrapper payload from GET /api/v1/orders/{id}/returns. */
export function normalizeSellerReturns(payload: unknown): SellerReturnRequest[] {
  if (Array.isArray(payload)) {
    return payload.map(normalizeSellerReturn).filter((r): r is SellerReturnRequest => r !== null);
  }
  const obj = asRecord(payload);
  if (!obj) return [];

  const listCandidate = obj.returns ?? obj.items ?? obj.return_requests ?? obj.data ?? null;
  if (Array.isArray(listCandidate)) {
    return listCandidate
      .map(normalizeSellerReturn)
      .filter((r): r is SellerReturnRequest => r !== null);
  }

  const single = obj.return_request ?? obj.return ?? obj;
  const normalized = normalizeSellerReturn(single);
  return normalized ? [normalized] : [];
}

/** Map 10-status return request status to Vietnamese label, semantic tone, and seller action availability. */
export function getReturnStatusMeta(status: string): ReturnStatusMeta {
  const normalized = (status || "")
    .trim()
    .toUpperCase()
    .replace(/^RETURN_STATUS_/, "");
  switch (normalized) {
    case "PENDING":
    case "REQUESTED":
    case "RETURN_REQUESTED":
    case "OPEN":
      return { label: "Chờ cửa hàng phản hồi", tone: "warn", canDecide: true };
    case "AWAITING_SHIPMENT":
      return { label: "Chờ gửi trả hàng", tone: "warn", canDecide: false };
    case "IN_TRANSIT":
    case "RETURNING":
    case "SHIPPING_BACK":
    case "PICKUP_SCHEDULED":
      return { label: "Đang vận chuyển hàng trả", tone: "neutral", canDecide: false };
    case "RECEIVED":
      return { label: "Cửa hàng đã nhận", tone: "warn", canDecide: true };
    case "REFUNDING":
      return { label: "Đang hoàn tiền", tone: "neutral", canDecide: false };
    case "REFUNDED":
    case "COMPLETED":
    case "RETURNED":
      return { label: "Đã hoàn tiền", tone: "pos", canDecide: false };
    case "EXCHANGED":
      return { label: "Đã duyệt đổi hàng", tone: "pos", canDecide: false };
    case "APPROVED":
    case "ACCEPTED":
      return { label: "Đã duyệt", tone: "pos", canDecide: false };
    case "REJECTED":
    case "DECLINED":
      return { label: "Cửa hàng từ chối", tone: "neg", canDecide: false };
    case "ESCALATED":
    case "DISPUTED":
      return { label: "Đang khiếu nại", tone: "neg", canDecide: false };
    case "EVIDENCE_REQUESTED":
      return { label: "Cần bổ sung bằng chứng", tone: "warn", canDecide: false };
    case "CLOSED":
      return { label: "Đã đóng", tone: "neutral", canDecide: false };
    case "CANCELLED":
    case "CANCELED":
      return { label: "Đã hủy", tone: "neutral", canDecide: false };
    default:
      return {
        label: "Đang xử lý",
        tone: "neutral",
        canDecide: false,
      };
  }
}

export type RejectReasonValidation =
  { ok: true; value: string } | { ok: false; code: "INVALID_REASON"; error: string };

/** Validate mandatory rejection reason (trimmed length 5..500). */
export function validateRejectReason(reason: unknown): RejectReasonValidation {
  if (typeof reason !== "string") {
    return {
      ok: false,
      code: "INVALID_REASON",
      error: "Lý do từ chối cần tối thiểu 5 ký tự để thông báo rõ cho khách hàng.",
    };
  }
  const trimmed = reason.trim();
  if (trimmed.length < 5) {
    return {
      ok: false,
      code: "INVALID_REASON",
      error: "Lý do từ chối cần tối thiểu 5 ký tự để thông báo rõ cho khách hàng.",
    };
  }
  if (trimmed.length > 500) {
    return {
      ok: false,
      code: "INVALID_REASON",
      error: "Lý do từ chối không vượt quá 500 ký tự.",
    };
  }
  return { ok: true, value: trimmed };
}

const PENDING_RETURN_STATUSES = new Set(["RETURN_REQUESTED", "PENDING", "REQUESTED"]);

/** Count orders or return requests awaiting seller review. */
export function countPendingReturns(
  entries: ReadonlyArray<{ status?: string | null }> | null | undefined
): number {
  if (!Array.isArray(entries)) return 0;
  let count = 0;
  for (const entry of entries) {
    const status = (entry?.status ?? "").trim().toUpperCase();
    if (PENDING_RETURN_STATUSES.has(status)) {
      count += 1;
    }
  }
  return count;
}

/** Normalize a single notification entry and sanitize any deep link. */
export function normalizeSellerNotification(raw: unknown): SellerNotification | null {
  const obj = asRecord(raw);
  if (!obj) return null;
  const id = readStr(obj, "id");
  if (!id) return null;

  return {
    id,
    user_id: readStr(obj, "user_id"),
    category: (readStr(obj, "category") || "SYSTEM").toUpperCase(),
    title: readStr(obj, "title") || "Thông báo hệ thống",
    body: readStr(obj, "body", "message"),
    link: sanitizeSafeUrl(readStr(obj, "link", "url")),
    event_id: readStr(obj, "event_id"),
    is_read: Boolean(obj.is_read),
    created_at: readStr(obj, "created_at"),
  };
}

/** Normalize GET /api/v1/notifications response. */
export function normalizeSellerNotifications(payload: unknown): SellerNotificationListResult {
  if (Array.isArray(payload)) {
    const items = payload
      .map(normalizeSellerNotification)
      .filter((n): n is SellerNotification => n !== null);
    const unreadCount = items.filter((n) => !n.is_read).length;
    return { items, unreadCount, total: items.length };
  }
  const obj = asRecord(payload);
  if (!obj) return { items: [], unreadCount: 0, total: 0 };

  const rawItems = Array.isArray(obj.items)
    ? obj.items
    : Array.isArray(obj.notifications)
      ? obj.notifications
      : [];
  const items = rawItems
    .map(normalizeSellerNotification)
    .filter((n): n is SellerNotification => n !== null);

  const computedUnread = items.filter((n) => !n.is_read).length;
  const unreadCount =
    typeof obj.unread_count === "number" && Number.isFinite(obj.unread_count)
      ? Math.max(0, Math.trunc(obj.unread_count))
      : computedUnread;
  const total =
    typeof obj.total === "number" && Number.isFinite(obj.total)
      ? Math.max(items.length, Math.trunc(obj.total))
      : items.length;

  return { items, unreadCount, total };
}

export const NOTIFICATION_PAGE_SIZE = 50;

/**
 * Adds the next page to the notifications shown (none = the first page). The server pages by
 * position, which moves when notifications are read or arrive in the meantime, so this starts at the
 * page the next one should be on and goes on until a page full of new ones, or the end.
 */
export async function loadNextNotifications(
  shown: readonly SellerNotification[],
  fetchPage: (page: number) => Promise<unknown>
): Promise<SellerNotificationListResult & { hasMore: boolean }> {
  const byId = new Map(shown.map((n) => [n.id, n]));
  let page = Math.floor(shown.length / NOTIFICATION_PAGE_SIZE);
  let next: SellerNotificationListResult;
  let hasMore: boolean;
  do {
    page += 1;
    next = normalizeSellerNotifications(await fetchPage(page));
    for (const n of next.items) byId.set(n.id, n);
    hasMore = page * NOTIFICATION_PAGE_SIZE < next.total;
  } while (hasMore && byId.size < shown.length + NOTIFICATION_PAGE_SIZE);
  const items = [...byId.values()].sort(
    (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)
  );
  return { ...next, items, hasMore };
}

export function getNotificationCategoryLabel(category: string): string {
  switch ((category || "").trim().toUpperCase()) {
    case "ORDER":
      return "Đơn hàng";
    case "PROMOTION":
      return "Khuyến mãi";
    case "SYSTEM":
      return "Hệ thống";
    default:
      return "Thông báo";
  }
}

/** Normalize GET /api/seller/products/[id]/review-summary payload (snake_case gateway or camelCase BFF DTO). */
export function normalizeProductReviewSummary(
  payload: unknown,
  fallbackProductId = ""
): SellerProductReviewSummary {
  const root = asRecord(payload);
  const obj = asRecord(root?.review_summary ?? root?.data ?? root) ?? {};

  const productId = readStr(obj, "product_id", "productId") || fallbackProductId;
  const hasReviewCountField =
    obj.review_count !== undefined ||
    obj.reviewCount !== undefined ||
    obj.total_reviews !== undefined ||
    obj.totalReviews !== undefined ||
    obj.count !== undefined;
  const reviewCount = readNonNegInt(
    obj,
    "review_count",
    "reviewCount",
    "total_reviews",
    "totalReviews",
    "count"
  );
  const minReviewsRequired = Math.max(
    10,
    readNonNegInt(obj, "min_reviews_required", "minReviewsRequired") || 10
  );
  const rawAvg = Number(
    obj.average_rating ?? obj.averageRating ?? obj.avg_rating ?? obj.rating ?? 0
  );
  const averageRating = Number.isFinite(rawAvg) && rawAvg > 0 ? Math.min(5, rawAvg) : 0;
  const summary = readStr(obj, "summary", "overview", "text");
  const pros = readStringArray(obj.pros ?? obj.highlights ?? obj.strengths);
  const cons = readStringArray(obj.cons ?? obj.drawbacks ?? obj.weaknesses);
  const updatedAt = readStr(obj, "updated_at", "updatedAt", "generated_at", "generatedAt");

  const hasContent = Boolean(summary) || pros.length > 0 || cons.length > 0;
  const explicitlyUnavailable =
    obj.ready === false || obj.available === false || obj.insufficient_reviews === true;
  const meetsReviewThreshold = hasReviewCountField ? reviewCount >= minReviewsRequired : true;
  const ready = !explicitlyUnavailable && hasContent && meetsReviewThreshold;

  return {
    product_id: productId,
    review_count: reviewCount,
    average_rating: averageRating,
    summary,
    pros,
    cons,
    ready,
    updated_at: updatedAt,
  };
}

/** Normalize GET/PUT /api/seller/chat/auto-reply payload. */
export function normalizeAutoReplyConfig(payload: unknown): SellerAutoReplyConfig {
  const root = asRecord(payload);
  const obj = asRecord(root?.auto_reply ?? root?.config ?? root) ?? {};
  return {
    enabled: Boolean(obj.enabled ?? obj.is_enabled),
    message: readStr(obj, "message", "template", "greeting"),
    updated_at: readStr(obj, "updated_at"),
  };
}

export interface MarkReadPayload {
  last_read_seq?: number;
  message_id?: string;
}

export type MarkReadValidation =
  { ok: true; value: MarkReadPayload } | { ok: false; code: "INVALID_READ_PAYLOAD" };

export type OptionalMarkReadBodyResult =
  | { ok: true; value: MarkReadPayload }
  | { ok: false; code: "INVALID_JSON" | "INVALID_READ_PAYLOAD" };

export type ReadSyncResult = "ws" | "rest" | "failed";

export const SELLER_CHAT_UNREAD_SYNC_EVENT = "nm:seller-chat-unread-sync";

export interface SellerChatUnreadSyncEventDetail {
  /** Absolute shop-wide unread conversation count (matches SellerChatClient's "Chưa đọc (N)" label). */
  unreadConversations: number;
}

/**
 * Returns true only when SellerChatClient has loaded a valid non-negative integer
 * shop-wide `unread_conversations` count from the server, preventing publication of the
 * initial 0 before first load or a loaded-page fallback count.
 */
export function shouldPublishSellerUnreadSync(
  serverUnreadConversations: number | null | undefined
): boolean {
  return (
    typeof serverUnreadConversations === "number" &&
    Number.isSafeInteger(serverUnreadConversations) &&
    serverUnreadConversations >= 0
  );
}

/**
 * Extracts a validated non-negative safe integer `unreadConversations` from a
 * `SELLER_CHAT_UNREAD_SYNC_EVENT` payload, or `null` when missing or invalid.
 */
export function extractSellerChatUnreadSync(detail: unknown): number | null {
  const obj = asRecord(detail);
  if (!obj) return null;
  const raw = obj.unreadConversations;
  if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < 0) {
    return null;
  }
  return raw === 0 ? 0 : raw;
}

export const SELLER_NOTIFICATIONS_UNREAD_SYNC_EVENT = "nm:seller-notifications-unread-sync";

export interface SellerNotificationsUnreadSyncEventDetail {
  /** Absolute user-wide unread notifications count from the server. */
  unreadNotifications: number;
}

/**
 * Extracts a validated non-negative safe integer `unreadNotifications` from a
 * `SELLER_NOTIFICATIONS_UNREAD_SYNC_EVENT` payload, or `null` when missing or invalid.
 */
export function extractSellerNotificationsUnreadSync(detail: unknown): number | null {
  const obj = asRecord(detail);
  if (!obj) return null;
  const raw = obj.unreadNotifications;
  if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < 0) {
    return null;
  }
  return raw === 0 ? 0 : raw;
}

/**
 * Extracts an explicit server `unread_count` from a notifications API response,
 * returning `null` when absent or invalid so callers never publish a fallback count.
 */
export function extractServerNotificationUnreadCount(payload: unknown): number | null {
  const obj = asRecord(payload);
  if (!obj) return null;
  const raw = obj.unread_count;
  if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < 0) {
    return null;
  }
  return raw === 0 ? 0 : raw;
}

function normalizeBellUnreadCount(count: unknown): number {
  if (typeof count !== "number" || !Number.isFinite(count)) return 0;
  const n = Math.trunc(count);
  return n > 0 ? n : 0;
}

/**
 * Formats the topbar notification bell count badge:
 * `""` for 0 or invalid counts, `"99+"` above 99, otherwise the integer string.
 */
export function formatBellBadge(count: number | null | undefined): string {
  const n = normalizeBellUnreadCount(count);
  if (n === 0) return "";
  return n > 99 ? "99+" : String(n);
}

/**
 * Builds the accessible label for the Seller Center notification bell:
 * `"Thông báo"` when 0/invalid, otherwise `"Thông báo, N chưa đọc"` with the exact count.
 */
export function formatBellAriaLabel(count: number | null | undefined): string {
  const n = normalizeBellUnreadCount(count);
  return n === 0 ? "Thông báo" : `Thông báo, ${n} chưa đọc`;
}

/**
 * Reserves horizontal room to the right of the topbar bell button when a 2+ character
 * badge (`"91"`, `"99+"`) extends past the button edge toward the account menu trigger.
 */
export function bellBadgeReserveClass(label: string): string {
  if (label.length >= 3) return "mr-4";
  if (label.length === 2) return "mr-2";
  return "";
}

/** Validates optional POST /api/seller/chat/conversations/[id]/read body. */
export function validateMarkReadPayload(raw: unknown): MarkReadValidation {
  if (raw === undefined || raw === null) {
    return { ok: true, value: {} };
  }
  const obj = asRecord(raw);
  if (!obj) {
    return { ok: false, code: "INVALID_READ_PAYLOAD" };
  }
  const out: MarkReadPayload = {};
  if (obj.last_read_seq !== undefined && obj.last_read_seq !== null) {
    if (
      typeof obj.last_read_seq !== "number" ||
      !Number.isSafeInteger(obj.last_read_seq) ||
      obj.last_read_seq < 0
    ) {
      return { ok: false, code: "INVALID_READ_PAYLOAD" };
    }
    if (obj.last_read_seq > 0) {
      out.last_read_seq = obj.last_read_seq;
    }
  }
  if (obj.message_id !== undefined && obj.message_id !== null) {
    if (typeof obj.message_id !== "string") {
      return { ok: false, code: "INVALID_READ_PAYLOAD" };
    }
    const cleanId = obj.message_id.trim();
    if (cleanId.length > 128) {
      return { ok: false, code: "INVALID_READ_PAYLOAD" };
    }
    if (cleanId) {
      out.message_id = cleanId;
    }
  }
  return { ok: true, value: out };
}

/**
 * Parses an optional JSON body from raw request bytes (supports empty HTTP/2 or chunked bodies
 * with `Content-Type: application/json` and no `Content-Length` header).
 */
export function parseOptionalMarkReadBody(body: Uint8Array): OptionalMarkReadBodyResult {
  if (body.byteLength === 0) {
    return { ok: true, value: {} };
  }
  const text = new TextDecoder().decode(body).trim();
  if (!text) {
    return { ok: true, value: {} };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return { ok: false, code: "INVALID_JSON" };
  }
  return validateMarkReadPayload(parsed);
}

/**
 * Clears local `unread_count` only when the read cursor was synced over WS/REST,
 * or when the conversation genuinely has no messages.
 */
export function shouldClearUnreadAfterReadSync(
  result: ReadSyncResult | null,
  hasMessages: boolean
): boolean {
  if (!hasMessages) return true;
  return result === "ws" || result === "rest";
}

/**
 * Persists seller conversation read cursor: prefers live WebSocket `read` frame and falls back
 * to REST `POST /api/seller/chat/conversations/{id}/read` when the socket is not yet open.
 */
export async function markSellerConversationRead(params: {
  conversationId: string;
  lastReadSeq?: number;
  messageId?: string;
  sendWsRead: (convId: string, lastReadSeq?: number, messageId?: string) => boolean;
  postRestRead: (convId: string, body: MarkReadPayload) => Promise<unknown>;
}): Promise<ReadSyncResult> {
  const convId = params.conversationId.trim();
  if (!convId) return "failed";
  const seq =
    typeof params.lastReadSeq === "number" &&
    Number.isSafeInteger(params.lastReadSeq) &&
    params.lastReadSeq > 0
      ? params.lastReadSeq
      : undefined;
  const msgId = (params.messageId ?? "").trim() || undefined;
  if (params.sendWsRead(convId, seq, msgId)) {
    return "ws";
  }
  const body: MarkReadPayload = {
    ...(seq !== undefined ? { last_read_seq: seq } : {}),
    ...(msgId ? { message_id: msgId } : {}),
  };
  try {
    await params.postRestRead(convId, body);
    return "rest";
  } catch {
    return "failed";
  }
}

function normalizeAddressComparison(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function addressAlreadyContainsPart(accumulated: string, part: string): boolean {
  const normPart = normalizeAddressComparison(part);
  if (!normPart) return true;
  const segments = accumulated
    .split(",")
    .map((seg) => normalizeAddressComparison(seg))
    .filter(Boolean);
  if (segments.includes(normPart)) return true;

  const normFull = normalizeAddressComparison(accumulated);
  let startIndex = 0;
  while (startIndex <= normFull.length - normPart.length) {
    const idx = normFull.indexOf(normPart, startIndex);
    if (idx === -1) return false;
    const before = idx === 0 ? "" : normFull[idx - 1];
    const after = normFull[idx + normPart.length] ?? "";
    const boundaryBefore = before === "" || before === " " || before === "," || before === "-";
    const boundaryAfter = after === "" || after === " " || after === "," || after === "-";
    if (boundaryBefore && boundaryAfter) return true;
    startIndex = idx + 1;
  }
  return false;
}

/**
 * Formats a Vietnamese address from `street_address`, `ward_name`, and `province_name`
 * without duplicating ward or province when `street_address` already contains them.
 */
export function formatSellerAddressLine(
  addr:
    | {
        street_address?: string | null;
        ward_name?: string | null;
        province_name?: string | null;
      }
    | null
    | undefined
): string {
  if (!addr) return "";
  const street = (addr.street_address ?? "").trim().replace(/,+\s*$/, "");
  const ward = (addr.ward_name ?? "").trim();
  const province = (addr.province_name ?? "").trim();

  const parts: string[] = [];
  if (street) parts.push(street);
  if (ward && !addressAlreadyContainsPart(parts.join(", "), ward)) {
    parts.push(ward);
  }
  if (province && !addressAlreadyContainsPart(parts.join(", "), province)) {
    parts.push(province);
  }
  return parts.join(", ");
}

/**
 * Sets `unread_count` to 0 for the matching conversation without mutating other list entries.
 */
export function clearConversationUnreadInList<T extends { id: string; unread_count: number }>(
  list: readonly T[],
  conversationId: string
): T[] {
  if (!conversationId) return [...list];
  let changed = false;
  const next = list.map((c) => {
    if (c.id === conversationId && c.unread_count !== 0) {
      changed = true;
      return { ...c, unread_count: 0 };
    }
    return c;
  });
  return changed ? next : [...list];
}

export type SellerChatMessageActor = "buyer" | "auto_reply" | "seller_human";

/**
 * Classifies an incoming seller-inbox chat message to match `services/chat` (`last_human_sender_role`):
 * - `auto_reply`: automated shop greeting (`is_auto_reply === true`) — rendered on the shop side,
 *   but does NOT clear seller unread count or resolve an unreplied buyer thread.
 * - `seller_human`: real human seller reply — clears unread count and removes the thread from "Chưa trả lời".
 * - `buyer`: customer message — increments unread count and keeps/adds the thread in "Chưa trả lời".
 *   Messages from NexusMart support land here too: unread for the shop, but the service, which the inbox
 *   asks again after each of these, leaves the thread out of "Chưa trả lời".
 */
export function classifySellerChatMessage(
  msg: {
    sender_role?: string | null;
    sender_id?: string | null;
    is_auto_reply?: boolean | null;
  },
  currentSellerId?: string | null
): SellerChatMessageActor {
  if (Boolean(msg.is_auto_reply)) return "auto_reply";
  if (msg.sender_role === "seller") return "seller_human";
  if (msg.sender_role === "buyer") return "buyer";
  if (currentSellerId && msg.sender_id === currentSellerId) return "seller_human";
  return "buyer";
}

/**
 * Builds the `PATCH /api/auth/me` payload for `/seller/profile` owner contact edits.
 * Strictly sends only `full_name` and `phone` (omitting `avatar_url` so saving contact info
 * never triggers `clear_avatar_url` or overwrites an avatar updated in another tab).
 */
export function buildSellerOwnerContactPayload(input: {
  fullName: string;
  phone: string;
}): { ok: true; payload: { full_name: string; phone: string } } | { ok: false; error: string } {
  const fullName = input.fullName.trim();
  if (fullName.length < 2) {
    return { ok: false, error: "Họ tên người phụ trách cần tối thiểu 2 ký tự." };
  }
  return {
    ok: true,
    payload: {
      full_name: fullName,
      phone: input.phone.trim(),
    },
  };
}

export interface ChatProductContext {
  productId: string;
  productName?: string;
}

/**
 * Finds the most recent product card in a seller chat thread so AI suggest-reply
 * can load live product context via `product_id` (UC-AI10).
 */
export function extractLatestProductContextFromMessages(
  messages: ReadonlyArray<{
    kind?: string | null;
    ref_id?: string | null;
    body?: string | null;
    metadata?: Record<string, unknown> | null;
  }>
): ChatProductContext | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (!msg || (msg.kind ?? "").trim().toLowerCase() !== "product") continue;

    let parsedBody: Record<string, unknown> | null = null;
    const rawBody = typeof msg.body === "string" ? msg.body.trim() : "";
    if (rawBody.startsWith("{")) {
      try {
        const parsed: unknown = JSON.parse(rawBody);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          parsedBody = parsed as Record<string, unknown>;
        }
      } catch {
        parsedBody = null;
      }
    }

    const meta = msg.metadata && typeof msg.metadata === "object" ? msg.metadata : null;
    const productId = (
      (typeof msg.ref_id === "string" ? msg.ref_id : "") ||
      (typeof meta?.product_id === "string" ? meta.product_id : "") ||
      (typeof parsedBody?.product_id === "string" ? parsedBody.product_id : "")
    ).trim();
    if (!productId) continue;

    const rawName = (
      (typeof meta?.name === "string" ? meta.name : "") ||
      (typeof meta?.product_name === "string" ? meta.product_name : "") ||
      (typeof parsedBody?.name === "string" ? parsedBody.name : "") ||
      (typeof parsedBody?.product_name === "string" ? parsedBody.product_name : "") ||
      (!rawBody.startsWith("{") ? rawBody : "")
    ).trim();

    return {
      productId,
      ...(rawName ? { productName: rawName } : {}),
    };
  }
  return null;
}

/**
 * Extracts 1-2 uppercase letter/digit initials for seller chat avatars.
 * Strips non-alphanumeric characters so anonymous names like "Khách hàng #f970dc" yield "K" (manager-19).
 */
export function getSellerChatInitials(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  const raw =
    parts.length === 0
      ? ""
      : parts.length === 1
        ? parts[0].replace(/[^\p{L}\p{N}]/gu, "").slice(0, 2)
        : `${parts[0][0] ?? ""}${parts[parts.length - 1][0] ?? ""}`.replace(/[^\p{L}\p{N}]/gu, "");
  return raw ? raw.toUpperCase() : "K";
}

/**
 * Unifies seller chat conversation source label to the shop/website display name,
 * keeping raw host strictly secondary as a tooltip/hint (manager-05).
 */
export function formatSellerChatSourceLabel(
  shopDisplayName: string,
  siteHost?: string | null
): { label: string; hostHint?: string } {
  const label = shopDisplayName.trim() || "Cửa hàng";
  const hostHint = (siteHost ?? "").trim();
  return hostHint ? { label, hostHint } : { label };
}
