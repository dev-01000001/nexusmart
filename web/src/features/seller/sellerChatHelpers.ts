// Seller chat pure types and helpers for UC-S09 (voucher cards, server-saved quick replies,
// blocked buyers, and shop response stats). Declared under features/seller (never features/chat).
import {
  validateOutgoingMessage,
  type ChatConversationDTO,
  type ChatMessageDTO,
  type ValidatedOutgoingMessage,
  type ValidationResult,
} from "../chat/chatTypes.ts";
import type { GwSellerVoucher } from "./sellerApiTypes.ts";

export const MAX_QUICK_REPLIES = 20;
export const MAX_QUICK_REPLY_TITLE_RUNES = 40;
export const MAX_QUICK_REPLY_TEXT_RUNES = 1000;
export const MAX_BLOCK_REASON_RUNES = 300;
export const MAX_VOUCHER_CODE_LENGTH = 64;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface SellerQuickReply {
  id: string;
  title: string;
  text: string;
}

export interface SellerBlockedBuyer {
  shop_id: string;
  buyer_id: string;
  reason: string;
  blocked_by: string;
  created_at: string;
}

export interface ShopResponseStats {
  shop_id: string;
  response_rate_pct: number;
  avg_first_response_seconds: number;
  window_days: number;
  conversations_considered: number;
}

export type SellerChatVoucherMetadata = {
  voucher_id: string;
  code: string;
  title: string;
  discount_label: string;
  min_order_vnd: number;
  new_user_only?: boolean;
  ends_at?: string;
};

