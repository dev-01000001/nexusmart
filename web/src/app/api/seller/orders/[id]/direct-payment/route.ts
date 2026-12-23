import { apiRoute } from "@/lib/server/http";
import { gw } from "@/lib/server/gateway";
import { assertSellerSession, assertValidId } from "@/features/seller/sellerServer";
import type { GatewaySellerDirectPaymentResponse } from "@/lib/gateway-types";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export const GET = apiRoute<RouteCtx>(
  async (_req, ctx) => {
    await assertSellerSession();
    const { id } = await ctx.params;
    const orderId = assertValidId(id, "INVALID_ORDER_ID");
    const data = await gw<GatewaySellerDirectPaymentResponse>(
      `/api/v1/seller/orders/${encodeURIComponent(orderId)}/direct-payment`
    );
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  },
  { messages: { INVALID_ORDER_ID: "Mã đơn hàng không hợp lệ." } }
);
