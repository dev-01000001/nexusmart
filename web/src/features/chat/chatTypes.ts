// Pure chat types, DTO normalizers, message validation, UC-B14 off-platform guard,
// and WebSocket reconnect/frame helpers. Zero Next.js imports so Node 22 tests run directly.
import {
  MEDIA_MAX_BYTES,
  isValidMediaKey,
  normalizeMediaContentType,
} from "../../components/app/mediaUploadUtils.ts";
import { sanitizeSafeUrl } from "../../lib/site/theme.ts";
import type { SiteChatOrderContext, SiteChatProductContext } from "./chatEvents.ts";

export {
  OPEN_SITE_CHAT_EVENT,
  applyOpenSiteChatContext,
  dispatchOpenSiteChat,
  pruneSiteChatContextForPath,
  type ActiveSiteChatContext,
  type OpenSiteChatDetail,
  type SiteChatOrderContext,
  type SiteChatProductContext,
} from "./chatEvents.ts";

export type ChatMessageKind = "text" | "image" | "product" | "order" | "voucher";
const CHAT_SENDER_ROLES = ["buyer", "seller", "support", "system"] as const;
export type ChatSenderRole = (typeof CHAT_SENDER_ROLES)[number];
export type ChatConnectionStatus = "idle" | "connecting" | "connected" | "reconnecting" | "offline";

export const SUPPORT_STAFF_SENDER_LABEL = "Nhân viên hỗ trợ NexusMart";

export const ALLOWED_CHAT_MESSAGE_KINDS: readonly ChatMessageKind[] = [
  "text",
  "image",
  "product",
  "order",
];

export const VOUCHER_NEW_USER_ONLY_MESSAGE =
  "Mã giảm giá này chỉ áp dụng cho khách hàng lần đầu mua tại cửa hàng.";

export const MAX_CHAT_BODY_LENGTH = 2000;
export const MAX_CHAT_REF_ID_LENGTH = 120;
export const MAX_AUTO_REPLY_LENGTH = 500;
export const SELLER_AUTO_REPLY_GATEWAY_PATH = "/api/v1/seller/chat/auto-reply";

export interface ChatMessageDTO {
  id: string;
  conversation_id: string;
  sender_id: string;
  sender_role?: ChatSenderRole;
  sender_name?: string;
  kind: ChatMessageKind;
  body: string;
  ref_id: string;
  seq?: number;
  is_auto_reply?: boolean;
  client_msg_id?: string;
  metadata?: Record<string, unknown>;
  created_at: string;
}

export interface ChatConversationDTO {
  id: string;
  buyer_id: string;
  buyer_name: string;
  shop_id: string;
  shop_name: string;
  site_host: string;
  last_message_id: string;
  last_message_seq: number;
  last_message_preview: string;
  last_message_sender_role: string;
  last_message_at: string;
  buyer_last_read_seq?: number;
  seller_last_read_seq?: number;
  unread_count: number;
  created_at: string;
  updated_at: string;
}

export interface ChatAutoReplyConfigDTO {
  enabled: boolean;
  message: string;
  offline_enabled?: boolean;
  offline_message?: string;
  updated_at?: string;
}

export interface WsTicketDTO {
  ticket: string;
  ws_url: string;
  expires_at: string;
}

export type WsIncomingEvent =
  | { type: "message"; conversation_id: string; message: ChatMessageDTO }
  | { type: "typing"; conversation_id: string; sender_id: string; is_typing: boolean }
  | {
      type: "read";
      conversation_id: string;
      reader_id: string;
      reader_role?: ChatSenderRole;
      last_read_seq?: number;
      message_id?: string;
    }
  | {
      type: "ack";
      conversation_id: string;
      message_id: string;
      client_msg_id?: string;
      seq?: number;
      message?: ChatMessageDTO;
    }
  | { type: "error"; code: string; message: string };

export interface SiteChatWidgetProps {
  shopId: string;
  brandName: string;
  /** Platform root origin (e.g. `https://nexusmart.vn` or `http://nexusmart.localhost:3300`), never a shop subdomain. */
  platformOrigin?: string;
  productContext?: SiteChatProductContext;
  orderContext?: SiteChatOrderContext;
  /** Khi truyền từ ngoài (vd: sau khi handoff từ trợ lý), tự mở tới hội thoại này. */
  externalConversationId?: string | null;
  defaultOpen?: boolean;
  /** Vị trí nổi mặc định tránh chồng với SiteAssistantWidget. */
  offsetBottomPx?: number;
  className?: string;
}

export interface OutgoingMessageInput {
  kind?: string;
  body?: string;
  ref_id?: string;
  client_msg_id?: string;
  metadata?: Record<string, unknown>;
}

export interface ValidatedOutgoingMessage {
  kind: ChatMessageKind;
  body: string;
  ref_id: string;
  client_msg_id?: string;
  metadata?: Record<string, unknown>;
}

