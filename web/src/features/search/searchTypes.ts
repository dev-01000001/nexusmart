// Pure search types, query sanitization, response normalization, and fallback helpers.
// Zero Next.js or DOM imports so Node 22 runs unit tests directly.
import type { CategoryInfo, Product } from "../../data/products";
import {
  collectCategoryBranchSlugs,
  flattenCategoryTree,
  getCategoryAncestors,
} from "../../lib/catalog-map.ts";
import { hasValidCompareAtPrice, resolveProductMaxPrice } from "../../lib/format.ts";
import {
  STOREFRONT_PRICE_PRESETS,
  type StorefrontPricePreset,
} from "../../lib/site/pricePresets.ts";
import { selectHomeTodayRecommendations } from "../site/homeDiscovery.ts";

export const VALID_SEARCH_SORTS = [
  "relevance",
  "price_asc",
  "price_desc",
  "newest",
  "rating_desc",
] as const;
export type SearchSort = (typeof VALID_SEARCH_SORTS)[number];

export const SEARCH_SORT_LABELS: Record<SearchSort, string> = {
  relevance: "Phù hợp nhất",
  price_asc: "Giá tăng dần",
  price_desc: "Giá giảm dần",
  newest: "Mới nhất",
  rating_desc: "Đánh giá cao",
};

export const DEFAULT_SEARCH_PAGE_SIZE = 12;
export const MAX_SEARCH_PAGE_SIZE = 48;
export const MAX_SEARCH_QUERY_LEN = 200;
export const MAX_SUGGEST_QUERY_LEN = 120;
export const MAX_RECENT_SEARCHES = 6;
export const MAX_MIN_RATING_X100 = 500;
const MAX_PRICE_VND = 1_000_000_000;
const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;
const CONTROL_CHAR_GLOBAL_RE = /[\u0000-\u001F\u007F]/g;

export interface SearchQueryParams {
  q: string;
  category: string;
  min_price?: number;
  max_price?: number;
  min_rating_x100?: number;
  sort: SearchSort;
  page: number;
  page_size: number;
}

export interface SearchResultItem {
  id: string;
  slug: string;
  shopId: string;
  shopName?: string;
  shopSlug?: string;
  name: string;
  description: string;
  categoryId?: string;
  categorySlug: string;
  categoryName: string;
  priceVnd: number;
  maxPriceVnd?: number;
  originalPriceVnd?: number;
  /** True when `priceVnd` represents the starting ("từ") price of a multi-variant discounted product. */
  priceFrom?: boolean;
  status?: string;
  ratingAvgX100?: number;
  reviewCount?: number;
  image: string;
  images: string[];
  totalStock: number;
  inStock: boolean;
  skuCount?: number;
  skuIds?: string[];
  defaultSkuId?: string;
  colors?: string[];
  sizes?: string[];
  isFlashSale?: boolean;
  /** "Mua 2 tặng 1" when the product is in a running gift program. */
  giftLabel?: string;
  fabric?: string;
  gsm?: number;
  score?: number;
  createdAt?: string;
}

export interface SearchFacetBucket {
  value: string;
  label: string;
  count: number;
  depth?: number;
}

export interface SearchFacets {
  categories: SearchFacetBucket[];
  priceRanges: SearchFacetBucket[];
}

export interface NormalizedSearchResponse {
  items: SearchResultItem[];
  total: number;
  facets: SearchFacets;
  page: number;
  page_size: number;
  didYouMean?: string;
  degradedMode?: string;
  usedVector?: boolean;
  ratingFilterUnavailable?: boolean;
}

export interface SearchSuggestion {
  text: string;
  kind: "query" | "product" | "category";
  productId?: string;
  slug?: string;
  categorySlug?: string;
  minPriceVnd?: number;
  maxPriceVnd?: number;
}

export interface NormalizedSuggestResponse {
  suggestions: SearchSuggestion[];
  trending: string[];
}

export interface SiteSearchBarProps {
  brandName: string;
  shopId?: string;
  initialQuery?: string;
  placeholder?: string;
  /** Gọn hơn cho header desktop hoặc mobile drawer. */
  compact?: boolean;
  /** "overlay" nổi phía dưới ô nhập (mặc định trên trang); "inline" nằm trong luồng (dùng trong modal). */
  dropdownMode?: "overlay" | "inline";
  /** Tự đặt con trỏ vào ô nhập khi gắn component (dùng trong modal tìm kiếm). */
  autoFocus?: boolean;
  /** Gọi sau khi người mua chọn gợi ý hoặc gửi tìm kiếm (vd: đóng mobile drawer). */
  onNavigate?: (query: string, meta?: { categorySlug?: string }) => void;
  className?: string;
}

export interface SiteSearchResultsProps {
  brandName: string;
  shopId: string;
  initialQuery?: string;
  initialCategory?: string;
  initialSort?: SearchSort | string;
  initialMinPrice?: number;
  initialMaxPrice?: number;
  initialMinRatingX100?: number;
  initialPage?: number;
  /** Dữ liệu dự phòng từ bundle của site khi Search service tạm gián đoạn. */
  fallbackProducts?: Product[];
  categories?: CategoryInfo[];
}

export interface RatingFilterOption {
  value: number;
  label: string;
}

export const SEARCH_RATING_OPTIONS: readonly RatingFilterOption[] = [
  { value: 400, label: "Từ 4★" },
  { value: 300, label: "Từ 3★" },
];

export type PricePreset = StorefrontPricePreset;

export const SEARCH_PRICE_PRESETS: readonly PricePreset[] = [
  { id: "all", label: "Tất cả mức giá" },
  ...STOREFRONT_PRICE_PRESETS,
];

function cleanText(raw: unknown, maxLen: number): string {
  if (typeof raw !== "string") return "";
  return raw.replace(CONTROL_CHAR_GLOBAL_RE, " ").replace(/\s+/g, " ").trim().slice(0, maxLen);
}

export function normalizeSearchSort(raw: unknown): SearchSort {
  if (typeof raw === "string") {
    const clean = raw.trim().toLowerCase();
    if ((VALID_SEARCH_SORTS as readonly string[]).includes(clean)) {
      return clean as SearchSort;
    }
  }
  return "relevance";
}

export function parseNonNegativeInt(raw: unknown, max = MAX_PRICE_VND): number | undefined {
  if (raw === null || raw === undefined || raw === "") return undefined;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw < 0) return undefined;
    return Math.min(max, Math.trunc(raw));
  }
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || !/^\d+$/.test(trimmed)) return undefined;
  const n = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(n) || n < 0) return undefined;
  return Math.min(max, n);
}

/**
 * Returns the first candidate that parses as a strictly positive integer VND (`> 0`), else `0`.
 * Prevents `0 ?? fallback` from masking valid fallback prices when a gateway/DTO sends `0`.
 */
function firstPositivePriceVnd(...candidates: unknown[]): number {
  for (const raw of candidates) {
    const parsed = parseNonNegativeInt(raw);
    if (parsed !== undefined && parsed > 0) return parsed;
  }
  return 0;
}

