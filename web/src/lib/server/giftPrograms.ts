import { cache } from "react";
import type { GwGiftProgram } from "@/features/commerce/gifts";
import { gw } from "@/lib/server/gateway";

/** "Mua X tặng Y" programs a shop runs right now. A failure hides the offer, never the page. */
export const loadActiveGiftPrograms = cache(async (shopId: string): Promise<GwGiftProgram[]> => {
  try {
    const res = await gw<{ programs?: GwGiftProgram[] | null }>("/api/v1/gift-programs/active", {
      auth: "none",
      query: { shop_id: shopId },
      revalidate: 30,
    });
    return (res.programs ?? []).filter((p) => p.shop_id === shopId);
  } catch {
    return [];
  }
});
