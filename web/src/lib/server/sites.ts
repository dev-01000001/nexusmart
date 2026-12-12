// Server-only multi-tenant site data loaders & storefront verification helpers.
// Import only from Server Components and Route Handlers (never from client components or Edge middleware).
import { cache } from "react";
import { headers as nextHeaders } from "next/headers";
import { CATEGORIES, PRODUCTS, type CategoryInfo, type Product } from "@/data/products";
import { SHOPS, type Shop } from "@/data/shops";
import { VOUCHERS, type Voucher } from "@/data/vouchers";
import type {
  GatewayActiveShopDiscount,
  GatewayFlashSale,
  GatewayProductReviewsResponse,
  GatewayProductSlugResponse,
  GatewayProvince,
} from "@/lib/gateway-types";
import {
  buildCategoryProductCounts,
  buildCategoryTreeFromFacetCounts,
  buildFlashSlots,
  extendCategoryIndexForShopProducts,
  getCategoryAncestors,
  markFlashProducts,
  mergeCategories,
  mergeProducts,
  mergeShops,
  mergeVouchers,
  pruneCategoryTreeForProducts,
  resolveSiteProductEntry,
  type CategoryIndex,
  type GwCategory,
  type GwFlashSale,
  type GwProduct,
  type GwShop,
  type GwVoucher,
  type ProductMergeContext,
  type SiteFlashSaleItem,
  type SiteFlashSaleSlot,
} from "@/lib/catalog-map";
import {
  parseSiteConfig,
  type PublicSitePayload,
  type SiteConfig,
  type SiteDTO,
  type SitePublicShopDTO,
} from "@/lib/site/types";
import { classifyHost, isTenantSiteHost, normalizeHostHeader } from "@/lib/site/host";
import {
  applyActiveShopDiscountsToProducts,
  enrichProductsWithLiveFlashSale,
  selectRelatedSiteProducts,
} from "@/features/site/homeDiscovery";
import { annotateVouchersNewUserOnly } from "@/features/site/pdpVoucherHelpers";
import {
  buildGatewayCatalogProductsQuery,
  type CatalogSortKey,
} from "@/features/site/catalog/catalogHelpers";
import { GATEWAY_TIMEOUT_MS, GATEWAY_URL, getSiteRootDomain } from "./config";
import { GatewayError, logServer } from "./errors";
import { gw } from "./gateway";
import { resolveForwardedClientIp, resolveRequestHost } from "./http";
import { lookupPublishedSiteHost, publishedSiteHostCache } from "./siteLookup";
import { queryGatewayShopSearchPages, shouldUseSearchForCatalogPage } from "./shopSearch";
import { STOREFRONT_CHANNEL } from "./storefront";
import { resolveTraceContext } from "./trace";

const SITE_REVALIDATE_SECONDS = 30;

/** The PUBLISHED site serving the current request, derived ONLY from the Host header. */
export interface RequestSite {
  siteId: string;
  shopId: string;
  /** Normalized site hostname (lowercase, no port). */
  host: string;
}

/**
 * Resolve the PUBLISHED site for a request strictly from its `Host` header (never
 * `X-Forwarded-Host`). Returns null for the root host, unknown/reserved hosts and
 * draft/suspended sites. Never reads `shop_id`, channel or any other client-supplied hint.
 * `fresh: true` bypasses the short host cache (checkout: a just-suspended site is rejected).
 */
export async function resolveSiteFromRequest(
  source: Request | Pick<Headers, "get">,
  opts: { fresh?: boolean } = {}
): Promise<RequestSite | null> {
  const headers = "headers" in source ? source.headers : source;
  const cls = classifyHost(resolveRequestHost(headers), getSiteRootDomain());
  if (!isTenantSiteHost(cls)) return null;
  const trace = resolveTraceContext(headers);
  const clientIp = resolveForwardedClientIp(headers);
  const lookup = opts.fresh
    ? await lookupPublishedSiteHost(cls.hostname, trace, clientIp)
    : await publishedSiteHostCache.resolve(cls.hostname, (h) =>
        lookupPublishedSiteHost(h, trace, clientIp)
      );
  if (lookup.status === "error")
    throw new GatewayError("unavailable", undefined, "", trace.traceId);
  if (lookup.status !== "found") return null;
  return { siteId: lookup.siteId, shopId: lookup.shopId, host: cls.hostname };
}

/** Route handlers for buyer APIs: the request's site, or 404 on the root host / unknown site. */
export async function requireRequestSite(
  req: Request,
  opts: { fresh?: boolean } = {}
): Promise<RequestSite> {
  const site = await resolveSiteFromRequest(req, opts);
  if (!site) throw new GatewayError("not_found");
  return site;
}

