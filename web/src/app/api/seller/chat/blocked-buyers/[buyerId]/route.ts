import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { assertSellerSession } from "@/features/seller/sellerServer";
import { isValidBuyerUuid } from "@/features/seller/sellerChatHelpers";

interface RouteCtx {
  params: Promise<{ buyerId: string }>;
}

export const DELETE = apiRoute<RouteCtx>(
  async (_req, ctx) => {
    await assertSellerSession();
    const { buyerId: rawBuyerId } = await ctx.params;
    const buyerId = (rawBuyerId ?? "").trim();
    if (!isValidBuyerUuid(buyerId)) {
      throw new GatewayError("invalid", "INVALID_BUYER_ID", "", "", {
        safeMessage: "Mã khách hàng không hợp lệ.",
        safeMessageSpecific: true,
      });
    }

    const data = await gw<{ ok?: boolean; was_blocked?: boolean }>(
      `/api/v1/seller/chat/blocked-buyers/${encodeURIComponent(buyerId)}`,
      { method: "DELETE" }
    );
    return Response.json(data, { headers: { "Cache-Control": "no-store" } });
  },
  {
    messages: {
      INVALID_BUYER_ID: "Mã khách hàng không hợp lệ.",
    },
  }
);
