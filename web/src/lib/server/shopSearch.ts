// Server-only shared shop-scoped search helper used by both `GET /api/search` and storefront
// catalog (`/products`, `GET /api/products`) when filtering or sorting by card primary price
// (including live Flash Sale and active shop discounts).
import { GatewayError } from "@/lib/server/errors";
import { gw } from "@/lib/server/gateway";
import {
  buildSearchResponseFromGatewayProducts,
  mapSearchSortToProductSort,
  normalizeSearchResponse,
  shouldFallbackBffSearchToProducts,
  type NormalizedSearchResponse,
  type SearchResultItem,
  type SearchSort,
} from "@/features/search/searchTypes";
import { CATEGORIES, PRODUCTS } from "../../data/products.ts";
import {
  buildFlashSlots,
  extendCategoryIndexForShopProducts,
  mergeCategories,
  mergeProducts,
  type GwCategory,
  type GwProduct,
  type ProductMergeContext,
} from "../catalog-map.ts";
import type { GatewayActiveShopDiscount, GatewayFlashSale } from "../gateway-types.ts";
import {
  cardPrimaryPriceVnd,
  filterSortPaginateByCardPrice,
} from "../../features/site/cardPricing.ts";
import {
  applyActiveShopDiscountsToProducts,
  enrichProductsWithLiveFlashSale,
  resolveProductCardFlashDisplay,
  resolveProductCardShopDiscountDisplay,
  type ProductWithFlashPreview,
} from "../../features/site/homeDiscovery.ts";

// ponytail: Cap BFF-side flash-price filter/sort at 200 hits (2 search pages × 100 maxPageSize).
// Shops with > 200 matching hits fall back to search-side price filter/sort until Flash Sale
// prices are indexed directly in services/search via promotion events.
export const FLASH_PRICE_SORT_MAX_HITS = 200;
const SEARCH_MAX_PAGE_SIZE = 100;
const PRODUCT_SKU_HYDRATE_CHUNK_SIZE = 100;
const SHOP_META_REVALIDATE_SECONDS = 30;
const LIVE_FLASH_REVALIDATE_SECONDS = 5;

export type LiveFlashSalesResult =
  { ok: true; sales: GatewayFlashSale[] } | { ok: false; sales: [] };

/**
 * Fail-closed filter for live flash sales belonging strictly to `shopId`:
 * - Drops ENDED windows.
 * - Drops items with missing/empty or foreign `shop_id`.
 * - Keeps only APPROVED items (or legacy fixtures omitting `status`).
 */
export function filterShopLiveFlashSales(
  flashSales: readonly (GatewayFlashSale & { status?: string })[] | null | undefined,
  shopId: string
): GatewayFlashSale[] {
  const cleanShopId = shopId.trim();
  if (!cleanShopId || !flashSales || flashSales.length === 0) return [];
  return flashSales
    .filter((fs) => String(fs.status ?? "").toUpperCase() !== "ENDED")
    .map((fs) => ({
      ...fs,
      items: (fs.items ?? []).filter(
        (it) =>
          it.shop_id === cleanShopId &&
          (!it.status || String(it.status).toUpperCase() === "APPROVED")
      ),
    }))
    .filter((fs) => (fs.items?.length ?? 0) > 0);
}

export interface LoadShopLiveFlashSalesOptions {
  /**
   * "none" (default): anonymous public read for home, PDP, catalog, and search.
   * "user": forward buyer JWT so gateway populates per-user `user_used_count` / `user_remaining`,
   * falling back to "none" when the session is stale or unauthenticated.
   */
  auth?: "none" | "user";
}

/**
 * Fetches currently live flash sales filtered strictly to approved items of `shopId`.
 * Cart and Checkout (`auth: "user"`) always read live remaining_slots and prices. The anonymous read
 * for Home, Catalog, Search, and PDP may be up to 5 seconds old: it is shared between visitors.
 * Distinguishes gateway failures (`ok: false`) from valid empty lists (`ok: true, sales: []`).
 */
