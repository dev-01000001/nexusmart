// Pure helpers for site `/products` catalog: query parsing, shareable URLs,
// price/rating/sort filtering, load-more page merging, and empty-category suggestions.
// Zero React or Next.js imports so Node unit tests run directly.
import type { CategoryInfo, Product } from "../../../data/products";
import { collectCategoryBranchSlugs } from "../../../lib/catalog-map.ts";
import { formatVnd } from "../../../lib/format.ts";
import { STOREFRONT_PRICE_PRESETS } from "../../../lib/site/pricePresets.ts";

export const VALID_CATALOG_SORTS = ["newest", "price_asc", "price_desc", "rating_desc"] as const;
export type CatalogSortKey = (typeof VALID_CATALOG_SORTS)[number];

export const CATALOG_SORT_LABELS: Record<CatalogSortKey, string> = {
  newest: "Mới nhất",
  price_asc: "Giá tăng dần",
  price_desc: "Giá giảm dần",
  rating_desc: "Đánh giá cao",
};

export interface CatalogPricePreset {
  id: string;
  label: string;
  min?: number;
  max?: number;
}

export const CATALOG_PRICE_PRESETS: readonly CatalogPricePreset[] = STOREFRONT_PRICE_PRESETS.map(
  (preset) => ({
    id: preset.id,
    label: preset.label,
    ...(preset.minPrice !== undefined ? { min: preset.minPrice } : {}),
    ...(preset.maxPrice !== undefined ? { max: preset.maxPrice } : {}),
  })
);

export interface CatalogRatingOption {
  value: number;
  label: string;
}

export const CATALOG_RATING_OPTIONS: readonly CatalogRatingOption[] = [
  { value: 500, label: "5★" },
  { value: 400, label: "Từ 4★" },
  { value: 300, label: "Từ 3★" },
];

export const DEFAULT_CATALOG_PAGE_SIZE = 12;
export const MAX_CATALOG_PAGE_SIZE = 48;
const MAX_PRICE_VND = 1_000_000_000;
const MAX_QUERY_LEN = 200;

export interface GatewayCatalogProductsQuery {
  shop_id: string;
  category_slug?: string;
  keyword?: string;
  min_price_vnd?: number;
  max_price_vnd?: number;
  min_rating_x100?: number;
  sort_by?: CatalogSortKey;
}

/**
 * Maps storefront catalog filters to native `GET /api/v1/products` query parameters.
 * `min_rating_x100` (int 1..500; 0/unset omitted) and `sort_by=rating_desc` are handled
 * directly by `services/product` with server-side pagination (no BFF post-filtering).
 */
export function buildGatewayCatalogProductsQuery(
  shopId: string,
  params: {
    cat?: string;
    q?: string;
    minPrice?: number;
    maxPrice?: number;
    minRatingX100?: number;
    sort?: CatalogSortKey;
  }
): GatewayCatalogProductsQuery {
  const minRating =
    typeof params.minRatingX100 === "number" &&
    Number.isInteger(params.minRatingX100) &&
    params.minRatingX100 > 0 &&
    params.minRatingX100 <= 500
      ? params.minRatingX100
      : undefined;
  const sortBy =
    params.sort && (VALID_CATALOG_SORTS as readonly string[]).includes(params.sort)
      ? params.sort
      : undefined;

  return {
    shop_id: shopId,
    category_slug: params.cat?.trim() || undefined,
    keyword: params.q?.trim() || undefined,
    min_price_vnd: params.minPrice,
    max_price_vnd: params.maxPrice,
    min_rating_x100: minRating,
    sort_by: sortBy,
  };
}

export function foldVietnameseCatalog(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeCatalogSort(raw: string | null | undefined): CatalogSortKey {
  const clean = (raw ?? "").trim().toLowerCase().replace(/-/g, "_");
  if ((VALID_CATALOG_SORTS as readonly string[]).includes(clean)) {
    return clean as CatalogSortKey;
  }
  return "newest";
}

export function parseCatalogNonNegativeInt(raw: unknown): number | undefined {
  if (raw === null || raw === undefined || raw === "") return undefined;
  const n = typeof raw === "number" ? raw : Number.parseInt(String(raw).trim(), 10);
  if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) return undefined;
  return Math.min(MAX_PRICE_VND, n);
}

