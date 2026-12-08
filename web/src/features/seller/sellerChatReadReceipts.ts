// Pure read-receipt state helpers for Seller Chat (/seller/chat).
// Zero Next.js/DOM imports so Node tests run directly.
import {
  applyReadReceiptCursor,
  type ChatConversationDTO,
  type ChatMessageDTO,
  type WsIncomingEvent,
} from "../chat/chatTypes.ts";

/**
 * Monotonically merges `buyer_last_read_seq` from loaded conversation DTOs into
 * the per-conversation read-cursor map without regressing newer live WS cursors.
 */
export function mergeBuyerReadCursorsFromConversations(
  current: Readonly<Record<string, number>>,
  conversations: ReadonlyArray<Pick<ChatConversationDTO, "id" | "buyer_last_read_seq">>
): Record<string, number> {
  let next: Record<string, number> | null = null;
  for (const conv of conversations) {
    if (!conv?.id || typeof conv.buyer_last_read_seq !== "number") continue;
    const seq = Math.max(0, Math.trunc(conv.buyer_last_read_seq));
    const prev = current[conv.id] ?? 0;
    if (seq > prev) {
      if (!next) next = { ...current };
      next[conv.id] = seq;
    }
  }
  return next ?? (current as Record<string, number>);
}

/**
 * Applies a WebSocket `read_receipt`/`read` event to the seller's buyer-read-cursor map.
 * Ignores seller self-echoes and non-advancing sequence numbers.
 */
export function applySellerWsReadReceipt(
  current: Readonly<Record<string, number>>,
  event: Extract<WsIncomingEvent, { type: "read" }>,
  opts: {
    sellerUserId?: string;
    conversationMessages?: readonly ChatMessageDTO[];
  } = {}
): Record<string, number> {
  const convId = event.conversation_id.trim();
  if (!convId) return current as Record<string, number>;

  let normalizedEvent = event;
  if (
    (!event.last_read_seq || event.last_read_seq <= 0) &&
    event.message_id &&
    opts.conversationMessages
  ) {
    const matched = opts.conversationMessages.find((m) => m.id === event.message_id);
    if (matched?.seq && matched.seq > 0) {
      normalizedEvent = { ...event, last_read_seq: matched.seq };
    }
  }

  const prev = current[convId] ?? 0;
  const nextSeq = applyReadReceiptCursor({
    currentPeerLastReadSeq: prev,
    event: normalizedEvent,
    viewerRole: "seller",
    viewerUserId: opts.sellerUserId,
  });
  if (nextSeq <= prev) return current as Record<string, number>;
  return { ...current, [convId]: nextSeq };
}

/**
 * Resolves the highest known buyer read sequence for a conversation from both
 * the conversation snapshot and the live WS read-cursor map.
 */
export function resolveSellerReadCursorForConversation(
  conv: Pick<ChatConversationDTO, "id" | "buyer_last_read_seq"> | null | undefined,
  cursorMap: Readonly<Record<string, number>>
): number {
  if (!conv?.id) return 0;
  return Math.max(
    typeof conv.buyer_last_read_seq === "number"
      ? Math.max(0, Math.trunc(conv.buyer_last_read_seq))
      : 0,
    cursorMap[conv.id] ?? 0
  );
}
