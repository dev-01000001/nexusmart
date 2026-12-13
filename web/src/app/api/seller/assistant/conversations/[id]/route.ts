import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { assertSellerSession, assertValidId } from "@/features/seller/sellerServer";
import { normalizeConversationDetail } from "@/features/seller/assistant/assistantHelpers";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export const GET = apiRoute<RouteCtx>(
  async (_req, ctx) => {
    await assertSellerSession();
    const { id } = await ctx.params;
    const conversationId = assertValidId(id, "INVALID_CONVERSATION_ID");

    const raw = await gw<unknown>(
      `/api/v1/seller/assistant/conversations/${encodeURIComponent(conversationId)}`
    );
    const detail = normalizeConversationDetail(raw);
    if (!detail) {
      throw new GatewayError("not_found");
    }
    return Response.json(detail, { headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: {
      INVALID_CONVERSATION_ID:
        "Mã hội thoại không hợp lệ. Vui lòng chọn lại hội thoại từ danh sách.",
      forbidden:
        "Tài khoản này không có quyền xem hội thoại của cửa hàng khác. Vui lòng chọn hội thoại trong danh sách của cửa hàng.",
      not_found:
        "Không tìm thấy hội thoại yêu cầu. Vui lòng tải lại danh sách hoặc chọn hội thoại khác.",
      unavailable: "Không thể tải nội dung hội thoại lúc này. Vui lòng thử lại sau.",
    },
  }
);
