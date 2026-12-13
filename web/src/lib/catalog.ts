// Server-only catalog lookup loader calling the NexusMart gateway through web/src/lib/server/gateway.ts.
// Import only from Server Components or Route Handlers.
import { cache } from "react";
import { CATEGORIES, PRODUCTS, type CategoryInfo, type Product } from "../data/products";
import { SHOPS, type Shop } from "../data/shops";
import {
  buildCatalogLookups,
  createTtlCache,
  extendCategoryIndexForShopProducts,
  filterStorefrontShops,
  mergeCategories,
  mergeProducts,
  mergeShops,
  type CatalogLookups,
  type CategoryIndex,
  type GwCategory,
  type GwProduct,
  type GwShop,
  type ProductMergeContext,
} from "./catalog-map";
import { GatewayError, SAFE_MESSAGES, logServer } from "./server/errors";
import { gw, type GwOptions } from "./server/gateway";

const PAGE_SIZE = 100;
const MAX_PAGES = 10;
const SKU_BATCH_SIZE = 100;

// Short in-process TTL caches for public catalog lists to prevent BFF fanout from
// saturating the gateway IP rate limit.
const CATEGORIES_TTL_MS = 15_000;
const SHOPS_TTL_MS = 10_000;
const PRODUCTS_LIST_TTL_MS = 5_000;

const categoriesCache = createTtlCache<GwCategory[]>(CATEGORIES_TTL_MS);
const shopsCache = createTtlCache<GwShop[]>(SHOPS_TTL_MS);
const productsListCache = createTtlCache<GwProduct[]>(PRODUCTS_LIST_TTL_MS);

interface PagedResponse<T> {
  items?: T[] | null;
  page?: number;
  page_size?: number;
  total?: number;
}

function safeErrorMessage(err: unknown): string {
  if (err instanceof GatewayError) {
    return SAFE_MESSAGES[err.kind] ?? SAFE_MESSAGES.unavailable;
  }
  return SAFE_MESSAGES.unavailable;
}

async function fetchAllPages<T>(
  path: string,
  extraQuery: Record<string, string | number | boolean | undefined> = {}
): Promise<T[]> {
  const all: T[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const res = await gw<PagedResponse<T>>(path, {
      auth: "none",
      query: { ...extraQuery, page, page_size: PAGE_SIZE },
    });
    const batch = res.items ?? [];
    all.push(...batch);
    const total = typeof res.total === "number" ? res.total : batch.length;
    if (batch.length < PAGE_SIZE || all.length >= total) break;
  }
  return all;
}

const fetchCategoriesRaw = cache(async (): Promise<GwCategory[]> => {
  return categoriesCache.get(async () => {
    const res = await gw<{ categories?: GwCategory[] | null }>("/api/v1/categories", {
      auth: "none",
    });
    return res.categories ?? [];
  });
});

const fetchShopsRaw = cache(async (): Promise<GwShop[]> => {
  return shopsCache.get(() => fetchAllPages<GwShop>("/api/v1/shops"));
});

const fetchProductsRaw = cache(async (): Promise<GwProduct[]> => {
  return productsListCache.get(() => fetchAllPages<GwProduct>("/api/v1/products"));
});

interface CoreCatalogInternal {
  categories: CategoryInfo[];
  categoryIndex: CategoryIndex;
  shops: Shop[];
  shopIds: Set<string>;
  shopIdByBackend: Map<string, string>;
  products: Product[];
  mergeCtx: ProductMergeContext;
}

