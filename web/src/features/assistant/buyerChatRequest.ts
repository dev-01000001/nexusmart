// Pure request validator and payload builder for buyer AI assistant chat (Item 22).
// Kept separate from assistantTypes.ts to stay strictly focused on buyer chat flows.
import {
  asInt,
  validateAssistantMessages,
  type AssistantChatInputMessage,
  type AssistantMessage,
  type AssistantPendingCartAction,
  type AssistantProductCard,
} from "./assistantTypes.ts";
import {
  deriveAssistantPageContext,
  sanitizeAssistantPageContext,
  type AssistantPageContext,
  type AssistantPageKind,
} from "./pageContext.ts";

export {
  deriveAssistantPageContext,
  sanitizeAssistantPageContext,
  type AssistantPageContext,
  type AssistantPageKind,
};

export const MAX_ASSISTANT_CONVERSATION_ID_LENGTH = 120;

const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;

export interface ParsedAssistantChatRequest {
  messages: AssistantChatInputMessage[];
  preview: boolean;
  conversationId?: string;
  page?: AssistantPageContext;
}

export type ParseAssistantChatRequestResult =
  | ({ ok: true } & ParsedAssistantChatRequest)
  | {
      ok: false;
      code: "INVALID_MESSAGES" | "INVALID_CONVERSATION_ID" | "INVALID_PREVIEW";
      reason: string;
    };

/**
 * Validates `POST /api/assistant/chat` body from the buyer storefront or seller preview.
 * Strictly ignores any client-supplied `shop_id` (always derived from the request Host or verified seller session)
 * and silently ignores any legacy `confirmed` field (v-09: cart additions are confirmed only via the card button).
 */
export function parseAssistantChatRequest(rawBody: unknown): ParseAssistantChatRequestResult {
  const obj =
    rawBody && typeof rawBody === "object" && !Array.isArray(rawBody)
      ? (rawBody as Record<string, unknown>)
      : {};

  const validated = validateAssistantMessages(obj.messages);
  if (!validated.ok) {
    return validated;
  }

  let preview = false;
  if (obj.preview !== undefined) {
    if (typeof obj.preview !== "boolean") {
      return {
        ok: false,
        code: "INVALID_PREVIEW",
        reason: "Trạng thái chạy thử không hợp lệ. Vui lòng tải lại trang và thử lại.",
      };
    }
    preview = obj.preview;
  }

  let conversationId: string | undefined;
  if (obj.conversation_id !== undefined && obj.conversation_id !== null) {
    if (typeof obj.conversation_id !== "string") {
      return {
        ok: false,
        code: "INVALID_CONVERSATION_ID",
        reason: "Mã hội thoại không hợp lệ. Vui lòng tạo hội thoại mới và thử lại.",
      };
    }
    const trimmed = obj.conversation_id.trim();
    if (trimmed.length > MAX_ASSISTANT_CONVERSATION_ID_LENGTH || CONTROL_CHAR_RE.test(trimmed)) {
      return {
        ok: false,
        code: "INVALID_CONVERSATION_ID",
        reason: "Mã hội thoại không hợp lệ. Vui lòng tạo hội thoại mới và thử lại.",
      };
    }
    if (trimmed.length > 0) {
      conversationId = trimmed;
    }
  }

  const page = sanitizeAssistantPageContext(obj.page);

  return {
    ok: true,
    messages: validated.messages,
    preview,
    ...(conversationId ? { conversationId } : {}),
    ...(page ? { page } : {}),
  };
}

export interface BuyerAssistantChatPayload {
  messages: AssistantChatInputMessage[];
  conversation_id?: string;
  page?: AssistantPageContext;
  preview?: boolean;
}

/**
 * Builds the request payload from `SiteAssistantWidget` to `/api/assistant/chat`,
 * preserving `conversation_id` across turns, attaching normalized `page` context (H1),
 * and setting `preview: true` only when running in seller preview mode.
 * Never includes `confirmed` (v-09: cart confirmation happens exclusively via the card button).
 */