export function parseMinRatingX100(raw: unknown): { ok: true; value?: number } | { ok: false } {
  if (raw === null || raw === undefined) return { ok: true, value: undefined };
  if (typeof raw === "number") {
    if (!Number.isInteger(raw) || raw < 0 || raw > MAX_MIN_RATING_X100) return { ok: false };
    return { ok: true, value: raw };
  }
  if (typeof raw !== "string") return { ok: false };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: undefined };
  if (!/^\d+$/.test(trimmed)) return { ok: false };
  const n = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(n) || n < 0 || n > MAX_MIN_RATING_X100) return { ok: false };
  return { ok: true, value: n };
}

function readParam(
  source: URLSearchParams | Record<string, string | null | undefined>,
  key: string
): string | null {
  if (source instanceof URLSearchParams) {
    return source.get(key);
  }
  const val = source[key];
  return typeof val === "string" ? val : null;
}

/**
 * Parse and sanitize search query parameters. Deliberately ignores any client-supplied `shop_id`
 * because site host isolation always binds `shop_id` from the request Host.
 */
export function parseSearchQueryParams(
  source: URLSearchParams | Record<string, string | null | undefined>
): SearchQueryParams {
  const q = cleanText(readParam(source, "q"), MAX_SEARCH_QUERY_LEN);
  const category = cleanText(readParam(source, "category") ?? readParam(source, "cat"), 100);
  const min_price = parseNonNegativeInt(readParam(source, "min_price"));
  const max_price = parseNonNegativeInt(readParam(source, "max_price"));
  const parsedRating = parseMinRatingX100(readParam(source, "min_rating_x100"));
  const min_rating_x100 =
    parsedRating.ok && parsedRating.value !== undefined && parsedRating.value > 0
      ? parsedRating.value
      : undefined;
  const sort = normalizeSearchSort(readParam(source, "sort"));

  const rawPage = parseNonNegativeInt(readParam(source, "page"), 10_000);
  const page = rawPage && rawPage >= 1 ? rawPage : 1;

  const rawPageSize = parseNonNegativeInt(readParam(source, "page_size"), MAX_SEARCH_PAGE_SIZE);
  const page_size =
    rawPageSize && rawPageSize >= 1
      ? Math.min(MAX_SEARCH_PAGE_SIZE, rawPageSize)
      : DEFAULT_SEARCH_PAGE_SIZE;

  return {
    q,
    category,
    ...(min_price !== undefined ? { min_price } : {}),
    ...(max_price !== undefined ? { max_price } : {}),
    ...(min_rating_x100 !== undefined ? { min_rating_x100 } : {}),
    sort,
    page,
    page_size,
  };
}

export function parseSuggestQuery(raw: unknown): string {
  return cleanText(raw, MAX_SUGGEST_QUERY_LEN);
}

export function sanitizeSearchImageUrl(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500) return "";
  if (CONTROL_CHAR_RE.test(trimmed) || trimmed.includes("\\")) return "";
  if (trimmed.startsWith("/")) {
    if (trimmed.startsWith("//") || /\s/.test(trimmed)) return "";
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" || !parsed.hostname) return "";
    return parsed.toString();
  } catch {
    return "";
  }
}

function asRecord(val: unknown): Record<string, unknown> | null {
  return val && typeof val === "object" && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : null;
}

function cleanStringList(raw: unknown, maxLen: number): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out = raw.map((entry) => cleanText(entry, maxLen)).filter(Boolean);
  return out.length > 0 ? out : undefined;
}

function parseFacetBuckets(raw: unknown): SearchFacetBucket[] {
  if (!Array.isArray(raw)) return [];
  const out: SearchFacetBucket[] = [];
  for (const entry of raw) {
    const obj = asRecord(entry);
    if (!obj) continue;
    const value = cleanText(obj.slug ?? obj.value, 100);
    if (!value) continue;
    const label = cleanText(obj.name ?? obj.label ?? value, 120) || value;
    const count = Math.max(0, Math.trunc(Number(obj.count ?? 0) || 0));
    out.push({ value, label, count });
  }
  return out;
}

