import { cookies } from "next/headers";
import type { GatewayFlashSale } from "@/lib/gateway-types";
import { ACCESS_COOKIE, REFRESH_COOKIE } from "@/lib/server/config";
import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import { apiRoute } from "@/lib/server/http";
import { filterShopLiveFlashSales, requireRequestSite } from "@/lib/server/sites";

export const dynamic = "force-dynamic";

export interface FlashSaleUsageItem {
  id: string;
  user_used_count: number;
  user_remaining: number;
}

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

/**
 * Per-buyer Flash Sale usage for THIS site's shop (shop derived strictly from Host).
 * Returns `{ items: [] }` with 200 when the visitor is unauthenticated or has a stale session.
 */
export const GET = apiRoute(async (req) => {
  const site = await requireRequestSite(req);
  const store = await cookies();
  const hasSessionCookie = Boolean(
    store.get(ACCESS_COOKIE)?.value || store.get(REFRESH_COOKIE)?.value
  );
  if (!hasSessionCookie) {
    return Response.json({ items: [] }, { headers: NO_STORE_HEADERS });
  }

  let flashSales: GatewayFlashSale[];
  try {
    // Never trust client shop_id query params; scope strictly to the Host's shop.
    const data = await gw<{ flash_sales?: GatewayFlashSale[] | null }>("/api/v1/flash-sales", {
      query: {
        shop_id: site.shopId,
        include_upcoming: false,
      },
    });
    flashSales = data.flash_sales ?? [];
  } catch (err) {
    if (err instanceof GatewayError && err.kind === "unauthenticated") {
      return Response.json({ items: [] }, { headers: NO_STORE_HEADERS });
    }
    throw err;
  }

  const liveSales = filterShopLiveFlashSales(flashSales, site.shopId);
  const items: FlashSaleUsageItem[] = [];
  for (const sale of liveSales) {
    for (const item of sale.items ?? []) {
      if (typeof item.user_remaining !== "number" || !Number.isFinite(item.user_remaining)) {
        continue;
      }
      const id = (item.id ?? "").trim();
      if (!id) continue;
      const userUsedCount =
        typeof item.user_used_count === "number" && Number.isFinite(item.user_used_count)
          ? Math.max(0, Math.trunc(item.user_used_count))
          : 0;
      items.push({
        id,
        user_used_count: userUsedCount,
        user_remaining: Math.max(0, Math.trunc(item.user_remaining)),
      });
    }
  }

  return Response.json({ items }, { headers: NO_STORE_HEADERS });
});