interface RawPublicSiteResponse {
  site?: Partial<SiteDTO> & {
    config?: unknown;
    published_config?: unknown;
    config_json?: unknown;
  };
  shop?: Partial<SitePublicShopDTO>;
  config?: unknown;
}

function normalizePublicSiteResponse(
  raw: RawPublicSiteResponse | null | undefined
): PublicSitePayload | null {
  if (!raw || !raw.site) return null;
  const s = raw.site;
  if (!s.id || !s.shop_id) return null;
  if (String(s.status ?? "").toUpperCase() !== "PUBLISHED") return null;

  const shopStatus = raw.shop?.status ? String(raw.shop.status).toUpperCase() : "ACTIVE";
  if (shopStatus && shopStatus !== "ACTIVE") return null;

  const shop: SitePublicShopDTO = {
    id: raw.shop?.id || s.shop_id,
    name: raw.shop?.name || s.shop_name || "Cửa hàng trên NexusMart",
    description: raw.shop?.description || "",
    status: shopStatus || "ACTIVE",
  };

  const configSource = s.config ?? s.published_config ?? s.config_json ?? raw.config;
  const config: SiteConfig | null = parseSiteConfig(configSource, shop.name);
  if (!config) return null;

  const site: SiteDTO = {
    id: s.id,
    shop_id: s.shop_id,
    shop_name: shop.name,
    subdomain: s.subdomain || "",
    primary_host: (s.primary_host || "").toLowerCase(),
    status: "PUBLISHED",
    config,
    published_version_id: s.published_version_id ?? null,
    published_version_number: s.published_version_number,
    published_at: s.published_at ?? null,
    created_at: s.created_at,
    updated_at: s.updated_at,
  };

  return { site, shop, config };
}

/**
 * Anonymous, tagged fetch of a PUBLISHED site by normalized host.
 * Tagged with `site-host:<host>` so publish/rollback/suspend revalidate it immediately.
 */
export const fetchPublishedSiteByHost = cache(
  async (rawHost: string): Promise<PublicSitePayload | null> => {
    const { hostname } = normalizeHostHeader(rawHost);
    if (!hostname) return null;

    try {
      const data = await gw<RawPublicSiteResponse>("/api/v1/sites/by-host", {
        auth: "none",
        query: { host: hostname },
        revalidate: SITE_REVALIDATE_SECONDS,
        tags: [`site-host:${hostname}`],
      });
      return normalizePublicSiteResponse(data);
    } catch (err) {
      if (err instanceof GatewayError && err.kind === "not_found") {
        return null;
      }
      logServer("warn", "site_by_host_fetch_failed", {
        host: hostname,
        kind: err instanceof GatewayError ? err.kind : "unknown",
        trace_id: err instanceof GatewayError ? err.traceId : "",
      });
      throw err;
    }
  }
);

/**
 * Fetch a shop's PUBLISHED site by `shop_id`.
 * When `uncached: true` (checkout BFF verification), bypasses Next Data Cache (`cache: "no-store"`)
 * so newly suspended or unpublished sites are rejected immediately.
 */
export async function fetchPublishedSiteByShop(
  shopId: string,
  opts: { uncached?: boolean; expectedHost?: string } = {}
): Promise<PublicSitePayload | null> {
  const cleanShopId = shopId.trim();
  if (!cleanShopId) return null;

  try {
    let raw: RawPublicSiteResponse;
    if (opts.uncached) {
      let trace = resolveTraceContext(null);
      try {
        trace = resolveTraceContext(await nextHeaders());
      } catch {
        // Fallback to generated trace context when called outside a request scope.
      }
      const res = await fetch(
        `${GATEWAY_URL}/api/v1/sites/by-shop/${encodeURIComponent(cleanShopId)}`,
        {
          method: "GET",
          headers: {
            Accept: "application/json",
            traceparent: trace.traceparent,
            ...(trace.tracestate ? { tracestate: trace.tracestate } : {}),
          },
          cache: "no-store",
          signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS),
        }
      );
      if (res.status === 404) return null;
      if (!res.ok) return null;
      raw = (await res.json()) as RawPublicSiteResponse;
    } else {
      raw = await gw<RawPublicSiteResponse>(
        `/api/v1/sites/by-shop/${encodeURIComponent(cleanShopId)}`,
        {
          auth: "none",
          revalidate: SITE_REVALIDATE_SECONDS,
          tags: [`site-shop:${cleanShopId}`],
        }
      );
    }

    const parsed = normalizePublicSiteResponse(raw);
    if (!parsed) return null;
    if (parsed.site.shop_id !== cleanShopId) return null;

    if (opts.expectedHost) {
      const { hostname: expected } = normalizeHostHeader(opts.expectedHost);
      const { hostname: actual } = normalizeHostHeader(parsed.site.primary_host);
      if (!expected || !actual || expected !== actual) {
        return null;
      }
    }

    return parsed;
  } catch (err) {
    if (err instanceof GatewayError && err.kind === "not_found") {
      return null;
    }
    logServer("warn", "site_by_shop_fetch_failed", {
      shopId: cleanShopId,
      kind: err instanceof GatewayError ? err.kind : "unknown",
      trace_id: err instanceof GatewayError ? err.traceId : "",
    });
    return null;
  }
}