function normalizeSearchItem(raw: unknown): SearchResultItem | null {
  const obj = asRecord(raw);
  if (!obj) return null;
  const id = cleanText(obj.id, 128);
  const name = cleanText(obj.name, 240);
  if (!id || !name) return null;

  const slug = cleanText(obj.slug, 200) || id;
  const shopId = cleanText(obj.shop_id ?? obj.shopId, 128);
  const shopName = cleanText(obj.shop_name ?? obj.shopName, 160) || undefined;
  const shopSlug = cleanText(obj.shop_slug ?? obj.shopSlug, 120) || undefined;
  const description = cleanText(obj.description_snippet ?? obj.description, 500);
  const categoryId = cleanText(obj.category_id ?? obj.categoryId, 128) || undefined;
  const categorySlug = cleanText(obj.category_slug ?? obj.categorySlug, 100);
  const categoryName = cleanText(obj.category_name ?? obj.categoryName, 120);

  const rawSkuCount = Number(obj.sku_count ?? obj.skuCount ?? NaN);
  const skuCount =
    Number.isFinite(rawSkuCount) && rawSkuCount >= 0 ? Math.trunc(rawSkuCount) : undefined;

  const rawEffective = firstPositivePriceVnd(obj.effective_price_vnd, obj.effectivePriceVnd);
  const rawMinPrice = firstPositivePriceVnd(obj.min_price_vnd, obj.priceVnd);
  const rawMaxPrice = firstPositivePriceVnd(obj.max_price_vnd, obj.maxPriceVnd);
  const rawOriginal = firstPositivePriceVnd(obj.original_price_vnd, obj.originalPriceVnd);

  const hasActiveShopDiscount =
    rawEffective > 0 &&
    (rawMinPrice === 0 || rawEffective < rawMinPrice) &&
    (rawOriginal > rawEffective || (rawMinPrice > 0 && rawEffective < rawMinPrice));

  let priceVnd: number;
  let maxPriceVnd: number | undefined;
  let originalPriceVnd: number | undefined;
  let priceFrom: boolean | undefined;

  if (hasActiveShopDiscount) {
    priceVnd = rawEffective;
    const isMultiVariant =
      (rawMinPrice > 0 && rawMaxPrice > rawMinPrice) || (skuCount !== undefined && skuCount > 1);
    if (isMultiVariant) {
      priceFrom = true;
    }
    const candidateOriginal =
      rawOriginal > priceVnd ? rawOriginal : rawMinPrice > priceVnd ? rawMinPrice : 0;
    originalPriceVnd = candidateOriginal > priceVnd ? candidateOriginal : undefined;
  } else {
    priceVnd = rawMinPrice > 0 ? rawMinPrice : rawEffective;
    maxPriceVnd = rawMaxPrice > priceVnd ? rawMaxPrice : undefined;
    const compareFloor = maxPriceVnd ?? priceVnd;
    originalPriceVnd = rawOriginal > compareFloor ? rawOriginal : undefined;
    if (obj.priceFrom === true && maxPriceVnd === undefined) {
      priceFrom = true;
    }
  }

  const imageCandidates: string[] = [];
  if (typeof obj.thumbnail_url === "string") imageCandidates.push(obj.thumbnail_url);
  if (typeof obj.image === "string") imageCandidates.push(obj.image);
  if (Array.isArray(obj.images)) {
    for (const img of obj.images) {
      if (typeof img === "string") imageCandidates.push(img);
    }
  }
  const images = Array.from(new Set(imageCandidates.map(sanitizeSearchImageUrl).filter(Boolean)));
  const image = images[0] ?? "";

  const status = cleanText(obj.status, 32) || undefined;
  const rawRating = Number(obj.rating_avg_x100 ?? obj.ratingAvgX100 ?? NaN);
  const ratingAvgX100 =
    Number.isFinite(rawRating) && rawRating >= 0 ? Math.trunc(rawRating) : undefined;
  const rawReviewCount = Number(obj.review_count ?? obj.reviewCount ?? NaN);
  const reviewCount =
    Number.isFinite(rawReviewCount) && rawReviewCount >= 0 ? Math.trunc(rawReviewCount) : undefined;

  const rawStock = typeof obj.totalStock === "number" ? obj.totalStock : NaN;
  const inStock =
    typeof obj.in_stock === "boolean"
      ? obj.in_stock
      : typeof obj.inStock === "boolean"
        ? obj.inStock
        : Number.isFinite(rawStock)
          ? rawStock > 0
          : true;
  const totalStock = Number.isFinite(rawStock) && rawStock >= 0 ? Math.trunc(rawStock) : 0;

  const skuIds = cleanStringList(obj.sku_ids ?? obj.skuIds, 128);
  const defaultSkuId = cleanText(obj.default_sku_id ?? obj.defaultSkuId, 128) || undefined;
  const colors = cleanStringList(obj.colors, 64);
  const sizes = cleanStringList(obj.sizes, 32);

  const rawGsm = Number(obj.gsm ?? 0);
  const gsm = Number.isFinite(rawGsm) && rawGsm > 0 ? Math.trunc(rawGsm) : undefined;
  const fabric = cleanText(obj.fabric, 140) || undefined;
  const rawScore = Number(obj.score ?? NaN);
  const score = Number.isFinite(rawScore) ? rawScore : undefined;
  const createdAt = cleanText(obj.createdAt, 64) || undefined;
  const isFlashSale = Boolean(obj.isFlashSale);
  const giftLabel = cleanText(obj.giftLabel, 60);

  return {
    id,
    slug,
    shopId,
    ...(shopName ? { shopName } : {}),
    ...(shopSlug ? { shopSlug } : {}),
    name,
    description,
    ...(categoryId ? { categoryId } : {}),
    categorySlug,
    categoryName,
    priceVnd,
    ...(maxPriceVnd !== undefined ? { maxPriceVnd } : {}),
    ...(originalPriceVnd !== undefined ? { originalPriceVnd } : {}),
    ...(priceFrom ? { priceFrom } : {}),
    ...(status ? { status } : {}),
    ...(ratingAvgX100 !== undefined ? { ratingAvgX100 } : {}),
    ...(reviewCount !== undefined ? { reviewCount } : {}),
    image,
    images,
    totalStock,
    inStock,
    ...(skuCount !== undefined ? { skuCount } : {}),
    ...(skuIds ? { skuIds } : {}),
    ...(defaultSkuId ? { defaultSkuId } : {}),
    ...(colors ? { colors } : {}),
    ...(sizes ? { sizes } : {}),
    ...(isFlashSale ? { isFlashSale } : {}),
    ...(giftLabel ? { giftLabel } : {}),
    ...(fabric ? { fabric } : {}),
    ...(gsm ? { gsm } : {}),
    ...(score !== undefined ? { score } : {}),
    ...(createdAt ? { createdAt } : {}),
  };
}

export function normalizeSearchResponse(
  raw: unknown,
  defaults: { page?: number; page_size?: number; shopId?: string } = {}
): NormalizedSearchResponse {
  const fallbackPage = Math.max(1, Math.trunc(defaults.page ?? 1));
  const fallbackPageSize = Math.max(
    1,
    Math.min(MAX_SEARCH_PAGE_SIZE, Math.trunc(defaults.page_size ?? DEFAULT_SEARCH_PAGE_SIZE))
  );
  const obj = asRecord(raw);
  if (!obj) {
    return {
      items: [],
      total: 0,
      facets: { categories: [], priceRanges: [] },
      page: fallbackPage,
      page_size: fallbackPageSize,
    };
  }

  const rawItems = Array.isArray(obj.items) ? obj.items : [];
  let items = rawItems.map(normalizeSearchItem).filter((it): it is SearchResultItem => it !== null);

  if (defaults.shopId) {
    const requiredShop = defaults.shopId;
    items = items.filter((it) => !it.shopId || it.shopId === requiredShop);
  }

  // Strictly ignore gateway `shop_facets` on single-shop storefront sites.
  const rawFacets = asRecord(obj.facets);
  const facets: SearchFacets = {
    categories: parseFacetBuckets(obj.category_facets ?? rawFacets?.categories),
    priceRanges: parseFacetBuckets(rawFacets?.priceRanges),
  };

  const rawTotal = Number(obj.total ?? NaN);
  const total =
    Number.isFinite(rawTotal) && rawTotal >= 0
      ? Math.max(items.length, Math.trunc(rawTotal))
      : items.length;

  const rawPage = Number(obj.page ?? NaN);
  const page = Number.isFinite(rawPage) && rawPage >= 1 ? Math.trunc(rawPage) : fallbackPage;

  const rawPageSize = Number(obj.page_size ?? NaN);
  const page_size =
    Number.isFinite(rawPageSize) && rawPageSize >= 1
      ? Math.min(MAX_SEARCH_PAGE_SIZE, Math.trunc(rawPageSize))
      : fallbackPageSize;

  const didYouMean =
    cleanText(obj.did_you_mean ?? obj.didYouMean, MAX_SEARCH_QUERY_LEN) || undefined;
  const degradedMode = cleanText(obj.degraded_mode ?? obj.degradedMode, 64) || undefined;
  const usedVector =
    typeof obj.used_vector === "boolean"
      ? obj.used_vector
      : typeof obj.usedVector === "boolean"
        ? obj.usedVector
        : undefined;

  return {
    items,
    total,
    facets,
    page,
    page_size,
    ...(didYouMean ? { didYouMean } : {}),
    ...(degradedMode ? { degradedMode } : {}),
    ...(usedVector !== undefined ? { usedVector } : {}),
  };
}