export async function loadShopLiveFlashSales(
  shopId: string,
  opts?: LoadShopLiveFlashSalesOptions
): Promise<LiveFlashSalesResult> {
  const cleanShopId = shopId.trim();
  if (!cleanShopId) return { ok: true, sales: [] };
  const authMode = opts?.auth === "user" ? "user" : "none";
  const query = { include_upcoming: false };
  try {
    let res: { flash_sales?: GatewayFlashSale[] | null };
    if (authMode === "user") {
      try {
        res = await gw<{ flash_sales?: GatewayFlashSale[] | null }>("/api/v1/flash-sales", {
          auth: "user",
          query,
        });
      } catch (err) {
        if (err instanceof GatewayError && err.kind === "unauthenticated") {
          res = await gw<{ flash_sales?: GatewayFlashSale[] | null }>("/api/v1/flash-sales", {
            auth: "none",
            query,
          });
        } else {
          throw err;
        }
      }
    } else {
      res = await gw<{ flash_sales?: GatewayFlashSale[] | null }>("/api/v1/flash-sales", {
        auth: "none",
        query,
        revalidate: LIVE_FLASH_REVALIDATE_SECONDS,
      });
    }
    return { ok: true, sales: filterShopLiveFlashSales(res.flash_sales, cleanShopId) };
  } catch {
    return { ok: false, sales: [] };
  }
}

export interface ShopSearchQueryInput {
  /** Authoritative shop UUID derived from Host (never from client query params). */
  shopId: string;
  q?: string;
  category?: string;
  minPriceVnd?: number;
  maxPriceVnd?: number;
  minRatingX100?: number;
  inStockOnly?: boolean;
  sort?: SearchSort;
  page: number;
  pageSize: number;
  /**
   * "optional-user" (default for `/api/search`): forward buyer session when present so search
   * history is recorded, retrying anonymously on expired/invalid session (401).
   * "none" (used by storefront `/products` catalog): public anonymous search.
   */
  authMode?: "optional-user" | "none";
}

/**
 * Pure routing decision for storefront `/products` catalog and `/api/search` price queries:
 * returns true whenever a price range filter (`minPrice` or `maxPrice` > 0) or price sort
 * (`price_asc` / `price_desc`) is active; false for all other queries.
 */
export function shouldUseSearchForCatalogPage(params: {
  minPrice?: number;
  maxPrice?: number;
  sort?: string;
}): boolean {
  const hasMinPrice =
    typeof params.minPrice === "number" && Number.isFinite(params.minPrice) && params.minPrice > 0;
  const hasMaxPrice =
    typeof params.maxPrice === "number" && Number.isFinite(params.maxPrice) && params.maxPrice > 0;
  const isPriceSort = params.sort === "price_asc" || params.sort === "price_desc";
  return hasMinPrice || hasMaxPrice || isPriceSort;
}

function buildGatewayShopSearchQuery(input: ShopSearchQueryInput) {
  return {
    q: input.q || undefined,
    shop_id: input.shopId,
    category_slug: input.category || undefined,
    ...(input.minPriceVnd !== undefined ? { min_price_vnd: input.minPriceVnd } : {}),
    ...(input.maxPriceVnd !== undefined ? { max_price_vnd: input.maxPriceVnd } : {}),
    ...(input.minRatingX100 !== undefined ? { min_rating_x100: input.minRatingX100 } : {}),
    ...(input.inStockOnly ? { in_stock_only: true } : {}),
    ...(input.sort !== undefined ? { sort_by: input.sort } : {}),
    page: input.page,
    page_size: input.pageSize,
  };
}

/**
 * Execute a single-page shop-scoped query against gateway `GET /api/v1/search` and normalize
 * the response while enforcing fail-closed `shopId` isolation.
 */
async function queryGatewayShopSearch(
  input: ShopSearchQueryInput
): Promise<NormalizedSearchResponse> {
  const query = buildGatewayShopSearchQuery(input);

  let raw: unknown;
  if (input.authMode === "none") {
    raw = await gw<unknown>("/api/v1/search", { auth: "none", query });
  } else {
    try {
      raw = await gw<unknown>("/api/v1/search", { query });
    } catch (err) {
      if (err instanceof GatewayError && err.kind === "unauthenticated") {
        raw = await gw<unknown>("/api/v1/search", { auth: "none", query });
      } else {
        throw err;
      }
    }
  }

  return normalizeSearchResponse(raw, {
    page: input.page,
    page_size: input.pageSize,
    shopId: input.shopId,
  });
}