export interface ParsedVoucherCard {
  voucherId: string;
  code: string;
  title: string;
  discountLabel: string;
  minOrderVnd: number;
  newUserOnly: boolean;
  endsAt: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function countRunes(value: string): number {
  return Array.from(value).length;
}

function formatVndCompact(vnd: number): string {
  const clean = Math.max(0, Math.trunc(vnd));
  return `${clean.toLocaleString("vi-VN")}₫`;
}

export function formatVoucherDiscountLabel(
  voucher: Pick<
    GwSellerVoucher,
    "discount_type" | "value_vnd" | "discount_percent" | "max_discount_vnd"
  >
): string {
  const type = (voucher.discount_type ?? "").trim().toUpperCase();
  if (type === "PERCENT" && voucher.discount_percent > 0) {
    const pct = Math.trunc(voucher.discount_percent);
    if (voucher.max_discount_vnd > 0) {
      return `Giảm ${pct}% (tối đa ${formatVndCompact(voucher.max_discount_vnd)})`;
    }
    return `Giảm ${pct}%`;
  }
  if (voucher.value_vnd > 0) {
    return `Giảm ${formatVndCompact(voucher.value_vnd)}`;
  }
  return "Mã giảm giá cửa hàng";
}

export function filterActiveShopVouchers(
  vouchers: readonly GwSellerVoucher[],
  nowMs: number = Date.now()
): GwSellerVoucher[] {
  return vouchers.filter((v) => {
    if (!v || !v.id || !v.code) return false;
    if (!v.is_active) return false;
    const status = (v.status ?? "ACTIVE").trim().toUpperCase();
    if (status === "PAUSED" || status === "DELETED" || status === "EXPIRED") return false;
    if (typeof v.remaining_quota === "number" && v.remaining_quota <= 0) return false;
    if (v.starts_at) {
      const startMs = Date.parse(v.starts_at);
      if (!Number.isNaN(startMs) && startMs > nowMs) return false;
    }
    if (v.ends_at) {
      const endMs = Date.parse(v.ends_at);
      if (!Number.isNaN(endMs) && endMs <= nowMs) return false;
    }
    return true;
  });
}

export function buildVoucherMessagePayload(voucher: GwSellerVoucher): {
  kind: "voucher";
  body: string;
  ref_id: string;
  metadata: SellerChatVoucherMetadata;
} {
  const code = voucher.code.trim();
  const title = (voucher.name || code).trim();
  const discountLabel = formatVoucherDiscountLabel(voucher);
  const minOrderVnd = Math.max(0, Math.trunc(voucher.min_order_vnd || 0));
  const endsAt = (voucher.ends_at ?? "").trim();

  return {
    kind: "voucher",
    body: code,
    ref_id: voucher.id,
    metadata: {
      voucher_id: voucher.id,
      code,
      title,
      discount_label: discountLabel,
      min_order_vnd: minOrderVnd,
      new_user_only: Boolean(voucher.new_user_only),
      ...(endsAt ? { ends_at: endsAt } : {}),
    },
  };
}

export function validateSellerOutgoingMessage(
  input: unknown
): ValidationResult<ValidatedOutgoingMessage> {
  if (!isRecord(input)) {
    return { ok: false, code: "INVALID_PAYLOAD", message: "Nội dung tin nhắn không hợp lệ." };
  }

  const rawKind = typeof input.kind === "string" ? input.kind.trim().toLowerCase() : "";
  if (rawKind !== "voucher") {
    return validateOutgoingMessage(input);
  }

  const refId = typeof input.ref_id === "string" ? input.ref_id.trim() : "";
  const body = typeof input.body === "string" ? input.body.trim() : "";
  const clientMsgId =
    typeof input.client_msg_id === "string" && input.client_msg_id.trim().length > 0
      ? input.client_msg_id.trim().slice(0, 100)
      : undefined;
  const meta = isRecord(input.metadata) ? input.metadata : {};
  const voucherId = (typeof meta.voucher_id === "string" ? meta.voucher_id.trim() : "") || refId;
  const code = (typeof meta.code === "string" ? meta.code.trim() : "") || body;

  if (!voucherId || voucherId.length > 120) {
    return {
      ok: false,
      code: "INVALID_VOUCHER_MESSAGE",
      message: "Vui lòng chọn mã giảm giá hợp lệ trước khi gửi.",
    };
  }
  if (!code || code.length > MAX_VOUCHER_CODE_LENGTH) {
    return {
      ok: false,
      code: "INVALID_VOUCHER_MESSAGE",
      message: "Mã giảm giá không hợp lệ.",
    };
  }

  const title = (typeof meta.title === "string" ? meta.title.trim().slice(0, 160) : "") || code;
  const discountLabel =
    (typeof meta.discount_label === "string" ? meta.discount_label.trim().slice(0, 160) : "") ||
    "Mã giảm giá cửa hàng";
  const rawMinOrder = Number(meta.min_order_vnd ?? 0);
  const minOrderVnd =
    Number.isFinite(rawMinOrder) && rawMinOrder >= 0 ? Math.trunc(rawMinOrder) : 0;
  const endsAt =
    typeof meta.ends_at === "string" && meta.ends_at.trim() ? meta.ends_at.trim() : undefined;

  const newUserOnly = typeof meta.new_user_only === "boolean" ? meta.new_user_only : undefined;

  const cleanMeta: Record<string, unknown> = {
    voucher_id: voucherId,
    code,
    title,
    discount_label: discountLabel,
    min_order_vnd: minOrderVnd,
    ...(newUserOnly !== undefined ? { new_user_only: newUserOnly } : {}),
    ...(endsAt ? { ends_at: endsAt } : {}),
  };

  return {
    ok: true,
    value: {
      kind: "voucher",
      body: code,
      ref_id: voucherId,
      ...(clientMsgId ? { client_msg_id: clientMsgId } : {}),
      metadata: cleanMeta,
    },
  };
}

export function parseVoucherCard(
  msg: Pick<ChatMessageDTO, "kind" | "body" | "ref_id" | "metadata">
): ParsedVoucherCard {
  const meta = isRecord(msg.metadata) ? msg.metadata : {};
  const voucherId =
    (typeof meta.voucher_id === "string" && meta.voucher_id.trim()) || msg.ref_id || "";
  const code = (typeof meta.code === "string" && meta.code.trim()) || msg.body || "";
  const title = (typeof meta.title === "string" && meta.title.trim()) || code || "Mã giảm giá";
  const discountLabel =
    (typeof meta.discount_label === "string" && meta.discount_label.trim()) || "Ưu đãi từ cửa hàng";
  const rawMinOrder = Number(meta.min_order_vnd ?? 0);
  const minOrderVnd = Number.isFinite(rawMinOrder) && rawMinOrder > 0 ? Math.trunc(rawMinOrder) : 0;
  const endsAt = typeof meta.ends_at === "string" ? meta.ends_at.trim() : "";
  const newUserOnly = meta.new_user_only === true;

  return {
    voucherId,
    code,
    title,
    discountLabel,
    minOrderVnd,
    newUserOnly,
    endsAt,
  };
}

export function normalizeQuickReplies(raw: unknown): SellerQuickReply[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (isRecord(raw)) {
    if (Array.isArray(raw.quick_replies)) {
      list = raw.quick_replies;
    } else if (isRecord(raw.config) && Array.isArray(raw.config.quick_replies)) {
      list = raw.config.quick_replies;
    }
  }

  const out: SellerQuickReply[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    if (!isRecord(item)) continue;
    const title = typeof item.title === "string" ? item.title.trim() : "";
    const text = typeof item.text === "string" ? item.text.trim() : "";
    if (!title || !text) continue;
    let id = typeof item.id === "string" ? item.id.trim() : "";
    if (!id || seen.has(id)) {
      id = `qr-${i + 1}`;
    }
    seen.add(id);
    out.push({ id, title, text });
  }
  return out.slice(0, MAX_QUICK_REPLIES);
}

export function validateQuickReplies(input: unknown): ValidationResult<SellerQuickReply[]> {
  if (!Array.isArray(input)) {
    return {
      ok: false,
      code: "INVALID_QUICK_REPLIES",
      message: "Danh sách câu trả lời nhanh không hợp lệ.",
    };
  }
  if (input.length > MAX_QUICK_REPLIES) {
    return {
      ok: false,
      code: "TOO_MANY_QUICK_REPLIES",
      message: `Tối đa ${MAX_QUICK_REPLIES} câu trả lời nhanh cho mỗi cửa hàng.`,
    };
  }

  const out: SellerQuickReply[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < input.length; i += 1) {
    const item = input[i];
    if (!isRecord(item)) {
      return {
        ok: false,
        code: "INVALID_QUICK_REPLIES",
        message: "Mục câu trả lời nhanh không hợp lệ.",
      };
    }
    const title = typeof item.title === "string" ? item.title.trim() : "";
    const text = typeof item.text === "string" ? item.text.trim() : "";
    if (!title) {
      return {
        ok: false,
        code: "INVALID_QUICK_REPLIES",
        message: "Vui lòng nhập tiêu đề cho mọi câu trả lời nhanh.",
      };
    }
    if (countRunes(title) > MAX_QUICK_REPLY_TITLE_RUNES) {
      return {
        ok: false,
        code: "INVALID_QUICK_REPLIES",
        message: `Tiêu đề câu trả lời nhanh tối đa ${MAX_QUICK_REPLY_TITLE_RUNES} ký tự.`,
      };
    }
    if (!text) {
      return {
        ok: false,
        code: "INVALID_QUICK_REPLIES",
        message: "Vui lòng nhập nội dung cho mọi câu trả lời nhanh.",
      };
    }
    if (countRunes(text) > MAX_QUICK_REPLY_TEXT_RUNES) {
      return {
        ok: false,
        code: "INVALID_QUICK_REPLIES",
        message: `Nội dung câu trả lời nhanh tối đa ${MAX_QUICK_REPLY_TEXT_RUNES.toLocaleString("vi-VN")} ký tự.`,
      };
    }
    let id = typeof item.id === "string" ? item.id.trim().slice(0, 64) : "";
    if (!id || seen.has(id)) {
      id = `qr-${Date.now().toString(36)}-${i + 1}`;
    }
    seen.add(id);
    out.push({ id, title, text });
  }

  return { ok: true, value: out };
}

export interface QuickReplyDraftFieldErrors {
  title?: string;
  text?: string;
}

export function hasQuickReplyDraftFieldErrors(errors: QuickReplyDraftFieldErrors): boolean {
  return Boolean(errors.title || errors.text);
}

export function validateQuickReplyDraftFields(input: {
  title: string;
  text: string;
}): QuickReplyDraftFieldErrors {
  const errors: QuickReplyDraftFieldErrors = {};
  const title = input.title.trim();
  const text = input.text.trim();
  if (!title) {
    errors.title = "Vui lòng nhập tiêu đề ngắn cho câu trả lời nhanh.";
  } else if (countRunes(title) > MAX_QUICK_REPLY_TITLE_RUNES) {
    errors.title = `Tiêu đề câu trả lời nhanh tối đa ${MAX_QUICK_REPLY_TITLE_RUNES} ký tự.`;
  }
  if (!text) {
    errors.text = "Vui lòng nhập nội dung câu trả lời nhanh.";
  } else if (countRunes(text) > MAX_QUICK_REPLY_TEXT_RUNES) {
    errors.text = `Nội dung câu trả lời nhanh tối đa ${MAX_QUICK_REPLY_TEXT_RUNES.toLocaleString("vi-VN")} ký tự.`;
  }
  return errors;
}

export function extractRawAutoReplyConfig(raw: unknown): Record<string, unknown> {
  if (isRecord(raw) && isRecord(raw.config)) {
    return { ...raw.config };
  }
  return {};
}

export function validateBlockBuyerInput(
  input: unknown
): ValidationResult<{ buyer_id: string; reason: string }> {
  if (!isRecord(input)) {
    return {
      ok: false,
      code: "INVALID_ARGUMENT",
      message: "Dữ liệu chặn khách hàng không hợp lệ.",
    };
  }
  const buyerId = typeof input.buyer_id === "string" ? input.buyer_id.trim() : "";
  if (!UUID_PATTERN.test(buyerId)) {
    return {
      ok: false,
      code: "INVALID_BUYER_ID",
      message: "Mã khách hàng không hợp lệ.",
    };
  }
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (countRunes(reason) > MAX_BLOCK_REASON_RUNES) {
    return {
      ok: false,
      code: "REASON_TOO_LONG",
      message: `Lý do chặn tối đa ${MAX_BLOCK_REASON_RUNES} ký tự.`,
    };
  }
  return { ok: true, value: { buyer_id: buyerId, reason } };
}

export function isValidBuyerUuid(buyerId: string): boolean {
  return UUID_PATTERN.test((buyerId ?? "").trim());
}

export function isBuyerBlocked(buyerId: string, blocked: readonly SellerBlockedBuyer[]): boolean {
  const target = (buyerId ?? "").trim().toLowerCase();
  if (!target) return false;
  return blocked.some((b) => (b.buyer_id ?? "").trim().toLowerCase() === target);
}

export function normalizeShopResponseStats(raw: unknown): ShopResponseStats | null {
  if (!isRecord(raw)) return null;
  const rateRaw = Number(raw.response_rate_pct ?? 0);
  const avgSecRaw = Number(raw.avg_first_response_seconds ?? 0);
  const windowRaw = Number(raw.window_days ?? 30);
  const convRaw = Number(raw.conversations_considered ?? 0);

  return {
    shop_id: typeof raw.shop_id === "string" ? raw.shop_id.trim() : "",
    response_rate_pct: Number.isFinite(rateRaw)
      ? Math.max(0, Math.min(100, Math.round(rateRaw)))
      : 0,
    avg_first_response_seconds: Number.isFinite(avgSecRaw) ? Math.max(0, Math.round(avgSecRaw)) : 0,
    window_days: Number.isFinite(windowRaw) && windowRaw > 0 ? Math.round(windowRaw) : 30,
    conversations_considered: Number.isFinite(convRaw) ? Math.max(0, Math.round(convRaw)) : 0,
  };
}

export function formatAvgResponseTimeVi(seconds: number, conversationsConsidered: number): string {
  if (!Number.isFinite(conversationsConsidered) || conversationsConsidered <= 0) {
    return "Chưa có dữ liệu";
  }
  const clean = Math.max(0, Math.round(Number.isFinite(seconds) ? seconds : 0));
  if (clean < 60) return "dưới 1 phút";
  const totalMinutes = Math.round(clean / 60);
  if (totalMinutes < 60) return `${totalMinutes} phút`;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (minutes === 0) return `${hours} giờ`;
  return `${hours} giờ ${minutes} phút`;
}

export interface ResolveSellerUnreadConversationLabelCountInput {
  serverUnreadConversations: number | null | undefined;
  baselineLoadedUnread: number | null | undefined;
  conversations: ReadonlyArray<Pick<ChatConversationDTO, "unread_count">>;
}

/**
 * Parses a server-provided unread conversation count. Accepts only non-negative safe integers;
 * returns `undefined` when missing or invalid so callers can omit or fall back safely.
 */
export function parseUnreadConversationsCount(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    return undefined;
  }
  return value === 0 ? 0 : value;
}

