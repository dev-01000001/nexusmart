// Pure helpers for Admin Shops server-side filtering, pagination, tab counts, and sheet stepping.
// Zero I/O, zero DOM — safe for server components, route handlers, client components, and `node --test`.

export const ADMIN_SHOPS_PAGE_SIZE = 15;
export const ADMIN_SHOPS_MAX_KEYWORD_LEN = 100;

export const ADMIN_SHOP_STATUS_TABS = ["PENDING", "ACTIVE", "REJECTED", "SUSPENDED"] as const;

export type AdminShopStatusTab = (typeof ADMIN_SHOP_STATUS_TABS)[number];

export const ADMIN_SHOP_SORT_OPTIONS = ["pending_first", "newest", "name"] as const;

export type ShopSortKey = (typeof ADMIN_SHOP_SORT_OPTIONS)[number];

export const DEFAULT_ADMIN_SHOPS_SORT: ShopSortKey = "pending_first";

export type ShopFilterTab =
  "all" | "PENDING" | "BANK_REVIEW_PENDING" | "ACTIVE" | "REJECTED" | "SUSPENDED";

export type ShopTabCounts = Record<ShopFilterTab, number>;

/** Counts Unicode scalar values (runes), matching Go `utf8.RuneCountInString`. */
export function countUnicodeRunes(text: string): number {
  return Array.from(text).length;
}

/** Trims and caps keyword at `ADMIN_SHOPS_MAX_KEYWORD_LEN` Unicode runes without splitting surrogates. */
export function truncateAdminShopsKeyword(raw: string | null | undefined): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return "";
  const runes = Array.from(trimmed);
  return runes.length <= ADMIN_SHOPS_MAX_KEYWORD_LEN
    ? trimmed
    : runes.slice(0, ADMIN_SHOPS_MAX_KEYWORD_LEN).join("");
}

export function parseAdminShopSort(
  raw: string | null | undefined
): { ok: true; value: ShopSortKey | undefined } | { ok: false } {
  const clean = (raw ?? "").trim().toLowerCase();
  if (!clean) return { ok: true, value: undefined };
  if ((ADMIN_SHOP_SORT_OPTIONS as readonly string[]).includes(clean)) {
    return { ok: true, value: clean as ShopSortKey };
  }
  return { ok: false };
}

export function createEmptyShopTabCounts(): ShopTabCounts {
  return {
    all: 0,
    PENDING: 0,
    BANK_REVIEW_PENDING: 0,
    ACTIVE: 0,
    REJECTED: 0,
    SUSPENDED: 0,
  };
}

export function normalizeShopTabCounts(
  raw?: Partial<Record<string, number>> | null,
  fallback?: ShopTabCounts
): ShopTabCounts {
  const base = fallback ? { ...fallback } : createEmptyShopTabCounts();
  if (!raw || typeof raw !== "object") return base;
  const keys: ShopFilterTab[] = [
    "all",
    "PENDING",
    "BANK_REVIEW_PENDING",
    "ACTIVE",
    "REJECTED",
    "SUSPENDED",
  ];
  for (const key of keys) {
    const val = raw[key];
    if (typeof val === "number" && Number.isFinite(val) && val >= 0) {
      base[key] = Math.trunc(val);
    }
  }
  return base;
}

/**
 * Builds query string for GET /api/admin/shops using backend-supported pagination & filter params.
 */
export function buildAdminShopsQuery(params: {
  tab: ShopFilterTab;
  keyword?: string;
  sort?: ShopSortKey;
  page: number;
  pageSize?: number;
}): string {
  const sp = new URLSearchParams();
  const safePage = Math.max(1, Math.trunc(Number.isFinite(params.page) ? params.page : 1));
  const safePageSize = Math.max(
    1,
    Math.min(100, Math.trunc(params.pageSize ?? ADMIN_SHOPS_PAGE_SIZE))
  );
  sp.set("page", String(safePage));
  sp.set("page_size", String(safePageSize));
  if (params.tab === "BANK_REVIEW_PENDING") {
    sp.set("bank_review_pending", "true");
  } else if (params.tab && params.tab !== "all") {
    sp.set("status", params.tab);
  }
  if (params.sort && (ADMIN_SHOP_SORT_OPTIONS as readonly string[]).includes(params.sort)) {
    sp.set("sort", params.sort);
  }
  const cleanKw = truncateAdminShopsKeyword(params.keyword);
  if (cleanKw) {
    sp.set("keyword", cleanKw);
  }
  return sp.toString();
}