export interface ShopSiteRenderData {
  shopProfile: Shop | null;
  categories: CategoryInfo[];
  products: Product[];
  vouchers: Voucher[];
  flashSlots: SiteFlashSaleSlot[];
}

export type LiveFlashSalesResult =
  { ok: true; sales: GatewayFlashSale[] } | { ok: false; sales: [] };

/**
 * Filters raw gateway flash sales strictly to non-ended windows and approved items belonging to
 * `shopId` (fail-closed: drops items missing `shop_id` or belonging to another shop).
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

/**
 * Fetches currently live flash sales filtered strictly to approved items of `shopId`.
 * Uncached so Cart, Checkout, and PDP always reflect live remaining_slots and prices across reloads.
 * Distinguishes gateway failures (`ok: false`) from valid empty lists (`ok: true, sales: []`).
 */
export async function loadShopLiveFlashSales(shopId: string): Promise<LiveFlashSalesResult> {
  const cleanShopId = shopId.trim();
  if (!cleanShopId) return { ok: true, sales: [] };
  try {
    const res = await gw<{ flash_sales?: GatewayFlashSale[] | null }>("/api/v1/flash-sales", {
      auth: "none",
      query: { include_upcoming: false },
    });
    return { ok: true, sales: filterShopLiveFlashSales(res.flash_sales, cleanShopId) };
  } catch {
    return { ok: false, sales: [] };
  }
}

/**
 * Resolves the active PDP flash sale item from an uncached live fetch result:
 * - When the live fetch succeeded (`ok: true`), trusts it authoritatively (empty `[]` => `null`,
 *   never resurrecting an ended flash sale from the 30s cached site bundle).
 * - Falls back to `cachedFlashSlots` ONLY when the live fetch failed (`ok: false`) and the cached
 *   slot's `endsAt` has not yet passed.
 */
export function resolvePdpLiveFlashItem(input: {
  liveFlash: LiveFlashSalesResult;
  product: Product;
  cachedFlashSlots: readonly SiteFlashSaleSlot[];
  nowMs?: number;
}): SiteFlashSaleItem | null {
  const nowMs = input.nowMs ?? Date.now();
  if (input.liveFlash.ok) {
    if (input.liveFlash.sales.length === 0) return null;
    const freshSlots = buildFlashSlots(input.liveFlash.sales, [input.product], nowMs);
    const freshLiveSlot = freshSlots.find((s) => s.status === "live");
    return freshLiveSlot?.items.find((it) => it.productId === input.product.id) ?? null;
  }
  const liveSlot = input.cachedFlashSlots.find((s) => {
    if (s.status !== "live") return false;
    if (!s.endsAt) return true;
    const endMs = Date.parse(s.endsAt);
    return !Number.isFinite(endMs) || endMs > nowMs;
  });
  return liveSlot?.items.find((it) => it.productId === input.product.id) ?? null;
}

interface PagedProductsResponse {
  items?: GwProduct[] | null;
  total?: number;
}

async function fetchShopProductsRaw(
  shopId: string,
  cacheOpts: { revalidate?: number | false; tags?: string[] }
): Promise<GwProduct[]> {
  const all: GwProduct[] = [];
  const pageSize = 100;
  for (let page = 1; page <= 5; page++) {
    const res = await gw<PagedProductsResponse>("/api/v1/products", {
      auth: "none",
      query: { shop_id: shopId, page, page_size: pageSize },
      ...cacheOpts,
    });
    const batch = (res.items ?? []).filter((p) => p.shop_id === shopId);
    all.push(...batch);
    const total = typeof res.total === "number" ? res.total : batch.length;
    if ((res.items ?? []).length < pageSize || all.length >= total) break;
  }
  return all;
}

/**
 * Load ONLY a single shop's products, categories, flash prices, and `SHOP`-scoped vouchers.
 * Never returns products or vouchers belonging to another shop.
 * Reusable by both public subdomain site pages and Seller draft preview (`/seller/site/preview`).
 */