/**
 * Extracts and validates `unread_conversations` from a raw gateway response object.
 */
export function extractUnreadConversationsCount(raw: unknown): number | undefined {
  if (!isRecord(raw)) return undefined;
  return parseUnreadConversationsCount(raw.unread_conversations);
}

/**
 * How many of the conversations in the server's `total` are not on the loaded page. Added to the page's own
 * length it gives the shop-wide number, and the sum steps down as soon as an answered one leaves the page.
 */
export function countConversationsNotLoaded(total: unknown, loaded: number): number {
  return Math.max(0, (parseUnreadConversationsCount(total) ?? loaded) - loaded);
}

/**
 * Counts how many loaded conversations currently have at least one unread message.
 */
export function countLoadedUnreadConversations(
  conversations: ReadonlyArray<Pick<ChatConversationDTO, "unread_count">>
): number {
  let count = 0;
  for (const conv of conversations) {
    if (
      conv &&
      typeof conv.unread_count === "number" &&
      Number.isFinite(conv.unread_count) &&
      conv.unread_count > 0
    ) {
      count += 1;
    }
  }
  return count;
}

/**
 * Resolves the "Chưa đọc (N)" tab count for `/seller/chat`:
 * - When the server returned a valid shop-wide `unread_conversations` count, adjusts it by the
 *   local delta `(currentLoadedUnread - baselineLoadedUnread)` clamped at 0 so reading or
 *   receiving a message on the loaded page updates the label immediately without waiting for reload.
 * - When no valid server count is available, falls back to counting loaded unread conversations.
 */
export function resolveSellerUnreadConversationLabelCount(
  input: ResolveSellerUnreadConversationLabelCountInput
): number {
  const currentLoadedUnread = countLoadedUnreadConversations(input.conversations);
  const serverCount = parseUnreadConversationsCount(input.serverUnreadConversations);
  if (serverCount === undefined) {
    return currentLoadedUnread;
  }
  const baseline = parseUnreadConversationsCount(input.baselineLoadedUnread) ?? currentLoadedUnread;
  return Math.max(0, serverCount + (currentLoadedUnread - baseline));
}
