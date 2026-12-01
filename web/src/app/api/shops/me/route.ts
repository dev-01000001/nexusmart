import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { assertSessionCookie } from "@/lib/server/session";
import type { GwSellerShop } from "@/features/seller/sellerApiTypes";

export const GET = apiRoute(async () => {
  await assertSessionCookie();
  try {
    const data = await gw<{ shop: GwSellerShop | null }>("/api/v1/shops/me");
    return Response.json({ shop: data.shop ?? null }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    if (err instanceof GatewayError && err.kind === "not_found") {
      return Response.json({ shop: null }, { headers: { "Cache-Control": "no-store" } });
    }
    throw err;
  }
});