const VIETNAMESE_DIACRITIC_RE = /[\u0300-\u036f]/;
const VIETNAMESE_D_RE = /[đĐ]/;
const TOKEN_EDGE_PUNCT_RE = /^[.,;:!?()[\]{}"'«»“”‘’/\\]+|[.,;:!?()[\]{}"'«»“”‘’/\\]+$/g;

/**
 * Normalizes Vietnamese text for accent- and case-insensitive comparison:
 * strips combining diacritics, maps `đ/Đ -> d`, lowercases, and collapses whitespace.
 */
export function foldSearchTerm(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function hasVietnameseDiacritics(input: string): boolean {
  return VIETNAMESE_D_RE.test(input) || VIETNAMESE_DIACRITIC_RE.test(input.normalize("NFD"));
}

interface TokenizedAccentedSource {
  rawTokens: string[];
  foldedTokens: string[];
}

function tokenizeAccentedSource(text: string): TokenizedAccentedSource | null {
  const rawTokens: string[] = [];
  const foldedTokens: string[] = [];
  for (const part of text.split(/\s+/)) {
    const cleaned = part.replace(TOKEN_EDGE_PUNCT_RE, "");
    if (!cleaned) continue;
    const folded = foldSearchTerm(cleaned);
    if (!folded) continue;
    rawTokens.push(cleaned);
    foldedTokens.push(folded);
  }
  return rawTokens.length > 0 ? { rawTokens, foldedTokens } : null;
}

/**
 * Resolves an unaccented query/trending string to an accented Vietnamese display label when the
 * suggest payload's own categories/products/snippets provide an exact or contiguous word-sequence
 * match; leaves unmatched terms verbatim without relying on a hardcoded client dictionary.
 */
function buildAccentedLabelResolver(
  exactSources: readonly string[],
  phraseSources: readonly string[]
): (rawText: string) => string {
  const exactMap = new Map<string, string>();
  for (const src of exactSources) {
    const text = cleanText(src, MAX_SUGGEST_QUERY_LEN);
    if (!text || !hasVietnameseDiacritics(text)) continue;
    const key = foldSearchTerm(text);
    if (key && !exactMap.has(key)) {
      exactMap.set(key, text);
    }
  }

  const tokenizedSources: TokenizedAccentedSource[] = [];
  for (const src of phraseSources) {
    const text = cleanText(src, 400);
    if (!text || !hasVietnameseDiacritics(text)) continue;
    const tokenized = tokenizeAccentedSource(text);
    if (tokenized) tokenizedSources.push(tokenized);
  }

  return (rawText: string): string => {
    const text = cleanText(rawText, MAX_SUGGEST_QUERY_LEN);
    if (!text || hasVietnameseDiacritics(text)) return text;

    const folded = foldSearchTerm(text);
    if (!folded) return text;

    const exact = exactMap.get(folded);
    if (exact) return exact;

    const queryTokens = folded.split(" ").filter(Boolean);
    if (queryTokens.length > 0) {
      for (const source of tokenizedSources) {
        const maxStart = source.foldedTokens.length - queryTokens.length;
        if (maxStart < 0) continue;
        for (let start = 0; start <= maxStart; start += 1) {
          let matched = true;
          for (let offset = 0; offset < queryTokens.length; offset += 1) {
            if (source.foldedTokens[start + offset] !== queryTokens[offset]) {
              matched = false;
              break;
            }
          }
          if (matched) {
            const candidate = source.rawTokens.slice(start, start + queryTokens.length).join(" ");
            if (hasVietnameseDiacritics(candidate)) {
              return candidate;
            }
          }
        }
      }
    }

    return text;
  };
}

function dedupeSearchTerms(
  entries: Iterable<unknown>,
  maxItems: number,
  excludeKeys?: ReadonlySet<string>,
  keyFn: (text: string) => string = (text) => text.toLowerCase()
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of entries) {
    const text = cleanText(entry, MAX_SUGGEST_QUERY_LEN);
    if (!text) continue;
    const key = keyFn(text);
    if (!key || seen.has(key) || excludeKeys?.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= maxItems) break;
  }
  return out;
}

function normalizeTrendingTerms(
  raw: unknown,
  resolveLabel: (text: string) => string,
  maxItems = 8
): string[] {
  if (!Array.isArray(raw)) return [];
  const mapped = raw.map((entry) => {
    const text = cleanText(entry, MAX_SUGGEST_QUERY_LEN);
    return text ? resolveLabel(text) : "";
  });
  return dedupeSearchTerms(mapped, maxItems, undefined, foldSearchTerm);
}

export function normalizeSuggestResponse(
  raw: unknown,
  opts: { shopId?: string } = {}
): NormalizedSuggestResponse {
  const obj = asRecord(raw);
  if (!obj) return { suggestions: [], trending: [] };

  const requiredShop = cleanText(opts.shopId, 128);
  const seen = new Set<string>();
  const suggestions: SearchSuggestion[] = [];

  const push = (item: SearchSuggestion) => {
    if (suggestions.length >= 8 || !item.text) return;
    const dedupeKey = foldSearchTerm(item.text);
    if (!dedupeKey || seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    suggestions.push(item);
  };

  // Idempotent pass-through for already-normalized BFF `{ suggestions, trending }` responses.
  if (Array.isArray(obj.suggestions)) {
    const exactSources: string[] = [];
    for (const entry of obj.suggestions) {
      const rec = asRecord(entry);
      const text = cleanText(rec?.text, MAX_SUGGEST_QUERY_LEN);
      if (text) exactSources.push(text);
    }
    const resolveLabel = buildAccentedLabelResolver(exactSources, exactSources);
    const trending = normalizeTrendingTerms(obj.trending, resolveLabel);

    for (const entry of obj.suggestions) {
      if (suggestions.length >= 8) break;
      const rec = asRecord(entry);
      if (!rec) continue;
      const rawText = cleanText(rec.text, MAX_SUGGEST_QUERY_LEN);
      if (!rawText) continue;
      const rawKind = cleanText(rec.kind, 32).toLowerCase();
      const kind: SearchSuggestion["kind"] =
        rawKind === "product" || rawKind === "category" || rawKind === "query" ? rawKind : "query";
      const text = kind === "query" ? resolveLabel(rawText) : rawText;
      const productId = cleanText(rec.productId, 128) || undefined;
      const slug = cleanText(rec.slug, 200) || undefined;
      const categorySlug = cleanText(rec.categorySlug, 100) || undefined;
      const price = firstPositivePriceVnd(
        rec.minPriceVnd,
        rec.effective_price_vnd,
        rec.min_price_vnd
      );
      const maxPrice = firstPositivePriceVnd(rec.maxPriceVnd, rec.max_price_vnd);
      push({
        text,
        kind,
        ...(productId ? { productId } : {}),
        ...(slug ? { slug } : {}),
        ...(categorySlug ? { categorySlug } : {}),
        ...(price > 0 ? { minPriceVnd: price } : {}),
        ...(price > 0 && maxPrice > price ? { maxPriceVnd: maxPrice } : {}),
      });
    }
    return { suggestions, trending };
  }

  const hasGatewayShape =
    Array.isArray(obj.products) ||
    Array.isArray(obj.categories) ||
    Array.isArray(obj.keywords) ||
    Array.isArray(obj.trending);

  if (hasGatewayShape) {
    // Collect accented display labels from the payload itself (categories -> products -> keywords/trending
    // -> product descriptions) before normalizing unaccented keywords and trending queries.
    const categoryNames: string[] = [];
    if (Array.isArray(obj.categories)) {
      for (const entry of obj.categories) {
        const name = cleanText(asRecord(entry)?.name, MAX_SUGGEST_QUERY_LEN);
        if (name) categoryNames.push(name);
      }
    }

    const productNames: string[] = [];
    const productCategoryNames: string[] = [];
    const productDescriptions: string[] = [];
    if (Array.isArray(obj.products)) {
      for (const entry of obj.products) {
        const rec = asRecord(entry);
        if (!rec) continue;
        const prodShopId = cleanText(rec.shop_id, 128);
        if (requiredShop && prodShopId !== requiredShop) continue;
        const name = cleanText(rec.name, MAX_SUGGEST_QUERY_LEN);
        if (name) productNames.push(name);
        const catName = cleanText(rec.category_name, MAX_SUGGEST_QUERY_LEN);
        if (catName) productCategoryNames.push(catName);
        const desc = cleanText(rec.description_snippet ?? rec.description, 400);
        if (desc) productDescriptions.push(desc);
      }
    }

    const rawKeywordTexts: string[] = [];
    for (const group of [obj.keywords, obj.trending]) {
      if (!Array.isArray(group)) continue;
      for (const entry of group) {
        const text = cleanText(entry, MAX_SUGGEST_QUERY_LEN);
        if (text) rawKeywordTexts.push(text);
      }
    }

    const resolveLabel = buildAccentedLabelResolver(
      [...categoryNames, ...productNames, ...productCategoryNames, ...rawKeywordTexts],
      [
        ...categoryNames,
        ...productNames,
        ...productCategoryNames,
        ...rawKeywordTexts,
        ...productDescriptions,
      ]
    );
    const trending = normalizeTrendingTerms(obj.trending, resolveLabel);

    // Priority: products -> categories -> keywords -> trending. Omit `shops` on single-shop sites.
    if (Array.isArray(obj.products)) {
      for (const entry of obj.products) {
        if (suggestions.length >= 8) break;
        const rec = asRecord(entry);
        if (!rec) continue;
        const prodShopId = cleanText(rec.shop_id, 128);
        if (requiredShop && prodShopId !== requiredShop) continue;
        const text = cleanText(rec.name, MAX_SUGGEST_QUERY_LEN);
        const productId = cleanText(rec.id, 128);
        if (!text || !productId) continue;
        const slug = cleanText(rec.slug, 200) || productId;
        const categorySlug = cleanText(rec.category_slug, 100) || undefined;
        const rawEff = firstPositivePriceVnd(rec.effective_price_vnd, rec.effectivePriceVnd);
        const rawMin = firstPositivePriceVnd(rec.min_price_vnd, rec.minPriceVnd);
        const rawMax = firstPositivePriceVnd(rec.max_price_vnd, rec.maxPriceVnd);
        const hasDiscount = rawEff > 0 && rawMin > 0 && rawEff < rawMin;
        const price = hasDiscount ? rawEff : rawMin > 0 ? rawMin : rawEff;
        const maxPrice = hasDiscount ? (rawMax > rawMin ? rawMax : 0) : rawMax > price ? rawMax : 0;
        push({
          text,
          kind: "product",
          productId,
          slug,
          ...(categorySlug ? { categorySlug } : {}),
          ...(price > 0 ? { minPriceVnd: price } : {}),
          ...(price > 0 && maxPrice > price ? { maxPriceVnd: maxPrice } : {}),
        });
      }
    }

    if (Array.isArray(obj.categories)) {
      for (const entry of obj.categories) {
        if (suggestions.length >= 8) break;
        const rec = asRecord(entry);
        if (!rec) continue;
        const text = cleanText(rec.name, MAX_SUGGEST_QUERY_LEN);
        if (!text) continue;
        const categorySlug = cleanText(rec.slug, 100) || undefined;
        push({
          text,
          kind: "category",
          ...(categorySlug ? { categorySlug } : {}),
        });
      }
    }

    for (const group of [obj.keywords, obj.trending]) {
      if (!Array.isArray(group)) continue;
      for (const entry of group) {
        if (suggestions.length >= 8) break;
        const rawText = cleanText(entry, MAX_SUGGEST_QUERY_LEN);
        if (!rawText) continue;
        const text = resolveLabel(rawText);
        if (text) push({ text, kind: "query" });
      }
    }

    return { suggestions, trending };
  }

  return { suggestions, trending: [] };
}

export function buildSearchFilterUrl(params: {
  q?: string;
  category?: string;
  minPrice?: number;
  maxPrice?: number;
  minRatingX100?: number;
  sort?: SearchSort;
  page?: number;
}): string {
  const sp = new URLSearchParams();
  const q = cleanText(params.q, MAX_SEARCH_QUERY_LEN);
  const category = cleanText(params.category, 100);
  if (q) sp.set("q", q);
  if (category) sp.set("category", category);
  if (params.minPrice !== undefined && Number.isFinite(params.minPrice) && params.minPrice >= 0) {
    sp.set("min_price", String(Math.trunc(params.minPrice)));
  }
  if (params.maxPrice !== undefined && Number.isFinite(params.maxPrice) && params.maxPrice >= 0) {
    sp.set("max_price", String(Math.trunc(params.maxPrice)));
  }
  if (
    params.minRatingX100 !== undefined &&
    Number.isInteger(params.minRatingX100) &&
    params.minRatingX100 > 0 &&
    params.minRatingX100 <= MAX_MIN_RATING_X100
  ) {
    sp.set("min_rating_x100", String(params.minRatingX100));
  }
  if (params.sort && params.sort !== "relevance") {
    sp.set("sort", params.sort);
  }
  if (params.page && params.page > 1) {
    sp.set("page", String(Math.trunc(params.page)));
  }
  const qs = sp.toString();
  return qs ? `/search?${qs}` : "/search";
}

function isFallbackSearchDegradedMode(degradedMode?: string | null): boolean {
  const mode = cleanText(degradedMode, 64).toLowerCase();
  return mode === "product_fallback" || mode === "local_fallback";
}

/**
 * Decides whether prop changes from server-rendered URL params should update client search state.
 * Returns `{}` on initial mount / StrictMode re-runs so direct links like `/search?page=2`
 * are never reset back to page 1.
 */
export interface SuggestionNavigationTarget {
  href: string;
  recordRecentQuery: boolean;
  queryText: string;
  categorySlug?: string;
}

/**
 * Resolves the destination URL when a buyer clicks or submits a suggestion in `SiteSearchBar`
 * or `SiteSearchCommandDialog`:
 * - Category suggestion with `categorySlug` -> `/search?category=<slug>` (filter by category, not `?q=`).
 * - Query/product suggestions (or category missing slug) -> `/search?q=<text>`.
 */
export function resolveSuggestionNavigationTarget(
  suggestion: Pick<SearchSuggestion, "kind" | "text" | "categorySlug">
): SuggestionNavigationTarget {
  const cleanText = (suggestion.text ?? "").trim();
  const cleanCategorySlug = (suggestion.categorySlug ?? "").trim();
  if (suggestion.kind === "category" && cleanCategorySlug) {
    return {
      href: buildSearchFilterUrl({ category: cleanCategorySlug }),
      recordRecentQuery: false,
      queryText: "",
      categorySlug: cleanCategorySlug,
    };
  }
  return {
    href: cleanText ? `/search?q=${encodeURIComponent(cleanText)}` : "/search",
    recordRecentQuery: Boolean(cleanText),
    queryText: cleanText,
  };
}

export function resolveSearchPropSync(input: {
  prevInitialQuery: string;
  nextInitialQuery: string;
  prevInitialCategory?: string;
  nextInitialCategory?: string;
  prevInitialPage: number;
  nextInitialPage: number;
}): { nextQuery?: string; nextCategory?: string; nextPage?: number } {
  const safePrevPage = Math.max(1, Math.trunc(input.prevInitialPage || 1));
  const safeNextPage = Math.max(1, Math.trunc(input.nextInitialPage || 1));
  const queryChanged = input.prevInitialQuery !== input.nextInitialQuery;
  const categoryChanged =
    input.nextInitialCategory !== undefined &&
    input.prevInitialCategory !== input.nextInitialCategory;
  if (queryChanged || categoryChanged) {
    return {
      ...(queryChanged ? { nextQuery: input.nextInitialQuery } : {}),
      ...(categoryChanged ? { nextCategory: input.nextInitialCategory } : {}),
      nextPage: safeNextPage,
    };
  }
  if (safePrevPage !== safeNextPage) {
    return { nextPage: safeNextPage };
  }
  return {};
}

/**
 * Picks the spelling suggestion shown when search returns 0 results:
 * - Always prefers non-empty server `did_you_mean`.
 * - Falls back to the static dictionary ONLY when results came from a degraded fallback path
 *   (`product_fallback` or `local_fallback`), never on healthy search responses.
 */
export function resolveSpellingSuggestion(input: {
  query: string;
  serverDidYouMean?: string | null;
  degradedMode?: string | null;
  fallbackSuggest: (query: string) => string | null;
}): string | null {
  const cleanQuery = cleanText(input.query, MAX_SEARCH_QUERY_LEN);
  if (!cleanQuery) return null;

  const serverSuggestion = cleanText(input.serverDidYouMean, MAX_SEARCH_QUERY_LEN);
  if (serverSuggestion) {
    return serverSuggestion.toLowerCase() === cleanQuery.toLowerCase() ? null : serverSuggestion;
  }

  if (!isFallbackSearchDegradedMode(input.degradedMode)) {
    return null;
  }

  const localSuggestion = cleanText(input.fallbackSuggest(cleanQuery), MAX_SEARCH_QUERY_LEN);
  if (!localSuggestion || localSuggestion.toLowerCase() === cleanQuery.toLowerCase()) {
    return null;
  }
  return localSuggestion;
}

export function productToSearchItem(product: Product): SearchResultItem {
  const totalStock = (product.skus ?? []).reduce((sum, sku) => sum + Math.max(0, sku.stock), 0);
  const priceVnd = Math.max(0, Math.trunc(product.price));
  const maxPriceVnd = resolveProductMaxPrice({
    price: priceVnd,
    maxPrice: product.maxPrice,
    skus: product.skus,
  });
  const ratingAvgX100 =
    typeof product.ratingAvgX100 === "number" &&
    Number.isFinite(product.ratingAvgX100) &&
    product.ratingAvgX100 >= 0
      ? Math.trunc(product.ratingAvgX100)
      : undefined;
  const images = Array.from(
    new Set(
      [product.onModelImage, product.image, ...(product.gallery ?? [])]
        .map(sanitizeSearchImageUrl)
        .filter(Boolean)
    )
  );
  return {
    id: product.backendId || product.id,
    slug: product.slug,
    shopId: product.shopId,
    name: product.name,
    description: product.description,
    categorySlug: product.categorySlug,
    categoryName: product.categoryName,
    priceVnd,
    ...(maxPriceVnd !== undefined ? { maxPriceVnd } : {}),
    ...(hasValidCompareAtPrice(priceVnd, product.originalPrice, maxPriceVnd)
      ? { originalPriceVnd: Math.trunc(product.originalPrice) }
      : {}),
    ...(ratingAvgX100 !== undefined ? { ratingAvgX100 } : {}),
    image: images[0] ?? "",
    images,
    totalStock,
    inStock: totalStock > 0,
    ...(product.isFlashSale ? { isFlashSale: true } : {}),
    ...(product.fabric ? { fabric: product.fabric } : {}),
    ...(product.gsm > 0 ? { gsm: product.gsm } : {}),
    ...(product.createdAt ? { createdAt: product.createdAt } : {}),
  };
}

export function runFallbackProductSearch(
  products: Product[],
  params: SearchQueryParams,
  searchFn: (query: string, catalog: Product[]) => Product[],
  categories: ReadonlyArray<CategoryInfo> = []
): NormalizedSearchResponse {
  const byQuery = params.q ? searchFn(params.q, products) : [...products];

  const byPrice = byQuery.filter((p) => {
    if (params.min_price !== undefined && p.price < params.min_price) return false;
    if (params.max_price !== undefined && p.price > params.max_price) return false;
    return true;
  });

  const hasRatingData = products.some(
    (p) => typeof p.ratingAvgX100 === "number" && Number.isFinite(p.ratingAvgX100)
  );
  let ratingFilterUnavailable = false;
  let byRating = byPrice;
  if (params.min_rating_x100 !== undefined && params.min_rating_x100 > 0) {
    if (hasRatingData) {
      byRating = byPrice.filter((p) => {
        const score =
          typeof p.ratingAvgX100 === "number" && Number.isFinite(p.ratingAvgX100)
            ? Math.trunc(p.ratingAvgX100)
            : 0;
        return score >= params.min_rating_x100!;
      });
    } else if (products.length > 0) {
      ratingFilterUnavailable = true;
    }
  }

  // Compute category facets before applying the active category filter so users can switch categories.
  // When a category tree is supplied, roll counts up to each ancestor so parent facets reflect descendants.
  const catCounts = new Map<string, { label: string; count: number }>();
  for (const p of byRating) {
    const ancestors = categories.length > 0 ? getCategoryAncestors(categories, p.categorySlug) : [];
    const countedSlugs = new Set<string>();
    for (const ancestor of ancestors) {
      if (!ancestor.slug || countedSlugs.has(ancestor.slug)) continue;
      countedSlugs.add(ancestor.slug);
      const existing = catCounts.get(ancestor.slug);
      if (existing) {
        existing.count += 1;
      } else {
        catCounts.set(ancestor.slug, { label: ancestor.name || ancestor.slug, count: 1 });
      }
    }
    if (p.categorySlug && !countedSlugs.has(p.categorySlug)) {
      const existing = catCounts.get(p.categorySlug);
      if (existing) {
        existing.count += 1;
      } else {
        catCounts.set(p.categorySlug, { label: p.categoryName || p.categorySlug, count: 1 });
      }
    }
  }
  const categoryFacets: SearchFacetBucket[] = Array.from(catCounts.entries()).map(
    ([value, info]) => ({
      value,
      label: info.label,
      count: info.count,
    })
  );

  const categoryBranch = params.category
    ? collectCategoryBranchSlugs(categories, params.category)
    : null;
  const filtered = categoryBranch
    ? byRating.filter((p) => categoryBranch.has(p.categorySlug))
    : byRating;

  const sorted = [...filtered];
  if (params.sort === "price_asc") {
    sorted.sort((a, b) => a.price - b.price);
  } else if (params.sort === "price_desc") {
    sorted.sort((a, b) => b.price - a.price);
  } else if (params.sort === "newest") {
    sorted.sort((a, b) => {
      const ta = a.createdAt ? Date.parse(a.createdAt) || 0 : 0;
      const tb = b.createdAt ? Date.parse(b.createdAt) || 0 : 0;
      return tb - ta;
    });
  } else if (params.sort === "rating_desc" && hasRatingData) {
    sorted.sort((a, b) => (b.ratingAvgX100 ?? 0) - (a.ratingAvgX100 ?? 0));
  }

  const total = sorted.length;
  const pageSize = Math.max(1, Math.min(MAX_SEARCH_PAGE_SIZE, params.page_size));
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.max(1, Math.min(params.page, totalPages));
  const start = (safePage - 1) * pageSize;
  const items = sorted.slice(start, start + pageSize).map(productToSearchItem);

  return {
    items,
    total,
    facets: {
      categories: categoryFacets,
      priceRanges: [],
    },
    page: safePage,
    page_size: pageSize,
    degradedMode: "local_fallback",
    ...(ratingFilterUnavailable ? { ratingFilterUnavailable: true } : {}),
  };
}

export const RECENT_SEARCH_STORAGE_PREFIX = "nm_recent_search:";

export interface SearchStorageLike {
  readonly length: number;
  key(index: number): string | null;
  removeItem(key: string): void;
}

export function recentSearchStorageKey(
  shopId: string | undefined,
  brandName: string,
  userId?: string | null
): string {
  const scope = shopId?.trim() || brandName.trim() || "site";
  const actor = (userId ?? "").trim() || "guest";
  return `${RECENT_SEARCH_STORAGE_PREFIX}${scope}:${actor}`;
}

/**
 * Removes all NexusMart recent-search entries (`nm_recent_search:*`) from the given Web Storage.
 * Safe in SSR, private browsing, or restricted storage contexts.
 */
export function clearRecentSearchStorage(storage: SearchStorageLike | null | undefined): number {
  if (!storage) return 0;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const k = storage.key(i);
      if (k && k.startsWith(RECENT_SEARCH_STORAGE_PREFIX)) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      storage.removeItem(k);
    }
    return keysToRemove.length;
  } catch {
    return 0;
  }
}