export async function loadShopSiteRenderData(
  shop: SitePublicShopDTO,
  opts: { siteId?: string; siteHost?: string; uncached?: boolean } = {}
): Promise<ShopSiteRenderData> {
  const tags: string[] = [];
  if (opts.siteId) tags.push(`site:${opts.siteId}`);
  if (opts.siteHost) tags.push(`site-host:${opts.siteHost.toLowerCase()}`);

  const cacheOpts = opts.uncached
    ? {}
    : {
        revalidate: SITE_REVALIDATE_SECONDS,
        tags: tags.length > 0 ? tags : undefined,
      };

  const [catsRes, productsRes, vouchersRes, flashRes, shopDiscountsRes] = await Promise.allSettled([
    gw<{ categories?: GwCategory[] | null }>("/api/v1/categories", {
      auth: "none",
      ...cacheOpts,
    }),
    fetchShopProductsRaw(shop.id, cacheOpts),
    gw<{ vouchers?: GwVoucher[] | null }>("/api/v1/vouchers", {
      auth: "none",
      query: {
        shop_id: shop.id,
        scope: "SHOP",
        sales_channel: STOREFRONT_CHANNEL,
        storefront_shop_id: shop.id,
      },
      ...cacheOpts,
    }),
    gw<{ flash_sales?: GwFlashSale[] | null }>("/api/v1/flash-sales", {
      auth: "none",
      query: { include_upcoming: false },
      ...cacheOpts,
    }),
    gw<{ discounts?: GatewayActiveShopDiscount[] | null }>("/api/v1/shop-discounts/active", {
      auth: "none",
      query: { shop_id: shop.id },
      ...cacheOpts,
    }),
  ]);

  const gwCats = catsRes.status === "fulfilled" ? (catsRes.value.categories ?? []) : [];

  const gwShop: GwShop = {
    id: shop.id,
    name: shop.name,
    description: shop.description,
    status: shop.status ?? "ACTIVE",
  };
  const mergedShops = mergeShops([gwShop], SHOPS);
  const shopProfile = mergedShops[0] ?? null;

  const shopIdByBackend = new Map<string, string>();
  if (shopProfile) {
    shopIdByBackend.set(shop.id, shopProfile.id);
  }
  const shopIds = new Set<string>(shopProfile ? [shopProfile.id] : [shop.id]);

  // Defense in depth: strictly filter to products belonging ONLY to `shop.id`
  const rawShopProducts =
    productsRes.status === "fulfilled"
      ? productsRes.value.filter((p) => p.shop_id === shop.id)
      : [];

  // Preserve real backend categories for already shop-verified products (custom categories outside static seeds)
  const categoryIndex = extendCategoryIndexForShopProducts(
    mergeCategories(gwCats, CATEGORIES),
    gwCats,
    rawShopProducts
  );

  const mergeCtx: ProductMergeContext = {
    content: PRODUCTS,
    categories: categoryIndex,
    shopIdByBackend,
  };
  let products = mergeProducts(rawShopProducts, mergeCtx).filter(
    (p) => p.shopId === (shopProfile?.id ?? shop.id)
  );

  let flashSlots: SiteFlashSaleSlot[] = [];
  if (flashRes.status === "fulfilled" && (flashRes.value.flash_sales?.length ?? 0) > 0) {
    const shopLiveSales = filterShopLiveFlashSales(
      flashRes.value.flash_sales as GatewayFlashSale[],
      shop.id
    );
    if (shopLiveSales.length > 0) {
      flashSlots = buildFlashSlots(shopLiveSales, products, Date.now());
      if (flashSlots.length > 0) {
        products = markFlashProducts(products, flashSlots);
      }
    }
  }

  const activeShopDiscounts =
    shopDiscountsRes.status === "fulfilled" && Array.isArray(shopDiscountsRes.value?.discounts)
      ? shopDiscountsRes.value.discounts
      : [];
  if (activeShopDiscounts.length > 0) {
    products = applyActiveShopDiscountsToProducts(products, activeShopDiscounts, shop.id);
  }

  // Defense in depth: keep ONLY `SHOP`-scoped vouchers belonging to `shop.id`
  const rawShopVouchers =
    vouchersRes.status === "fulfilled"
      ? (vouchersRes.value.vouchers ?? []).filter(
          (v) =>
            String(v.scope ?? "").toUpperCase() === "SHOP" &&
            v.shop_id === shop.id &&
            v.is_active !== false
        )
      : [];
  const vouchers = annotateVouchersNewUserOnly(
    mergeVouchers(rawShopVouchers, VOUCHERS, shopIdByBackend, shopIds).filter(
      (v) => v.scope === "shop" && v.shopId === (shopProfile?.id ?? shop.id)
    ),
    rawShopVouchers
  );

  // Keep categories with direct products plus their parent/ancestor branches for hierarchy browsing.
  const categories = pruneCategoryTreeForProducts(categoryIndex.categories, products);

  return {
    shopProfile,
    categories,
    products,
    vouchers,
    flashSlots,
  };
}

