import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertSessionCookie } from "@/lib/server/session";
import { requireRequestSite } from "@/lib/server/sites";
import {
  validateAssistantMessages,
  type AssistantChatInputMessage,
} from "@/features/assistant/assistantTypes";
import { mapAssistantUpstreamError } from "../_rateLimit";

const HANDOFF_RATE_LIMITED_MESSAGE =
  "Bạn vừa yêu cầu hỗ trợ. Vui lòng chờ ít phút trước khi gửi lại.";

export const dynamic = "force-dynamic";

interface HandoffRequestBody {
  messages?: unknown;
  reason?: unknown;
  conversation_id?: unknown;
}

interface UpstreamHandoffResponse {
  conversation_id?: string;
  summary?: string;
  ticket_id?: string;
  ticket_code?: string;
  status?: string;
  within_business_hours?: boolean;
  estimated_response?: string;
}

const DEFAULT_HANDOFF_REASON = "Khách hàng yêu cầu trao đổi trực tiếp với nhân viên cửa hàng.";
const MAX_HANDOFF_REASON_RUNES = 500;

function trimHandoffReason(raw: unknown): string {
  if (typeof raw !== "string") return DEFAULT_HANDOFF_REASON;
  const trimmed = raw.trim();
  if (!trimmed) return DEFAULT_HANDOFF_REASON;
  const chars = Array.from(trimmed);
  return chars.length <= MAX_HANDOFF_REASON_RUNES
    ? trimmed
    : chars.slice(0, MAX_HANDOFF_REASON_RUNES).join("").trim() || DEFAULT_HANDOFF_REASON;
}

export const POST = apiRoute(
  async (req) => {
    const site = await requireRequestSite(req);
    await assertSessionCookie();

    const body = await readJson<HandoffRequestBody>(req);
    let messages: AssistantChatInputMessage[] = [];
    if (Array.isArray(body.messages) && body.messages.length > 0) {
      const validated = validateAssistantMessages(body.messages);
      if (!validated.ok) {
        throw new GatewayError("invalid", "INVALID_MESSAGES", validated.reason);
      }
      messages = validated.messages;
    }

    const reason = trimHandoffReason(body.reason);
    const conversationId =
      typeof body.conversation_id === "string" ? body.conversation_id.trim().slice(0, 120) : "";

    // Always inject shop_id from the resolved request site host.
    let data: UpstreamHandoffResponse;
    try {
      data = await gw<UpstreamHandoffResponse>("/api/v1/assistant/handoff", {
        method: "POST",
        body: {
          shop_id: site.shopId,
          messages,
          reason,
          ...(conversationId ? { conversation_id: conversationId } : {}),
        },
      });
    } catch (err) {
      mapAssistantUpstreamError(err, HANDOFF_RATE_LIMITED_MESSAGE);
    }

    return Response.json(
      {
        conversation_id: data.conversation_id ?? "",
        summary: data.summary ?? "",
        ticket_id: data.ticket_id ?? undefined,
        ticket_code: data.ticket_code ?? undefined,
        status: data.status ?? undefined,
        within_business_hours: data.within_business_hours,
        estimated_response: data.estimated_response ?? undefined,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  },
  {
    messages: {
      unauthenticated: "Vui lòng đăng nhập để kết nối trò chuyện với nhân viên cửa hàng.",
      rate_limited: HANDOFF_RATE_LIMITED_MESSAGE,
      unavailable:
        "Không thể chuyển cho nhân viên cửa hàng lúc này. Bạn có thể mở mục Tin nhắn ở góc dưới để nhắn trực tiếp.",
    },
  }
);
