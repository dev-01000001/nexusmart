// Pure primary card pricing + price filter/sort/pagination helpers shared between
// `SiteProductCard` and storefront catalog/search loaders so sorting & filtering always
// match the exact primary VND price displayed on product cards (including live Flash Sale).
import type { Product } from "../../data/products.ts";
import {
  resolveProductCardFlashDisplay,
  resolveProductCardShopDiscountDisplay,
  type ProductFlashSalePreview,
  type ProductWithFlashPreview,
} from "./homeDiscovery.ts";

export type CardPricedProduct = Pick<Product, "price" | "isFlashSale"> &
  Partial<Pick<ProductWithFlashPreview, "flashSalePreview" | "shopDiscountPreview">>;

/**
 * Single source of truth for the primary integer VND price displayed on a storefront card:
 * 1. Live Flash Sale primary price (`resolveProductCardFlashDisplay`) when active & in quota.
 * 2. Active shop discount primary price (`resolveProductCardShopDiscountDisplay`) when not flash.
 * 3. Regular `product.price` otherwise.
 */
export function cardPrimaryPriceVnd(
  product: CardPricedProduct,
  flashSaleOverride?: ProductFlashSalePreview | null
): number {
  const rawFlashPreview =
    flashSaleOverride !== undefined ? flashSaleOverride : (product.flashSalePreview ?? null);
  const flashDisplay = resolveProductCardFlashDisplay(rawFlashPreview);
  if (flashDisplay) {
    return flashDisplay.primaryPriceVnd;
  }

  if (!product.isFlashSale) {
    const shopDiscountDisplay = resolveProductCardShopDiscountDisplay(product.shopDiscountPreview);
    if (shopDiscountDisplay) {
      return shopDiscountDisplay.primaryPriceVnd;
    }
  }

  return Number.isFinite(product.price) ? Math.trunc(product.price) : 0;
}

export interface FilterSortPaginateByPriceOptions<T> {
  minPrice?: number;
  maxPrice?: number;
  sort?: string;
  page: number;
  pageSize: number;
  upToPage?: boolean;
  getPrice?: (item: T) => number;
}

export interface FilterSortPaginateByPriceResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
}

/**
 * Filters inclusively by `[minPrice, maxPrice]`, stably sorts by `price_asc`/`price_desc`
 * (preserving input search order on ties or non-price sorts), and paginates (`page`, `pageSize`,
 * `upToPage`) using `cardPrimaryPriceVnd` (or a custom `getPrice` extractor).
 */
export function filterSortPaginateByCardPrice<T>(
  items: readonly T[],
  options: FilterSortPaginateByPriceOptions<T>
): FilterSortPaginateByPriceResult<T> {
  const safePage = Math.max(1, Math.trunc(options.page || 1));
  const safePageSize = Math.max(1, Math.min(48, Math.trunc(options.pageSize || 12)));
  const hasMin =
    typeof options.minPrice === "number" &&
    Number.isFinite(options.minPrice) &&
    options.minPrice > 0;
  const hasMax =
    typeof options.maxPrice === "number" &&
    Number.isFinite(options.maxPrice) &&
    options.maxPrice > 0;
  const minBound = hasMin ? Math.trunc(options.minPrice!) : 0;
  const maxBound = hasMax ? Math.trunc(options.maxPrice!) : 0;
  const priceOf =
    options.getPrice ?? ((entry: T) => cardPrimaryPriceVnd(entry as unknown as CardPricedProduct));

  const filtered: Array<{ item: T; price: number; idx: number }> = [];
  for (let idx = 0; idx < items.length; idx += 1) {
    const item = items[idx];
    const price = priceOf(item);
    if (hasMin && price < minBound) continue;
    if (hasMax && price > maxBound) continue;
    filtered.push({ item, price, idx });
  }

  if (options.sort === "price_asc") {
    filtered.sort((a, b) => a.price - b.price || a.idx - b.idx);
  } else if (options.sort === "price_desc") {
    filtered.sort((a, b) => b.price - a.price || a.idx - b.idx);
  }

  const total = filtered.length;
  let sliced: Array<{ item: T; price: number; idx: number }>;
  if (options.upToPage && safePage > 1) {
    const pageCap = Math.min(safePage, 5);
    sliced = filtered.slice(0, pageCap * safePageSize);
  } else {
    const start = (safePage - 1) * safePageSize;
    sliced = filtered.slice(start, start + safePageSize);
  }

  return {
    items: sliced.map((entry) => entry.item),
    total,
    page: safePage,
    pageSize: safePageSize,
    hasMore: safePage * safePageSize < total && sliced.length > 0,
  };
}
