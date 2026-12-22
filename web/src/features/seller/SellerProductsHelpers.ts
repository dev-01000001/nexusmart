// Pure state helpers for Seller Products (/seller/products).
// Zero I/O, zero DOM — safe for client components and Node unit tests.

import {
  IMPORT_ROW_STATUS_META,
  STOCK_HISTORY_CHANGE_META,
  buildSellerProductsQuery,
  deriveSellerProductTabCountsFromCompleteList,
  formatStockHistoryReason as formatBaseStockHistoryReason,
  translateProductImportError,
  translateProductImportRowError,
  type ProductImportJob,
  type ProductImportRow,
  type ProductImportRowStatus,
  type SellerProductFilterKey,
  type SellerProductTabCounts,
} from "../../lib/a8-types.ts";
import { formatInt } from "../../lib/format.ts";
import type { GwSellerProduct, GwSellerSku } from "./sellerApiTypes.ts";

export function buildSellerProductsListContextKey(input: {
  page: number;
  filter: SellerProductFilterKey | string;
  categoryId: string;
  keyword: string;
  sortBy?: unknown;
}): string {
  const base = `${Math.max(1, Math.trunc(input.page || 1))}|${input.filter}|${input.categoryId}|${input.keyword}`;
  const sort = typeof input.sortBy === "string" ? input.sortBy.trim() : "";
  return sort ? `${base}|${sort}` : base;
}

/**
 * Valid `sort_by` values supported by `services/product` (`normalizeSortBy` in
 * `services/product/internal/server/server.go` and `ListProductsFiltered` SQL).
 */
export const SELLER_PRODUCT_SORT_VALUES = [
  "newest",
  "price_asc",
  "price_desc",
  "name_asc",
  "rating_desc",
  "oldest",
] as const;

export type SellerProductSortBy = (typeof SELLER_PRODUCT_SORT_VALUES)[number];

export const SELLER_PRODUCT_SORT_OPTIONS: ReadonlyArray<{
  value: SellerProductSortBy;
  label: string;
}> = [
  { value: "newest", label: "Mới nhất" },
  { value: "price_asc", label: "Giá tăng dần" },
  { value: "price_desc", label: "Giá giảm dần" },
  { value: "name_asc", label: "Tên A–Z" },
  { value: "rating_desc", label: "Đánh giá cao nhất" },
  { value: "oldest", label: "Cũ nhất" },
];

const SELLER_PRODUCT_SORT_ALIASES: ReadonlyMap<string, SellerProductSortBy> = new Map<
  string,
  SellerProductSortBy
>([
  ["newest", "newest"],
  ["oldest", "oldest"],
  ["created_at_asc", "oldest"],
  ["price_asc", "price_asc"],
  ["price-asc", "price_asc"],
  ["price_desc", "price_desc"],
  ["price-desc", "price_desc"],
  ["name_asc", "name_asc"],
  ["name-asc", "name_asc"],
  ["rating_desc", "rating_desc"],
  ["rating-desc", "rating_desc"],
]);

/**
 * Strict allowlist parser for `sort` / `sort_by` query params (BFF & UI).
 * Returns `undefined` when empty, non-string, or unrecognized so prototype keys and invalid values
 * are never forwarded upstream.
 */
export function parseSellerProductsSortParam(raw: unknown): SellerProductSortBy | undefined {
  if (typeof raw !== "string") return undefined;
  const clean = raw.trim().toLowerCase();
  if (!clean) return undefined;
  return SELLER_PRODUCT_SORT_ALIASES.get(clean);
}

export function normalizeSellerProductsSortBy(raw: unknown): SellerProductSortBy {
  return parseSellerProductsSortParam(raw) ?? "newest";
}

/**
 * Normalizes `?filter=` query values for `/seller/products`, including `low_stock` (contract §3).
 */
export function normalizeSellerProductFilterParam(raw: unknown): SellerProductFilterKey {
  if (typeof raw !== "string") return "all";
  const clean = raw.trim();
  const lower = clean.toLowerCase();
  if (
    lower === "low" ||
    lower === "low_stock" ||
    lower === "oos" ||
    lower === "low_oos" ||
    lower === "out_of_stock"
  ) {
    return "LOW_OOS";
  }
  if (lower === "active") return "APPROVED";
  const upper = clean.toUpperCase();
  if (upper === "APPROVED" || upper === "PENDING" || upper === "REJECTED" || upper === "HIDDEN") {
    return upper;
  }
  return "all";
}