export function parseCatalogMinRatingX100(
  raw: unknown
): { ok: true; value: number | undefined } | { ok: false; message: string } {
  if (raw === null || raw === undefined || raw === "") {
    return { ok: true, value: undefined };
  }
  const str = String(raw).trim();
  if (!/^\d+$/.test(str)) {
    return {
      ok: false,
      message: "Bộ lọc đánh giá tối thiểu phải là số nguyên từ 0 đến 500.",
    };
  }
  const n = Number.parseInt(str, 10);
  if (!Number.isFinite(n) || n < 0 || n > 500) {
    return {
      ok: false,
      message: "Bộ lọc đánh giá tối thiểu phải là số nguyên từ 0 đến 500.",
    };
  }
  return { ok: true, value: n > 0 ? n : undefined };
}

export interface CatalogQueryParams {
  cat: string;
  q: string;
  minPrice?: number;
  maxPrice?: number;
  minRatingX100?: number;
  sort: CatalogSortKey;
  page: number;
  pageSize: number;
}

export type CatalogQueryParseResult =
  { ok: true; value: CatalogQueryParams } | { ok: false; code: string; message: string };

export function parseCatalogQueryParams(
  sp: URLSearchParams | Record<string, string | undefined>
): CatalogQueryParseResult {
  const get = (key: string): string | undefined =>
    sp instanceof URLSearchParams ? (sp.get(key) ?? undefined) : sp[key];

  const cat = (get("cat") ?? get("category") ?? get("category_slug") ?? "").trim().slice(0, 120);
  const q = (get("q") ?? get("keyword") ?? "")
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_QUERY_LEN);

  const rawMin = get("min_price") ?? get("min_price_vnd");
  const rawMax = get("max_price") ?? get("max_price_vnd");
  const minPrice = parseCatalogNonNegativeInt(rawMin);
  const maxPrice = parseCatalogNonNegativeInt(rawMax);
  if (rawMin && minPrice === undefined) {
    return {
      ok: false,
      code: "INVALID_ARGUMENT",
      message: "Giá tối thiểu không hợp lệ.",
    };
  }
  if (rawMax && maxPrice === undefined) {
    return {
      ok: false,
      code: "INVALID_ARGUMENT",
      message: "Giá tối đa không hợp lệ.",
    };
  }
  if (minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice) {
    return {
      ok: false,
      code: "INVALID_ARGUMENT",
      message: "Giá tối thiểu không được lớn hơn giá tối đa.",
    };
  }

  const ratingCheck = parseCatalogMinRatingX100(get("min_rating_x100"));
  if (!ratingCheck.ok) {
    return { ok: false, code: "INVALID_ARGUMENT", message: ratingCheck.message };
  }

  const sort = normalizeCatalogSort(get("sort") ?? get("sort_by"));
  const rawPage = Number.parseInt(get("page") ?? "1", 10);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.min(200, rawPage) : 1;
  const rawPageSize = Number.parseInt(get("page_size") ?? String(DEFAULT_CATALOG_PAGE_SIZE), 10);
  const pageSize =
    Number.isFinite(rawPageSize) && rawPageSize >= 1
      ? Math.min(MAX_CATALOG_PAGE_SIZE, rawPageSize)
      : DEFAULT_CATALOG_PAGE_SIZE;

  return {
    ok: true,
    value: {
      cat,
      q,
      ...(minPrice !== undefined ? { minPrice } : {}),
      ...(maxPrice !== undefined ? { maxPrice } : {}),
      ...(ratingCheck.value !== undefined ? { minRatingX100: ratingCheck.value } : {}),
      sort,
      page,
      pageSize,
    },
  };
}

export function buildCatalogUrl(params: {
  cat?: string;
  q?: string;
  minPrice?: number;
  maxPrice?: number;
  minRatingX100?: number;
  sort?: CatalogSortKey;
  page?: number;
}): string {
  const sp = new URLSearchParams();
  if (params.cat?.trim()) sp.set("cat", params.cat.trim());
  const cleanQ = params.q?.trim();
  if (cleanQ) sp.set("q", cleanQ);
  if (params.minPrice !== undefined && params.minPrice >= 0) {
    sp.set("min_price", String(Math.trunc(params.minPrice)));
  }
  if (params.maxPrice !== undefined && params.maxPrice >= 0) {
    sp.set("max_price", String(Math.trunc(params.maxPrice)));
  }
  if (params.minRatingX100 !== undefined && params.minRatingX100 > 0) {
    sp.set("min_rating_x100", String(Math.trunc(params.minRatingX100)));
  }
  if (params.sort && params.sort !== "newest") sp.set("sort", params.sort);
  if (params.page && params.page > 1) sp.set("page", String(Math.trunc(params.page)));
  const qs = sp.toString();
  return qs ? `/products?${qs}` : "/products";
}