export type ValidationResult<T> =
  { ok: true; value: T } | { ok: false; code: string; message: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readStr(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function readNum(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const parsed = Number.parseInt(value.trim(), 10);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}

function readIsoTimestamp(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (isRecord(value) && typeof value.seconds === "number") {
    const ms = value.seconds * 1000 + Math.trunc(readNum(value.nanos, 0) / 1_000_000);
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return "";
}

function parseMetadata(raw: unknown): Record<string, unknown> | undefined {
  if (!isRecord(raw)) return undefined;
  return Object.keys(raw).length > 0 ? raw : undefined;
}

export function normalizeMessageKind(raw: unknown): ChatMessageKind {
  if (typeof raw === "number") {
    if (raw === 2) return "image";
    if (raw === 3) return "product";
    if (raw === 4) return "order";
    if (raw === 5) return "voucher";
    return "text";
  }
  if (typeof raw !== "string") return "text";
  const clean = raw.trim().toLowerCase();
  if (clean === "image" || clean === "message_kind_image") return "image";
  if (clean === "product" || clean === "message_kind_product") return "product";
  if (clean === "order" || clean === "message_kind_order") return "order";
  if (clean === "voucher" || clean === "message_kind_voucher") return "voucher";
  return "text";
}

function normalizeSenderRole(raw: unknown): ChatSenderRole | undefined {
  if (typeof raw !== "string") return undefined;
  const clean = raw.trim().toLowerCase();
  return CHAT_SENDER_ROLES.find((role) => role === clean);
}

export function normalizeMessage(raw: unknown): ChatMessageDTO | null {
  if (!isRecord(raw)) return null;
  const id = readStr(raw.id).trim();
  const conversationId = readStr(raw.conversation_id ?? raw.conversationId).trim();
  const body = readStr(raw.body ?? raw.text);
  const refId = readStr(raw.ref_id ?? raw.refId).trim();
  if (!id && !body && !refId) return null;

  const senderId = readStr(raw.sender_id ?? raw.senderId).trim();
  const senderRole = normalizeSenderRole(raw.sender_role ?? raw.senderRole);
  const senderName = readStr(raw.sender_name ?? raw.senderName).trim() || undefined;
  const kind = normalizeMessageKind(raw.kind);
  const seqVal = readNum(raw.seq, 0);
  const seq = seqVal > 0 ? seqVal : undefined;
  const isAutoReply = Boolean(raw.is_auto_reply ?? raw.isAutoReply);
  const clientMsgId = readStr(raw.client_msg_id ?? raw.clientMsgId).trim() || undefined;
  const metadata = parseMetadata(raw.metadata);
  const createdAt = readIsoTimestamp(raw.created_at ?? raw.createdAt) || new Date(0).toISOString();

  return {
    id: id || clientMsgId || `msg-${createdAt}`,
    conversation_id: conversationId,
    sender_id: senderId,
    ...(senderRole ? { sender_role: senderRole } : {}),
    ...(senderName ? { sender_name: senderName } : {}),
    kind,
    body,
    ref_id: refId,
    ...(seq !== undefined ? { seq } : {}),
    ...(isAutoReply ? { is_auto_reply: true } : {}),
    ...(clientMsgId ? { client_msg_id: clientMsgId } : {}),
    ...(metadata ? { metadata } : {}),
    created_at: createdAt,
  };
}

export function normalizeConversation(raw: unknown): ChatConversationDTO | null {
  if (!isRecord(raw)) return null;
  const id = readStr(raw.id).trim();
  if (!id) return null;

  const buyerId = readStr(raw.buyer_id ?? raw.buyerId).trim();
  const buyerName =
    readStr(raw.buyer_name ?? raw.buyerName).trim() ||
    (buyerId ? `Khách hàng #${buyerId.slice(0, 6)}` : "Khách hàng");
  const shopId = readStr(raw.shop_id ?? raw.shopId).trim();
  const shopName = readStr(raw.shop_name ?? raw.shopName).trim();
  const siteHost = readStr(raw.site_host ?? raw.siteHost).trim();
  const lastMsgObj = isRecord(raw.last_message) ? raw.last_message : null;
  const lastMessageId = readStr(raw.last_message_id ?? raw.lastMessageId ?? lastMsgObj?.id).trim();
  const lastMessageSeq = readNum(raw.last_message_seq ?? raw.lastMessageSeq, 0);
  const lastMessagePreview = readStr(
    raw.last_message_preview ?? raw.lastMessagePreview ?? lastMsgObj?.body
  ).trim();
  const lastMessageSenderRole = readStr(
    raw.last_message_sender_role ?? raw.lastMessageSenderRole ?? lastMsgObj?.sender_role
  ).trim();
  const createdAt = readIsoTimestamp(raw.created_at ?? raw.createdAt);
  const updatedAt = readIsoTimestamp(raw.updated_at ?? raw.updatedAt) || createdAt;
  const lastMessageAt =
    readIsoTimestamp(raw.last_message_at ?? raw.lastMessageAt ?? lastMsgObj?.created_at) ||
    updatedAt;
  const unreadCount = Math.max(0, readNum(raw.unread_count ?? raw.unreadCount ?? raw.unread, 0));
  const rawBuyerRead = raw.buyer_last_read_seq ?? raw.buyerLastReadSeq;
  const rawSellerRead = raw.seller_last_read_seq ?? raw.sellerLastReadSeq;
  const hasBuyerRead =
    typeof rawBuyerRead === "number" ||
    (typeof rawBuyerRead === "string" && rawBuyerRead.trim() !== "");
  const hasSellerRead =
    typeof rawSellerRead === "number" ||
    (typeof rawSellerRead === "string" && rawSellerRead.trim() !== "");
  const buyerLastReadSeq = hasBuyerRead ? Math.max(0, readNum(rawBuyerRead, 0)) : undefined;
  const sellerLastReadSeq = hasSellerRead ? Math.max(0, readNum(rawSellerRead, 0)) : undefined;

  return {
    id,
    buyer_id: buyerId,
    buyer_name: buyerName,
    shop_id: shopId,
    shop_name: shopName,
    site_host: siteHost,
    last_message_id: lastMessageId,
    last_message_seq: lastMessageSeq,
    last_message_preview: lastMessagePreview,
    last_message_sender_role: lastMessageSenderRole,
    last_message_at: lastMessageAt,
    ...(buyerLastReadSeq !== undefined ? { buyer_last_read_seq: buyerLastReadSeq } : {}),
    ...(sellerLastReadSeq !== undefined ? { seller_last_read_seq: sellerLastReadSeq } : {}),
    unread_count: unreadCount,
    created_at: createdAt,
    updated_at: updatedAt,
  };
}

function messageSortTimestamp(msg: ChatMessageDTO): number {
  const t = Date.parse(msg.created_at);
  return Number.isNaN(t) ? 0 : t;
}

/**
 * Merge message lists: deduplicates by `id` and reconciles optimistic `client_msg_id` entries,
 * returning messages sorted ascending by `created_at` (tie-broken by `seq` then `id`).
 */
export function mergeMessages(
  existing: readonly ChatMessageDTO[],
  incoming: readonly ChatMessageDTO[]
): ChatMessageDTO[] {
  const byId = new Map<string, ChatMessageDTO>();
  const clientIdToKey = new Map<string, string>();

  const upsert = (msg: ChatMessageDTO) => {
    if (msg.client_msg_id && clientIdToKey.has(msg.client_msg_id)) {
      const prevKey = clientIdToKey.get(msg.client_msg_id)!;
      if (prevKey !== msg.id) {
        byId.delete(prevKey);
      }
    }
    byId.set(msg.id, msg);
    if (msg.client_msg_id) {
      clientIdToKey.set(msg.client_msg_id, msg.id);
    }
  };

  for (const msg of existing) upsert(msg);
  for (const msg of incoming) upsert(msg);

  return [...byId.values()].sort((a, b) => {
    const timeDiff = messageSortTimestamp(a) - messageSortTimestamp(b);
    if (timeDiff !== 0) return timeDiff;
    const seqDiff = (a.seq ?? 0) - (b.seq ?? 0);
    if (seqDiff !== 0) return seqDiff;
    return a.id.localeCompare(b.id);
  });
}

const LOCAL_DEV_HTTP_MEDIA_HOSTS = new Set(["localhost", "nexusmart.localhost"]);

function isLocalDevHttpHostname(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase();
  return LOCAL_DEV_HTTP_MEDIA_HOSTS.has(lower) || lower.endsWith(".localhost");
}

function isStrictPlatformMediaPath(pathname: string): boolean {
  if (!pathname.startsWith("/media/")) return false;
  return isValidMediaKey(pathname.slice("/media/".length));
}

/**
 * Sanitizes chat image URLs:
 * - Allows safe `https://` URLs and safe relative paths via `sanitizeSafeUrl`.
 * - Also allows local dev HTTP platform media URLs (`http://<localhost|*.localhost>[:port]/media/(shops|users)/...`)
 *   so dev `CHAT_IMAGE_ALLOWED_HOSTS` (`nexusmart.localhost`) works without opening external `http://`.
 */
export function sanitizeChatImageUrl(raw: string | undefined | null): string {
  const safe = sanitizeSafeUrl(raw);
  if (safe) return safe;
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes("\\")) return "";
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return "";
  }
  if (
    parsed.protocol === "http:" &&
    !parsed.username &&
    !parsed.password &&
    !parsed.search &&
    !parsed.hash &&
    isLocalDevHttpHostname(parsed.hostname) &&
    isStrictPlatformMediaPath(parsed.pathname)
  ) {
    return parsed.toString();
  }
  return "";
}

/**
 * Resolves the safe browser `<img>`/`<a>` URL for a chat image message.
 * Converts local dev HTTP `/media/...` URLs to same-origin `/media/...` paths so they pass
 * strict CSP `img-src 'self' https: data: blob:` when viewed on shop subdomains.
 */
export function resolveChatImageDisplaySrc(raw: string | undefined | null): string {
  const safe = sanitizeChatImageUrl(raw);
  if (!safe) return "";
  if (safe.startsWith("http://")) {
    try {
      const parsed = new URL(safe);
      if (isStrictPlatformMediaPath(parsed.pathname)) {
        return parsed.pathname;
      }
    } catch {
      return "";
    }
  }
  return safe;
}

export interface UploadedChatMediaInput {
  url: string;
  content_type: string;
  bytes: number;
}

/**
 * Builds an outgoing `kind: "image"` chat payload from a `POST /api/me/media` response,
 * combining the platform root origin (`SITE_ROOT_DOMAIN`, never a shop subdomain) with the
 * uploaded `/media/users/...` path and passing `{ content_type, size_bytes }` metadata for
 * `services/chat` hybrid allowlist validation.
 */
export function buildChatUploadedImagePayload(
  uploaded: UploadedChatMediaInput,
  platformOrigin: string | null | undefined
): ValidationResult<{
  kind: "image";
  body: string;
  metadata: { content_type: string; size_bytes: number };
}> {
  const cleanPath = (uploaded?.url ?? "").trim();
  if (!isStrictPlatformMediaPath(cleanPath)) {
    return {
      ok: false,
      code: "INVALID_IMAGE_URL",
      message: "Đường dẫn ảnh tải lên không hợp lệ. Vui lòng thử lại.",
    };
  }
  const normalizedCt = normalizeMediaContentType(uploaded?.content_type);
  const sizeBytes =
    typeof uploaded?.bytes === "number" && Number.isFinite(uploaded.bytes)
      ? Math.trunc(uploaded.bytes)
      : 0;
  if (!normalizedCt || sizeBytes <= 0 || sizeBytes > MEDIA_MAX_BYTES) {
    return {
      ok: false,
      code: "INVALID_IMAGE_METADATA",
      message: "Thông tin tệp ảnh không hợp lệ. Chỉ hỗ trợ ảnh JPEG, PNG hoặc WebP tối đa 5 MB.",
    };
  }

  const rawOrigin = (platformOrigin ?? "").trim();
  if (!rawOrigin) {
    return {
      ok: false,
      code: "MISSING_PLATFORM_ORIGIN",
      message: "Không thể xác định địa chỉ máy chủ ảnh. Vui lòng tải lại trang và thử lại.",
    };
  }

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(rawOrigin);
  } catch {
    return {
      ok: false,
      code: "INVALID_PLATFORM_ORIGIN",
      message: "Địa chỉ máy chủ ảnh không hợp lệ. Vui lòng tải lại trang và thử lại.",
    };
  }

  const isSafeOrigin =
    Boolean(parsedOrigin.hostname) &&
    !parsedOrigin.username &&
    !parsedOrigin.password &&
    (parsedOrigin.protocol === "https:" ||
      (parsedOrigin.protocol === "http:" && isLocalDevHttpHostname(parsedOrigin.hostname)));

  if (!isSafeOrigin) {
    return {
      ok: false,
      code: "INVALID_PLATFORM_ORIGIN",
      message: "Địa chỉ máy chủ ảnh không hợp lệ. Vui lòng tải lại trang và thử lại.",
    };
  }

  return {
    ok: true,
    value: {
      kind: "image",
      body: `${parsedOrigin.origin}${cleanPath}`,
      metadata: {
        content_type: normalizedCt,
        size_bytes: sizeBytes,
      },
    },
  };
}

