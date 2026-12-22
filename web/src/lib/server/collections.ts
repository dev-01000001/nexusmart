// Server-only collection loaders for Wave 2 (W2-B).
// Import only from Server Components and Route Handlers.
import { cache } from "react";
import { CATEGORIES, PRODUCTS, type Product } from "@/data/products";
import {
  extendCategoryIndexForShopProducts,
  mergeCategories,
  mergeProducts,
  type GwCategory,
  type GwProduct,
  type ProductMergeContext,
  type SiteFlashSaleSlot,
} from "@/lib/catalog-map";
import {
  applyActiveShopDiscountsToProducts,
  enrichProductsWithLiveFlashSale,
} from "@/features/site/homeDiscovery";
import type {
  GatewayActiveShopDiscount,
  GatewayCollection,
  GatewayGetCollectionResponse,
  GatewayListCollectionsResponse,
  GatewayProduct,
} from "@/lib/gateway-types";
import { GatewayError, SAFE_MESSAGES, logServer } from "@/lib/server/errors";
import { withGiftLabels } from "@/features/commerce/gifts";
import { gw } from "@/lib/server/gateway";
import { loadActiveGiftPrograms } from "@/lib/server/giftPrograms";

const MAX_PUBLIC_SECTION_SLUGS = 20;
const SECTION_PRODUCTS_PAGE_SIZE = 24;
const MAX_COLLECTION_SLUG_LEN = 80;
const COLLECTION_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const COLLECTION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const ALLOWED_COLLECTION_SORT_BY_QUERY = new Set<string>([
  "manual",
  "newest",
  "price_asc",
  "price_desc",
  "rating_desc",
]);

function isValidCollectionId(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  return COLLECTION_ID_RE.test(raw.trim());
}

export function isValidCollectionSlug(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  const clean = raw.trim();
  return (
    clean.length >= 1 && clean.length <= MAX_COLLECTION_SLUG_LEN && COLLECTION_SLUG_RE.test(clean)
  );
}

/** Safely decodes a route slug segment without throwing URIError on malformed percent-encoding. */
export function safeDecodeSlugParam(raw: string | undefined | null): string {
  if (!raw) return "";
  try {
    return decodeURIComponent(raw).trim().toLowerCase();
  } catch {
    return "";
  }
}

export function normalizeCollectionSortByQuery(
  raw: string | null | undefined,
  collectionType?: string
): string {
  const clean = (raw ?? "").trim().toLowerCase();
  if (!ALLOWED_COLLECTION_SORT_BY_QUERY.has(clean)) return "";
  if (clean === "manual" && String(collectionType ?? "").toUpperCase() === "SMART") {
    return "newest";
  }
  return clean;
}