export function buildCatalogApiQuery(params: {
  cat?: string;
  q?: string;
  minPrice?: number;
  maxPrice?: number;
  minRatingX100?: number;
  sort?: CatalogSortKey;
  page: number;
  pageSize: number;
}): string {
  const sp = new URLSearchParams();
  if (params.cat?.trim()) sp.set("cat", params.cat.trim());
  const cleanQ = params.q?.trim();
  if (cleanQ) sp.set("q", cleanQ);
  if (params.minPrice !== undefined && params.minPrice >= 0) {
    sp.set("min_price", String(Math.trunc(params.minPrice)));
  }
  if (params.maxPrice !== undefined && params.maxPrice >= 0) {
    sp.set("max_price", String(Math.trunc(params.maxPrice)));
  }
  if (params.minRatingX100 !== undefined && params.minRatingX100 > 0) {
    sp.set("min_rating_x100", String(Math.trunc(params.minRatingX100)));
  }
  if (params.sort && params.sort !== "newest") sp.set("sort", params.sort);
  sp.set("page", String(Math.max(1, Math.trunc(params.page || 1))));
  sp.set(
    "page_size",
    String(Math.max(1, Math.min(MAX_CATALOG_PAGE_SIZE, Math.trunc(params.pageSize || 12))))
  );
  return sp.toString();
}

export function resolveCatalogPageSize(
  layout: string | undefined,
  columns: number | undefined
): number {
  if (columns === 5) return 10;
  if (layout === "editorial-magazine" || layout === "luxury-curated") return 6;
  return 8;
}

export function formatCatalogPriceRangeLabel(minPrice?: number, maxPrice?: number): string {
  if (minPrice !== undefined && maxPrice !== undefined) {
    return `${formatVnd(minPrice)} – ${formatVnd(maxPrice)}`;
  }
  if (minPrice !== undefined) return `Từ ${formatVnd(minPrice)}`;
  if (maxPrice !== undefined) return `Đến ${formatVnd(maxPrice)}`;
  return "";
}

export function formatCatalogRatingLabel(minRatingX100: number): string {
  const preset = CATALOG_RATING_OPTIONS.find((o) => o.value === minRatingX100);
  if (preset) return preset.label;
  return `Từ ${(minRatingX100 / 100).toFixed(1).replace(/\.0$/, "")}★`;
}

export function filterAndSortCatalogProducts(
  products: readonly Product[],
  params: {
    cat?: string;
    q?: string;
    minPrice?: number;
    maxPrice?: number;
    minRatingX100?: number;
    sort?: CatalogSortKey;
  },
  categories: readonly CategoryInfo[] = []
): { items: Product[]; ratingFilterUnavailable: boolean } {
  const branchSlugs = params.cat?.trim()
    ? collectCategoryBranchSlugs(categories, params.cat.trim())
    : null;
  const foldedQuery = foldVietnameseCatalog(params.q ?? "");

  const hasRatingData = products.some(
    (p) => typeof p.ratingAvgX100 === "number" && Number.isFinite(p.ratingAvgX100)
  );
  const wantRating = (params.minRatingX100 ?? 0) > 0;
  const ratingFilterUnavailable = wantRating && products.length > 0 && !hasRatingData;

  const filtered = products.filter((product) => {
    if (branchSlugs && !branchSlugs.has(product.categorySlug)) {
      return false;
    }
    if (foldedQuery) {
      const haystack = foldVietnameseCatalog(
        `${product.name} ${product.shortName} ${product.fabric} ${product.categoryName}`
      );
      if (!haystack.includes(foldedQuery)) return false;
    }
    if (params.minPrice !== undefined && product.price < params.minPrice) {
      return false;
    }
    if (params.maxPrice !== undefined && product.price > params.maxPrice) {
      return false;
    }
    if (wantRating && hasRatingData) {
      const score =
        typeof product.ratingAvgX100 === "number" && Number.isFinite(product.ratingAvgX100)
          ? Math.trunc(product.ratingAvgX100)
          : 0;
      if (score < params.minRatingX100!) return false;
    }
    return true;
  });

  const sorted = [...filtered];
  const sort = params.sort ?? "newest";
  if (sort === "price_asc") {
    sorted.sort((a, b) => a.price - b.price);
  } else if (sort === "price_desc") {
    sorted.sort((a, b) => b.price - a.price);
  } else if (sort === "rating_desc") {
    sorted.sort((a, b) => {
      const diff = (b.ratingAvgX100 ?? 0) - (a.ratingAvgX100 ?? 0);
      if (diff !== 0) return diff;
      const tb = b.createdAt ? Date.parse(b.createdAt) || 0 : 0;
      const ta = a.createdAt ? Date.parse(a.createdAt) || 0 : 0;
      return tb - ta;
    });
  } else {
    sorted.sort((a, b) => {
      const tb = b.createdAt ? Date.parse(b.createdAt) || 0 : 0;
      const ta = a.createdAt ? Date.parse(a.createdAt) || 0 : 0;
      if (tb !== ta) return tb - ta;
      return 0;
    });
  }

  return { items: sorted, ratingFilterUnavailable };
}

