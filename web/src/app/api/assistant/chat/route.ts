import { GatewayError } from "@/lib/server/errors";
import { gwRaw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { requireRequestSite } from "@/lib/server/sites";
import {
  parseAssistantChatRequest,
  type AssistantPageContext,
} from "@/features/assistant/buyerChatRequest";
import { mapAssistantUpstreamError } from "../_rateLimit";

const CHAT_RATE_LIMITED_MESSAGE = "Bạn gửi câu hỏi quá nhanh. Vui lòng thử lại sau ít phút.";

export const dynamic = "force-dynamic";

export const POST = apiRoute(
  async (req) => {
    const site = await requireRequestSite(req);
    const body = await readJson<unknown>(req);
    const parsed = parseAssistantChatRequest(body);
    if (!parsed.ok) {
      throw new GatewayError("invalid", parsed.code, parsed.reason);
    }

    // Never trust client-supplied shop_id: always scope to the request host's published shop.
    // gwRaw forwards the logged-in buyer's HttpOnly JWT cookie (no elevated service credentials).
    const upstreamBody: {
      messages: typeof parsed.messages;
      shop_id: string;
      confirmed?: boolean;
      conversation_id?: string;
      page?: AssistantPageContext;
    } = {
      messages: parsed.messages,
      shop_id: site.shopId,
    };
    if (parsed.confirmed) {
      upstreamBody.confirmed = true;
    }
    if (parsed.conversationId) {
      upstreamBody.conversation_id = parsed.conversationId;
    }
    if (parsed.page) {
      upstreamBody.page = parsed.page;
    }

    let upstream: Response;
    try {
      upstream = await gwRaw("/api/v1/assistant/chat", {
        method: "POST",
        body: upstreamBody,
        signal: req.signal,
      });
    } catch (err) {
      mapAssistantUpstreamError(err, CHAT_RATE_LIMITED_MESSAGE);
    }

    if (!upstream.body) {
      throw new GatewayError("unavailable");
    }

    return new Response(upstream.body, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  },
  {
    messages: {
      INVALID_MESSAGES: "Vui lòng nhập nội dung câu hỏi hợp lệ (tối đa 2.000 ký tự).",
      INVALID_CONFIRMED: "Trạng thái xác nhận không hợp lệ.",
      INVALID_CONVERSATION_ID: "Mã hội thoại không hợp lệ.",
      rate_limited: CHAT_RATE_LIMITED_MESSAGE,
      unavailable:
        "Trợ lý AI đang tạm gián đoạn. Bạn có thể nhắn trực tiếp cho nhân viên cửa hàng.",
    },
  }
);