export function buildAdminShopTabCountsQuery(keyword?: string): string {
  const sp = new URLSearchParams();
  sp.set("tab_counts_only", "true");
  const cleanKw = truncateAdminShopsKeyword(keyword);
  if (cleanKw) {
    sp.set("keyword", cleanKw);
  }
  return sp.toString();
}

/**
 * Builds exact-UUID lookup query for off-page deep-link `/admin/shops?selected=<id>`.
 * Uses `keyword=<id>&page_size=1` without altering active table filters.
 */
export function buildAdminShopLookupQuery(shopId: string | null | undefined): string | null {
  const cleanId = truncateAdminShopsKeyword(shopId);
  if (!cleanId) return null;
  const sp = new URLSearchParams();
  sp.set("page", "1");
  sp.set("page_size", "1");
  sp.set("keyword", cleanId);
  return sp.toString();
}

/**
 * Returns the target page to reset to when a request for `requestedPage > 1` returns 0 items
 * (including when `totalItems === 0`, resetting stuck state back to page 1).
 */
export function resolveEmptyPageReset(
  requestedPage: number,
  itemCount: number,
  totalItems: number,
  pageSize = ADMIN_SHOPS_PAGE_SIZE
): number | null {
  if (itemCount > 0 || requestedPage <= 1) return null;
  const safeTotal = Math.max(0, Math.trunc(Number.isFinite(totalItems) ? totalItems : 0));
  if (safeTotal === 0) return 1;
  const safeSize = Math.max(1, Math.trunc(pageSize));
  return Math.min(requestedPage - 1, Math.max(1, Math.ceil(safeTotal / safeSize)));
}

export function clampShopsPage(
  page: number,
  totalItems: number,
  pageSize = ADMIN_SHOPS_PAGE_SIZE
): { page: number; totalPages: number } {
  const safeSize = Math.max(1, Math.trunc(pageSize));
  const safeTotal = Math.max(0, Math.trunc(Number.isFinite(totalItems) ? totalItems : 0));
  const totalPages = Math.max(1, Math.ceil(safeTotal / safeSize));
  const safePage = Math.max(1, Math.min(totalPages, Math.trunc(Number.isFinite(page) ? page : 1)));
  return { page: safePage, totalPages };
}

export type ShopStepAction =
  | { kind: "select"; index: number }
  | { kind: "page"; page: number; edge: "first" | "last" }
  | { kind: "none" };

/**
 * Resolves Sheet prev/next (and J/K) stepping across server-paginated shop pages,
 * matching AdminModerationClient stepping behavior.
 */
export function resolveShopStepAction(input: {
  activeIndex: number;
  pageLength: number;
  page: number;
  totalPages: number;
  delta: 1 | -1;
}): ShopStepAction {
  const { activeIndex, pageLength, page, totalPages, delta } = input;
  if (pageLength <= 0) return { kind: "none" };
  if (activeIndex < 0) {
    return { kind: "select", index: 0 };
  }
  const nextIdx = activeIndex + delta;
  if (nextIdx >= 0 && nextIdx < pageLength) {
    return { kind: "select", index: nextIdx };
  }
  if (delta === 1 && page < totalPages) {
    return { kind: "page", page: page + 1, edge: "first" };
  }
  if (delta === -1 && page > 1) {
    return { kind: "page", page: page - 1, edge: "last" };
  }
  return { kind: "none" };
}