/** Appends newly loaded catalog page items without duplicating `id`. */
export function mergeCatalogPages<T extends { id: string }>(
  existing: readonly T[],
  incoming: readonly T[]
): T[] {
  if (incoming.length === 0) return [...existing];
  const seen = new Set<string>(existing.map((it) => it.id));
  const out = [...existing];
  for (const item of incoming) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      out.push(item);
    }
  }
  return out;
}

export interface SuggestedCatalogCategory {
  slug: string;
  name: string;
  count: number;
  relation: "sibling" | "other";
}

function readCategoryCount(
  counts: ReadonlyMap<string, number> | Readonly<Record<string, number>> | undefined,
  slug: string
): number {
  if (!counts) return 0;
  if (counts instanceof Map) {
    return Math.max(0, Math.trunc(counts.get(slug) ?? 0));
  }
  const raw = (counts as Readonly<Record<string, number>>)[slug];
  return typeof raw === "number" && Number.isFinite(raw) ? Math.max(0, Math.trunc(raw)) : 0;
}

/**
 * Selects related non-empty categories to suggest when a category (or filtered view) has 0 products:
 * 1) Non-empty sibling categories sharing the same `parentSlug` as `selectedCategorySlug`.
 * 2) Other non-empty categories in the shop (excluding `selectedCategorySlug` and empty ones).
 */
export function selectRelatedNonEmptyCategories(input: {
  selectedCategorySlug?: string | null;
  categories: readonly CategoryInfo[];
  categoryCounts?: ReadonlyMap<string, number> | Readonly<Record<string, number>>;
  limit?: number;
}): SuggestedCatalogCategory[] {
  const cap = Math.max(1, Math.min(12, input.limit ?? 6));
  const selected = (input.selectedCategorySlug ?? "").trim();
  const bySlug = new Map<string, CategoryInfo>(input.categories.map((c) => [c.slug, c]));
  const selectedNode = selected ? bySlug.get(selected) : undefined;
  const selectedParent = selectedNode?.parentSlug?.trim() || "";

  const siblings: SuggestedCatalogCategory[] = [];
  const others: SuggestedCatalogCategory[] = [];
  const seen = new Set<string>(selected ? [selected] : []);

  for (const cat of input.categories) {
    if (!cat.slug || seen.has(cat.slug)) continue;
    const count = readCategoryCount(input.categoryCounts, cat.slug);
    if (count <= 0) continue;
    const catParent = cat.parentSlug?.trim() || "";
    if (selectedParent && catParent === selectedParent) {
      seen.add(cat.slug);
      siblings.push({ slug: cat.slug, name: cat.name, count, relation: "sibling" });
    }
  }

  for (const cat of input.categories) {
    if (!cat.slug || seen.has(cat.slug)) continue;
    const count = readCategoryCount(input.categoryCounts, cat.slug);
    if (count <= 0) continue;
    // Skip direct parent if we already have non-empty siblings under it so suggestions stay specific.
    if (selectedParent && cat.slug === selectedParent && siblings.length > 0) continue;
    seen.add(cat.slug);
    others.push({ slug: cat.slug, name: cat.name, count, relation: "other" });
  }

  const byPopularity = (a: SuggestedCatalogCategory, b: SuggestedCatalogCategory) => {
    if (b.count !== a.count) return b.count - a.count;
    return a.name.localeCompare(b.name, "vi");
  };
  siblings.sort(byPopularity);
  others.sort(byPopularity);

  return [...siblings, ...others].slice(0, cap);
}