export function parseRecentSearches(rawJson: string | null): string[] {
  if (!rawJson) return [];
  try {
    const parsed = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of parsed) {
      const text = cleanText(item, MAX_SUGGEST_QUERY_LEN);
      if (!text) continue;
      const key = text.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(text);
      if (out.length >= MAX_RECENT_SEARCHES) break;
    }
    return out;
  } catch {
    return [];
  }
}

export function addRecentSearch(
  existing: string[],
  query: string,
  maxItems = MAX_RECENT_SEARCHES
): string[] {
  const clean = cleanText(query, MAX_SUGGEST_QUERY_LEN);
  if (!clean) return existing.slice(0, maxItems);
  const lower = clean.toLowerCase();
  const rest = existing.filter((entry) => entry.toLowerCase() !== lower);
  return [clean, ...rest].slice(0, maxItems);
}

/** Parse server `/api/search/history` `{ items: [{ id, query, created_at }] }` into clean queries. */
export function normalizeSearchHistoryResponse(
  raw: unknown,
  maxItems = MAX_RECENT_SEARCHES
): string[] {
  const obj = asRecord(raw);
  if (!obj || !Array.isArray(obj.items)) return [];
  return dedupeSearchTerms(
    obj.items.map((entry) => (typeof entry === "string" ? entry : asRecord(entry)?.query)),
    maxItems
  );
}

