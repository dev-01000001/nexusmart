import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute, readJson } from "@/lib/server/http";
import { assertSellerSession, assertValidId } from "@/features/seller/sellerServer";
import {
  normalizeHandoffTicketItem,
  validateTicketStatusUpdateInput,
} from "@/features/seller/assistant/assistantHelpers";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export const PATCH = apiRoute<RouteCtx>(
  async (req, ctx) => {
    await assertSellerSession();
    const { id } = await ctx.params;
    const ticketId = assertValidId(id, "INVALID_TICKET_ID");

    const rawBody = await readJson<unknown>(req);
    const validated = validateTicketStatusUpdateInput(rawBody);
    if (!validated.ok) {
      throw new GatewayError("invalid", validated.code, validated.message, "", {
        safeMessage: validated.message,
        safeMessageSpecific: true,
      });
    }

    const raw = await gw<unknown>(
      `/api/v1/seller/assistant/tickets/${encodeURIComponent(ticketId)}`,
      {
        method: "PATCH",
        body: { status: validated.status },
      }
    );

    const ticket = normalizeHandoffTicketItem(raw);
    return Response.json({ ticket }, { headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: {
      INVALID_TICKET_ID: "Mã phiếu hỗ trợ không hợp lệ. Vui lòng tải lại danh sách và thử lại.",
      forbidden:
        "Tài khoản này không có quyền cập nhật phiếu hỗ trợ của cửa hàng khác. Vui lòng chọn phiếu hỗ trợ thuộc cửa hàng.",
      not_found:
        "Không tìm thấy phiếu hỗ trợ. Vui lòng tải lại danh sách để cập nhật trạng thái mới nhất.",
      unavailable: "Không thể cập nhật trạng thái phiếu hỗ trợ lúc này. Vui lòng thử lại sau.",
    },
  }
);
