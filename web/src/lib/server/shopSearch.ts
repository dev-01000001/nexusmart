// Server-only shared shop-scoped search helper used by both `GET /api/search` and storefront
// catalog (`/products`, `GET /api/products`) when filtering or sorting by effective price.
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

export interface ShopSearchQueryInput {
  /** Authoritative shop UUID derived from Host (never from client query params). */
  shopId: string;
  q?: string;
  category?: string;
  minPriceVnd?: number;
  maxPriceVnd?: number;
  minRatingX100?: number;
  sort: SearchSort;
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
 * Pure routing decision for storefront `/products` catalog queries:
 * use Search service (which indexes effective post-discount prices) whenever a price range
 * filter (`minPrice` or `maxPrice` > 0) or price sort (`price_asc` / `price_desc`) is active;
 * keep all other catalog queries on the existing `/api/v1/products` path.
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
    min_price_vnd: input.minPriceVnd,
    max_price_vnd: input.maxPriceVnd,
    ...(input.minRatingX100 !== undefined ? { min_rating_x100: input.minRatingX100 } : {}),
    sort_by: input.sort,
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

/**
 * Execute a shop-scoped search for either a single page or cumulative pages `1..min(page, 5)`
 * (used by `/products` SSR when opening a deep-linked `?page=N`).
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
        sort_by: mapSearchSortToProductSort(input.sort),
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

/**
 * Shared entrypoint for `GET /api/search`: queries `/api/v1/search` with optional-user auth
 * and transparently falls back to `/api/v1/products` on upstream search failure.
 */
export async function searchShopProductsWithFallback(
  input: ShopSearchQueryInput
): Promise<NormalizedSearchResponse> {
  try {
    return await queryGatewayShopSearch(input);
  } catch (err) {
    if (!shouldFallbackBffSearchToProducts(err)) {
      throw err;
    }
    return fallbackGatewayShopSearchToProducts(input, err);
  }
}