/**
 * Builds the BFF query string for `GET /api/seller/products`, extending `buildSellerProductsQuery`
 * with the allowlisted `sort_by` parameter (C5).
 */
export function buildSellerProductsRequestQuery(params: {
  page: number;
  pageSize?: number;
  filter: SellerProductFilterKey;
  categoryId?: string;
  keyword?: string;
  sortBy?: SellerProductSortBy | string | null;
}): string {
  const qs = new URLSearchParams(
    buildSellerProductsQuery({
      page: params.page,
      pageSize: params.pageSize,
      filter: params.filter,
      categoryId: params.categoryId,
      keyword: params.keyword,
    })
  );
  const canonicalSort = parseSellerProductsSortParam(params.sortBy);
  if (canonicalSort && canonicalSort !== "newest") {
    qs.set("sort_by", canonicalSort);
  }
  return qs.toString();
}

/**
 * Synchronizes `q`, `sort`, and `filter` into `/seller/products` URL search params while
 * preserving unrelated params (e.g. `state`) and stripping default values.
 */
export function buildSellerProductsUrlSearch(
  currentSearch: string,
  state: {
    q: string;
    sort: SellerProductSortBy | string | null | undefined;
    filter: SellerProductFilterKey;
  }
): string {
  const params = new URLSearchParams(currentSearch);
  const cleanQ = typeof state.q === "string" ? state.q.trim() : "";
  if (cleanQ) {
    params.set("q", cleanQ);
  } else {
    params.delete("q");
  }

  const canonicalSort = parseSellerProductsSortParam(state.sort);
  if (canonicalSort && canonicalSort !== "newest") {
    params.set("sort", canonicalSort);
  } else {
    params.delete("sort");
  }

  if (state.filter === "all") {
    params.delete("filter");
  } else if (state.filter === "LOW_OOS") {
    const existingFilter = (params.get("filter") ?? "").trim().toLowerCase();
    if (
      existingFilter !== "low_stock" &&
      existingFilter !== "low" &&
      existingFilter !== "oos" &&
      existingFilter !== "low_oos" &&
      existingFilter !== "out_of_stock"
    ) {
      params.set("filter", "low_stock");
    }
  } else {
    params.set("filter", state.filter);
  }

  return params.toString();
}

export type BulkProductVisibilityAction = "hide" | "show";

export interface BulkProductVisibilityPartition<
  T extends Pick<GwSellerProduct, "id" | "status"> = Pick<GwSellerProduct, "id" | "status">,
> {
  eligible: T[];
  ineligible: T[];
  targetStatus: "HIDDEN" | "APPROVED";
}

/**
 * Partitions selected products into eligible and ineligible lists for bulk Hide / Show (C9).
 * Per contract (`docs/contracts.md:281`), sellers may only transition:
 * - `APPROVED` / `OUT_OF_STOCK` -> `HIDDEN`
 * - `HIDDEN` -> `APPROVED`
 */
export function partitionProductsForBulkVisibility<
  T extends Pick<GwSellerProduct, "id" | "status">,
>(
  products: readonly T[],
  selectedIds: readonly string[],
  action: BulkProductVisibilityAction
): BulkProductVisibilityPartition<T> {
  const selectedSet = new Set(selectedIds);
  const targetStatus: "HIDDEN" | "APPROVED" = action === "hide" ? "HIDDEN" : "APPROVED";
  const eligible: T[] = [];
  const ineligible: T[] = [];

  for (const product of products) {
    if (!selectedSet.has(product.id)) continue;
    const status = (product.status ?? "").trim().toUpperCase();
    const isEligible =
      action === "hide" ? status === "APPROVED" || status === "OUT_OF_STOCK" : status === "HIDDEN";
    if (isEligible) {
      eligible.push(product);
    } else {
      ineligible.push(product);
    }
  }

  return { eligible, ineligible, targetStatus };
}