export interface PublicSitePageBundle {
  payload: PublicSitePayload;
  shopProfile: Shop | null;
  categories: CategoryInfo[];
  products: Product[];
  vouchers: Voucher[];
  flashSlots: SiteFlashSaleSlot[];
}

/**
 * Full loader for public subdomain site pages (`/`, `/products`, `/policies`, `/about`).
 */
export const loadPublicSitePageBundle = cache(
  async (rawHost: string): Promise<PublicSitePageBundle | null> => {
    const payload = await fetchPublishedSiteByHost(rawHost);
    if (!payload) return null;

    const renderData = await loadShopSiteRenderData(payload.shop, {
      siteId: payload.site.id,
      siteHost: payload.site.primary_host || rawHost,
    });

    return {
      payload,
      ...renderData,
    };
  }
);

export type PublicSiteProductResult =
  | {
      discontinued: true;
      discontinuedName: string;
      bundle: PublicSitePageBundle;
      relatedProducts: Product[];
    }
  | {
      discontinued?: false;
      bundle: PublicSitePageBundle;
      product: Product;
      relatedProducts: Product[];
      liveFlashItem: SiteFlashSaleItem | null;
      initialReviews: GatewayProductReviewsResponse | null;
      activeShopDiscountBySkuId: Record<string, GatewayActiveShopDiscount>;
      provinces: GatewayProvince[];
    };

/**
 * Load a single product on a subdomain site with live SKU stock, reviews, active shop discounts,
 * shipping provinces, and discontinued-slug stub support, enforcing strict shop ownership.
 * Returns null if the product does not exist or belongs to any other shop.
 */
export async function loadPublicSiteProduct(
  rawHost: string,
  slugOrId: string
): Promise<PublicSiteProductResult | null> {
  const bundle = await loadPublicSitePageBundle(rawHost);
  if (!bundle) return null;

  const shopId = bundle.payload.site.shop_id;
  const shopIdByBackend = new Map<string, string>();
  if (bundle.shopProfile) {
    shopIdByBackend.set(shopId, bundle.shopProfile.id);
  }

  const resolved = await resolveSiteProductEntry({
    bundleProducts: bundle.products,
    shopId,
    slugOrId,
    shopIdByBackend,
    contentProducts: PRODUCTS,
    contentCategories: CATEGORIES,
    fetchBySlug: async (slug) => {
      try {
        return await gw<GatewayProductSlugResponse & { shop_id?: string }>(
          `/api/v1/products/slug/${encodeURIComponent(slug)}`,
          { auth: "none" }
        );
      } catch {
        return null;
      }
    },
    fetchById: async (id) => {
      try {
        const res = await gw<{ product?: GwProduct | null }>(
          `/api/v1/products/${encodeURIComponent(id)}`,
          { auth: "none" }
        );
        return { status: "ok", product: res.product ?? null };
      } catch (err) {
        if (err instanceof GatewayError && err.kind === "not_found") {
          return { status: "not_found" };
        }
        return { status: "error" };
      }
    },
    fetchCategories: async () => {
      try {
        const catsRes = await gw<{ categories?: GwCategory[] | null }>("/api/v1/categories", {
          auth: "none",
          revalidate: SITE_REVALIDATE_SECONDS,
        });
        return catsRes.categories ?? [];
      } catch {
        return [];
      }
    },
  });

  if (!resolved) return null;
  if (resolved.kind === "discontinued") {
    return {
      discontinued: true,
      discontinuedName: resolved.discontinuedName,
      bundle,
      relatedProducts: selectRelatedSiteProducts(bundle.products, { slugOrId }, 4),
    };
  }

  const freshProduct = resolved.product;
  const backendProductId = freshProduct.backendId || freshProduct.id;
  const [reviewsRes, discountsRes, provincesRes, liveFlashRes] = await Promise.allSettled([
    backendProductId
      ? gw<GatewayProductReviewsResponse>(
          `/api/v1/products/${encodeURIComponent(backendProductId)}/reviews`,
          { auth: "none", query: { page: 1, page_size: 5 } }
        )
      : Promise.resolve(null),
    gw<{ discounts?: GatewayActiveShopDiscount[] }>("/api/v1/shop-discounts/active", {
      auth: "none",
      query: { shop_id: shopId },
    }),
    gw<{ provinces?: GatewayProvince[] }>("/api/v1/shipping/provinces", {
      auth: "none",
      revalidate: 3600,
    }),
    loadShopLiveFlashSales(shopId),
  ]);

  const initialReviews = reviewsRes.status === "fulfilled" ? reviewsRes.value : null;
  const activeShopDiscountBySkuId: Record<string, GatewayActiveShopDiscount> = {};
  if (discountsRes.status === "fulfilled" && Array.isArray(discountsRes.value?.discounts)) {
    for (const d of discountsRes.value.discounts) {
      if (d?.sku_id && d.shop_id === shopId) {
        activeShopDiscountBySkuId[d.sku_id] = d;
      }
    }
  }
  const provinces =
    provincesRes.status === "fulfilled" && Array.isArray(provincesRes.value?.provinces)
      ? provincesRes.value.provinces
      : [];

  const liveFlashResult: LiveFlashSalesResult =
    liveFlashRes.status === "fulfilled" ? liveFlashRes.value : { ok: false, sales: [] };
  const liveFlashItem = resolvePdpLiveFlashItem({
    liveFlash: liveFlashResult,
    product: freshProduct,
    cachedFlashSlots: bundle.flashSlots,
  });
  const relatedProducts = selectRelatedSiteProducts(
    bundle.products,
    { slugOrId, product: freshProduct },
    4
  );

  return {
    discontinued: false,
    bundle,
    product: freshProduct,
    relatedProducts,
    liveFlashItem,
    initialReviews,
    activeShopDiscountBySkuId,
    provinces,
  };
}