const loadCoreInternal = cache(async (): Promise<CoreCatalogInternal> => {
  const [gwCats, gwShops, gwProducts] = await Promise.all([
    fetchCategoriesRaw(),
    fetchShopsRaw(),
    fetchProductsRaw(),
  ]);
  const categoryIndex = extendCategoryIndexForShopProducts(
    mergeCategories(gwCats, CATEGORIES),
    gwCats,
    gwProducts
  );
  const allShops = mergeShops(gwShops, SHOPS);
  const shopIdByBackend = new Map<string, string>();
  for (const s of allShops) {
    if (s.backendId) shopIdByBackend.set(s.backendId, s.id);
  }
  const mergeCtx: ProductMergeContext = {
    content: PRODUCTS,
    categories: categoryIndex,
    shopIdByBackend,
  };
  const products = mergeProducts(gwProducts, mergeCtx);
  const shops = filterStorefrontShops(allShops, products, SHOPS);
  const shopIds = new Set(shops.map((s) => s.id));
  return {
    categories: categoryIndex.categories,
    categoryIndex,
    shops,
    shopIds,
    shopIdByBackend,
    products,
    mergeCtx,
  };
});

export interface CatalogLookupsData {
  lookups: CatalogLookups;
  products: Product[];
  shops: Shop[];
  error: string | null;
}

/**
 * Loads backend catalog lookup tables for server routes (e.g. account OrderLookups, checkout
 * SKU/shop presentation) with short in-process TTL caching.
 */
export const loadCatalogLookups = cache(async (): Promise<CatalogLookupsData> => {
  try {
    const core = await loadCoreInternal();
    return {
      lookups: buildCatalogLookups(core.products, core.shops),
      products: core.products,
      shops: core.shops,
      error: null,
    };
  } catch (err) {
    logServer("warn", "catalog_lookups_load_failed", {
      kind: err instanceof GatewayError ? err.kind : "unknown",
      trace_id: err instanceof GatewayError ? err.traceId : "",
    });
    return {
      lookups: buildCatalogLookups([], []),
      products: [],
      shops: [],
      error: safeErrorMessage(err),
    };
  }
});

/**
 * Looks up public products for a single shop by SKU IDs in parallel chunks of 100.
 * Failed chunks are ignored without throwing (`complete: false`), and products from other shops are dropped.
 */
export async function fetchShopProductsBySkuIds(
  skuIds: readonly string[],
  shopId: string,
  cacheOpts?: Pick<GwOptions, "revalidate" | "tags" | "cache">
): Promise<{ products: GwProduct[]; complete: boolean }> {
  const cleanShopId = shopId.trim();
  if (!cleanShopId) return { products: [], complete: true };
  const unique = [...new Set(skuIds.map((id) => id.trim()).filter(Boolean))];
  if (unique.length === 0) return { products: [], complete: true };

  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += SKU_BATCH_SIZE) {
    chunks.push(unique.slice(i, i + SKU_BATCH_SIZE));
  }

  const settled = await Promise.allSettled(
    chunks.map((chunk) =>
      gw<PagedResponse<GwProduct>>("/api/v1/products", {
        auth: "none",
        query: {
          shop_id: cleanShopId,
          sku_ids: chunk.join(","),
          page: 1,
          page_size: SKU_BATCH_SIZE,
        },
        ...cacheOpts,
      })
    )
  );

  const byId = new Map<string, GwProduct>();
  let complete = true;
  for (const result of settled) {
    if (result.status !== "fulfilled") {
      complete = false;
      continue;
    }
    for (const p of result.value.items ?? []) {
      if (p.shop_id === cleanShopId && !byId.has(p.id)) {
        byId.set(p.id, p);
      }
    }
  }
  return { products: [...byId.values()], complete };
}

/**
 * Fetches and maps shop products for any `skuIds` not already present in `baseProducts`.
 */