export function formatBulkVisibilityResultToast(
  action: BulkProductVisibilityAction,
  succeeded: number,
  failed: number
): string {
  const okCount = Math.max(0, Math.trunc(succeeded));
  const errCount = Math.max(0, Math.trunc(failed));
  const verb = action === "hide" ? "ẩn" : "hiện";
  if (okCount > 0 && errCount === 0) {
    return `Đã ${verb} ${okCount} sản phẩm.`;
  }
  if (okCount > 0 && errCount > 0) {
    return `Đã ${verb} ${okCount} sản phẩm, ${errCount} sản phẩm lỗi.`;
  }
  return `Không thể ${verb} ${errCount} sản phẩm. Vui lòng thử lại.`;
}

export function shouldApplyStockUpdateToList(input: {
  capturedContextKey: string;
  currentContextKey: string;
  capturedLoadSeq: number;
  currentLoadSeq: number;
}): boolean {
  return (
    input.capturedContextKey === input.currentContextKey &&
    input.capturedLoadSeq === input.currentLoadSeq
  );
}

/**
 * Returns true when a non-silent load is running for a different view key than the rows
 * currently displayed, so stale rows from the previous tab/page/sort/filter/search are hidden.
 */
export function shouldHideStaleProducts(input: {
  loading: boolean;
  shownViewKey: string;
  currentViewKey: string;
}): boolean {
  return input.loading && input.shownViewKey !== input.currentViewKey;
}

/**
 * Updates only the saved SKU's stock draft, preserving unsaved draft edits on sibling SKUs.
 */
export function updateStockDraftForSavedSku(
  prevDrafts: Readonly<Record<string, string>>,
  savedSku: Pick<GwSellerSku, "id" | "stock">
): Record<string, string> {
  return {
    ...prevDrafts,
    [savedSku.id]: String(savedSku.stock),
  };
}

/** Why a typed stock quantity cannot be saved, or null when it can. */
export function stockDraftError(draft: string, reservedStock: number): string | null {
  // Number("") is 0, which would wipe the stock of an emptied input.
  const quantity = draft.trim() === "" ? NaN : Number(draft);
  if (!Number.isInteger(quantity) || quantity < 0) {
    return "Số lượng tồn kho phải là số nguyên không âm.";
  }
  if (quantity < reservedStock) {
    return `Tồn kho không được nhỏ hơn số lượng đang giữ (${formatInt(reservedStock)}).`;
  }
  return null;
}

export interface StockUpdateStateInput {
  products: readonly GwSellerProduct[];
  updatedSku: GwSellerSku;
  refreshedProduct?: GwSellerProduct | null;
  totalProducts: number;
  canDeriveTabCounts: boolean;
}

export interface StockUpdateStateResult {
  nextProducts: GwSellerProduct[];
  nextTabCounts: SellerProductTabCounts | null;
}

/**
 * Applies backend product/SKU state after PATCH /api/seller/skus/{id}/stock.
 * Prefers `refreshedProduct` (from GET /api/seller/products/{id}) so backend-driven
 * status transitions (APPROVED <-> OUT_OF_STOCK) stay authoritative for badges and tab counts.
 */
export function applyStockUpdateToProducts(input: StockUpdateStateInput): StockUpdateStateResult {
  const { products, updatedSku, refreshedProduct, totalProducts, canDeriveTabCounts } = input;
  const nextProducts = products.map((p) => {
    if (refreshedProduct && p.id === refreshedProduct.id) {
      return refreshedProduct;
    }
    if ((p.skus ?? []).some((item) => item.id === updatedSku.id)) {
      return {
        ...p,
        skus: (p.skus ?? []).map((item) => (item.id === updatedSku.id ? updatedSku : item)),
      };
    }
    return p;
  });
  const nextTabCounts = canDeriveTabCounts
    ? deriveSellerProductTabCountsFromCompleteList(nextProducts, totalProducts)
    : null;
  return { nextProducts, nextTabCounts };
}

export type StockHistoryMetaTone = "neutral" | "warn" | "pos" | "neg";

export interface StockHistoryChangeMeta {
  label: string;
  tone: StockHistoryMetaTone;
}

