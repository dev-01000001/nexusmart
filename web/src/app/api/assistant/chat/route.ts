import { GatewayError } from "@/lib/server/errors";
import { gwRaw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { requireRequestSite } from "@/lib/server/sites";
import {
  parseAssistantChatRequest,
  type AssistantPageContext,
} from "@/features/assistant/buyerChatRequest";
import { assertSellerSession } from "@/features/seller/sellerServer";
import { mapAssistantUpstreamError } from "../_rateLimit";

const CHAT_RATE_LIMITED_MESSAGE = "Bạn gửi câu hỏi quá nhanh. Vui lòng thử lại sau ít phút.";

export const dynamic = "force-dynamic";

export const POST = apiRoute(
  async (req) => {
    const body = await readJson<unknown>(req);
    const wantsPreview =
      Boolean(body) &&
      typeof body === "object" &&
      !Array.isArray(body) &&
      (body as Record<string, unknown>).preview === true;

    let shopId: string;
    if (wantsPreview) {
      // Seller preview runs on the root host (/seller/assistant):
      // never resolve shop from Host, never trust body.shop_id, and require a verified seller session (403 otherwise).
      let session;
      try {
        session = await assertSellerSession();
      } catch (err) {
        if (err instanceof GatewayError && err.kind === "unauthenticated") {
          throw new GatewayError("forbidden", "SELLER_SESSION_REQUIRED", "", err.traceId, {
            safeMessage:
              "Chỉ tài khoản người bán mới được dùng chế độ chạy thử. Vui lòng đăng nhập bằng tài khoản người bán.",
            safeMessageSpecific: true,
          });
        }
        throw err;
      }
      shopId = session.user.shopId;
    } else {
      const site = await requireRequestSite(req);
      shopId = site.shopId;
    }

    const parsed = parseAssistantChatRequest(body);
    if (!parsed.ok) {
      throw new GatewayError("invalid", parsed.code, parsed.reason);
    }

    // Never trust client-supplied shop_id: scope to verified seller session (preview) or Host's published shop.
    // gwRaw forwards the logged-in user's HttpOnly JWT cookie (no elevated service credentials).
    // Legacy `confirmed` field is intentionally ignored (v-09: cart confirmation only via card button).
    const upstreamBody: {
      messages: typeof parsed.messages;
      shop_id: string;
      conversation_id?: string;
      page?: AssistantPageContext;
      preview?: boolean;
    } = {
      messages: parsed.messages,
      shop_id: shopId,
    };
    if (parsed.conversationId) {
      upstreamBody.conversation_id = parsed.conversationId;
    }
    if (parsed.page) {
      upstreamBody.page = parsed.page;
    }
    if (parsed.preview) {
      upstreamBody.preview = true;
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
      INVALID_CONVERSATION_ID: "Mã hội thoại không hợp lệ. Vui lòng tạo hội thoại mới và thử lại.",
      INVALID_PREVIEW: "Trạng thái chạy thử không hợp lệ. Vui lòng tải lại trang và thử lại.",
      rate_limited: CHAT_RATE_LIMITED_MESSAGE,
      unavailable:
        "Trợ lý AI đang tạm gián đoạn. Bạn có thể nhắn trực tiếp cho nhân viên cửa hàng.",
    },
  }
);
