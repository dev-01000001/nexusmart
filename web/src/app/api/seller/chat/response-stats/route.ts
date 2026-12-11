import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { assertSellerSession } from "@/features/seller/sellerServer";
import {
  normalizeShopResponseStats,
  type ShopResponseStats,
} from "@/features/seller/sellerChatHelpers";

export const GET = apiRoute(async () => {
  const session = await assertSellerSession();
  const shopId = session.user.shopId;
  const raw = await gw<ShopResponseStats>(
    `/api/v1/shops/${encodeURIComponent(shopId)}/response-stats`
  );
  const stats = normalizeShopResponseStats(raw) ?? {
    shop_id: shopId,
    response_rate_pct: 0,
    avg_first_response_seconds: 0,
    window_days: 30,
    conversations_considered: 0,
  };
  return Response.json(stats, { headers: { "Cache-Control": "no-store" } });
});