export function validateOutgoingMessage(
  input: unknown
): ValidationResult<ValidatedOutgoingMessage> {
  if (!isRecord(input)) {
    return { ok: false, code: "INVALID_PAYLOAD", message: "Nội dung tin nhắn không hợp lệ." };
  }

  const rawKind = input.kind === undefined || input.kind === "" ? "text" : input.kind;
  if (
    typeof rawKind !== "string" ||
    !(ALLOWED_CHAT_MESSAGE_KINDS as readonly string[]).includes(rawKind.trim().toLowerCase())
  ) {
    return { ok: false, code: "INVALID_KIND", message: "Loại tin nhắn không được hỗ trợ." };
  }
  const kind = rawKind.trim().toLowerCase() as ChatMessageKind;

  const rawBody = typeof input.body === "string" ? input.body.trim() : "";
  const rawRefId = typeof input.ref_id === "string" ? input.ref_id.trim() : "";
  const clientMsgId =
    typeof input.client_msg_id === "string" && input.client_msg_id.trim().length > 0
      ? input.client_msg_id.trim().slice(0, 100)
      : undefined;
  const metadata = isRecord(input.metadata) ? input.metadata : undefined;

  if (rawBody.length > MAX_CHAT_BODY_LENGTH) {
    return {
      ok: false,
      code: "MESSAGE_TOO_LONG",
      message: `Tin nhắn không được vượt quá ${MAX_CHAT_BODY_LENGTH.toLocaleString("vi-VN")} ký tự.`,
    };
  }

  if (rawRefId.length > MAX_CHAT_REF_ID_LENGTH) {
    return {
      ok: false,
      code: "INVALID_REF_ID",
      message: "Mã tham chiếu sản phẩm hoặc đơn hàng quá dài.",
    };
  }

  if (kind === "text") {
    if (!rawBody) {
      return {
        ok: false,
        code: "EMPTY_MESSAGE",
        message: "Vui lòng nhập nội dung tin nhắn trước khi gửi.",
      };
    }
    return {
      ok: true,
      value: {
        kind,
        body: rawBody,
        ref_id: rawRefId,
        ...(clientMsgId ? { client_msg_id: clientMsgId } : {}),
        ...(metadata ? { metadata } : {}),
      },
    };
  }

  if (kind === "image") {
    const safeImageUrl = sanitizeChatImageUrl(rawBody);
    if (!safeImageUrl) {
      return {
        ok: false,
        code: "INVALID_IMAGE_URL",
        message:
          "Đường dẫn ảnh không hợp lệ. Chỉ chấp nhận ảnh tải lên hệ thống hoặc liên kết HTTPS.",
      };
    }
    return {
      ok: true,
      value: {
        kind,
        body: safeImageUrl,
        ref_id: rawRefId,
        ...(clientMsgId ? { client_msg_id: clientMsgId } : {}),
        ...(metadata ? { metadata } : {}),
      },
    };
  }

  // kind === "product" | "order"
  if (!rawRefId) {
    return {
      ok: false,
      code: "MISSING_REF_ID",
      message:
        kind === "product"
          ? "Vui lòng chọn hoặc nhập mã sản phẩm cần gửi."
          : "Vui lòng nhập mã đơn hàng cần gửi.",
    };
  }

  const fallbackBody = kind === "product" ? `Sản phẩm ${rawRefId}` : `Đơn hàng ${rawRefId}`;
  return {
    ok: true,
    value: {
      kind,
      body: rawBody || fallbackBody,
      ref_id: rawRefId,
      ...(clientMsgId ? { client_msg_id: clientMsgId } : {}),
      ...(metadata ? { metadata } : {}),
    },
  };
}

