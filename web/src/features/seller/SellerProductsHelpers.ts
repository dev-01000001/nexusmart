// Pure state helpers for Seller Products (/seller/products).
// Zero I/O, zero DOM — safe for client components and Node unit tests.

import {
  deriveSellerProductTabCountsFromCompleteList,
  type SellerProductFilterKey,
  type SellerProductTabCounts,
} from "../../lib/a8-types.ts";
import type { GwSellerProduct, GwSellerSku } from "./sellerApiTypes.ts";

export function buildSellerProductsListContextKey(input: {
  page: number;
  filter: SellerProductFilterKey | string;
  categoryId: string;
  keyword: string;
}): string {
  return `${Math.max(1, Math.trunc(input.page || 1))}|${input.filter}|${input.categoryId}|${input.keyword}`;
}

export function shouldApplyStockUpdateToList(input: {
  capturedContextKey: string;
  currentContextKey: string;
  capturedLoadSeq: number;
  currentLoadSeq: number;
}): boolean {
  return (
    input.capturedContextKey === input.currentContextKey &&
    input.capturedLoadSeq === input.currentLoadSeq
  );
}

/**
 * Updates only the saved SKU's stock draft, preserving unsaved draft edits on sibling SKUs.
 */
export function updateStockDraftForSavedSku(
  prevDrafts: Readonly<Record<string, string>>,
  savedSku: Pick<GwSellerSku, "id" | "stock">
): Record<string, string> {
  return {
    ...prevDrafts,
    [savedSku.id]: String(savedSku.stock),
  };
}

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