/** Merge primary (most recent local) and secondary (server-synced) histories without duplicates. */
export function mergeRecentSearches(
  primary: readonly string[],
  secondary: readonly string[],
  maxItems = MAX_RECENT_SEARCHES
): string[] {
  return dedupeSearchTerms([...primary, ...secondary], maxItems);
}

/**
 * Orders search category facets into the shop's parent->child tree via `flattenCategoryTree`
 * (reusing the same hierarchy helper as `/products`), preserving depth levels and placing
 * parents ahead of their descendants. Extra facet slugs missing from `categories` are kept at
 * depth 0 so no backend facet is ever dropped.
 */
export function buildSearchCategoryFacetTree(
  facets: ReadonlyArray<SearchFacetBucket>,
  categories: ReadonlyArray<CategoryInfo>
): SearchFacetBucket[] {
  if (categories.length === 0) {
    return facets.map((bucket) => ({
      ...bucket,
      depth: bucket.depth ?? 0,
    }));
  }

  if (facets.length === 0) {
    return flattenCategoryTree(categories).map(({ category: cat, depth }) => ({
      value: cat.slug,
      label: cat.name,
      count: 0,
      depth,
    }));
  }

  const facetBySlug = new Map<string, SearchFacetBucket>();
  for (const bucket of facets) {
    if (!facetBySlug.has(bucket.value)) {
      facetBySlug.set(bucket.value, bucket);
    }
  }

  const bySlug = new Map<string, CategoryInfo>(categories.map((c) => [c.slug, c]));
  const keptSlugs = new Set<string>();
  for (const bucket of facets) {
    if (!bySlug.has(bucket.value)) continue;
    for (const ancestor of getCategoryAncestors(categories, bucket.value)) {
      keptSlugs.add(ancestor.slug);
    }
  }

  const keptCategories = categories.filter((c) => keptSlugs.has(c.slug));
  const orderedTree = flattenCategoryTree(keptCategories);

  const visited = new Set<string>();
  const result: SearchFacetBucket[] = [];
  for (const { category: cat, depth } of orderedTree) {
    visited.add(cat.slug);
    const matched = facetBySlug.get(cat.slug);
    result.push({
      value: cat.slug,
      label: cat.name || matched?.label || cat.slug,
      count: matched?.count ?? 0,
      depth,
    });
  }

  for (const bucket of facets) {
    if (visited.has(bucket.value)) continue;
    visited.add(bucket.value);
    result.push({
      ...bucket,
      depth: bucket.depth ?? 0,
    });
  }

  return result;
}