export interface ShopCatalogPageParams {
  cat?: string;
  q?: string;
  minPrice?: number;
  maxPrice?: number;
  minRatingX100?: number;
  sort: CatalogSortKey;
  page: number;
  pageSize: number;
  upToPage?: boolean;
  includeMeta?: boolean;
}

export interface ShopCatalogPageResult {
  items: Product[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
  ratingFilterUnavailable: boolean;
  categories: CategoryInfo[];
  categoryCounts: Record<string, number>;
  totalShopProducts: number;
}

interface SearchFacetProbeResponse {
  total?: number;
  category_facets?: Array<{ id?: string; name?: string; slug?: string; count?: number }> | null;
}

function extendCategoryIndexByRefs(
  base: CategoryIndex,
  gwCats: readonly GwCategory[],
  targetRefs: ReadonlySet<string>
): CategoryIndex {
  if (targetRefs.size === 0 || gwCats.length === 0) return base;
  const byId = new Map<string, GwCategory>();
  const bySlug = new Map<string, GwCategory>();
  for (const c of gwCats) {
    if (c.id) byId.set(c.id, c);
    if (c.slug) bySlug.set(c.slug, c);
  }
  const syntheticProducts: GwProduct[] = [];
  for (const ref of targetRefs) {
    const matched = byId.get(ref) ?? bySlug.get(ref);
    if (matched) {
      syntheticProducts.push({
        id: `cat-ref-${matched.id}`,
        shop_id: "",
        category_id: matched.id,
        name: "",
        description: "",
        images: [],
        status: "APPROVED",
        min_price_vnd: 0,
        max_price_vnd: 0,
        skus: [],
      });
    }
  }
  if (syntheticProducts.length === 0) return base;
  return extendCategoryIndexForShopProducts(base, [...gwCats], syntheticProducts);
}

/**
 * Server-paged storefront catalog loader for `/products` SSR and `GET /api/products` BFF.
 * Routes price filters (`minPrice`/`maxPrice` > 0) and price sorts (`price_asc`/`price_desc`)
 * through Search service to obtain effective-price ordering/totals, then hydrates real
 * `GwProduct` records via `/api/v1/products?sku_ids=...` (falling back to `/api/v1/products`
 * on search or hydration failure). Non-price queries stay on `/api/v1/products`.
 */
export async function loadShopCatalogPage(
  shop: Pick<SitePublicShopDTO, "id" | "name" | "description" | "status">,
  params: ShopCatalogPageParams
): Promise<ShopCatalogPageResult> {
  const safePage = Math.max(1, Math.trunc(params.page || 1));
  const safePageSize = Math.max(1, Math.min(48, Math.trunc(params.pageSize || 12)));
  const baseProductQuery = buildGatewayCatalogProductsQuery(shop.id, params);
  const useSearch = shouldUseSearchForCatalogPage(params);

  const fetchProductsViaCatalogApi = async (): Promise<{ items: GwProduct[]; total: number }> => {
    if (params.upToPage && safePage > 1) {
      const pageCap = Math.min(safePage, 5);
      const pages = Array.from({ length: pageCap }, (_, idx) => idx + 1);
      const responses = await Promise.all(
        pages.map((p) =>
          gw<PagedProductsResponse>("/api/v1/products", {
            auth: "none",
            query: { ...baseProductQuery, page: p, page_size: safePageSize },
          })
        )
      );
      const seenIds = new Set<string>();
      const merged: GwProduct[] = [];
      let serverTotal = 0;
      for (let i = 0; i < responses.length; i += 1) {
        const r = responses[i];
        if (i === 0 && typeof r.total === "number") {
          serverTotal = r.total;
        }
        for (const item of r.items ?? []) {
          if (item.shop_id !== shop.id || seenIds.has(item.id)) continue;
          seenIds.add(item.id);
          merged.push(item);
        }
      }
      return { items: merged, total: Math.max(merged.length, serverTotal) };
    }

    const res = await gw<PagedProductsResponse>("/api/v1/products", {
      auth: "none",
      query: { ...baseProductQuery, page: safePage, page_size: safePageSize },
    });
    const rawBatch = res.items ?? [];
    const batch = rawBatch.filter((item) => item.shop_id === shop.id);
    const foreignDropped = rawBatch.length - batch.length;
    const rawTotal = typeof res.total === "number" ? res.total : batch.length;
    const total = Math.max(batch.length, rawTotal - Math.max(0, foreignDropped));
    return { items: batch, total };
  };

  const fetchProductsViaSearch = async (): Promise<{ items: GwProduct[]; total: number }> => {
    const searchRes = await queryGatewayShopSearchPages(
      {
        shopId: shop.id,
        q: baseProductQuery.keyword,
        category: baseProductQuery.category_slug,
        minPriceVnd: baseProductQuery.min_price_vnd,
        maxPriceVnd: baseProductQuery.max_price_vnd,
        minRatingX100: baseProductQuery.min_rating_x100,
        sort: params.sort,
        page: safePage,
        pageSize: safePageSize,
        authMode: "none",
      },
      Boolean(params.upToPage)
    );

    const orderedHitIds: string[] = [];
    const skuIds: string[] = [];
    const seenHitIds = new Set<string>();
    const seenSkuIds = new Set<string>();
    for (const hit of searchRes.items) {
      if (hit.shopId && hit.shopId !== shop.id) continue;
      const skuId = hit.defaultSkuId?.trim() || hit.skuIds?.find((id) => id.trim())?.trim() || "";
      if (!skuId || seenHitIds.has(hit.id)) continue;
      seenHitIds.add(hit.id);
      orderedHitIds.push(hit.id);
      if (!seenSkuIds.has(skuId)) {
        seenSkuIds.add(skuId);
        skuIds.push(skuId);
      }
    }

    if (skuIds.length === 0) {
      return { items: [], total: searchRes.total };
    }

    const byProductId = new Map<string, GwProduct>();
    const chunkSize = 100;
    const chunks: string[][] = [];
    for (let i = 0; i < skuIds.length; i += chunkSize) {
      chunks.push(skuIds.slice(i, i + chunkSize));
    }
    const productPages = await Promise.all(
      chunks.map((chunk) =>
        gw<PagedProductsResponse>("/api/v1/products", {
          auth: "none",
          query: {
            shop_id: shop.id,
            sku_ids: chunk.join(","),
            page: 1,
            page_size: chunk.length,
          },
        })
      )
    );
    for (const res of productPages) {
      for (const item of res.items ?? []) {
        if (item.shop_id === shop.id && !byProductId.has(item.id)) {
          byProductId.set(item.id, item);
        }
      }
    }

    const ordered: GwProduct[] = [];
    for (const id of orderedHitIds) {
      const product = byProductId.get(id);
      if (product) ordered.push(product);
    }
    return { items: ordered, total: searchRes.total };
  };

  const fetchProductsPromise = useSearch
    ? fetchProductsViaSearch().catch(() => fetchProductsViaCatalogApi())
    : fetchProductsViaCatalogApi();

  const [catsRes, productsRes, liveFlashRes, facetRes, shopDiscountsRes] = await Promise.allSettled(
    [
      gw<{ categories?: GwCategory[] | null }>("/api/v1/categories", {
        auth: "none",
        revalidate: SITE_REVALIDATE_SECONDS,
      }),
      fetchProductsPromise,
      loadShopLiveFlashSales(shop.id),
      params.includeMeta
        ? gw<SearchFacetProbeResponse>("/api/v1/search", {
            auth: "none",
            query: { shop_id: shop.id, page: 1, page_size: 1 },
          })
        : Promise.resolve(null),
      gw<{ discounts?: GatewayActiveShopDiscount[] | null }>("/api/v1/shop-discounts/active", {
        auth: "none",
        query: { shop_id: shop.id },
        revalidate: SITE_REVALIDATE_SECONDS,
      }),
    ]
  );

  if (productsRes.status === "rejected") {
    throw productsRes.reason;
  }

  const gwCats = catsRes.status === "fulfilled" ? (catsRes.value.categories ?? []) : [];
  const rawProducts = productsRes.value.items;
  const gwShop: GwShop = {
    id: shop.id,
    name: shop.name || "Cửa hàng",
    description: shop.description || "",
    status: shop.status ?? "ACTIVE",
  };
  const shopProfile = mergeShops([gwShop], SHOPS)[0] ?? null;
  const shopIdByBackend = new Map<string, string>();
  if (shopProfile) {
    shopIdByBackend.set(shop.id, shopProfile.id);
  }

  const facetRefs = new Set<string>();
  const facetCountsBySlug = new Map<string, number>();
  let totalShopProducts = productsRes.value.total;
  const facetData = facetRes.status === "fulfilled" ? facetRes.value : null;
  if (facetData) {
    if (typeof facetData.total === "number" && Number.isFinite(facetData.total)) {
      totalShopProducts = Math.max(0, Math.trunc(facetData.total));
    }
    for (const f of facetData.category_facets ?? []) {
      const slug = (f.slug ?? "").trim();
      const id = (f.id ?? "").trim();
      const count =
        typeof f.count === "number" && Number.isFinite(f.count)
          ? Math.max(0, Math.trunc(f.count))
          : 0;
      if (id) facetRefs.add(id);
      if (slug) {
        facetRefs.add(slug);
        if (count > 0) facetCountsBySlug.set(slug, count);
      }
    }
  }
  if (params.cat?.trim()) {
    facetRefs.add(params.cat.trim());
  }

  let categoryIndex = extendCategoryIndexForShopProducts(
    mergeCategories(gwCats, CATEGORIES),
    gwCats,
    rawProducts
  );
  categoryIndex = extendCategoryIndexByRefs(categoryIndex, gwCats, facetRefs);

  const mergeCtx: ProductMergeContext = {
    content: PRODUCTS,
    categories: categoryIndex,
    shopIdByBackend,
  };
  const targetShopKey = shopProfile?.id ?? shop.id;
  const mergedProducts = mergeProducts(rawProducts, mergeCtx).filter(
    (p) => p.shopId === targetShopKey
  );

  const nowMs = Date.now();
  const liveFlash =
    liveFlashRes.status === "fulfilled" ? liveFlashRes.value : { ok: false as const, sales: [] };
  const liveFlashSlots =
    liveFlash.ok && liveFlash.sales.length > 0
      ? buildFlashSlots(liveFlash.sales, mergedProducts, nowMs)
      : [];
  const flashEnrichedProducts =
    liveFlashSlots.length > 0
      ? enrichProductsWithLiveFlashSale(mergedProducts, liveFlashSlots, nowMs)
      : mergedProducts;
  const activeShopDiscounts =
    shopDiscountsRes.status === "fulfilled" && Array.isArray(shopDiscountsRes.value?.discounts)
      ? shopDiscountsRes.value.discounts
      : [];
  const enrichedProducts =
    activeShopDiscounts.length > 0
      ? applyActiveShopDiscountsToProducts(flashEnrichedProducts, activeShopDiscounts, shop.id)
      : flashEnrichedProducts;

  const items = enrichedProducts;
  const total = productsRes.value.total;
  const hasMore = safePage * safePageSize < total && items.length > 0;
  const ratingFilterUnavailable = false;

  let categories: CategoryInfo[] = [];
  const categoryCounts: Record<string, number> = {};
  if (params.includeMeta) {
    if (facetCountsBySlug.size > 0) {
      const facetTree = buildCategoryTreeFromFacetCounts(
        categoryIndex.categories,
        facetCountsBySlug,
        {
          activeSlug: params.cat,
          facetMode: "branch",
        }
      );
      categories = facetTree.categories;
      Object.assign(categoryCounts, facetTree.counts);
    } else {
      const pruned = pruneCategoryTreeForProducts(categoryIndex.categories, enrichedProducts);
      const keptSlugs = new Set(pruned.map((c) => c.slug));
      if (params.cat?.trim()) {
        for (const anc of getCategoryAncestors(categoryIndex.categories, params.cat.trim())) {
          keptSlugs.add(anc.slug);
        }
      }
      categories = categoryIndex.categories.filter((c) => keptSlugs.has(c.slug));
      const fallbackCounts = buildCategoryProductCounts(categories, enrichedProducts);
      for (const [slug, count] of fallbackCounts.entries()) {
        categoryCounts[slug] = count;
      }
    }
  }

  return {
    items,
    page: safePage,
    pageSize: safePageSize,
    total,
    hasMore,
    ratingFilterUnavailable,
    categories,
    categoryCounts,
    totalShopProducts: Math.max(totalShopProducts, total),
  };
}