export type AllShopSearchHitsResult =
  { kind: "ok"; response: NormalizedSearchResponse } | { kind: "exceeded_cap"; total: number };

/**
 * Fetches all shop search hits matching non-price filters (`q`, `category`, `minRatingX100`,
 * `inStockOnly`) WITHOUT sending price range filters or `price_asc`/`price_desc` sort to search,
 * capped at `FLASH_PRICE_SORT_MAX_HITS` (2 pages × 100). Returns `{ kind: "exceeded_cap" }`
 * immediately after page 1 when `total > 200` so callers fall back to search-side price handling.
 */
export async function fetchAllShopSearchHitsForPriceSort(
  input: Pick<
    ShopSearchQueryInput,
    "shopId" | "q" | "category" | "minRatingX100" | "inStockOnly" | "sort" | "authMode"
  >
): Promise<AllShopSearchHitsResult> {
  const nonPriceSort: SearchSort | undefined =
    input.sort === "price_asc" || input.sort === "price_desc" ? undefined : input.sort;

  const page1 = await queryGatewayShopSearch({
    shopId: input.shopId,
    q: input.q,
    category: input.category,
    minRatingX100: input.minRatingX100,
    inStockOnly: input.inStockOnly,
    sort: nonPriceSort,
    page: 1,
    pageSize: SEARCH_MAX_PAGE_SIZE,
    authMode: input.authMode,
  });

  if (page1.total > FLASH_PRICE_SORT_MAX_HITS) {
    return { kind: "exceeded_cap", total: page1.total };
  }

  if (
    page1.total <= SEARCH_MAX_PAGE_SIZE ||
    page1.items.length === 0 ||
    page1.items.length >= page1.total
  ) {
    return { kind: "ok", response: page1 };
  }

  const page2 = await queryGatewayShopSearch({
    shopId: input.shopId,
    q: input.q,
    category: input.category,
    minRatingX100: input.minRatingX100,
    inStockOnly: input.inStockOnly,
    sort: nonPriceSort,
    page: 2,
    pageSize: SEARCH_MAX_PAGE_SIZE,
    authMode: "none",
  });

  const seenIds = new Set<string>();
  const merged: SearchResultItem[] = [];
  for (const item of [...page1.items, ...page2.items]) {
    if (seenIds.has(item.id)) continue;
    seenIds.add(item.id);
    merged.push(item);
    if (merged.length >= FLASH_PRICE_SORT_MAX_HITS) break;
  }

  return {
    kind: "ok",
    response: {
      ...page1,
      items: merged,
      total: Math.max(merged.length, page1.total),
    },
  };
}

/**
 * Hydrates real `GwProduct` records for ordered search hits via `GET /api/v1/products?sku_ids=...`
 * (without price/sort/keyword/category filters), preserving search hit order and enforcing `shopId`.
 */
export async function hydrateProductsBySearchHits(
  shopId: string,
  hits: readonly SearchResultItem[]
): Promise<{ items: GwProduct[]; byProductId: Map<string, GwProduct> }> {
  const orderedHitIds: string[] = [];
  const skuIds: string[] = [];
  const seenHitIds = new Set<string>();
  const seenSkuIds = new Set<string>();

  for (const hit of hits) {
    if (hit.shopId && hit.shopId !== shopId) continue;
    const skuId = hit.defaultSkuId?.trim() || hit.skuIds?.find((id) => id.trim())?.trim() || "";
    if (!skuId || seenHitIds.has(hit.id)) continue;
    seenHitIds.add(hit.id);
    orderedHitIds.push(hit.id);
    if (!seenSkuIds.has(skuId)) {
      seenSkuIds.add(skuId);
      skuIds.push(skuId);
    }
  }

  const byProductId = new Map<string, GwProduct>();
  if (skuIds.length === 0) {
    return { items: [], byProductId };
  }

  const chunks: string[][] = [];
  for (let i = 0; i < skuIds.length; i += PRODUCT_SKU_HYDRATE_CHUNK_SIZE) {
    chunks.push(skuIds.slice(i, i + PRODUCT_SKU_HYDRATE_CHUNK_SIZE));
  }

  const productPages = await Promise.all(
    chunks.map((chunk) =>
      gw<{ items?: GwProduct[] | null }>("/api/v1/products", {
        auth: "none",
        query: {
          shop_id: shopId,
          sku_ids: chunk.join(","),
          page: 1,
          page_size: chunk.length,
        },
      })
    )
  );

  for (const res of productPages) {
    for (const item of res.items ?? []) {
      if (item.shop_id === shopId && !byProductId.has(item.id)) {
        byProductId.set(item.id, item);
      }
    }
  }

  const ordered: GwProduct[] = [];
  for (const id of orderedHitIds) {
    const product = byProductId.get(id);
    if (product) ordered.push(product);
  }
  return { items: ordered, byProductId };
}

