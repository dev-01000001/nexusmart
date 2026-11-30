// Server-only sitemap loader for Wave 2 public collections (W2-B).
import type { GatewayListCollectionsResponse } from "@/lib/gateway-types";
import { gw } from "@/lib/server/gateway";

export interface SitemapCollectionEntry {
  slug: string;
  updated_at?: string;
}

export async function loadSitemapCollections(shopId: string): Promise<SitemapCollectionEntry[]> {
  const cleanShopId = shopId.trim();
  if (!cleanShopId) return [];

  try {
    const res = await gw<GatewayListCollectionsResponse>("/api/v1/collections", {
      auth: "none",
      query: { shop_id: cleanShopId, page: 1, page_size: 100 },
    });
    const out: SitemapCollectionEntry[] = [];
    for (const c of res.items ?? []) {
      const slug = (c.slug ?? "").trim();
      if (!slug || c.shop_id !== cleanShopId || !c.is_visible) continue;
      out.push({
        slug,
        ...(c.updated_at ? { updated_at: c.updated_at } : {}),
      });
    }
    return out;
  } catch {
    return [];
  }
}