export function buildBuyerAssistantChatPayload(input: {
  messages: AssistantChatInputMessage[];
  conversationId?: string | null;
  page?: AssistantPageContext | null;
  preview?: boolean;
  mode?: "site" | "preview";
}): BuyerAssistantChatPayload {
  const payload: BuyerAssistantChatPayload = {
    messages: input.messages,
  };
  const cleanConvId = (input.conversationId ?? "").trim();
  if (
    cleanConvId.length > 0 &&
    cleanConvId.length <= MAX_ASSISTANT_CONVERSATION_ID_LENGTH &&
    !CONTROL_CHAR_RE.test(cleanConvId)
  ) {
    payload.conversation_id = cleanConvId;
  }
  const safePage = sanitizeAssistantPageContext(input.page);
  if (safePage) {
    payload.page = safePage;
  }
  if (input.preview === true || input.mode === "preview") {
    payload.preview = true;
  }
  return payload;
}

export const AUTO_SCROLL_BOTTOM_THRESHOLD_PX = 80;

/**
 * Returns true when the transcript scroll container is within `thresholdPx` (default 80px)
 * of the bottom, so streaming tokens keep sticking to bottom without yanking users reading above.
 */
export function isNearTranscriptBottom(
  metrics: { scrollHeight: number; scrollTop: number; clientHeight: number },
  thresholdPx = AUTO_SCROLL_BOTTOM_THRESHOLD_PX
): boolean {
  const distanceFromBottom = metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight;
  return distanceFromBottom <= thresholdPx;
}

export interface PreparedAssistantRetryTurn<T> {
  retryText: string;
  priorMessages: T[];
  replaceIndex: number;
}

/**
 * Prepares a retry for a failed assistant message by locating the preceding buyer prompt
 * and returning the history strictly before that prompt + the failed assistant index to replace
 * in-place, preventing duplicate user messages in both UI and API payloads.
 */
export function prepareAssistantRetryTurn<
  T extends Pick<AssistantMessage, "id" | "role" | "content">,
>(messages: readonly T[], failedAssistantId: string): PreparedAssistantRetryTurn<T> | null {
  const replaceIndex = messages.findIndex(
    (m) => m.id === failedAssistantId && m.role === "assistant"
  );
  if (replaceIndex < 0) return null;
  for (let i = replaceIndex - 1; i >= 0; i -= 1) {
    const candidate = messages[i];
    if (candidate.role !== "user") continue;
    const retryText = candidate.content.trim();
    if (!retryText) continue;
    return {
      retryText,
      priorMessages: messages.slice(0, i),
      replaceIndex,
    };
  }
  return null;
}

export interface BuyerAssistantFeedbackPayload {
  conversation_id: string;
  message_id: string;
  helpful: boolean;
}

/** Builds the validated body for `POST /api/assistant/feedback`, or `null` when IDs are missing. */
export function buildBuyerAssistantFeedbackPayload(input: {
  conversationId?: string | null;
  messageId?: string | null;
  choice: "helpful" | "unhelpful";
}): BuyerAssistantFeedbackPayload | null {
  const conversationId = (input.conversationId ?? "").trim();
  const messageId = (input.messageId ?? "").trim();
  if (
    !conversationId ||
    !messageId ||
    conversationId.length > MAX_ASSISTANT_CONVERSATION_ID_LENGTH ||
    messageId.length > MAX_ASSISTANT_CONVERSATION_ID_LENGTH ||
    CONTROL_CHAR_RE.test(conversationId) ||
    CONTROL_CHAR_RE.test(messageId)
  ) {
    return null;
  }
  return {
    conversation_id: conversationId,
    message_id: messageId,
    helpful: input.choice === "helpful",
  };
}

const UUID_EXACT_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Formats a backend handoff `ticket_id` for buyer display without exposing raw UUIDs.
 * UUIDs become a short `#HT-XXXXXXXX` reference; already-short codes are kept cleanly.
 */
