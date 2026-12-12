// Pure validation, query, formatting, and CRM normalization helpers for Seller Customers (W2-A).
// Keep this module free of React or Next.js server imports so unit tests can import it directly.
import type {
  GatewayOrderAddressSnapshot,
  GatewayShopCustomerSortBy,
  GatewayUpdateShopCustomerCRMRequest,
} from "@/lib/gateway-types";

export const SELLER_CUSTOMERS_PAGE_SIZE = 20;
export const SELLER_CUSTOMERS_MAX_PAGE_SIZE = 100;
export const SELLER_CUSTOMER_ORDERS_PAGE_SIZE = 10;
export const SELLER_CUSTOMER_ORDERS_MAX_PAGE_SIZE = 50;

export const CUSTOMER_NOTE_MAX_RUNES = 2000;
export const CUSTOMER_MAX_TAGS = 20;
export const CUSTOMER_TAG_MAX_RUNES = 32;
export const CUSTOMER_KEYWORD_MAX_RUNES = 100;

export const DEFAULT_CUSTOMER_SORT: GatewayShopCustomerSortBy = "last_order_desc";

export interface CustomerSortOption {
  value: GatewayShopCustomerSortBy;
  label: string;
}

export const CUSTOMER_SORT_OPTIONS: readonly CustomerSortOption[] = [
  { value: "last_order_desc", label: "Mua gần nhất" },
  { value: "total_spent_desc", label: "Chi tiêu cao nhất" },
  { value: "orders_count_desc", label: "Nhiều đơn nhất" },
  { value: "first_order_desc", label: "Khách mới nhất" },
];

const VALID_SORT_SET = new Set<string>(CUSTOMER_SORT_OPTIONS.map((o) => o.value));
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const NON_NEG_INT_RE = /^\d+$/;
const INT32_MAX = 2_147_483_647;

/** Counts Unicode code points (matches Go `utf8.RuneCountInString`). */
export function countRunes(input: string): number {
  return Array.from(input).length;
}

export function isValidCustomerSortBy(raw: unknown): raw is GatewayShopCustomerSortBy {
  return typeof raw === "string" && VALID_SORT_SET.has(raw.trim());
}

export function normalizeCustomerSortBy(raw: string | null | undefined): GatewayShopCustomerSortBy {
  const trimmed = (raw ?? "").trim();
  return isValidCustomerSortBy(trimmed) ? trimmed : DEFAULT_CUSTOMER_SORT;
}

export type CustomerValidationResult<T> =
  { ok: true; value: T } | { ok: false; code: string; message: string };

/**
 * Validates customer search keyword matching `services/order/internal/service/shop_customers.go`:
 * allows customer display name or exact 4 trailing phone digits; rejects full phone numbers (> 4 digits).
 */
export function validateCustomerKeyword(raw: string): CustomerValidationResult<string> {
  const kw = raw.trim();
  if (!kw) {
    return { ok: true, value: "" };
  }
  if (kw.includes("\u0000") || countRunes(kw) > CUSTOMER_KEYWORD_MAX_RUNES) {
    return {
      ok: false,
      code: "INVALID_CUSTOMER_KEYWORD",
      message: `Từ khóa tìm kiếm tối đa ${CUSTOMER_KEYWORD_MAX_RUNES} ký tự và không chứa ký tự không hợp lệ.`,
    };
  }
  let digits = 0;
  let phoneLike = true;
  for (const ch of kw) {
    if (ch >= "0" && ch <= "9") {
      digits += 1;
    } else if (!" +-.()".includes(ch)) {
      phoneLike = false;
      break;
    }
  }
  if (phoneLike && digits > 4) {
    return {
      ok: false,
      code: "INVALID_CUSTOMER_KEYWORD_PHONE",
      message: "Chỉ hỗ trợ tìm theo tên khách hàng hoặc 4 chữ số cuối của số điện thoại.",
    };
  }
  return { ok: true, value: kw };
}

/**
 * Strictly parses a non-negative integer query param (`min_spent_vnd`, `min_orders`).
 * Empty / omitted returns `{ ok: true, value: undefined }`.
 */
export function parseNonNegativeIntQuery(
  raw: string | null | undefined,
  max = Number.MAX_SAFE_INTEGER
): { ok: true; value?: number } | { ok: false } {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) {
    return { ok: true, value: undefined };
  }
  if (!NON_NEG_INT_RE.test(trimmed)) {
    return { ok: false };
  }
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num) || num < 0 || num > max) {
    return { ok: false };
  }
  return { ok: true, value: num };
}

/**
 * Parses a positive pagination page number (`>= 1`, capped at int32).
 * Invalid or non-positive values fall back to `1` unless overflow occurs.
 */