const STOCK_HISTORY_CHANGE_ALIASES: ReadonlyMap<string, string> = new Map<string, string>([
  ["ORDER_RESERVE", "RESERVE"],
  ["STOCK_RESERVE", "RESERVE"],
  ["ORDER_RELEASE", "RELEASE"],
  ["CANCEL_RELEASE", "RELEASE"],
  ["STOCK_RELEASE", "RELEASE"],
  ["ORDER_CONFIRM", "CONFIRM"],
  ["STOCK_CONFIRM", "CONFIRM"],
  ["RETURN_RESTOCK", "RESTOCK"],
  ["ORDER_RESTOCK", "RESTOCK"],
  ["MANUAL_ADJUST", "MANUAL_UPDATE"],
  ["MANUAL", "MANUAL_UPDATE"],
  ["ADJUST", "MANUAL_UPDATE"],
]);

const EXTRA_STOCK_HISTORY_CHANGE_META: ReadonlyMap<string, StockHistoryChangeMeta> = new Map<
  string,
  StockHistoryChangeMeta
>([
  ["IMPORT_CREATE", { label: "Nhập từ tệp CSV", tone: "pos" }],
  ["CSV_IMPORT", { label: "Nhập từ tệp CSV", tone: "pos" }],
  ["INITIAL_STOCK", { label: "Khởi tạo tồn kho", tone: "neutral" }],
  ["CREATE_SKU", { label: "Khởi tạo tồn kho", tone: "neutral" }],
]);

const EXTRA_STOCK_HISTORY_REASONS: ReadonlyMap<string, string> = new Map<string, string>([
  ["IMPORT_CREATE", "Khởi tạo tồn kho từ nhập hàng loạt CSV"],
  ["CSV_IMPORT", "Khởi tạo tồn kho từ nhập hàng loạt CSV"],
  ["INITIAL_STOCK", "Khởi tạo tồn kho biến thể"],
  ["CREATE_SKU", "Khởi tạo tồn kho biến thể"],
]);

function normalizeStockHistoryChangeType(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const upper = raw
    .trim()
    .toUpperCase()
    .replace(/^STOCK_CHANGE_TYPE_/, "");
  return STOCK_HISTORY_CHANGE_ALIASES.get(upper) ?? upper;
}

/**
 * Resolves stock history `change_type` (including prefixed aliases like `ORDER_RESERVE`,
 * `RETURN_RESTOCK`, `MANUAL_ADJUST`) into a Vietnamese badge label and tone without
 * ever leaking raw enum codes into the UI (UC-S03).
 */
export function getStockHistoryChangeMeta(changeType: unknown): StockHistoryChangeMeta {
  const canonical = normalizeStockHistoryChangeType(changeType);
  if (canonical && Object.hasOwn(STOCK_HISTORY_CHANGE_META, canonical)) {
    return STOCK_HISTORY_CHANGE_META[canonical];
  }
  const extraMeta = canonical ? EXTRA_STOCK_HISTORY_CHANGE_META.get(canonical) : undefined;
  if (extraMeta) {
    return extraMeta;
  }
  return { label: "Biến động khác", tone: "neutral" };
}

/**
 * Translates stock history reason strings (including raw enum codes such as `ORDER_RESERVE`)
 * into Vietnamese using the shared `formatStockHistoryReason` helper (UC-S03).
 */
export function formatStockHistoryReason(changeType?: unknown, rawReason?: unknown): string {
  const canonicalType = normalizeStockHistoryChangeType(changeType);
  const cleanReason = typeof rawReason === "string" ? rawReason.trim() : "";
  const canonicalReasonCode = cleanReason ? normalizeStockHistoryChangeType(cleanReason) : "";

  const extraReasonForCode = canonicalReasonCode
    ? EXTRA_STOCK_HISTORY_REASONS.get(canonicalReasonCode)
    : undefined;
  if (extraReasonForCode) {
    return extraReasonForCode;
  }
  if (canonicalReasonCode && Object.hasOwn(STOCK_HISTORY_CHANGE_META, canonicalReasonCode)) {
    return formatBaseStockHistoryReason(canonicalReasonCode, "");
  }
  const extraReasonForType =
    canonicalType && !cleanReason ? EXTRA_STOCK_HISTORY_REASONS.get(canonicalType) : undefined;
  if (extraReasonForType) {
    return extraReasonForType;
  }
  const base = formatBaseStockHistoryReason(canonicalType, cleanReason);
  if (typeof base === "string") {
    return base;
  }
  const fallback = formatBaseStockHistoryReason(canonicalType, "");
  return typeof fallback === "string" ? fallback : "Cập nhật tồn kho hệ thống";
}