/** Remove trending keywords already displayed in recent searches (accent- and case-insensitive). */
export function filterDistinctTrending(
  trending: readonly string[],
  recent: readonly string[],
  maxItems = 8
): string[] {
  return dedupeSearchTerms(
    trending,
    maxItems,
    new Set(recent.map((q) => foldSearchTerm(q)).filter(Boolean)),
    foldSearchTerm
  );
}

/**
 * Selects popular products of this shop (in-stock, top-rated / bestselling / newest)
 * to display below the 0-results empty state on `/search` (UC-B03).
 */
export function selectPopularSearchProducts(
  products: readonly Product[] | null | undefined,
  limit = 4
): SearchResultItem[] {
  if (!Array.isArray(products) || products.length === 0) return [];
  return selectHomeTodayRecommendations(products, { limit }).map(productToSearchItem);
}

/** True when a `/api/v1/search` failure indicates upstream Search service failure eligible for Product fallback. */
export function shouldFallbackBffSearchToProducts(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const kind = (err as { kind?: unknown }).kind;
  return kind === "unavailable" || kind === "internal";
}

export function mapSearchSortToProductSort(sort: SearchSort): string | undefined {
  if (sort === "price_asc" || sort === "price_desc" || sort === "newest") {
    return sort;
  }
  return undefined;
}