export function formatHandoffTicketCode(rawTicketId?: string | null): string {
  const clean = (rawTicketId ?? "").trim();
  if (!clean) return "";
  if (UUID_EXACT_RE.test(clean)) {
    return `#HT-${clean.replace(/-/g, "").slice(-8).toUpperCase()}`;
  }
  if (/^[A-Za-z0-9#_-]{3,24}$/.test(clean)) {
    return clean.startsWith("#") ? clean : `#${clean}`;
  }
  return "";
}

export interface BuyerHandoffResponseLike {
  conversation_id?: string;
  chat_conversation_id?: string;
  summary?: string;
  ticket_id?: string;
  ticket_code?: string;
  status?: string;
  within_business_hours?: boolean;
  estimated_response?: string;
}

export interface BuyerHandoffReceipt {
  title: string;
  ticketCode: string;
  summary: string;
  estimatedResponse: string;
  isOfflineQueue: boolean;
  chatConversationId: string;
}

function sanitizeHandoffConversationId(raw?: string | null): string {
  const clean = (raw ?? "").trim();
  if (
    !clean ||
    clean.length > MAX_ASSISTANT_CONVERSATION_ID_LENGTH ||
    CONTROL_CHAR_RE.test(clean)
  ) {
    return "";
  }
  return clean;
}

/** Normalizes handoff API / tool_result payloads into safe Vietnamese display fields for buyers. */
export function formatBuyerHandoffReceipt(res: BuyerHandoffResponseLike): BuyerHandoffReceipt {
  const isOfflineQueue =
    res.within_business_hours === false ||
    String(res.status ?? "").toLowerCase() === "queued_offline";
  const ticketCode =
    formatHandoffTicketCode(res.ticket_code) || formatHandoffTicketCode(res.ticket_id);
  const chatConversationId =
    sanitizeHandoffConversationId(res.chat_conversation_id) ||
    sanitizeHandoffConversationId(res.conversation_id);
  const summary = (res.summary ?? "").trim();
  const estimatedResponse = (res.estimated_response ?? "").trim();
  const title = isOfflineQueue
    ? "Đã ghi nhận phiếu hỗ trợ ngoài giờ"
    : chatConversationId
      ? "Đã tạo phiếu hỗ trợ và kết nối nhân viên cửa hàng"
      : "Đã tạo phiếu hỗ trợ";

  return {
    title,
    ticketCode,
    summary: summary || "Đã chuyển tóm tắt hội thoại tới nhân viên cửa hàng.",
    estimatedResponse,
    isOfflineQueue,
    chatConversationId,
  };
}

export interface HandoffToolResultEventLike {
  name?: string;
  ok?: boolean;
  requiresAuth?: boolean;
  error?: string;
  data?: Record<string, unknown>;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pickOptionalString(obj: Record<string, unknown>, key: string): string | undefined {
  const val = obj[key];
  return typeof val === "string" ? val : undefined;
}

/**
 * True ONLY when an SSE `tool_result` from `handoff_to_agent` explicitly offers handoff
 * (`ok === true` and `data.handoff_offer === true`, v-10).
 * Never auto-creates tickets or reads legacy ticket/status fields from `tool_result`.
 */
export function isHandoffOfferToolResult(event: HandoffToolResultEventLike): boolean {
  if ((event.name ?? "").trim().toLowerCase() !== "handoff_to_agent") {
    return false;
  }
  if (event.ok !== true || !isPlainRecord(event.data)) {
    return false;
  }
  return event.data.handoff_offer === true;
}

/** Formats the buyer-facing confirmation message after handoff succeeds (contract.md §10). */
export function formatHandoffCompletedMessage(ticketCode?: string | null): string {
  const cleanCode = (ticketCode ?? "").trim();
  if (cleanCode) {
    return `Đã chuyển cho nhân viên cửa hàng (phiếu ${cleanCode}). Cửa hàng sẽ trả lời bạn trong mục Tin nhắn.`;
  }
  return "Đã chuyển cho nhân viên cửa hàng. Cửa hàng sẽ trả lời bạn trong mục Tin nhắn.";
}

export interface HandoffOfferButtonState {
  label: string;
  disabled: boolean;
  helperText: string | null;
}

/** Resolves label, disabled state, and helper note for the inline handoff offer button (v-10). */
export function resolveHandoffOfferButtonState(input: {
  isPreview: boolean;
  handoffBusy: boolean;
  handoffReceipt?: Pick<BuyerHandoffReceipt, "ticketCode"> | null;
}): HandoffOfferButtonState {
  if (input.isPreview) {
    return {
      label: "Chuyển cho nhân viên",
      disabled: true,
      helperText: "Chỉ hoạt động trên website cửa hàng.",
    };
  }
  if (input.handoffReceipt) {
    return {
      label: "Chuyển cho nhân viên",
      disabled: true,
      helperText: formatHandoffCompletedMessage(input.handoffReceipt.ticketCode),
    };
  }
  return {
    label: input.handoffBusy ? "Đang chuyển..." : "Chuyển cho nhân viên",
    disabled: input.handoffBusy,
    helperText: null,
  };
}

export type ExecuteBuyerHandoffResult =
  | { kind: "blocked_preview" }
  | { kind: "requires_auth" }
  | { kind: "already_handled" }
  | { kind: "ok"; receipt: BuyerHandoffReceipt };

/**
 * Single-shot guard around `/api/assistant/handoff` shared by both the header button and
 * inline `handoff_offer` CTA so rapid/repeat clicks trigger at most one request.
 */
export async function executeBuyerHandoffOnce(input: {
  isPreview: boolean;
  isAuthenticated: boolean;
  inFlightRef: { current: boolean };
  completedReceipt: BuyerHandoffReceipt | null;
  sendRequest: () => Promise<BuyerHandoffResponseLike>;
}): Promise<ExecuteBuyerHandoffResult> {
  if (input.isPreview) return { kind: "blocked_preview" };
  if (!input.isAuthenticated) return { kind: "requires_auth" };
  if (input.inFlightRef.current || input.completedReceipt) {
    return { kind: "already_handled" };
  }
  input.inFlightRef.current = true;
  try {
    const res = await input.sendRequest();
    return { kind: "ok", receipt: formatBuyerHandoffReceipt(res) };
  } finally {
    input.inFlightRef.current = false;
  }
}

const CART_FAILURE_TECH_JARGON_RE =
  /\b(jwt|sse|rag|pgvector|token|sandbox|grpc|sql|redis|nats|http|503|502|500|409|401)\b/i;
const CART_FAILURE_VI_DIACRITIC_RE =
  /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/i;

/** Produces a concise, safe Vietnamese failure reason for a failed add-to-cart action card. */
export function formatCartFailureReason(rawError?: string | null, requiresAuth = false): string {
  const fallback = requiresAuth
    ? "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại."
    : "Không thể thêm sản phẩm vào giỏ hàng lúc này. Vui lòng thử lại sau.";
  const clean = (rawError ?? "").trim();
  if (
    !clean ||
    CART_FAILURE_TECH_JARGON_RE.test(clean) ||
    !CART_FAILURE_VI_DIACRITIC_RE.test(clean)
  ) {
    return fallback;
  }
  const trimmed = clean.slice(0, 180).trim();
  const capitalized = trimmed.charAt(0).toLocaleUpperCase("vi-VN") + trimmed.slice(1);
  return /[.!?]$/.test(capitalized) ? capitalized : `${capitalized}.`;
}

export interface CartToolResultEventLike {
  name?: string;
  ok?: boolean;
  requiresAuth?: boolean;
  requiresConfirmation?: boolean;
  error?: string;
  data?: Record<string, unknown>;
}

const EXPIRED_PENDING_CART_MESSAGE = "Đề xuất này đã hết hiệu lực do có yêu cầu mới hơn.";

interface PendingCardPosition {
  msgIdx: number;
  actIdx: number;
}

function findTargetPendingCartCard<T extends Pick<AssistantMessage, "pendingCartActions">>(
  messages: T[],
  skuId?: string
): PendingCardPosition | null {
  const normalizedTargetSku = (skuId ?? "").trim().toLowerCase();
  for (let msgIdx = messages.length - 1; msgIdx >= 0; msgIdx -= 1) {
    const actions = messages[msgIdx].pendingCartActions;
    if (!actions?.length) continue;
    for (let actIdx = actions.length - 1; actIdx >= 0; actIdx -= 1) {
      const action = actions[actIdx];
      if (action.status !== "pending") continue;
      if (!normalizedTargetSku || action.skuId.trim().toLowerCase() === normalizedTargetSku) {
        return { msgIdx, actIdx };
      }
    }
  }
  return null;
}

function updatePendingCartActions<T extends Pick<AssistantMessage, "pendingCartActions">>(
  messages: T[],
  target: PendingCardPosition | null,
  patchTarget?: (action: AssistantPendingCartAction) => AssistantPendingCartAction
): T[] {
  const hasAnyPending = messages.some((m) =>
    m.pendingCartActions?.some((a) => a.status === "pending")
  );
  if (!hasAnyPending) return messages;
  return messages.map((m, msgIdx) =>
    m.pendingCartActions?.some((a) => a.status === "pending")
      ? {
          ...m,
          pendingCartActions: m.pendingCartActions.map((a, actIdx) => {
            if (a.status !== "pending") return a;
            if (target && patchTarget && msgIdx === target.msgIdx && actIdx === target.actIdx) {
              return patchTarget(a);
            }
            return {
              ...a,
              status: "expired" as const,
              statusMessage: EXPIRED_PENDING_CART_MESSAGE,
            };
          }),
        }
      : m
  );
}

/**
 * Reconciles prior pending cart confirmation cards after an `add_to_cart` SSE `tool_result`:
 * - When `cartAdded` is false, leaves existing pending cards untouched (v-09: no server-side confirmation turn).
 * - When `cartAdded` is true, selects ONLY the newest pending card matching `data.sku_id`
 *   (or the newest pending card when `sku_id` is absent), transitions it to `"added"`, updates
 *   `quantity` from `data.quantity` (e.g. when clamped to stock), and expires older pending cards.
 */
export function reconcilePendingCartActionsAfterToolResult<
  T extends Pick<AssistantMessage, "pendingCartActions">,
>(
  messages: T[],
  event: CartToolResultEventLike,
  opts: { cartAdded: boolean; addedStatusMessage?: string }
): T[] {
  if (!opts.cartAdded) return messages;
  const data = isPlainRecord(event.data) ? event.data : undefined;
  const targetSkuId =
    pickOptionalString(data ?? {}, "sku_id") ?? pickOptionalString(data ?? {}, "skuId");
  const target = findTargetPendingCartCard(messages, targetSkuId);
  if (!target) return messages;

  const reportedQty = asInt(data?.quantity);
  const cartQty = asInt(data?.cart_quantity);
  const actualQuantity =
    reportedQty && reportedQty > 0 ? reportedQty : cartQty && cartQty > 0 ? cartQty : undefined;
  const clampedToStock = Boolean(data?.clamped_to_stock || data?.clampedToStock);
  const addedMessage = clampedToStock
    ? actualQuantity !== undefined
      ? `Đã thêm tối đa ${actualQuantity} sản phẩm còn sẵn (điều chỉnh theo tồn kho).`
      : "Đã thêm số lượng tối đa còn sẵn vào giỏ hàng."
    : opts.addedStatusMessage || "Đã thêm vào giỏ hàng.";

  return updatePendingCartActions(messages, target, (a) => ({
    ...a,
    quantity: actualQuantity ?? a.quantity,
    status: "added" as const,
    statusMessage: addedMessage,
  }));
}

/**
 * Reconciles prior pending cart cards and returns the product/cart cards for the current assistant
 * reply:
 * - When a new pending confirmation card arrives, expires older pending cards immediately.
 * - Otherwise reconciles prior pending cards when `cartAdded` is true and keeps the extracted
 *   product and cart cards for the current reply.
 */
export function resolveCartCardsAfterToolResult<
  T extends Pick<AssistantMessage, "pendingCartActions">,
>(
  messages: T[],
  event: CartToolResultEventLike,
  opts: {
    cartAdded: boolean;
    extractedProducts: AssistantProductCard[];
    extractedPendingCartActions: AssistantPendingCartAction[];
  }
): {
  messages: T[];
  productsForCurrentTurn: AssistantProductCard[];
  cartActionsForCurrentTurn: AssistantPendingCartAction[];
} {
  const hasNewPendingCard =
    !opts.cartAdded && opts.extractedPendingCartActions.some((a) => a.status === "pending");
  if (hasNewPendingCard) {
    return {
      messages: updatePendingCartActions(messages, null),
      productsForCurrentTurn: opts.extractedProducts,
      cartActionsForCurrentTurn: opts.extractedPendingCartActions,
    };
  }

  const addedStatusMessage = opts.extractedPendingCartActions.find(
    (a) => a.status === "added" && a.statusMessage
  )?.statusMessage;
  const reconciled = reconcilePendingCartActionsAfterToolResult(messages, event, {
    cartAdded: opts.cartAdded,
    addedStatusMessage,
  });
  return {
    messages: reconciled,
    productsForCurrentTurn: opts.extractedProducts,
    cartActionsForCurrentTurn: opts.extractedPendingCartActions,
  };
}