/**
 * Execute a shop-scoped search for either a single page or cumulative pages `1..min(page, 5)`
 * (used by `/products` SSR when opening a deep-linked `?page=N` on shops > 200 hits).
 */
export async function queryGatewayShopSearchPages(
  input: ShopSearchQueryInput,
  upToPage = false
): Promise<NormalizedSearchResponse> {
  const safePage = Math.max(1, Math.trunc(input.page || 1));
  const safePageSize = Math.max(1, Math.min(48, Math.trunc(input.pageSize || 12)));

  if (!upToPage || safePage <= 1) {
    return queryGatewayShopSearch({ ...input, page: safePage, pageSize: safePageSize });
  }

  const pageCap = Math.min(safePage, 5);
  const pages = Array.from({ length: pageCap }, (_, idx) => idx + 1);
  const responses = await Promise.all(
    pages.map((p) => queryGatewayShopSearch({ ...input, page: p, pageSize: safePageSize }))
  );

  const seenIds = new Set<string>();
  const merged: SearchResultItem[] = [];
  let serverTotal = 0;
  for (let i = 0; i < responses.length; i += 1) {
    const res = responses[i];
    if (i === 0) {
      serverTotal = res.total;
    }
    for (const item of res.items) {
      if (seenIds.has(item.id)) continue;
      seenIds.add(item.id);
      merged.push(item);
    }
  }

  const first = responses[0];
  return {
    items: merged,
    total: Math.max(merged.length, serverTotal),
    facets: first?.facets ?? { categories: [], priceRanges: [] },
    page: safePage,
    page_size: safePageSize,
    ...(first?.didYouMean ? { didYouMean: first.didYouMean } : {}),
    ...(first?.degradedMode ? { degradedMode: first.degradedMode } : {}),
    ...(first?.usedVector !== undefined ? { usedVector: first.usedVector } : {}),
    ...(responses.some((r) => Boolean(r.ratingFilterUnavailable))
      ? { ratingFilterUnavailable: true }
      : {}),
  };
}

/**
 * Fallback to gateway `GET /api/v1/products` when Search service is unavailable or fails,
 * returning a normalized search payload scoped to `input.shopId`.
 */
async function fallbackGatewayShopSearchToProducts(
  input: ShopSearchQueryInput,
  originalErr: unknown
): Promise<NormalizedSearchResponse> {
  try {
    const productRaw = await gw<unknown>("/api/v1/products", {
      auth: "none",
      query: {
        shop_id: input.shopId,
        keyword: input.q || undefined,
        category_slug: input.category || undefined,
        min_price_vnd: input.minPriceVnd,
        max_price_vnd: input.maxPriceVnd,
        sort_by: input.sort ? mapSearchSortToProductSort(input.sort) : undefined,
        page: input.page,
        page_size: input.pageSize,
      },
    });
    return buildSearchResponseFromGatewayProducts(productRaw, {
      shopId: input.shopId,
      page: input.page,
      page_size: input.pageSize,
      min_rating_x100: input.minRatingX100,
      sort: input.sort,
    });
  } catch {
    throw originalErr;
  }
}

