import type { ChatConversationDTO } from "@/features/chat/chatTypes";

/**
 * Keeps the open conversation in the inbox list. A notification can link to a conversation that is
 * older than the page the inbox loads, and a reload must not swap it for the newest one.
 */
export function keepOpenConversation(
  list: ChatConversationDTO[],
  known: readonly ChatConversationDTO[],
  openId: string
): ChatConversationDTO[] {
  if (!openId || list.some((c) => c.id === openId)) return list;
  const open = known.find((c) => c.id === openId);
  return open ? [...list, open] : list;
}
