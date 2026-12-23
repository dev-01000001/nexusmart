import { apiRoute } from "@/lib/server/http";
import { gw } from "@/lib/server/gateway";
import { assertSellerSession, assertValidId } from "@/features/seller/sellerServer";
import type { GatewaySellerDirectPayment } from "@/lib/gateway-types";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export const POST = apiRoute<RouteCtx>(
  async (_req, ctx) => {
    await assertSellerSession();
    const { id } = await ctx.params;
    const orderId = assertValidId(id, "INVALID_ORDER_ID");
    const data = await gw<{ payment: GatewaySellerDirectPayment }>(
      `/api/v1/seller/orders/${encodeURIComponent(orderId)}/direct-payment/confirm`,
      { method: "POST" }
    );
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  },
  { messages: { INVALID_ORDER_ID: "Mã đơn hàng không hợp lệ." } }
);