export function validateAutoReplyInput(
  input: unknown
): ValidationResult<{ enabled: boolean; message: string }> {
  if (!isRecord(input) || typeof input.enabled !== "boolean") {
    return {
      ok: false,
      code: "INVALID_AUTO_REPLY",
      message: "Vui lòng chọn trạng thái bật hoặc tắt trả lời tự động.",
    };
  }
  const message = typeof input.message === "string" ? input.message.trim() : "";
  if (message.length > MAX_AUTO_REPLY_LENGTH) {
    return {
      ok: false,
      code: "AUTO_REPLY_TOO_LONG",
      message: `Tin nhắn trả lời tự động tối đa ${MAX_AUTO_REPLY_LENGTH} ký tự.`,
    };
  }
  if (input.enabled && !message) {
    return {
      ok: false,
      code: "EMPTY_AUTO_REPLY",
      message: "Vui lòng nhập lời chào tự động khi bật tính năng này.",
    };
  }
  return { ok: true, value: { enabled: input.enabled, message } };
}

export function parseGatewayConversationsResponse(
  raw: unknown,
  shopId: string,
  opts: { allowEmptyShopId?: boolean } = {}
): { conversations: ChatConversationDTO[]; total: number; total_unread: number } {
  const rec = isRecord(raw) ? raw : {};
  const rawItems = Array.isArray(rec.items) ? rec.items : [];
  const conversations = rawItems
    .map((item) => normalizeConversation(item))
    .filter(
      (c): c is ChatConversationDTO =>
        c !== null && (c.shop_id === shopId || (Boolean(opts.allowEmptyShopId) && !c.shop_id))
    );
  const total = typeof rec.total === "number" ? rec.total : conversations.length;
  const totalUnread =
    typeof rec.total_unread === "number"
      ? rec.total_unread
      : conversations.reduce((sum, c) => sum + c.unread_count, 0);
  return { conversations, total, total_unread: totalUnread };
}