function applyEnrichedPricingToSearchHit(
  hit: SearchResultItem,
  enriched: ProductWithFlashPreview
): { hit: SearchResultItem; priceVnd: number } {
  const priceVnd = cardPrimaryPriceVnd(enriched);
  const flashDisplay = resolveProductCardFlashDisplay(enriched.flashSalePreview);
  if (flashDisplay) {
    const next: SearchResultItem = { ...hit, priceVnd, isFlashSale: true };
    delete next.maxPriceVnd;
    if (flashDisplay.primaryCompareAtVnd !== undefined) {
      next.originalPriceVnd = flashDisplay.primaryCompareAtVnd;
    } else {
      delete next.originalPriceVnd;
    }
    if (flashDisplay.primaryPrefix === "từ ") {
      next.priceFrom = true;
    } else {
      delete next.priceFrom;
    }
    return { hit: next, priceVnd };
  }

  if (!enriched.isFlashSale) {
    const discDisplay = resolveProductCardShopDiscountDisplay(enriched.shopDiscountPreview);
    if (discDisplay) {
      const next: SearchResultItem = { ...hit, priceVnd };
      delete next.maxPriceVnd;
      if (discDisplay.primaryCompareAtVnd !== undefined) {
        next.originalPriceVnd = discDisplay.primaryCompareAtVnd;
      } else {
        delete next.originalPriceVnd;
      }
      if (discDisplay.primaryPrefix === "từ ") {
        next.priceFrom = true;
      } else {
        delete next.priceFrom;
      }
      return { hit: next, priceVnd };
    }
  }

  return { hit, priceVnd };
}

async function enrichSearchHitsWithCardPricing(
  shopId: string,
  hits: readonly SearchResultItem[]
): Promise<Array<{ hit: SearchResultItem; priceVnd: number }>> {
  const hasAnySku = hits.some(
    (h) =>
      (!h.shopId || h.shopId === shopId) &&
      Boolean(h.defaultSkuId?.trim() || h.skuIds?.some((id) => id.trim()))
  );
  if (!hasAnySku) {
    return hits.map((hit) => ({ hit, priceVnd: hit.priceVnd }));
  }

  const [hydratedRes, catsRes, liveFlashRes, shopDiscountsRes] = await Promise.allSettled([
    hydrateProductsBySearchHits(shopId, hits),
    gw<{ categories?: GwCategory[] | null }>("/api/v1/categories", {
      auth: "none",
      revalidate: SHOP_META_REVALIDATE_SECONDS,
    }),
    loadShopLiveFlashSales(shopId),
    gw<{ discounts?: GatewayActiveShopDiscount[] | null }>("/api/v1/shop-discounts/active", {
      auth: "none",
      query: { shop_id: shopId },
      revalidate: SHOP_META_REVALIDATE_SECONDS,
    }),
  ]);

  if (hydratedRes.status !== "fulfilled" || hydratedRes.value.items.length === 0) {
    return hits.map((hit) => ({ hit, priceVnd: hit.priceVnd }));
  }

  const rawProducts = hydratedRes.value.items;
  const gwCats: GwCategory[] =
    catsRes.status === "fulfilled" && Array.isArray(catsRes.value?.categories)
      ? [...catsRes.value.categories]
      : [];
  const knownCatIds = new Set(gwCats.map((c) => c.id));
  const hitById = new Map(hits.map((h) => [h.id, h]));
  for (const prod of rawProducts) {
    if (!prod.category_id || knownCatIds.has(prod.category_id)) continue;
    const matchedHit = hitById.get(prod.id);
    knownCatIds.add(prod.category_id);
    gwCats.push({
      id: prod.category_id,
      slug: matchedHit?.categorySlug || prod.category_id,
      name: matchedHit?.categoryName || matchedHit?.categorySlug || prod.category_id,
    });
  }

  const categoryIndex = extendCategoryIndexForShopProducts(
    mergeCategories(gwCats, CATEGORIES),
    gwCats,
    rawProducts
  );
  const mergeCtx: ProductMergeContext = {
    content: PRODUCTS,
    categories: categoryIndex,
    shopIdByBackend: new Map(),
  };
  const mergedProducts = mergeProducts(rawProducts, mergeCtx).filter((p) => p.shopId === shopId);

  const nowMs = Date.now();
  const liveFlash =
    liveFlashRes.status === "fulfilled" ? liveFlashRes.value : { ok: false as const, sales: [] };
  const liveFlashSlots =
    liveFlash.ok && liveFlash.sales.length > 0
      ? buildFlashSlots(liveFlash.sales, mergedProducts, nowMs)
      : [];
  const flashEnriched =
    liveFlashSlots.length > 0
      ? enrichProductsWithLiveFlashSale(mergedProducts, liveFlashSlots, nowMs)
      : mergedProducts;
  const activeShopDiscounts =
    shopDiscountsRes.status === "fulfilled" && Array.isArray(shopDiscountsRes.value?.discounts)
      ? shopDiscountsRes.value.discounts
      : [];
  const enrichedProducts =
    activeShopDiscounts.length > 0
      ? applyActiveShopDiscountsToProducts(flashEnriched, activeShopDiscounts, shopId)
      : flashEnriched;

  const enrichedById = new Map<string, ProductWithFlashPreview>();
  for (const prod of enrichedProducts) {
    enrichedById.set(prod.backendId || prod.id, prod);
  }

  return hits.map((hit) => {
    const enriched = enrichedById.get(hit.id);
    if (!enriched) return { hit, priceVnd: hit.priceVnd };
    return applyEnrichedPricingToSearchHit(hit, enriched);
  });
}

