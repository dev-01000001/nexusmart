import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { assertCapability } from "@/lib/server/session";
import type { GwCarrierSettlement } from "@/features/admin/adminApiTypes";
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
    const data = await gw<GwCarrierSettlement>(
      `/api/v1/admin/orders/${encodeURIComponent(id.trim())}/carrier-settlement`
    );
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: {
      INVALID_ORDER_ID: "Mã đơn hàng không hợp lệ.",
      NOT_FOUND: "Đơn hàng này chưa có vận đơn.",
      unavailable: "Chưa đọc được số liệu từ đơn vị vận chuyển. Vui lòng thử lại sau.",
    },
  }
);