export function parseGatewayMessagesResponse(raw: unknown): {
  conversation: ChatConversationDTO | null;
  messages: ChatMessageDTO[];
  next_before: string;
  latest_cursor: string;
  has_more: boolean;
} {
  const rec = isRecord(raw) ? raw : {};
  const conversation = normalizeConversation(rec.conversation);
  const rawItems = Array.isArray(rec.items) ? rec.items : [];
  const parsed = rawItems
    .map((item) => normalizeMessage(item))
    .filter((m): m is ChatMessageDTO => m !== null);
  return {
    conversation,
    messages: mergeMessages([], parsed),
    next_before: readStr(rec.next_before),
    latest_cursor: readStr(rec.latest_cursor),
    has_more: Boolean(rec.has_more),
  };
}

export function buildGatewaySendMessageBody(
  payload: ValidatedOutgoingMessage
): Record<string, unknown> {
  return {
    kind: payload.kind,
    body: payload.body,
    ref_id: payload.ref_id,
    ...(payload.client_msg_id ? { client_msg_id: payload.client_msg_id } : {}),
    ...(payload.metadata ? { metadata: payload.metadata } : {}),
  };
}

export function buildGatewayAutoReplyBody(input: { enabled: boolean; message: string }): {
  enabled: boolean;
  greeting_message: string;
} {
  return {
    enabled: input.enabled,
    greeting_message: input.message,
  };
}

export function normalizeAutoReplyConfig(raw: unknown): ChatAutoReplyConfigDTO {
  if (!isRecord(raw) || !isRecord(raw.config)) {
    return { enabled: false, message: "" };
  }
  const src = raw.config;
  const enabled = Boolean(src.enabled);
  const message = readStr(src.greeting_message).trim();
  const offlineEnabled = typeof src.offline_enabled === "boolean" ? src.offline_enabled : undefined;
  const offlineMessage = readStr(src.offline_message).trim() || undefined;
  const updatedAt = readIsoTimestamp(src.updated_at) || undefined;
  return {
    enabled,
    message,
    ...(offlineEnabled !== undefined ? { offline_enabled: offlineEnabled } : {}),
    ...(offlineMessage ? { offline_message: offlineMessage } : {}),
    ...(updatedAt ? { updated_at: updatedAt } : {}),
  };
}

export interface OffPlatformContactCheck {
  flagged: boolean;
  reasons: ("phone" | "external_link")[];
}

// Vietnamese mobile (03x/05x/07x/08x/09x) & landline (02x) or +84/0084 prefixed numbers
const VN_PHONE_RE =
  /(?:^|[^\d])(?:(?:\+|00)84[\s.-]?|0)(?:(?:3|5|7|8|9)\d(?:[\s.-]?\d){7}|2\d(?:[\s.-]?\d){8})(?:$|[^\d])/;