export function parsePageQuery(
  raw: string | null | undefined,
  fallback = 1
): { ok: true; value: number } | { ok: false } {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) {
    return { ok: true, value: fallback };
  }
  if (/^-\d+$/.test(trimmed)) {
    return { ok: true, value: 1 };
  }
  if (!NON_NEG_INT_RE.test(trimmed)) {
    return { ok: true, value: fallback };
  }
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num) || num > INT32_MAX) {
    return { ok: false };
  }
  return { ok: true, value: num <= 0 ? 1 : num };
}

/**
 * Clamps page_size to `[1, maxSize]` per contract §9.5 (overflow clamps, does not 400).
 */
export function parseClampedPageSize(
  raw: string | null | undefined,
  defaultSize: number,
  maxSize: number
): number {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return defaultSize;
  if (!NON_NEG_INT_RE.test(trimmed)) return defaultSize;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num > maxSize) return maxSize;
  if (num <= 0) return defaultSize;
  return Math.trunc(num);
}

/** Parses user-entered VND threshold in filter inputs (allows dots/spaces as thousand separators). */
export function parseVndFilterInput(raw: string): CustomerValidationResult<number | undefined> {
  const cleaned = raw.trim().replace(/[.\s,₫]/g, "");
  if (!cleaned) {
    return { ok: true, value: undefined };
  }
  if (!NON_NEG_INT_RE.test(cleaned)) {
    return {
      ok: false,
      code: "INVALID_MIN_SPENT",
      message: "Chi tiêu tối thiểu phải là số nguyên không âm (₫).",
    };
  }
  const value = Number(cleaned);
  if (!Number.isSafeInteger(value) || value < 0) {
    return {
      ok: false,
      code: "INVALID_MIN_SPENT",
      message: "Chi tiêu tối thiểu vượt quá giới hạn cho phép.",
    };
  }
  return { ok: true, value };
}

/** Parses user-entered minimum order count in filter inputs. */
export function parseMinOrdersFilterInput(
  raw: string
): CustomerValidationResult<number | undefined> {
  const cleaned = raw.trim();
  if (!cleaned) {
    return { ok: true, value: undefined };
  }
  if (!NON_NEG_INT_RE.test(cleaned)) {
    return {
      ok: false,
      code: "INVALID_MIN_ORDERS",
      message: "Số đơn tối thiểu phải là số nguyên không âm.",
    };
  }
  const value = Number(cleaned);
  if (!Number.isSafeInteger(value) || value < 0 || value > INT32_MAX) {
    return {
      ok: false,
      code: "INVALID_MIN_ORDERS",
      message: "Số đơn tối thiểu vượt quá giới hạn cho phép.",
    };
  }
  return { ok: true, value };
}

export function validateCustomerNote(raw: unknown): CustomerValidationResult<string> {
  if (typeof raw !== "string") {
    return {
      ok: false,
      code: "INVALID_CUSTOMER_NOTE",
      message: "Ghi chú không đúng định dạng.",
    };
  }
  const note = raw.trim();
  if (note.includes("\u0000")) {
    return {
      ok: false,
      code: "INVALID_CUSTOMER_NOTE",
      message: "Ghi chú chứa ký tự không hợp lệ.",
    };
  }
  if (countRunes(note) > CUSTOMER_NOTE_MAX_RUNES) {
    return {
      ok: false,
      code: "INVALID_CUSTOMER_NOTE",
      message: `Ghi chú tối đa ${CUSTOMER_NOTE_MAX_RUNES.toLocaleString("vi-VN")} ký tự.`,
    };
  }
  return { ok: true, value: note };
}

export function normalizeCustomerTag(raw: unknown): CustomerValidationResult<string> {
  if (typeof raw !== "string") {
    return {
      ok: false,
      code: "INVALID_CUSTOMER_TAG",
      message: "Nhãn không đúng định dạng.",
    };
  }
  const tag = raw.trim().toLowerCase();
  const len = countRunes(tag);
  if (len < 1 || len > CUSTOMER_TAG_MAX_RUNES) {
    return {
      ok: false,
      code: "INVALID_CUSTOMER_TAG",
      message: `Mỗi nhãn dài từ 1 đến ${CUSTOMER_TAG_MAX_RUNES} ký tự.`,
    };
  }
  if (CONTROL_CHAR_RE.test(tag)) {
    return {
      ok: false,
      code: "INVALID_CUSTOMER_TAG",
      message: "Nhãn chứa ký tự không hợp lệ.",
    };
  }
  return { ok: true, value: tag };
}

export function normalizeCustomerTags(raw: unknown): CustomerValidationResult<string[]> {
  if (!Array.isArray(raw)) {
    return {
      ok: false,
      code: "INVALID_CUSTOMER_TAGS",
      message: "Danh sách nhãn không đúng định dạng.",
    };
  }
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const res = normalizeCustomerTag(item);
    if (!res.ok) {
      return {
        ok: false,
        code: "INVALID_CUSTOMER_TAGS",
        message: res.message,
      };
    }
    if (seen.has(res.value)) continue;
    seen.add(res.value);
    out.push(res.value);
  }
  if (out.length > CUSTOMER_MAX_TAGS) {
    return {
      ok: false,
      code: "TOO_MANY_CUSTOMER_TAGS",
      message: `Tối đa ${CUSTOMER_MAX_TAGS} nhãn cho mỗi khách hàng.`,
    };
  }
  return { ok: true, value: out };
}