export type ProductImportMode = "CREATE" | "UPSERT";

export type ProductImportJobWithMode = ProductImportJob & {
  mode?: ProductImportMode | string;
  updated_rows?: number;
};

export type ProductImportRowWithUpsert = Omit<ProductImportRow, "status"> & {
  status: ProductImportRowStatus | "UPDATED" | string;
  updated_product_id?: string;
};

export function validateProductImportMode(
  raw: unknown
):
  | { ok: true; value: ProductImportMode }
  | { ok: false; code: "INVALID_IMPORT_MODE"; error: string } {
  const clean = typeof raw === "string" ? raw.trim().toUpperCase() : "";
  if (!clean || clean === "CREATE") {
    return { ok: true, value: "CREATE" };
  }
  if (clean === "UPSERT") {
    return { ok: true, value: "UPSERT" };
  }
  return {
    ok: false,
    code: "INVALID_IMPORT_MODE",
    error: "Chế độ nhập tệp không hợp lệ. Chỉ hỗ trợ Thêm mới hoặc Cập nhật theo mã SKU.",
  };
}

export function getImportModeLabel(mode?: unknown): string {
  return typeof mode === "string" && mode.trim().toUpperCase() === "UPSERT"
    ? "Cập nhật theo mã SKU"
    : "Thêm mới";
}

export function translateProductImportRowErrorExtended(
  errorCode?: unknown,
  rawMessage?: unknown
): string {
  const cleanCode = typeof errorCode === "string" ? errorCode.trim().toUpperCase() : "";
  const cleanMessage = typeof rawMessage === "string" ? rawMessage : "";
  const upperMsg = cleanMessage.trim().toUpperCase();
  if (cleanCode === "STOCK_BELOW_RESERVED" || upperMsg.includes("STOCK_BELOW_RESERVED")) {
    return "Tồn kho mới không được nhỏ hơn số lượng đang được giữ cho đơn hàng.";
  }
  if (cleanCode === "INVALID_IMPORT_MODE" || upperMsg.includes("INVALID_IMPORT_MODE")) {
    return "Chế độ nhập tệp không hợp lệ.";
  }
  return translateProductImportRowError(cleanCode, cleanMessage);
}

export function translateProductImportErrorExtended(err: unknown, fallback: string): string {
  if (err && typeof err === "object") {
    const rec = err as { code?: unknown; message?: unknown };
    const code = typeof rec.code === "string" ? rec.code.trim().toUpperCase() : "";
    const msg = typeof rec.message === "string" ? rec.message : "";
    if (code === "INVALID_IMPORT_MODE" || msg.toUpperCase().includes("INVALID_IMPORT_MODE")) {
      return "Chế độ nhập tệp không hợp lệ. Chỉ hỗ trợ Thêm mới hoặc Cập nhật theo mã SKU.";
    }
    if (code === "STOCK_BELOW_RESERVED" || msg.toUpperCase().includes("STOCK_BELOW_RESERVED")) {
      return "Tồn kho mới không được nhỏ hơn số lượng đang được giữ cho đơn hàng.";
    }
  }
  return translateProductImportError(err, fallback);
}

/**
 * Safe wrapper over `IMPORT_ROW_STATUS_META` so unknown row statuses never leak raw enums.
 */
export function getImportRowStatusMeta(status: unknown): StockHistoryChangeMeta {
  const key = typeof status === "string" ? status.trim().toUpperCase() : "";
  if (key === "UPDATED") {
    return { label: "Đã cập nhật", tone: "pos" };
  }
  return key && Object.hasOwn(IMPORT_ROW_STATUS_META, key)
    ? IMPORT_ROW_STATUS_META[key]
    : { label: "Không xác định", tone: "neutral" };
}

