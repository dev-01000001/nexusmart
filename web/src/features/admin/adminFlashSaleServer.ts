// Server-only Flash Sale SKU catalog enrichment using existing GET /api/v1/products?sku_ids=...
import type { PaginatedResponse } from "@/lib/gateway-types";
import { gw } from "@/lib/server/gateway";
import type { GwAdminFlashSaleItemExtended, GwAdminProduct } from "./adminApiTypes";
import { enrichFlashSaleItemsWithSkuCatalog } from "./AdminFlashSaleHelpers";

export async function enrichAdminFlashSaleItemsServer(
  items: readonly GwAdminFlashSaleItemExtended[]
): Promise<GwAdminFlashSaleItemExtended[]> {
  return enrichFlashSaleItemsWithSkuCatalog(items, async (skuIds) => {
    const res = await gw<PaginatedResponse<GwAdminProduct>>("/api/v1/products", {
      auth: "none",
      query: {
        sku_ids: skuIds.join(","),
        page: 1,
        page_size: 100,
      },
    });
    return res?.items ?? [];
  });
}
