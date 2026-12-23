import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { normalizeSellerShipmentResponse } from "@/features/seller/sellerApiTypes";
import { assertSellerSession, assertValidId } from "@/features/seller/sellerServer";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export const POST = apiRoute<RouteCtx>(async (_req, ctx) => {
  await assertSellerSession();
  const { id } = await ctx.params;
  const orderId = assertValidId(id, "INVALID_ORDER_ID");
  const data = await gw<unknown>(
    `/api/v1/seller/orders/${encodeURIComponent(orderId)}/shipment/return`,
    { method: "POST" }
  );
  return Response.json(normalizeSellerShipmentResponse(data), {
    headers: { "Cache-Control": "no-store" },
  });
});
