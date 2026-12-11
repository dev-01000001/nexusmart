// Pure state helpers for Seller Products (/seller/products).
// Zero I/O, zero DOM — safe for client components and Node unit tests.

import {
  IMPORT_ROW_STATUS_META,
  STOCK_HISTORY_CHANGE_META,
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
import type { GwSellerProduct, GwSellerSku } from "./sellerApiTypes.ts";

export function buildSellerProductsListContextKey(input: {
  page: number;
  filter: SellerProductFilterKey | string;
  categoryId: string;
  keyword: string;
}): string {
  return `${Math.max(1, Math.trunc(input.page || 1))}|${input.filter}|${input.categoryId}|${input.keyword}`;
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

const STOCK_HISTORY_CHANGE_ALIASES: Readonly<Record<string, string>> = {
  ORDER_RESERVE: "RESERVE",
  STOCK_RESERVE: "RESERVE",
  ORDER_RELEASE: "RELEASE",
  CANCEL_RELEASE: "RELEASE",
  STOCK_RELEASE: "RELEASE",
  ORDER_CONFIRM: "CONFIRM",
  STOCK_CONFIRM: "CONFIRM",
  RETURN_RESTOCK: "RESTOCK",
  ORDER_RESTOCK: "RESTOCK",
  MANUAL_ADJUST: "MANUAL_UPDATE",
  MANUAL: "MANUAL_UPDATE",
  ADJUST: "MANUAL_UPDATE",
};

const EXTRA_STOCK_HISTORY_CHANGE_META: Readonly<Record<string, StockHistoryChangeMeta>> = {
  IMPORT_CREATE: { label: "Nhập từ tệp CSV", tone: "pos" },
  CSV_IMPORT: { label: "Nhập từ tệp CSV", tone: "pos" },
  INITIAL_STOCK: { label: "Khởi tạo tồn kho", tone: "neutral" },
  CREATE_SKU: { label: "Khởi tạo tồn kho", tone: "neutral" },
};

const EXTRA_STOCK_HISTORY_REASONS: Readonly<Record<string, string>> = {
  IMPORT_CREATE: "Khởi tạo tồn kho từ nhập hàng loạt CSV",
  CSV_IMPORT: "Khởi tạo tồn kho từ nhập hàng loạt CSV",
  INITIAL_STOCK: "Khởi tạo tồn kho biến thể",
  CREATE_SKU: "Khởi tạo tồn kho biến thể",
};

function normalizeStockHistoryChangeType(raw: string | null | undefined): string {
  const upper = (raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/^STOCK_CHANGE_TYPE_/, "");
  return STOCK_HISTORY_CHANGE_ALIASES[upper] ?? upper;
}

/**
 * Resolves stock history `change_type` (including prefixed aliases like `ORDER_RESERVE`,
 * `RETURN_RESTOCK`, `MANUAL_ADJUST`) into a Vietnamese badge label and tone without
 * ever leaking raw enum codes into the UI (UC-S03).
 */
export function getStockHistoryChangeMeta(
  changeType: string | null | undefined
): StockHistoryChangeMeta {
  const canonical = normalizeStockHistoryChangeType(changeType);
  if (canonical && STOCK_HISTORY_CHANGE_META[canonical]) {
    return STOCK_HISTORY_CHANGE_META[canonical];
  }
  if (canonical && EXTRA_STOCK_HISTORY_CHANGE_META[canonical]) {
    return EXTRA_STOCK_HISTORY_CHANGE_META[canonical];
  }
  return { label: "Biến động khác", tone: "neutral" };
}

/**
 * Translates stock history reason strings (including raw enum codes such as `ORDER_RESERVE`)
 * into Vietnamese using the shared `formatStockHistoryReason` helper (UC-S03).
 */
export function formatStockHistoryReason(
  changeType?: string | null,
  rawReason?: string | null
): string {
  const canonicalType = normalizeStockHistoryChangeType(changeType);
  const cleanReason = (rawReason ?? "").trim();
  const canonicalReasonCode = cleanReason ? normalizeStockHistoryChangeType(cleanReason) : "";

  if (canonicalReasonCode && EXTRA_STOCK_HISTORY_REASONS[canonicalReasonCode]) {
    return EXTRA_STOCK_HISTORY_REASONS[canonicalReasonCode];
  }
  if (canonicalReasonCode && STOCK_HISTORY_CHANGE_META[canonicalReasonCode]) {
    return formatBaseStockHistoryReason(canonicalReasonCode, "");
  }
  if (canonicalType && EXTRA_STOCK_HISTORY_REASONS[canonicalType] && !cleanReason) {
    return EXTRA_STOCK_HISTORY_REASONS[canonicalType];
  }
  return formatBaseStockHistoryReason(canonicalType, cleanReason);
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
    error:
      "Chế độ nhập tệp không hợp lệ. Chỉ hỗ trợ Thêm mới (CREATE) hoặc Cập nhật theo mã SKU (UPSERT).",
  };
}

export function getImportModeLabel(mode?: string | null): string {
  return (mode ?? "").trim().toUpperCase() === "UPSERT" ? "Cập nhật theo mã SKU" : "Thêm mới";
}

export function translateProductImportRowErrorExtended(
  errorCode?: string | null,
  rawMessage?: string | null
): string {
  const cleanCode = (errorCode ?? "").trim().toUpperCase();
  const upperMsg = (rawMessage ?? "").trim().toUpperCase();
  if (cleanCode === "STOCK_BELOW_RESERVED" || upperMsg.includes("STOCK_BELOW_RESERVED")) {
    return "Tồn kho mới không được nhỏ hơn số lượng đang được giữ cho đơn hàng.";
  }
  if (cleanCode === "INVALID_IMPORT_MODE" || upperMsg.includes("INVALID_IMPORT_MODE")) {
    return "Chế độ nhập tệp không hợp lệ.";
  }
  return translateProductImportRowError(cleanCode, rawMessage);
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
export function getImportRowStatusMeta(status: string | null | undefined): StockHistoryChangeMeta {
  const key = (status ?? "").trim().toUpperCase();
  if (key === "UPDATED") {
    return { label: "Đã cập nhật", tone: "pos" };
  }
  return IMPORT_ROW_STATUS_META[key] ?? { label: "Không xác định", tone: "neutral" };
}

const IMPORT_ERROR_COLUMN_LABELS: Readonly<Record<string, string>> = {
  INVALID_PRODUCT_NAME: "Tên sản phẩm (product_name)",
  INVALID_PRODUCT_TEXT: "Mô tả / ảnh sản phẩm",
  INVALID_SKU_CODE: "Mã SKU (sku_code)",
  DUPLICATE_SKU_IN_FILE: "Mã SKU (sku_code)",
  DUPLICATE_SKU_IN_SHOP: "Mã SKU (sku_code)",
  INVALID_SKU_TEXT: "Phân loại SKU (sku_name)",
  INVALID_CATEGORY: "Danh mục (category_id)",
  CATEGORY_NOT_FOUND: "Danh mục (category_id)",
  PROHIBITED_CATEGORY: "Danh mục (category_id)",
  INVALID_PRICE: "Giá bán (price_vnd)",
  INVALID_STOCK: "Tồn kho (stock)",
  STOCK_BELOW_RESERVED: "Tồn kho (stock)",
  INVALID_WEIGHT: "Khối lượng (weight_grams)",
  INVALID_SLUG: "Đường dẫn (slug)",
  DUPLICATE_SLUG: "Đường dẫn (slug)",
  INVALID_ATTRIBUTES: "Thuộc tính (attributes)",
  BANNED_CONTENT: "Nội dung sản phẩm",
  SHOP_SUSPENDED: "Trạng thái cửa hàng",
};

const IMPORT_MESSAGE_COLUMN_PATTERNS: ReadonlyArray<{ re: RegExp; column: string }> = [
  { re: /\bproduct_name\b/i, column: "Tên sản phẩm (product_name)" },
  { re: /\bsku_code\b/i, column: "Mã SKU (sku_code)" },
  { re: /\bsku_name\b|\bvariant_name\b/i, column: "Phân loại SKU (sku_name)" },
  { re: /\bcategory_id\b|\bcategory\b/i, column: "Danh mục (category_id)" },
  { re: /\bprice_vnd\b|\bprice\b/i, column: "Giá bán (price_vnd)" },
  { re: /\bstock\b/i, column: "Tồn kho (stock)" },
  { re: /\bweight_grams\b|\bweight\b/i, column: "Khối lượng (weight_grams)" },
  { re: /\bslug\b/i, column: "Đường dẫn (slug)" },
  { re: /\battributes(?:_json)?\b/i, column: "Thuộc tính (attributes)" },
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

  const cleanCode = (row.error_code ?? "").trim().toUpperCase();
  const rawMsg = (row.error_message ?? "").trim();

  let columnLabel = cleanCode ? (IMPORT_ERROR_COLUMN_LABELS[cleanCode] ?? "") : "";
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
