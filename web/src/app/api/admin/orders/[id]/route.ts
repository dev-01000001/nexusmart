import { GatewayError } from "@/lib/server/errors";
import { apiRoute } from "@/lib/server/http";
import { gw } from "@/lib/server/gateway";
import { assertCapability } from "@/lib/server/session";
import { normalizeAdminOrder, type GwAdminOrder } from "@/features/admin/adminApiTypes";
import { isValidAdminPathId } from "@/features/admin/AdminReturnsHelpers";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export const GET = apiRoute<RouteCtx>(
  async (_req, ctx) => {
    await assertCapability("orders.read");
    const { id } = await ctx.params;
    if (!isValidAdminPathId(id)) {
      throw new GatewayError("invalid", "INVALID_ORDER_ID");
    }

    const data = await gw<{ order?: GwAdminOrder | null }>(
      `/api/v1/orders/${encodeURIComponent(id.trim())}`
    );
    if (!data?.order) {
      throw new GatewayError("not_found", "NOT_FOUND");
    }

    return Response.json(
      { order: normalizeAdminOrder(data.order) },
      { headers: { "Cache-Control": "no-store" } }
    );
  },
  {
    messages: {
      INVALID_ORDER_ID: "Mã đơn hàng không hợp lệ.",
      NOT_FOUND: "Không tìm thấy đơn hàng.",
    },
  }
);