export function clampPositiveIntParam(
  raw: string | null | undefined,
  fallback: number,
  max: number
): number {
  const clean = (raw ?? "").trim();
  if (!clean || !/^\d+$/.test(clean)) return fallback;
  const parsed = Number.parseInt(clean, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.min(max, parsed);
}

function safeLoadError(err: unknown): string {
  if (err instanceof GatewayError) {
    return err.safeMessage || SAFE_MESSAGES[err.kind];
  }
  return SAFE_MESSAGES.unavailable;
}

function toGwProducts(rawProducts: readonly GatewayProduct[] | null | undefined): GwProduct[] {
  return (rawProducts ?? []).map((p) => ({
    id: p.id,
    shop_id: p.shop_id,
    category_id: p.category_id,
    name: p.name,
    slug: p.slug,
    description: p.description,
    images: p.images,
    status: p.status,
    min_price_vnd: p.min_price_vnd,
    max_price_vnd: p.max_price_vnd,
    rating_avg_x100: p.rating_avg_x100,
    created_at: p.created_at,
    skus: (p.skus ?? []).map((s) => ({
      id: s.id,
      product_id: s.product_id,
      shop_id: s.shop_id,
      sku_code: s.sku_code,
      name: s.name,
      attributes: s.attributes,
      price_vnd: s.price_vnd,
      stock: s.stock,
      available_stock: s.available_stock,
      image_url: s.image_url,
      is_active: s.is_active,
    })),
  }));
}

function mapGatewayProductsToStorefront(opts: {
  rawProducts: readonly GatewayProduct[] | null | undefined;
  shopId: string;
  gwCats: GwCategory[];
  shopProfileId?: string;
  flashSlots?: SiteFlashSaleSlot[];
  activeShopDiscounts?: readonly GatewayActiveShopDiscount[];
}): Product[] {
  const cleanShopId = opts.shopId.trim();
  const ownedRaw = toGwProducts(opts.rawProducts).filter((p) => p.shop_id === cleanShopId);
  if (ownedRaw.length === 0) return [];

  const shopIdByBackend = new Map<string, string>();
  if (opts.shopProfileId) {
    shopIdByBackend.set(cleanShopId, opts.shopProfileId);
  }
  const expectedShopId = opts.shopProfileId ?? cleanShopId;

  const categoryIndex = extendCategoryIndexForShopProducts(
    mergeCategories(opts.gwCats, CATEGORIES),
    opts.gwCats,
    ownedRaw
  );
  const mergeCtx: ProductMergeContext = {
    content: PRODUCTS,
    categories: categoryIndex,
    shopIdByBackend,
  };
  let mapped = mergeProducts(ownedRaw, mergeCtx).filter((p) => p.shopId === expectedShopId);
  if (Array.isArray(opts.flashSlots)) {
    mapped = enrichProductsWithLiveFlashSale(mapped, opts.flashSlots);
  }
  if (opts.activeShopDiscounts && opts.activeShopDiscounts.length > 0) {
    mapped = applyActiveShopDiscountsToProducts(mapped, opts.activeShopDiscounts, cleanShopId);
  }
  return mapped;
}

const fetchPublicCategoriesCached = cache(async (): Promise<GwCategory[]> => {
  try {
    const res = await gw<{ categories?: GwCategory[] | null }>("/api/v1/categories", {
      auth: "none",
      revalidate: 30,
    });
    return res.categories ?? [];
  } catch {
    return [];
  }
});

const fetchPublicActiveShopDiscounts = cache(
  async (shopId: string): Promise<GatewayActiveShopDiscount[]> => {
    const cleanShopId = shopId.trim();
    if (!cleanShopId) return [];
    try {
      const res = await gw<{ discounts?: GatewayActiveShopDiscount[] | null }>(
        "/api/v1/shop-discounts/active",
        {
          auth: "none",
          query: { shop_id: cleanShopId },
        }
      );
      return Array.isArray(res?.discounts) ? res.discounts : [];
    } catch {
      return [];
    }
  }
);

/** Loads all collections owned by the authenticated seller (used by Site Editor & Seller Center). */
export const loadSellerCollectionsServer = cache(async (): Promise<GatewayCollection[]> => {
  try {
    const res = await gw<GatewayListCollectionsResponse>("/api/v1/seller/collections", {
      query: { page: 1, page_size: 100 },
    });
    return res.items ?? [];
  } catch (err) {
    logServer("warn", "seller_collections_load_failed", {
      kind: err instanceof GatewayError ? err.kind : "unknown",
      trace_id: err instanceof GatewayError ? err.traceId : "",
    });
    return [];
  }
});

/** Loads seller collections with explicit error state for `/seller/products/collections`. */
export async function loadSellerCollectionsPage(opts?: {
  keyword?: string;
  page?: number;
  pageSize?: number;
}): Promise<{ data: GatewayListCollectionsResponse | null; error: string | null }> {
  const page = Math.max(1, Math.trunc(opts?.page ?? 1));
  const pageSize = Math.max(1, Math.min(100, Math.trunc(opts?.pageSize ?? 100)));
  const keyword = (opts?.keyword ?? "").trim() || undefined;
  try {
    const res = await gw<GatewayListCollectionsResponse>("/api/v1/seller/collections", {
      query: { keyword, page, page_size: pageSize },
    });
    return {
      data: {
        items: res.items ?? [],
        page: res.page ?? page,
        page_size: res.page_size ?? pageSize,
        total: res.total ?? res.items?.length ?? 0,
      },
      error: null,
    };
  } catch (err) {
    return { data: null, error: safeLoadError(err) };
  }
}

/**
 * Loads one seller collection plus its products (fetches page 2 automatically for MANUAL
 * collections with 101..200 products so every ordered product row has full metadata).
 */
export async function loadSellerCollectionById(
  collectionId: string,
  expectedShopId: string
): Promise<{ data: GatewayGetCollectionResponse | null; error: string | null }> {
  if (!isValidCollectionId(collectionId)) {
    return { data: null, error: null };
  }
  const cleanId = collectionId.trim();
  try {
    const first = await gw<GatewayGetCollectionResponse>(
      `/api/v1/seller/collections/${encodeURIComponent(cleanId)}`,
      {
        query: { include_products: "true", page: 1, page_size: 100 },
      }
    );
    if (!first.collection || first.collection.shop_id !== expectedShopId) {
      return { data: null, error: null };
    }
    let products = first.products ?? [];
    const total = first.total ?? products.length;
    if (first.collection.type === "MANUAL" && total > products.length && products.length === 100) {
      try {
        const second = await gw<GatewayGetCollectionResponse>(
          `/api/v1/seller/collections/${encodeURIComponent(cleanId)}`,
          {
            query: { include_products: "true", page: 2, page_size: 100 },
          }
        );
        if (Array.isArray(second.products) && second.products.length > 0) {
          products = [...products, ...second.products];
        }
      } catch {
        // Keep page 1 products if page 2 fails transiently.
      }
    }
    return {
      data: {
        collection: first.collection,
        products,
        page: 1,
        page_size: products.length,
        total,
      },
      error: null,
    };
  } catch (err) {
    if (err instanceof GatewayError && (err.kind === "not_found" || err.kind === "forbidden")) {
      return { data: null, error: null };
    }
    return { data: null, error: safeLoadError(err) };
  }
}

/** Loads public visible collections of a shop (anonymous, never forwards JWT). */
export async function loadPublicCollectionsServer(shopId: string): Promise<GatewayCollection[]> {
  const cleanShopId = shopId.trim();
  if (!cleanShopId) return [];
  try {
    const res = await gw<GatewayListCollectionsResponse>("/api/v1/collections", {
      auth: "none",
      query: { shop_id: cleanShopId, page: 1, page_size: 100 },
    });
    return (res.items ?? []).filter((c) => c.shop_id === cleanShopId && c.is_visible);
  } catch (err) {
    logServer("warn", "public_collections_load_failed", {
      shopId: cleanShopId,
      kind: err instanceof GatewayError ? err.kind : "unknown",
      trace_id: err instanceof GatewayError ? err.traceId : "",
    });
    return [];
  }
}

/**
 * Loads real storefront products for collection sections referenced on a shop's homepage.
 * Keys both trimmed and lowercase slugs so `SiteRenderer` matches reliably.
 */
export async function loadPublicCollectionProductsBySlug(
  shopId: string,
  slugs: readonly string[]
): Promise<Record<string, Product[]>> {
  const cleanShopId = shopId.trim();
  if (!cleanShopId) return {};

  const uniqueSlugs: string[] = [];
  const seen = new Set<string>();
  for (const raw of slugs) {
    const clean = raw.trim().toLowerCase();
    if (!clean || !isValidCollectionSlug(clean) || seen.has(clean)) continue;
    seen.add(clean);
    uniqueSlugs.push(clean);
    if (uniqueSlugs.length >= MAX_PUBLIC_SECTION_SLUGS) break;
  }
  if (uniqueSlugs.length === 0) return {};

  const [gwCats, activeShopDiscounts, giftPrograms, ...results] = await Promise.all([
    fetchPublicCategoriesCached(),
    fetchPublicActiveShopDiscounts(cleanShopId),
    loadActiveGiftPrograms(cleanShopId),
    ...uniqueSlugs.map((slug) =>
      gw<GatewayGetCollectionResponse>(`/api/v1/collections/slug/${encodeURIComponent(slug)}`, {
        auth: "none",
        query: {
          shop_id: cleanShopId,
          include_products: "true",
          page: 1,
          page_size: SECTION_PRODUCTS_PAGE_SIZE,
        },
      })
        .then((res) => ({ slug, ok: true as const, res }))
        .catch(() => ({ slug, ok: false as const, res: null }))
    ),
  ]);

  const bySlug: Record<string, Product[]> = {};
  for (const entry of results) {
    if (!entry.ok || !entry.res?.collection) continue;
    if (entry.res.collection.shop_id !== cleanShopId || !entry.res.collection.is_visible) {
      continue;
    }
    const mapped = mapGatewayProductsToStorefront({
      rawProducts: entry.res.products,
      shopId: cleanShopId,
      gwCats,
      activeShopDiscounts,
    });
    bySlug[entry.slug] = withGiftLabels(mapped, giftPrograms);
  }
  return bySlug;
}

/** Loads collection metadata only (`include_products=false`) for SEO `generateMetadata`. */
export const loadPublicCollectionMeta = cache(
  async (shopId: string, rawSlug: string): Promise<GatewayCollection | null> => {
    const cleanShopId = shopId.trim();
    const cleanSlug = rawSlug.trim().toLowerCase();
    if (!cleanShopId || !isValidCollectionSlug(cleanSlug)) return null;
    try {
      const res = await gw<GatewayGetCollectionResponse>(
        `/api/v1/collections/slug/${encodeURIComponent(cleanSlug)}`,
        {
          auth: "none",
          query: { shop_id: cleanShopId, include_products: "false" },
        }
      );
      if (!res.collection || res.collection.shop_id !== cleanShopId || !res.collection.is_visible) {
        return null;
      }
      return res.collection;
    } catch (err) {
      if (err instanceof GatewayError && err.kind === "not_found") {
        return null;
      }
      return null;
    }
  }
);

export interface PublicCollectionPageData {
  collection: GatewayCollection;
  products: Product[];
  page: number;
  pageSize: number;
  total: number;
}

export type LoadPublicCollectionPageResult =
  | { status: "ok"; data: PublicCollectionPageData }
  | { status: "not_found" }
  | { status: "error"; message: string };

/** Loads a visible public collection and its paginated, sorted storefront products. */
export async function loadPublicCollectionPage(opts: {
  shopId: string;
  slug: string;
  sortBy?: string;
  page?: number;
  pageSize?: number;
  shopProfileId?: string;
  flashSlots?: SiteFlashSaleSlot[];
}): Promise<LoadPublicCollectionPageResult> {
  const cleanShopId = opts.shopId.trim();
  const cleanSlug = opts.slug.trim().toLowerCase();
  if (!cleanShopId || !isValidCollectionSlug(cleanSlug)) {
    return { status: "not_found" };
  }
  const page = Math.max(1, Math.trunc(opts.page ?? 1));
  const pageSize = Math.max(1, Math.min(100, Math.trunc(opts.pageSize ?? 20)));
  const sortBy = (opts.sortBy ?? "").trim().toLowerCase() || undefined;

  try {
    const [res, gwCats, activeShopDiscounts, giftPrograms] = await Promise.all([
      gw<GatewayGetCollectionResponse>(
        `/api/v1/collections/slug/${encodeURIComponent(cleanSlug)}`,
        {
          auth: "none",
          query: {
            shop_id: cleanShopId,
            include_products: "true",
            sort_by: sortBy,
            page,
            page_size: pageSize,
          },
        }
      ),
      fetchPublicCategoriesCached(),
      fetchPublicActiveShopDiscounts(cleanShopId),
      loadActiveGiftPrograms(cleanShopId),
    ]);

    if (!res.collection || res.collection.shop_id !== cleanShopId || !res.collection.is_visible) {
      return { status: "not_found" };
    }

    const products = mapGatewayProductsToStorefront({
      rawProducts: res.products,
      shopId: cleanShopId,
      gwCats,
      shopProfileId: opts.shopProfileId,
      flashSlots: opts.flashSlots,
      activeShopDiscounts,
    });

    return {
      status: "ok",
      data: {
        collection: res.collection,
        products: withGiftLabels(products, giftPrograms),
        page: res.page ?? page,
        pageSize: res.page_size ?? pageSize,
        total: Math.max(0, Math.trunc(res.total ?? products.length)),
      },
    };
  } catch (err) {
    if (err instanceof GatewayError && err.kind === "not_found") {
      return { status: "not_found" };
    }
    logServer("warn", "public_collection_page_load_failed", {
      shopId: cleanShopId,
      slug: cleanSlug,
      kind: err instanceof GatewayError ? err.kind : "unknown",
      trace_id: err instanceof GatewayError ? err.traceId : "",
    });
    return { status: "error", message: safeLoadError(err) };
  }
}