const URL_MATCH_RE = /\bhttps?:\/\/[^\s<>"']+/gi;
const EXTERNAL_SHORT_HOST_RE =
  /\b(?:www\.|zalo\.me\/|fb\.com\/|fb\.me\/|m\.me\/|facebook\.com\/|t\.me\/|telegram\.me\/|bit\.ly\/|tinyurl\.com\/|shopee\.vn\/|lazada\.vn\/|tiki\.vn\/)[^\s<>"']*/i;

function isTrustedPlatformHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return (
    lower === "nexusmart.vn" ||
    lower.endsWith(".nexusmart.vn") ||
    lower === "nexusmart.localhost" ||
    lower.endsWith(".nexusmart.localhost") ||
    lower === "localhost"
  );
}

/**
 * UC-B14: Detect Vietnamese phone numbers or external off-platform links in chat text
 * so the UI displays a safety warning against off-platform transactions.
 */
export function detectOffPlatformContact(text: string): OffPlatformContactCheck {
  const reasons: ("phone" | "external_link")[] = [];
  if (!text || !text.trim()) {
    return { flagged: false, reasons };
  }

  if (VN_PHONE_RE.test(text)) {
    reasons.push("phone");
  }

  let hasExternalLink = false;
  const urlMatches = text.match(URL_MATCH_RE) ?? [];
  for (const rawUrl of urlMatches) {
    try {
      const parsed = new URL(rawUrl);
      if (!isTrustedPlatformHost(parsed.hostname)) {
        hasExternalLink = true;
        break;
      }
    } catch {
      hasExternalLink = true;
      break;
    }
  }

  if (!hasExternalLink && EXTERNAL_SHORT_HOST_RE.test(text)) {
    hasExternalLink = true;
  }

  if (hasExternalLink) {
    reasons.push("external_link");
  }

  return { flagged: reasons.length > 0, reasons };
}

/**
 * Capped exponential backoff for WebSocket reconnects:
 * 1s -> 2s -> 4s -> 8s -> 15s (max).
 */
export function computeReconnectDelayMs(attempt: number): number {
  const safeAttempt = Number.isFinite(attempt) && attempt > 0 ? Math.floor(attempt) : 0;
  const raw = 1000 * Math.pow(2, Math.min(safeAttempt, 6));
  return Math.min(15_000, raw);
}

export function parseWsIncomingEvent(raw: unknown): WsIncomingEvent | null {
  let obj: unknown = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  if (!isRecord(obj)) return null;

  const type = readStr(obj.type ?? obj.event)
    .trim()
    .toLowerCase();
  if (type === "message" || type === "new_message" || type === "chat.message") {
    const msg = normalizeMessage(obj.message ?? obj.payload ?? obj);
    if (!msg) return null;
    const convId = msg.conversation_id || readStr(obj.conversation_id ?? obj.conversationId).trim();
    return {
      type: "message",
      conversation_id: convId,
      message: { ...msg, conversation_id: convId },
    };
  }

  if (type === "typing") {
    const convId = readStr(obj.conversation_id ?? obj.conversationId).trim();
    if (!convId) return null;
    return {
      type: "typing",
      conversation_id: convId,
      sender_id: readStr(obj.sender_id ?? obj.senderId ?? obj.user_id).trim(),
      is_typing: obj.is_typing !== false,
    };
  }

  if (type === "read" || type === "read_receipt") {
    const convId = readStr(obj.conversation_id ?? obj.conversationId).trim();
    if (!convId) return null;
    const seq = readNum(obj.last_read_seq ?? obj.lastReadSeq, 0);
    const msgId = readStr(obj.message_id ?? obj.messageId).trim() || undefined;
    const readerRole = normalizeSenderRole(obj.reader_role ?? obj.readerRole);
    return {
      type: "read",
      conversation_id: convId,
      reader_id: readStr(obj.reader_id ?? obj.readerId ?? obj.user_id ?? obj.sender_id).trim(),
      ...(readerRole ? { reader_role: readerRole } : {}),
      ...(seq > 0 ? { last_read_seq: seq } : {}),
      ...(msgId ? { message_id: msgId } : {}),
    };
  }

  if (type === "ack") {
    const embedded = obj.message ? normalizeMessage(obj.message) : null;
    const convId =
      readStr(obj.conversation_id ?? obj.conversationId).trim() || embedded?.conversation_id || "";
    const messageId =
      readStr(obj.message_id ?? obj.messageId ?? obj.id).trim() || embedded?.id || "";
    if (!messageId) return null;
    const clientMsgId =
      readStr(obj.client_msg_id ?? obj.clientMsgId).trim() || embedded?.client_msg_id || undefined;
    const seqVal = readNum(obj.seq, embedded?.seq ?? 0);
    return {
      type: "ack",
      conversation_id: convId,
      message_id: messageId,
      ...(clientMsgId ? { client_msg_id: clientMsgId } : {}),
      ...(seqVal > 0 ? { seq: seqVal } : {}),
      ...(embedded ? { message: embedded } : {}),
    };
  }

  if (type === "error") {
    return {
      type: "error",
      code: readStr(obj.code, "WS_ERROR").trim() || "WS_ERROR",
      message: readStr(obj.message, "Không thể xử lý tin nhắn lúc này. Vui lòng thử lại.").trim(),
    };
  }

  return null;
}

export interface ParsedProductRefCard {
  name: string;
  priceVnd?: number;
  slug?: string;
  image?: string;
}

export function parseProductRefCard(msg: ChatMessageDTO): ParsedProductRefCard {
  const meta = msg.metadata;
  if (meta) {
    const name = readStr(meta.name).trim() || msg.body || `Sản phẩm ${msg.ref_id}`;
    const price = readNum(meta.price_vnd ?? meta.priceVnd, -1);
    const slug = readStr(meta.slug).trim() || undefined;
    const image = sanitizeSafeUrl(readStr(meta.image)) || undefined;
    return {
      name,
      ...(price >= 0 ? { priceVnd: price } : {}),
      ...(slug ? { slug } : {}),
      ...(image ? { image } : {}),
    };
  }
  if (msg.body.startsWith("{")) {
    try {
      const parsed = JSON.parse(msg.body);
      if (isRecord(parsed)) {
        const name = readStr(parsed.name).trim() || `Sản phẩm ${msg.ref_id}`;
        const price = readNum(parsed.price_vnd ?? parsed.priceVnd, -1);
        const slug = readStr(parsed.slug).trim() || undefined;
        const image = sanitizeSafeUrl(readStr(parsed.image)) || undefined;
        return {
          name,
          ...(price >= 0 ? { priceVnd: price } : {}),
          ...(slug ? { slug } : {}),
          ...(image ? { image } : {}),
        };
      }
    } catch {
      // fall through to plain body
    }
  }
  return { name: msg.body || `Sản phẩm ${msg.ref_id}` };
}

export function parseOrderRefCard(msg: ChatMessageDTO): { label: string; orderCode: string } {
  const meta = msg.metadata;
  const codeFromMeta = meta ? readStr(meta.order_code ?? meta.orderCode).trim() : "";
  const bodyWithoutPrefix = msg.body
    .trim()
    .replace(/^Đơn(?:\s+hàng)?\s+/i, "")
    .trim();
  const orderCode =
    codeFromMeta || (bodyWithoutPrefix.startsWith("NM-") ? bodyWithoutPrefix : "") || msg.ref_id;
  const label = msg.body || `Đơn hàng ${orderCode}`;
  return { label, orderCode };
}

export interface ChatVoucherRefCard {
  voucherId: string;
  code: string;
  title: string;
  discountLabel: string;
  minOrderVnd?: number;
  endsAt?: string;
  newUserOnly: boolean;
}

export function parseVoucherRefCard(msg: ChatMessageDTO): ChatVoucherRefCard {
  const meta = msg.metadata;
  const voucherId =
    (meta ? readStr(meta.voucher_id ?? meta.voucherId).trim() : "") || msg.ref_id.trim();
  const code = (meta ? readStr(meta.code).trim() : "") || msg.body.trim();
  const title =
    (meta ? readStr(meta.title ?? meta.name).trim() : "") ||
    (code ? `Mã giảm giá ${code}` : "Mã giảm giá từ cửa hàng");
  const discountLabel = meta ? readStr(meta.discount_label ?? meta.discountLabel).trim() : "";
  const rawMin = meta ? readNum(meta.min_order_vnd ?? meta.minOrderVnd, 0) : 0;
  const endsAt = meta ? readIsoTimestamp(meta.ends_at ?? meta.endsAt) : "";
  const newUserOnly = Boolean(meta?.new_user_only ?? meta?.newUserOnly);

  return {
    voucherId,
    code,
    title,
    discountLabel,
    ...(rawMin > 0 ? { minOrderVnd: rawMin } : {}),
    ...(endsAt ? { endsAt } : {}),
    newUserOnly,
  };
}

export function formatChatVoucherSaveError(
  err: { code?: string; message?: string } | null | undefined
): string {
  const code = (err?.code ?? "").trim().toUpperCase();
  const message = (err?.message ?? "").trim();
  if (code === "VOUCHER_NEW_USER_ONLY" || message.toUpperCase().includes("VOUCHER_NEW_USER_ONLY")) {
    return VOUCHER_NEW_USER_ONLY_MESSAGE;
  }
  return message || "Không thể lưu mã giảm giá lúc này. Vui lòng thử lại sau.";
}

export interface ChatMarkReadPayload {
  last_read_seq?: number;
  message_id?: string;
}

/**
 * Validates optional JSON body for `POST /api/chat/conversations/[id]/read`.
 * Empty body is accepted (backend advances cursor to the conversation's latest seq).
 */
export function parseOptionalChatMarkReadBody(
  rawBody: Uint8Array | string
): ValidationResult<ChatMarkReadPayload> {
  const text =
    typeof rawBody === "string" ? rawBody.trim() : new TextDecoder().decode(rawBody).trim();
  if (!text) {
    return { ok: true, value: {} };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return {
      ok: false,
      code: "INVALID_READ_PAYLOAD",
      message: "Dữ liệu đánh dấu đã đọc không hợp lệ.",
    };
  }
  if (!isRecord(parsed)) {
    return {
      ok: false,
      code: "INVALID_READ_PAYLOAD",
      message: "Dữ liệu đánh dấu đã đọc không hợp lệ.",
    };
  }
  const out: ChatMarkReadPayload = {};
  if (parsed.last_read_seq !== undefined && parsed.last_read_seq !== null) {
    if (
      typeof parsed.last_read_seq !== "number" ||
      !Number.isSafeInteger(parsed.last_read_seq) ||
      parsed.last_read_seq < 0
    ) {
      return {
        ok: false,
        code: "INVALID_READ_PAYLOAD",
        message: "Dữ liệu đánh dấu đã đọc không hợp lệ.",
      };
    }
    if (parsed.last_read_seq > 0) {
      out.last_read_seq = parsed.last_read_seq;
    }
  }
  if (parsed.message_id !== undefined && parsed.message_id !== null) {
    if (typeof parsed.message_id !== "string" || parsed.message_id.trim().length > 128) {
      return {
        ok: false,
        code: "INVALID_READ_PAYLOAD",
        message: "Dữ liệu đánh dấu đã đọc không hợp lệ.",
      };
    }
    const cleanId = parsed.message_id.trim();
    if (cleanId) {
      out.message_id = cleanId;
    }
  }
  return { ok: true, value: out };
}

/**
 * Monotonically advances the peer's read cursor when a WS `read_receipt`/`read` event
 * comes from the counterparty (ignoring self-echo read receipts).
 */
export function applyReadReceiptCursor(input: {
  currentPeerLastReadSeq: number;
  event: Extract<WsIncomingEvent, { type: "read" }>;
  viewerRole: "buyer" | "seller";
  viewerUserId?: string;
}): number {
  const current = Math.max(0, Math.trunc(input.currentPeerLastReadSeq || 0));
  const seq =
    typeof input.event.last_read_seq === "number" ? Math.trunc(input.event.last_read_seq) : 0;
  if (seq <= current) return current;

  const readerRole = input.event.reader_role;
  if (readerRole) {
    if (readerRole === input.viewerRole) return current;
    return seq;
  }
  const readerId = (input.event.reader_id ?? "").trim();
  const viewerId = (input.viewerUserId ?? "").trim();
  if (readerId && viewerId && readerId === viewerId) {
    return current;
  }
  return seq;
}

/**
 * Returns the ID of the latest own message already seen by the peer (`seq <= peerLastReadSeq`),
 * or `null` when no own message has been seen yet.
 */
export function resolveLastSeenOwnMessageId(
  messages: readonly ChatMessageDTO[],
  opts: {
    peerLastReadSeq: number;
    isOwnMessage: (msg: ChatMessageDTO) => boolean;
  }
): string | null {
  const cursor = Math.max(0, Math.trunc(opts.peerLastReadSeq || 0));
  if (cursor <= 0) return null;
  let latestId: string | null = null;
  let latestSeq = 0;
  for (const msg of messages) {
    if (!opts.isOwnMessage(msg)) continue;
    const seq = typeof msg.seq === "number" ? Math.trunc(msg.seq) : 0;
    if (seq > 0 && seq <= cursor && seq >= latestSeq) {
      latestSeq = seq;
      latestId = msg.id;
    }
  }
  return latestId;
}

export interface MarkReadTargetDecision {
  shouldMarkRead: boolean;
  lastReadSeq: number;
  messageId?: string;
}

/**
 * Determines whether opening or syncing a conversation should call mark-read to clear unread
 * messages received while offline (advancing monotonically past `lastMarkedSeq`).
 */
export function resolveMarkReadTarget(input: {
  messages: readonly ChatMessageDTO[];
  conversation?: Pick<
    ChatConversationDTO,
    "unread_count" | "buyer_last_read_seq" | "seller_last_read_seq" | "last_message_seq"
  > | null;
  viewerRole: "buyer" | "seller";
  viewerUserId?: string;
  lastMarkedSeq: number;
}): MarkReadTargetDecision {
  const convReadSeq =
    input.viewerRole === "buyer"
      ? (input.conversation?.buyer_last_read_seq ?? 0)
      : (input.conversation?.seller_last_read_seq ?? 0);
  const floorSeq = Math.max(0, Math.trunc(input.lastMarkedSeq || 0), Math.trunc(convReadSeq || 0));

  let maxIncomingSeq = 0;
  let maxIncomingMsgId: string | undefined;
  for (const msg of input.messages) {
    const isSelf =
      msg.sender_role === input.viewerRole ||
      (!msg.sender_role && Boolean(input.viewerUserId && msg.sender_id === input.viewerUserId));
    if (isSelf) continue;
    const seq = typeof msg.seq === "number" ? Math.trunc(msg.seq) : 0;
    if (seq > maxIncomingSeq) {
      maxIncomingSeq = seq;
      maxIncomingMsgId = msg.id.startsWith("cli-") ? undefined : msg.id;
    }
  }

  if (maxIncomingSeq > floorSeq) {
    return {
      shouldMarkRead: true,
      lastReadSeq: maxIncomingSeq,
      ...(maxIncomingMsgId ? { messageId: maxIncomingMsgId } : {}),
    };
  }

  const unreadCount = Math.max(0, Math.trunc(input.conversation?.unread_count ?? 0));
  if (unreadCount > 0) {
    const convLastSeq = Math.max(0, Math.trunc(input.conversation?.last_message_seq ?? 0));
    const targetSeq = Math.max(maxIncomingSeq, convLastSeq);
    if (targetSeq > floorSeq || targetSeq === 0) {
      return {
        shouldMarkRead: true,
        lastReadSeq: targetSeq,
        ...(maxIncomingMsgId ? { messageId: maxIncomingMsgId } : {}),
      };
    }
  }

  return { shouldMarkRead: false, lastReadSeq: floorSeq };
}