/**
 * Shared entrypoint for `GET /api/search`:
 * - Non-price queries: single-page `/api/v1/search` with transparent `/api/v1/products` fallback.
 * - Price filter (`min_price`/`max_price` > 0) or price sort (`price_asc`/`price_desc`): fetches
 *   up to 200 non-price hits (2 × 100), hydrates + enriches live Flash Sale and shop discounts,
 *   then filters, stably sorts by `cardPrimaryPriceVnd`, and paginates. Shops with > 200 matching
 *   hits keep the existing search-side price filter/sort path.
 */
export async function searchShopProductsWithFallback(
  input: ShopSearchQueryInput
): Promise<NormalizedSearchResponse> {
  const needsCardPriceSort = shouldUseSearchForCatalogPage({
    minPrice: input.minPriceVnd,
    maxPrice: input.maxPriceVnd,
    sort: input.sort,
  });

  if (!needsCardPriceSort) {
    try {
      return await queryGatewayShopSearch(input);
    } catch (err) {
      if (!shouldFallbackBffSearchToProducts(err)) {
        throw err;
      }
      return fallbackGatewayShopSearchToProducts(input, err);
    }
  }

  let allHits: AllShopSearchHitsResult;
  try {
    allHits = await fetchAllShopSearchHitsForPriceSort(input);
  } catch (err) {
    if (!shouldFallbackBffSearchToProducts(err)) {
      throw err;
    }
    return fallbackGatewayShopSearchToProducts(input, err);
  }

  if (allHits.kind === "exceeded_cap") {
    // ponytail: Shop has > 200 matching hits; keep existing search-side price filter/sort
    // until Flash Sale prices are indexed in services/search via promotion events.
    try {
      return await queryGatewayShopSearch(input);
    } catch (err) {
      if (!shouldFallbackBffSearchToProducts(err)) {
        throw err;
      }
      return fallbackGatewayShopSearchToProducts(input, err);
    }
  }

  const safePage = Math.max(1, Math.trunc(input.page || 1));
  const safePageSize = Math.max(1, Math.min(48, Math.trunc(input.pageSize || 12)));
  if (allHits.response.items.length === 0) {
    return {
      ...allHits.response,
      items: [],
      total: 0,
      page: safePage,
      page_size: safePageSize,
    };
  }

  const pricedEntries = await enrichSearchHitsWithCardPricing(input.shopId, allHits.response.items);
  const paged = filterSortPaginateByCardPrice(pricedEntries, {
    minPrice: input.minPriceVnd,
    maxPrice: input.maxPriceVnd,
    sort: input.sort,
    page: safePage,
    pageSize: safePageSize,
    getPrice: (entry) => entry.priceVnd,
  });

  return {
    ...allHits.response,
    items: paged.items.map((entry) => entry.hit),
    total: paged.total,
    page: paged.page,
    page_size: paged.pageSize,
  };
}