export async function fetchMissingSkuProducts(
  baseProducts: readonly Product[],
  skuIds: ReadonlyArray<string | null | undefined>,
  shopId: string,
  mergeCtx: Omit<ProductMergeContext, "categories"> & { categories?: CategoryIndex },
  opts?: {
    gwCats?: GwCategory[];
    cacheOpts?: Pick<GwOptions, "revalidate" | "tags" | "cache">;
  }
): Promise<{ products: Product[]; raw: GwProduct[]; complete: boolean }> {
  const knownSkuIds = new Set<string>();
  for (const p of baseProducts) {
    for (const s of p.skus) {
      if (s.skuId) knownSkuIds.add(s.skuId);
    }
  }
  const missing = skuIds
    .map((id) => (id ?? "").trim())
    .filter((id) => id !== "" && !knownSkuIds.has(id));
  if (missing.length === 0) return { products: [], raw: [], complete: true };

  const { products: raw, complete } = await fetchShopProductsBySkuIds(
    missing,
    shopId,
    opts?.cacheOpts
  );
  if (raw.length === 0) return { products: [], raw: [], complete };

  const gwCats = opts?.gwCats ?? (await fetchCategoriesRaw().catch(() => [] as GwCategory[]));
  const categories = extendCategoryIndexForShopProducts(
    mergeCtx.categories ?? mergeCategories(gwCats, CATEGORIES),
    gwCats,
    raw
  );
  return {
    products: mergeProducts(raw, { ...mergeCtx, categories }),
    raw,
    complete,
  };
}

export interface OrderCatalogLookupsData extends CatalogLookupsData {
  lookups: CatalogLookups & {
    skuAttributes: (skuId: string) => Record<string, string> | undefined;
  };
  skuAttributesById: Record<string, Record<string, string>>;
}

/**
 * Builds order presentation lookups from `opts.baseProducts` (without fetching the global 1,000
 * product list) or from the global catalog baseline, supplementing any order line SKUs missing
 * from that baseline via `fetchMissingSkuProducts`.
 */
export async function loadOrderCatalogLookups(
  orders: ReadonlyArray<{ items?: ReadonlyArray<{ sku_id?: string | null }> | null }>,
  shopId: string,
  opts?: {
    baseProducts?: Product[];
    shops?: Shop[];
    skuAttributesById?: Record<string, Record<string, string>>;
  }
): Promise<OrderCatalogLookupsData> {
  const hasBaseProducts = opts?.baseProducts !== undefined;
  let error: string | null = null;
  const core = hasBaseProducts
    ? null
    : await loadCoreInternal().catch((err: unknown) => {
        logServer("warn", "catalog_lookups_load_failed", {
          kind: err instanceof GatewayError ? err.kind : "unknown",
          trace_id: err instanceof GatewayError ? err.traceId : "",
        });
        error = safeErrorMessage(err);
        return null;
      });

  const baseProducts = hasBaseProducts ? opts.baseProducts! : (core?.products ?? []);
  const shops = opts?.shops?.length ? opts.shops : (core?.shops ?? []);
  const shopIdByBackend = core
    ? core.shopIdByBackend
    : new Map(shops.flatMap((s) => (s.backendId ? [[s.backendId, s.id] as const] : [])));

  const orderSkuIds = orders.flatMap((o) => (o.items ?? []).map((item) => item.sku_id));
  const extra = await fetchMissingSkuProducts(baseProducts, orderSkuIds, shopId, {
    content: PRODUCTS,
    categories: core?.categoryIndex,
    shopIdByBackend,
  });

  const products = extra.products.length > 0 ? [...baseProducts, ...extra.products] : baseProducts;
  const extraAttrs: Record<string, Record<string, string>> = {};
  for (const p of extra.raw) {
    for (const sku of p.skus ?? []) {
      if (sku.is_active === false || !sku.id) continue;
      extraAttrs[sku.id] =
        sku.attributes && typeof sku.attributes === "object" ? sku.attributes : {};
    }
  }
  const attrs = { ...(opts?.skuAttributesById ?? {}), ...extraAttrs };

  return {
    lookups: {
      ...buildCatalogLookups(products, shops),
      skuAttributes: (skuId: string) => (Object.hasOwn(attrs, skuId) ? attrs[skuId] : undefined),
    },
    products,
    shops,
    skuAttributesById: attrs,
    error,
  };
}
