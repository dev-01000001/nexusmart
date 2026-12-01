// Pure helpers for Admin Shops server-side filtering, pagination, tab counts, and sheet stepping.
// Zero I/O, zero DOM — safe for server components, route handlers, client components, and `node --test`.

export const ADMIN_SHOPS_PAGE_SIZE = 15;
export const ADMIN_SHOPS_MAX_KEYWORD_LEN = 100;

export const ADMIN_SHOP_STATUS_TABS = ["PENDING", "ACTIVE", "REJECTED", "SUSPENDED"] as const;

export type AdminShopStatusTab = (typeof ADMIN_SHOP_STATUS_TABS)[number];

export type ShopFilterTab =
  "all" | "PENDING" | "BANK_REVIEW_PENDING" | "ACTIVE" | "REJECTED" | "SUSPENDED";

export type ShopTabCounts = Record<ShopFilterTab, number>;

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
  const cleanKw = (params.keyword ?? "").trim().slice(0, ADMIN_SHOPS_MAX_KEYWORD_LEN);
  if (cleanKw) {
    sp.set("keyword", cleanKw);
  }
  return sp.toString();
}

export function buildAdminShopTabCountsQuery(keyword?: string): string {
  const sp = new URLSearchParams();
  sp.set("tab_counts_only", "true");
  const cleanKw = (keyword ?? "").trim().slice(0, ADMIN_SHOPS_MAX_KEYWORD_LEN);
  if (cleanKw) {
    sp.set("keyword", cleanKw);
  }
  return sp.toString();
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
