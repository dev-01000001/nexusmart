// Pure request validator and payload builder for buyer AI assistant chat (Item 22).
// Kept separate from assistantTypes.ts to stay strictly focused on buyer chat flows.
import {
  validateAssistantMessages,
  type AssistantChatInputMessage,
  type AssistantMessage,
} from "./assistantTypes.ts";

export const MAX_ASSISTANT_CONVERSATION_ID_LENGTH = 120;

const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;

export interface ParsedAssistantChatRequest {
  messages: AssistantChatInputMessage[];
  confirmed: boolean;
  conversationId?: string;
}

export type ParseAssistantChatRequestResult =
  | ({ ok: true } & ParsedAssistantChatRequest)
  | {
      ok: false;
      code: "INVALID_MESSAGES" | "INVALID_CONFIRMED" | "INVALID_CONVERSATION_ID";
      reason: string;
    };

/**
 * Validates `POST /api/assistant/chat` body from the buyer storefront.
 * Strictly ignores any client-supplied `shop_id` (always derived from the request Host).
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

  let confirmed = false;
  if (obj.confirmed !== undefined) {
    if (typeof obj.confirmed !== "boolean") {
      return {
        ok: false,
        code: "INVALID_CONFIRMED",
        reason: "Trạng thái xác nhận không hợp lệ.",
      };
    }
    confirmed = obj.confirmed;
  }

  let conversationId: string | undefined;
  if (obj.conversation_id !== undefined && obj.conversation_id !== null) {
    if (typeof obj.conversation_id !== "string") {
      return {
        ok: false,
        code: "INVALID_CONVERSATION_ID",
        reason: "Mã hội thoại không hợp lệ.",
      };
    }
    const trimmed = obj.conversation_id.trim();
    if (trimmed.length > MAX_ASSISTANT_CONVERSATION_ID_LENGTH || CONTROL_CHAR_RE.test(trimmed)) {
      return {
        ok: false,
        code: "INVALID_CONVERSATION_ID",
        reason: "Mã hội thoại không hợp lệ.",
      };
    }
    if (trimmed.length > 0) {
      conversationId = trimmed;
    }
  }

  return {
    ok: true,
    messages: validated.messages,
    confirmed,
    ...(conversationId ? { conversationId } : {}),
  };
}

function foldForConfirmation(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[.,!?;:"'()\[\]]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const NEGATIVE_CONFIRM_RE = /\b(khong|dung|huy|thoi|bo|chua|no|cancel|khac)\b/;
const AFFIRMATIVE_CONFIRM_RE =
  /^(?:co\b|dong y\b|xac nhan\b|ok\b|oke\b|okay\b|chot\b|duoc\b|vang\b|da\b|yes\b|confirm\b|them\s+(?:di|luon|vao gio|giup|cho)\b|cho vao gio\b|mua luon\b)/;

/** True when the latest assistant turn still has an unconfirmed pending cart action. */
export function hasPendingCartConfirmation(
  messages: ReadonlyArray<Pick<AssistantMessage, "role" | "pendingCartActions">>
): boolean {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg.role !== "assistant") continue;
    return Boolean(msg.pendingCartActions?.some((a) => a.status === "pending"));
  }
  return false;
}

/** True when the user's reply explicitly confirms adding to cart without negation. */
export function isAffirmativeCartConfirmation(rawText: string): boolean {
  const folded = foldForConfirmation(rawText);
  if (!folded || folded.length > 80) return false;
  if (NEGATIVE_CONFIRM_RE.test(folded)) return false;
  return AFFIRMATIVE_CONFIRM_RE.test(folded);
}

export interface BuyerAssistantChatPayload {
  messages: AssistantChatInputMessage[];
  conversation_id?: string;
  confirmed?: boolean;
}

/**
 * Builds the request payload from `SiteAssistantWidget` to `/api/assistant/chat`,
 * preserving `conversation_id` across turns and setting `confirmed: true` when
 * confirming a pending cart action (explicitly or via an affirmative reply).
 */
export function buildBuyerAssistantChatPayload(input: {
  messages: AssistantChatInputMessage[];
  conversationId?: string | null;
  confirmed?: boolean;
  latestUserText?: string;
  existingMessages?: ReadonlyArray<Pick<AssistantMessage, "role" | "pendingCartActions">>;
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
  const confirmedByText =
    Boolean(input.latestUserText) &&
    Boolean(input.existingMessages && hasPendingCartConfirmation(input.existingMessages)) &&
    isAffirmativeCartConfirmation(input.latestUserText ?? "");
  if (input.confirmed === true || confirmedByText) {
    payload.confirmed = true;
  }
  return payload;
}