const IMPORT_ERROR_COLUMN_LABELS: ReadonlyMap<string, string> = new Map<string, string>([
  ["INVALID_PRODUCT_NAME", "Tên sản phẩm"],
  ["INVALID_PRODUCT_TEXT", "Mô tả / ảnh sản phẩm"],
  ["INVALID_SKU_CODE", "Mã SKU"],
  ["DUPLICATE_SKU_IN_FILE", "Mã SKU"],
  ["DUPLICATE_SKU_IN_SHOP", "Mã SKU"],
  ["INVALID_SKU_TEXT", "Biến thể SKU"],
  ["INVALID_CATEGORY", "Danh mục"],
  ["CATEGORY_NOT_FOUND", "Danh mục"],
  ["PROHIBITED_CATEGORY", "Danh mục"],
  ["INVALID_PRICE", "Giá bán"],
  ["INVALID_STOCK", "Tồn kho"],
  ["STOCK_BELOW_RESERVED", "Tồn kho"],
  ["INVALID_WEIGHT", "Khối lượng"],
  ["INVALID_SLUG", "Đường dẫn"],
  ["DUPLICATE_SLUG", "Đường dẫn"],
  ["INVALID_ATTRIBUTES", "Thuộc tính"],
  ["BANNED_CONTENT", "Nội dung sản phẩm"],
  ["SHOP_SUSPENDED", "Trạng thái cửa hàng"],
]);

const IMPORT_MESSAGE_COLUMN_PATTERNS: ReadonlyArray<{ re: RegExp; column: string }> = [
  { re: /\bproduct_name\b/i, column: "Tên sản phẩm" },
  { re: /\bsku_code\b/i, column: "Mã SKU" },
  { re: /\bsku_name\b|\bvariant_name\b/i, column: "Biến thể SKU" },
  { re: /\bcategory_id\b|\bcategory\b/i, column: "Danh mục" },
  { re: /\bprice_vnd\b|\bprice\b/i, column: "Giá bán" },
  { re: /\bstock\b/i, column: "Tồn kho" },
  { re: /\bweight_grams\b|\bweight\b/i, column: "Khối lượng" },
  { re: /\bslug\b/i, column: "Đường dẫn" },
  { re: /\battributes(?:_json)?\b/i, column: "Thuộc tính" },
  { re: /\bimage(?:_urls?)?\b|\bdescription\b/i, column: "Mô tả / ảnh sản phẩm" },
];

export interface CsvImportRowErrorDetail {
  rowLabel: string;
  columnLabel: string;
  reason: string;
  summary: string;
}

/**
 * Formats a CSV import row failure into clear Vietnamese row number, affected column,
 * and human-readable reason (UC-S13).
 */
export function formatCsvImportRowErrorDetail(row: {
  row_number: number;
  error_code?: string | null;
  error_message?: string | null;
}): CsvImportRowErrorDetail {
  const rowNum =
    typeof row.row_number === "number" && Number.isFinite(row.row_number) && row.row_number > 0
      ? Math.trunc(row.row_number)
      : 0;
  const rowLabel = rowNum > 0 ? `Dòng ${rowNum}` : "Dòng dữ liệu";

  const cleanCode = typeof row.error_code === "string" ? row.error_code.trim().toUpperCase() : "";
  const rawMsg = typeof row.error_message === "string" ? row.error_message.trim() : "";

  let columnLabel = cleanCode ? (IMPORT_ERROR_COLUMN_LABELS.get(cleanCode) ?? "") : "";
  if (!columnLabel && rawMsg) {
    for (const pattern of IMPORT_MESSAGE_COLUMN_PATTERNS) {
      if (pattern.re.test(rawMsg)) {
        columnLabel = pattern.column;
        break;
      }
    }
  }
  if (!columnLabel) {
    columnLabel = "Dữ liệu dòng";
  }

  const reason = translateProductImportRowErrorExtended(cleanCode, rawMsg);
  return {
    rowLabel,
    columnLabel,
    reason,
    summary: `${rowLabel} · Cột ${columnLabel}: ${reason}`,
  };
}
