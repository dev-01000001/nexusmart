// Pure state helpers for Seller Products (/seller/products).
// Zero I/O, zero DOM — safe for client components and Node unit tests.

import {
  deriveSellerProductTabCountsFromCompleteList,
  type SellerProductTabCounts,
} from "../../lib/a8-types.ts";
import type { GwSellerProduct, GwSellerSku } from "./sellerApiTypes.ts";

export interface StockUpdateStateInput {
  products: readonly GwSellerProduct[];
  updatedSku: GwSellerSku;
  refreshedProduct?: GwSellerProduct | null;
  totalProducts: number;
  canDeriveTabCounts: boolean;
}

export interface StockUpdateStateResult {
  nextProducts: GwSellerProduct[];
  nextTabCounts: SellerProductTabCounts | null;
}

/**
 * Applies backend product/SKU state after PATCH /api/seller/skus/{id}/stock.
 * Prefers `refreshedProduct` (from GET /api/seller/products/{id}) so backend-driven
 * status transitions (APPROVED <-> OUT_OF_STOCK) stay authoritative for badges and tab counts.
 */
export function applyStockUpdateToProducts(input: StockUpdateStateInput): StockUpdateStateResult {
  const { products, updatedSku, refreshedProduct, totalProducts, canDeriveTabCounts } = input;
  const nextProducts = products.map((p) => {
    if (refreshedProduct && p.id === refreshedProduct.id) {
      return refreshedProduct;
    }
    if ((p.skus ?? []).some((item) => item.id === updatedSku.id)) {
      return {
        ...p,
        skus: (p.skus ?? []).map((item) => (item.id === updatedSku.id ? updatedSku : item)),
      };
    }
    return p;
  });
  const nextTabCounts = canDeriveTabCounts
    ? deriveSellerProductTabCountsFromCompleteList(nextProducts, totalProducts)
    : null;
  return { nextProducts, nextTabCounts };
}