/**
 * Merges comma-separated pending tag input into an existing tag list, normalizing and deduplicating.
 */
export function mergePendingTagInput(
  existingTags: readonly string[],
  pendingInput: string
): CustomerValidationResult<string[]> {
  const parts = pendingInput
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) {
    return normalizeCustomerTags([...existingTags]);
  }
  return normalizeCustomerTags([...existingTags, ...parts]);
}

export function areTagListsEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Validates PATCH `/api/seller/customers/[buyerId]` request body (at least one of `note` or `tags`).
 */
export function validateUpdateCustomerCRMBody(
  raw: unknown
): CustomerValidationResult<GatewayUpdateShopCustomerCRMRequest> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      ok: false,
      code: "INVALID_CRM_EMPTY",
      message: "Cần cập nhật ít nhất ghi chú hoặc nhãn.",
    };
  }
  const obj = raw as Record<string, unknown>;
  const hasNote = obj.note !== undefined;
  const hasTags = obj.tags !== undefined;
  if (!hasNote && !hasTags) {
    return {
      ok: false,
      code: "INVALID_CRM_EMPTY",
      message: "Cần cập nhật ít nhất ghi chú hoặc nhãn.",
    };
  }

  const payload: GatewayUpdateShopCustomerCRMRequest = {};
  if (hasNote) {
    const noteRes = validateCustomerNote(obj.note);
    if (!noteRes.ok) return noteRes;
    payload.note = noteRes.value;
  }
  if (hasTags) {
    const tagsRes = normalizeCustomerTags(obj.tags);
    if (!tagsRes.ok) return tagsRes;
    payload.tags = tagsRes.value;
  }
  return { ok: true, value: payload };
}

export interface SellerCustomersQueryInput {
  keyword?: string;
  tag?: string;
  minSpentVnd?: number;
  minOrders?: number;
  sortBy?: GatewayShopCustomerSortBy;
  page?: number;
  pageSize?: number;
}

/** Builds clean query string for `/api/seller/customers`. */
export function buildSellerCustomersQuery(params: SellerCustomersQueryInput): string {
  const sp = new URLSearchParams();
  const kw = (params.keyword ?? "").trim();
  if (kw) sp.set("keyword", kw);
  const tag = (params.tag ?? "").trim().toLowerCase();
  if (tag) sp.set("tag", tag);
  if (typeof params.minSpentVnd === "number" && params.minSpentVnd > 0) {
    sp.set("min_spent_vnd", String(Math.trunc(params.minSpentVnd)));
  }
  if (typeof params.minOrders === "number" && params.minOrders > 0) {
    sp.set("min_orders", String(Math.trunc(params.minOrders)));
  }
  if (params.sortBy && isValidCustomerSortBy(params.sortBy)) {
    sp.set("sort_by", params.sortBy);
  }
  if (typeof params.page === "number" && params.page > 0) {
    sp.set("page", String(Math.trunc(params.page)));
  }
  if (typeof params.pageSize === "number" && params.pageSize > 0) {
    sp.set(
      "page_size",
      String(Math.min(SELLER_CUSTOMERS_MAX_PAGE_SIZE, Math.trunc(params.pageSize)))
    );
  }
  return sp.toString();
}

/** Formats a customer shipping address snapshot into a concise comma-separated Vietnamese string. */
export function formatCustomerAddress(
  addr: GatewayOrderAddressSnapshot | null | undefined
): string {
  if (!addr) return "";
  return [addr.street_address, addr.ward_name, addr.province_name]
    .map((part) => (part ?? "").trim())
    .filter(Boolean)
    .join(", ");
}

/** Formats a short locality string (`Phường/Xã, Tỉnh/TP` or `Tỉnh/TP`) for dense table rows. */
export function formatCustomerLocality(
  addr: GatewayOrderAddressSnapshot | null | undefined
): string {
  if (!addr) return "";
  return [addr.ward_name, addr.province_name]
    .map((part) => (part ?? "").trim())
    .filter(Boolean)
    .join(", ");
}

/** Builds a compact pagination page-number list with endpoints and window around current page. */
export function buildCustomerPaginationWindow(current: number, totalPages: number): number[] {
  if (totalPages <= 1) return totalPages === 1 ? [1] : [];
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages = new Set<number>([1, totalPages, current]);
  for (let delta = -1; delta <= 1; delta += 1) {
    const p = current + delta;
    if (p > 1 && p < totalPages) pages.add(p);
  }
  return Array.from(pages).sort((a, b) => a - b);
}
