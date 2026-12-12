// Server-only helper checking whether a storefront shop currently has any live or upcoming
// Flash Sale window so storefront navigation can hide dead `/flash-sale` links.
import { cache } from "react";
import type { GatewayFlashSale } from "@/lib/gateway-types";
import { gw } from "@/lib/server/gateway";
import { filterShopLiveFlashSales } from "@/lib/server/shopSearch";

const FLASH_NAV_REVALIDATE_SECONDS = 30;

/**
 * Returns true when the shop has at least one non-ended (live or upcoming) Flash Sale window
 * with an approved item. Fails open (`true`) on gateway errors so transient issues never hide
 * valid navigation items.
 */
// ponytail: if every product in the shop's Flash Sale window has been hidden or deleted,
// the menu link remains visible while `/flash-sale` reports empty until promotion responses
// reflect product visibility.
export const loadShopHasFlashSale = cache(async (shopId: string): Promise<boolean> => {
  const cleanShopId = shopId.trim();
  if (!cleanShopId) return false;
  try {
    const res = await gw<{
      flash_sales?: (GatewayFlashSale & { status?: string })[] | null;
    }>("/api/v1/flash-sales", {
      auth: "none",
      query: { include_upcoming: true },
      revalidate: FLASH_NAV_REVALIDATE_SECONDS,
    });
    return filterShopLiveFlashSales(res?.flash_sales, cleanShopId).length > 0;
  } catch {
    return true;
  }
});