/**
 * Normalizes a fallback `GET /api/v1/products` response into `NormalizedSearchResponse`
 * when Search service fails, enforcing strict `shopId` isolation and optional rating filtering.
 */
export function buildSearchResponseFromGatewayProducts(
  raw: unknown,
  opts: {
    shopId: string;
    page: number;
    page_size: number;
    min_rating_x100?: number;
    sort?: SearchSort;
  }
): NormalizedSearchResponse {
  const obj = asRecord(raw);
  const rawItems = Array.isArray(obj?.items) ? obj.items : [];
  const requiredShop = opts.shopId.trim();
  const mapped: SearchResultItem[] = [];
  let hasRatingData = false;

  for (const entry of rawItems) {
    const rec = asRecord(entry);
    if (!rec) continue;
    const id = cleanText(rec.id, 128);
    const name = cleanText(rec.name, 200);
    if (!id || !name) continue;
    const itemShopId = cleanText(rec.shop_id, 128);
    if (requiredShop && itemShopId !== requiredShop) continue;

    const rawImages = Array.isArray(rec.images) ? rec.images : [];
    const images = Array.from(
      new Set(rawImages.map((u) => sanitizeSearchImageUrl(cleanText(u, 1024))).filter(Boolean))
    );
    const skus = Array.isArray(rec.skus) ? rec.skus : [];
    let totalStock = 0;
    let activeSkuCount = 0;
    for (const s of skus) {
      const sRec = asRecord(s);
      if (!sRec || sRec.is_active === false) continue;
      activeSkuCount += 1;
      const avail =
        typeof sRec.available_stock === "number" && Number.isFinite(sRec.available_stock)
          ? Math.max(0, Math.trunc(sRec.available_stock))
          : Math.max(
              0,
              Math.trunc(Number(sRec.stock) || 0) - Math.trunc(Number(sRec.reserved_stock) || 0)
            );
      totalStock += avail;
    }

    const rawEffective = firstPositivePriceVnd(rec.effective_price_vnd);
    const rawMinPrice = firstPositivePriceVnd(rec.min_price_vnd);
    const rawMaxPrice = firstPositivePriceVnd(rec.max_price_vnd);
    const rawOrigPrice = firstPositivePriceVnd(rec.original_price_vnd);
    const hasActiveDiscount =
      rawEffective > 0 &&
      (rawMinPrice === 0 || rawEffective < rawMinPrice) &&
      (rawOrigPrice > rawEffective || (rawMinPrice > 0 && rawEffective < rawMinPrice));

    let minPrice: number;
    let maxPriceVnd: number | undefined;
    let originalPriceVnd: number | undefined;
    let priceFrom: boolean | undefined;

    if (hasActiveDiscount) {
      minPrice = rawEffective;
      const isMultiVariant = (rawMinPrice > 0 && rawMaxPrice > rawMinPrice) || activeSkuCount > 1;
      if (isMultiVariant) {
        priceFrom = true;
      }
      const candidateOriginal =
        rawOrigPrice > minPrice ? rawOrigPrice : rawMinPrice > minPrice ? rawMinPrice : 0;
      originalPriceVnd = candidateOriginal > minPrice ? candidateOriginal : undefined;
    } else {
      minPrice = rawMinPrice > 0 ? rawMinPrice : rawEffective;
      maxPriceVnd = rawMaxPrice > minPrice ? rawMaxPrice : undefined;
      originalPriceVnd =
        rawOrigPrice > 0 && hasValidCompareAtPrice(minPrice, rawOrigPrice, maxPriceVnd)
          ? rawOrigPrice
          : undefined;
    }

    const rawRating = rec.rating_avg_x100;
    const ratingAvgX100 =
      typeof rawRating === "number" && Number.isFinite(rawRating) && rawRating >= 0
        ? Math.trunc(rawRating)
        : undefined;
    if (ratingAvgX100 !== undefined) hasRatingData = true;

    const status = cleanText(rec.status, 40).toUpperCase();
    const inStock =
      totalStock > 0 || (skus.length === 0 && (status === "" || status === "APPROVED"));

    mapped.push({
      id,
      slug: cleanText(rec.slug, 200) || id,
      shopId: itemShopId,
      name,
      description: cleanText(rec.description, 400),
      categorySlug: cleanText(rec.category_slug, 100),
      categoryName: cleanText(rec.category_name, 100),
      priceVnd: minPrice,
      ...(maxPriceVnd !== undefined ? { maxPriceVnd } : {}),
      ...(originalPriceVnd !== undefined ? { originalPriceVnd } : {}),
      ...(priceFrom ? { priceFrom } : {}),
      ...(ratingAvgX100 !== undefined ? { ratingAvgX100 } : {}),
      image: images[0] ?? "",
      images,
      totalStock,
      inStock,
      ...(rec.promo_kind === "flash" ? { isFlashSale: true } : {}),
      ...(typeof rec.created_at === "string" && rec.created_at
        ? { createdAt: rec.created_at }
        : {}),
    });
  }

  let items = mapped;
  let ratingFilterUnavailable = false;
  const minRating = opts.min_rating_x100 ?? 0;
  if (minRating > 0) {
    if (hasRatingData) {
      items = mapped.filter((it) => (it.ratingAvgX100 ?? 0) >= minRating);
    } else if (mapped.length > 0) {
      ratingFilterUnavailable = true;
    }
  }

  if (opts.sort === "rating_desc" && hasRatingData) {
    items = [...items].sort((a, b) => (b.ratingAvgX100 ?? 0) - (a.ratingAvgX100 ?? 0));
  }

  const rawTotal = parseNonNegativeInt(obj?.total);
  const droppedCount = rawItems.length - items.length;
  const total =
    minRating > 0 && hasRatingData
      ? items.length
      : rawTotal !== undefined
        ? Math.max(items.length, rawTotal - Math.max(0, droppedCount))
        : items.length;

  return {
    items,
    total,
    facets: { categories: [], priceRanges: [] },
    page: Math.max(1, Math.trunc(opts.page || 1)),
    page_size: Math.max(1, Math.min(MAX_SEARCH_PAGE_SIZE, Math.trunc(opts.page_size || 12))),
    degradedMode: "product_fallback",
    ...(ratingFilterUnavailable ? { ratingFilterUnavailable: true } : {}),
  };
}
