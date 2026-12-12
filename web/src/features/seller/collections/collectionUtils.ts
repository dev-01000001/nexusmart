// Pure validation, formatting, category-tree, and BFF payload helpers for Wave 2 Collections (W2-B).
// Zero React or server-only imports so both BFF routes, client UI, and `node --test` can import it.
import type {
  GatewayCollectionRuleMatch,
  GatewayCollectionSmartRules,
  GatewayCollectionSortOrder,
  GatewayCollectionType,
  GatewayCreateCollectionRequest,
  GatewayUpdateCollectionRequest,
} from "../../../lib/gateway-types";
import { isValidResourceId } from "../sellerValidation.ts";

export const MAX_COLLECTIONS_PER_SHOP = 100;
export const MAX_COLLECTION_MANUAL_PRODUCTS = 200;
export const MAX_COLLECTION_CATEGORY_IDS = 20;
export const MAX_COLLECTION_TITLE_LEN = 120;
export const MAX_COLLECTION_SLUG_LEN = 80;
export const MAX_COLLECTION_DESCRIPTION_LEN = 1000;
export const MAX_COLLECTION_COVER_URL_LEN = 500;
export const MAX_COLLECTION_KEYWORD_LEN = 120;

const COLLECTION_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const MEDIA_SHOP_IMAGE_RE =
  /^\/media\/shops\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{64}\.(jpg|png|webp)$/;
const STATIC_COLLECTION_IMAGE_RE =
  /^\/(?:banners|products|models)\/[A-Za-z0-9][A-Za-z0-9._-]*\.(?:jpg|jpeg|png|webp)$/i;

export const ALLOWED_COLLECTION_SORT_ORDERS: readonly GatewayCollectionSortOrder[] = [
  "MANUAL",
  "NEWEST",
  "PRICE_ASC",
  "PRICE_DESC",
  "RATING_DESC",
];

export const ALLOWED_COLLECTION_SORT_BY_QUERY = new Set<string>([
  "manual",
  "newest",
  "price_asc",
  "price_desc",
  "rating_desc",
]);

export interface CollectionSortOption {
  value: GatewayCollectionSortOrder;
  queryValue: string;
  label: string;
}

export const COLLECTION_SORT_OPTIONS: readonly CollectionSortOption[] = [
  { value: "MANUAL", queryValue: "manual", label: "Thứ tự thủ công" },
  { value: "NEWEST", queryValue: "newest", label: "Mới nhất" },
  { value: "PRICE_ASC", queryValue: "price_asc", label: "Giá tăng dần" },
  { value: "PRICE_DESC", queryValue: "price_desc", label: "Giá giảm dần" },
  { value: "RATING_DESC", queryValue: "rating_desc", label: "Đánh giá cao nhất" },
];

export function getCollectionSortOptions(
  type: GatewayCollectionType | string
): CollectionSortOption[] {
  const isSmart = String(type).toUpperCase() === "SMART";
  if (isSmart) {
    return COLLECTION_SORT_OPTIONS.filter((opt) => opt.value !== "MANUAL");
  }
  return [...COLLECTION_SORT_OPTIONS];
}

export function normalizeCollectionType(raw: unknown): GatewayCollectionType | null {
  if (typeof raw !== "string") return null;
  const upper = raw.trim().toUpperCase();
  if (upper === "MANUAL") return "MANUAL";
  if (upper === "SMART") return "SMART";
  return null;
}

export function normalizeCollectionRuleMatch(raw: unknown): GatewayCollectionRuleMatch | null {
  if (typeof raw !== "string") return null;
  const upper = raw.trim().toUpperCase();
  if (upper === "ALL") return "ALL";
  if (upper === "ANY") return "ANY";
  return null;
}

export function normalizeCollectionSortOrder(raw: unknown): GatewayCollectionSortOrder | null {
  if (typeof raw !== "string") return null;
  const upper = raw.trim().toUpperCase() as GatewayCollectionSortOrder;
  return ALLOWED_COLLECTION_SORT_ORDERS.includes(upper) ? upper : null;
}

export function normalizeCollectionSortByQuery(raw: unknown, collectionType?: unknown): string {
  if (typeof raw !== "string") return "";
  const clean = raw.trim().toLowerCase();
  if (!ALLOWED_COLLECTION_SORT_BY_QUERY.has(clean)) return "";
  if (
    clean === "manual" &&
    typeof collectionType === "string" &&
    collectionType.trim().toUpperCase() === "SMART"
  ) {
    return "newest";
  }
  return clean;
}

export function slugifyCollectionTitle(input: string): string {
  const base = input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (base.length <= MAX_COLLECTION_SLUG_LEN) return base;
  return base.slice(0, MAX_COLLECTION_SLUG_LEN).replace(/-+$/g, "");
}

export function isValidCollectionSlug(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  const clean = raw.trim();
  return (
    clean.length >= 1 && clean.length <= MAX_COLLECTION_SLUG_LEN && COLLECTION_SLUG_RE.test(clean)
  );
}

/** Safely decodes a route slug segment without throwing URIError on malformed percent-encoding. */
export function safeDecodeSlugParam(raw: unknown): string {
  if (typeof raw !== "string" || !raw) return "";
  try {
    return decodeURIComponent(raw).trim().toLowerCase();
  } catch {
    return "";
  }
}

/**
 * Matches contract §3.2 & §9.1: empty string, shop-owned `/media/shops/<uuid>/<sha256>.(jpg|png|webp)`,
 * or single-segment static `/banners/`, `/products/`, `/models/` image. External URLs are rejected.
 */
export function validateCollectionCoverImageUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > MAX_COLLECTION_COVER_URL_LEN) {
    return `Đường dẫn ảnh bìa không vượt quá ${MAX_COLLECTION_COVER_URL_LEN} ký tự.`;
  }
  if (
    CONTROL_CHAR_RE.test(trimmed) ||
    trimmed.includes("..") ||
    trimmed.includes("\\") ||
    trimmed.includes("//") ||
    trimmed.includes("?") ||
    trimmed.includes("#") ||
    trimmed.includes("%")
  ) {
    return "Đường dẫn ảnh bìa chứa ký tự không hợp lệ.";
  }
  if (MEDIA_SHOP_IMAGE_RE.test(trimmed) || STATIC_COLLECTION_IMAGE_RE.test(trimmed)) {
    return null;
  }
  return "Ảnh bìa chỉ hỗ trợ ảnh đã tải lên (/media/shops/...) hoặc ảnh tĩnh hợp lệ (/banners/..., /products/..., /models/...).";
}

export function parseCollectionPriceVndInput(
  raw: string
): { ok: true; value: number } | { ok: false; message: string } {
  const clean = raw.trim().replace(/[.\s]/g, "");
  if (!clean) {
    return { ok: true, value: 0 };
  }
  if (!/^\d+$/.test(clean)) {
    return { ok: false, message: "Giá phải là số nguyên không âm (₫)." };
  }
  const num = Number(clean);
  if (!Number.isSafeInteger(num) || num < 0) {
    return { ok: false, message: "Giá vượt quá giới hạn cho phép." };
  }
  return { ok: true, value: num };
}

export function moveItemInList<T>(list: readonly T[], index: number, delta: -1 | 1): T[] {
  const target = index + delta;
  if (index < 0 || index >= list.length || target < 0 || target >= list.length) {
    return [...list];
  }
  const next = [...list];
  const [item] = next.splice(index, 1);
  next.splice(target, 0, item);
  return next;
}

export interface CategoryTreeInput {
  id: string;
  name: string;
  slug: string;
  parent_id?: string;
  sort_order?: number;
}

export interface FlattenedCategoryNode {
  id: string;
  name: string;
  slug: string;
  parentId: string;
  depth: number;
  hasChildren: boolean;
  pathLabel: string;
}

/** Builds a cycle-safe, depth-annotated flat category tree sorted by `sort_order` then Vietnamese name. */
export function buildCategoryTree(
  categories: readonly CategoryTreeInput[]
): FlattenedCategoryNode[] {
  const byId = new Map<string, CategoryTreeInput>();
  for (const cat of categories) {
    if (cat.id) byId.set(cat.id, cat);
  }

  const childrenMap = new Map<string, CategoryTreeInput[]>();
  const roots: CategoryTreeInput[] = [];
  for (const cat of categories) {
    if (!cat.id) continue;
    const pid = (cat.parent_id ?? "").trim();
    if (pid && pid !== cat.id && byId.has(pid)) {
      const bucket = childrenMap.get(pid) ?? [];
      bucket.push(cat);
      childrenMap.set(pid, bucket);
    } else {
      roots.push(cat);
    }
  }

  const sortSiblings = (arr: CategoryTreeInput[]) =>
    arr.sort((a, b) => {
      const orderDiff = (a.sort_order ?? 0) - (b.sort_order ?? 0);
      if (orderDiff !== 0) return orderDiff;
      return a.name.localeCompare(b.name, "vi");
    });

  sortSiblings(roots);
  for (const bucket of childrenMap.values()) {
    sortSiblings(bucket);
  }

  const out: FlattenedCategoryNode[] = [];
  const visited = new Set<string>();

  const walk = (node: CategoryTreeInput, depth: number, trail: string[]) => {
    if (visited.has(node.id)) return;
    visited.add(node.id);
    const children = childrenMap.get(node.id) ?? [];
    const nextTrail = [...trail, node.name];
    out.push({
      id: node.id,
      name: node.name,
      slug: node.slug,
      parentId: (node.parent_id ?? "").trim(),
      depth,
      hasChildren: children.length > 0,
      pathLabel: nextTrail.join(" / "),
    });
    for (const child of children) {
      walk(child, depth + 1, nextTrail);
    }
  };

  for (const root of roots) {
    walk(root, 0, []);
  }
  // Include any cyclic orphans safely at root level so no category disappears.
  for (const cat of categories) {
    if (cat.id && !visited.has(cat.id)) {
      walk(cat, 0, []);
    }
  }

  return out;
}

export interface CollectionFormValues {
  title: string;
  slug: string;
  description: string;
  coverImageUrl: string;
  type: GatewayCollectionType;
  sortOrder: GatewayCollectionSortOrder;
  isVisible: boolean;
  position: string;
  manualProductIds: string[];
  smartMatch: GatewayCollectionRuleMatch;
  smartCategoryIds: string[];
  smartMinPriceInput: string;
  smartMaxPriceInput: string;
  smartInStockOnly: boolean;
}

export type CollectionFormFieldKey =
  | "title"
  | "slug"
  | "description"
  | "coverImageUrl"
  | "position"
  | "manualProductIds"
  | "smartRules"
  | "smartCategoryIds"
  | "smartMinPrice"
  | "smartMaxPrice";

export type CollectionFormErrors = Partial<Record<CollectionFormFieldKey, string>>;

export function validateCollectionForm(values: CollectionFormValues): {
  valid: boolean;
  errors: CollectionFormErrors;
  minPriceVnd: number;
  maxPriceVnd: number;
  position: number;
} {
  const errors: CollectionFormErrors = {};
  const title = values.title.trim();
  const slug = values.slug.trim();
  const description = values.description.trim();
  const coverUrl = values.coverImageUrl.trim();

  if (!title) {
    errors.title = "Vui lòng nhập tên bộ sưu tập.";
  } else if (title.length > MAX_COLLECTION_TITLE_LEN) {
    errors.title = `Tên bộ sưu tập không vượt quá ${MAX_COLLECTION_TITLE_LEN} ký tự.`;
  } else if (CONTROL_CHAR_RE.test(title)) {
    errors.title = "Tên bộ sưu tập chứa ký tự không hợp lệ.";
  }

  if (slug) {
    if (slug.length > MAX_COLLECTION_SLUG_LEN || !COLLECTION_SLUG_RE.test(slug)) {
      errors.slug =
        "Đường dẫn chỉ gồm chữ thường không dấu (a–z), số (0–9) và dấu gạch ngang (-), tối đa 80 ký tự.";
    }
  }

  if (description.length > MAX_COLLECTION_DESCRIPTION_LEN) {
    errors.description = `Mô tả không vượt quá ${MAX_COLLECTION_DESCRIPTION_LEN} ký tự.`;
  }

  const coverErr = validateCollectionCoverImageUrl(coverUrl);
  if (coverErr) {
    errors.coverImageUrl = coverErr;
  }

  const rawPos = values.position.trim();
  let position = 0;
  if (rawPos) {
    if (!/^\d+$/.test(rawPos)) {
      errors.position = "Thứ tự ưu tiên phải là số nguyên không âm.";
    } else {
      const parsedPos = Number(rawPos);
      if (!Number.isSafeInteger(parsedPos) || parsedPos < 0 || parsedPos > 1_000_000) {
        errors.position = "Thứ tự ưu tiên phải từ 0 đến 1.000.000.";
      } else {
        position = parsedPos;
      }
    }
  }

  let minPriceVnd = 0;
  let maxPriceVnd = 0;

  if (values.type === "MANUAL") {
    if (values.manualProductIds.length > MAX_COLLECTION_MANUAL_PRODUCTS) {
      errors.manualProductIds = `Bộ sưu tập thủ công chứa tối đa ${MAX_COLLECTION_MANUAL_PRODUCTS} sản phẩm.`;
    }
  } else {
    if (values.smartCategoryIds.length > MAX_COLLECTION_CATEGORY_IDS) {
      errors.smartCategoryIds = `Chọn tối đa ${MAX_COLLECTION_CATEGORY_IDS} danh mục.`;
    }
    const minRes = parseCollectionPriceVndInput(values.smartMinPriceInput);
    if (!minRes.ok) {
      errors.smartMinPrice = minRes.message;
    } else {
      minPriceVnd = minRes.value;
    }
    const maxRes = parseCollectionPriceVndInput(values.smartMaxPriceInput);
    if (!maxRes.ok) {
      errors.smartMaxPrice = maxRes.message;
    } else {
      maxPriceVnd = maxRes.value;
    }
    if (minRes.ok && maxRes.ok && minPriceVnd > 0 && maxPriceVnd > 0 && minPriceVnd > maxPriceVnd) {
      errors.smartMaxPrice = "Giá tối đa phải lớn hơn hoặc bằng giá tối thiểu.";
    }
    const hasCondition =
      values.smartCategoryIds.length > 0 ||
      minPriceVnd > 0 ||
      maxPriceVnd > 0 ||
      values.smartInStockOnly;
    if (!hasCondition) {
      errors.smartRules =
        "Vui lòng thiết lập ít nhất một điều kiện (danh mục, khoảng giá hoặc còn hàng).";
    }
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    minPriceVnd,
    maxPriceVnd,
    position,
  };
}

export function buildCreateCollectionPayload(
  values: CollectionFormValues,
  parsed: { minPriceVnd: number; maxPriceVnd: number; position: number }
): GatewayCreateCollectionRequest {
  const payload: GatewayCreateCollectionRequest = {
    title: values.title.trim(),
    slug: values.slug.trim(),
    description: values.description.trim(),
    cover_image_url: values.coverImageUrl.trim(),
    type: values.type,
    sort_order:
      values.type === "SMART" && values.sortOrder === "MANUAL" ? "NEWEST" : values.sortOrder,
    is_visible: values.isVisible,
    position: parsed.position,
  };
  if (values.type === "MANUAL") {
    payload.manual_product_ids = [...values.manualProductIds];
  } else {
    payload.smart_rules = {
      match: values.smartMatch,
      category_ids: [...values.smartCategoryIds],
      min_price_vnd: parsed.minPriceVnd,
      max_price_vnd: parsed.maxPriceVnd,
      in_stock_only: values.smartInStockOnly,
    };
  }
  return payload;
}

/**
 * Contract §9.5: PUT always sends full text fields (`title`, `slug`, `description`, `cover_image_url`)
 * so empty description/cover clears them explicitly. `smart_rules` is sent only for SMART collections.
 */
export function buildUpdateCollectionPayload(
  values: CollectionFormValues,
  parsed: { minPriceVnd: number; maxPriceVnd: number; position: number }
): GatewayUpdateCollectionRequest {
  const payload: GatewayUpdateCollectionRequest = {
    title: values.title.trim(),
    slug: values.slug.trim(),
    description: values.description.trim(),
    cover_image_url: values.coverImageUrl.trim(),
    sort_order:
      values.type === "SMART" && values.sortOrder === "MANUAL" ? "NEWEST" : values.sortOrder,
    is_visible: values.isVisible,
    position: parsed.position,
  };
  if (values.type === "SMART") {
    payload.smart_rules = {
      match: values.smartMatch,
      category_ids: [...values.smartCategoryIds],
      min_price_vnd: parsed.minPriceVnd,
      max_price_vnd: parsed.maxPriceVnd,
      in_stock_only: values.smartInStockOnly,
    };
  }
  return payload;
}

// --- BFF Route Request Parsers (shared by src/app/api/**/collections/** and unit tests) ---

export type BffParseResult<T> =
  { ok: true; data: T } | { ok: false; code: string; message: string };

function parseNonNegSafeInt(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === "") return 0;
  if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < 0) return null;
  return raw;
}

function parseSmartRulesBff(raw: unknown): BffParseResult<GatewayCollectionSmartRules> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      ok: false,
      code: "INVALID_SMART_RULES",
      message: "Điều kiện bộ sưu tập tự động chưa hợp lệ.",
    };
  }
  const obj = raw as Record<string, unknown>;
  const match =
    obj.match === undefined || obj.match === "" ? "ALL" : normalizeCollectionRuleMatch(obj.match);
  if (!match) {
    return {
      ok: false,
      code: "INVALID_SMART_RULES",
      message: "Quy tắc khớp điều kiện chỉ hỗ trợ tất cả hoặc bất kỳ.",
    };
  }
  const rawCategoryIds = obj.category_ids === undefined ? [] : obj.category_ids;
  if (!Array.isArray(rawCategoryIds)) {
    return {
      ok: false,
      code: "INVALID_SMART_RULES",
      message: "Danh sách danh mục điều kiện chưa hợp lệ.",
    };
  }
  const categoryIds: string[] = [];
  const seenCats = new Set<string>();
  for (const item of rawCategoryIds) {
    if (!isValidResourceId(item)) {
      return {
        ok: false,
        code: "INVALID_SMART_RULES",
        message: "Mã danh mục điều kiện không hợp lệ.",
      };
    }
    const clean = item.trim();
    if (!seenCats.has(clean)) {
      seenCats.add(clean);
      categoryIds.push(clean);
    }
  }
  if (categoryIds.length > MAX_COLLECTION_CATEGORY_IDS) {
    return {
      ok: false,
      code: "INVALID_SMART_RULES",
      message: `Bộ sưu tập tự động chọn tối đa ${MAX_COLLECTION_CATEGORY_IDS} danh mục.`,
    };
  }
  const minPrice = parseNonNegSafeInt(obj.min_price_vnd);
  const maxPrice = parseNonNegSafeInt(obj.max_price_vnd);
  if (minPrice === null || maxPrice === null) {
    return {
      ok: false,
      code: "INVALID_SMART_RULES",
      message: "Khoảng giá phải là số nguyên không âm (₫).",
    };
  }
  if (minPrice > 0 && maxPrice > 0 && minPrice > maxPrice) {
    return {
      ok: false,
      code: "INVALID_SMART_RULES",
      message: "Giá tối thiểu không được lớn hơn giá tối đa.",
    };
  }
  const inStockOnly = Boolean(obj.in_stock_only);
  if (categoryIds.length === 0 && minPrice === 0 && maxPrice === 0 && !inStockOnly) {
    return {
      ok: false,
      code: "INVALID_SMART_RULES",
      message: "Bộ sưu tập tự động cần ít nhất một điều kiện lọc.",
    };
  }
  return {
    ok: true,
    data: {
      match,
      category_ids: categoryIds,
      min_price_vnd: minPrice,
      max_price_vnd: maxPrice,
      in_stock_only: inStockOnly,
    },
  };
}

export function parseManualProductIdsBff(raw: unknown): BffParseResult<string[]> {
  if (!Array.isArray(raw)) {
    return {
      ok: false,
      code: "INVALID_PRODUCT_IDS",
      message: "Danh sách sản phẩm bộ sưu tập chưa hợp lệ.",
    };
  }
  if (raw.length > MAX_COLLECTION_MANUAL_PRODUCTS) {
    return {
      ok: false,
      code: "INVALID_PRODUCT_IDS",
      message: `Bộ sưu tập thủ công chứa tối đa ${MAX_COLLECTION_MANUAL_PRODUCTS} sản phẩm.`,
    };
  }
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!isValidResourceId(item)) {
      return {
        ok: false,
        code: "INVALID_PRODUCT_IDS",
        message: "Danh sách chứa mã sản phẩm không hợp lệ.",
      };
    }
    const clean = item.trim();
    if (seen.has(clean)) {
      return {
        ok: false,
        code: "INVALID_PRODUCT_IDS",
        message: "Danh sách sản phẩm bộ sưu tập không được trùng lặp.",
      };
    }
    seen.add(clean);
    ids.push(clean);
  }
  return { ok: true, data: ids };
}

export function parseCreateCollectionBffBody(
  raw: unknown
): BffParseResult<GatewayCreateCollectionRequest> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      ok: false,
      code: "INVALID_COLLECTION",
      message: "Thông tin bộ sưu tập chưa hợp lệ.",
    };
  }
  const obj = raw as Record<string, unknown>;
  const title = typeof obj.title === "string" ? obj.title.trim() : "";
  if (!title || title.length > MAX_COLLECTION_TITLE_LEN || CONTROL_CHAR_RE.test(title)) {
    return {
      ok: false,
      code: "INVALID_COLLECTION",
      message: `Tên bộ sưu tập cần từ 1 đến ${MAX_COLLECTION_TITLE_LEN} ký tự.`,
    };
  }
  const slug = typeof obj.slug === "string" ? obj.slug.trim() : "";
  if (slug && !isValidCollectionSlug(slug)) {
    return {
      ok: false,
      code: "INVALID_COLLECTION",
      message: "Đường dẫn bộ sưu tập chỉ gồm chữ thường không dấu, số và dấu gạch ngang.",
    };
  }
  const description = typeof obj.description === "string" ? obj.description.trim() : "";
  if (description.length > MAX_COLLECTION_DESCRIPTION_LEN) {
    return {
      ok: false,
      code: "INVALID_COLLECTION",
      message: `Mô tả bộ sưu tập không vượt quá ${MAX_COLLECTION_DESCRIPTION_LEN} ký tự.`,
    };
  }
  const coverImageUrl = typeof obj.cover_image_url === "string" ? obj.cover_image_url.trim() : "";
  const coverErr = validateCollectionCoverImageUrl(coverImageUrl);
  if (coverErr) {
    return { ok: false, code: "INVALID_COLLECTION", message: coverErr };
  }

  const type = normalizeCollectionType(obj.type);
  if (!type) {
    return {
      ok: false,
      code: "INVALID_COLLECTION",
      message: "Loại bộ sưu tập phải là Thủ công hoặc Tự động.",
    };
  }

  let sortOrder: GatewayCollectionSortOrder = type === "SMART" ? "NEWEST" : "MANUAL";
  if (typeof obj.sort_order === "string" && obj.sort_order.trim()) {
    const parsedSort = normalizeCollectionSortOrder(obj.sort_order);
    if (!parsedSort) {
      return {
        ok: false,
        code: "INVALID_COLLECTION",
        message: "Thứ tự sắp xếp sản phẩm không hợp lệ.",
      };
    }
    sortOrder = parsedSort;
  }

  const position = parseNonNegSafeInt(obj.position);
  if (position === null || position > 1_000_000) {
    return {
      ok: false,
      code: "INVALID_COLLECTION",
      message: "Thứ tự ưu tiên phải là số nguyên không âm.",
    };
  }

  // Contract §9.5: POST defaults is_visible = true when omitted.
  const isVisible = typeof obj.is_visible === "boolean" ? obj.is_visible : true;

  const body: GatewayCreateCollectionRequest = {
    title,
    slug,
    description,
    cover_image_url: coverImageUrl,
    type,
    sort_order: sortOrder,
    is_visible: isVisible,
    position,
  };

  if (type === "SMART") {
    const rules = parseSmartRulesBff(obj.smart_rules);
    if (!rules.ok) return rules;
    body.smart_rules = rules.data;
  } else if (obj.manual_product_ids !== undefined) {
    const prodIds = parseManualProductIdsBff(obj.manual_product_ids);
    if (!prodIds.ok) return prodIds;
    body.manual_product_ids = prodIds.data;
  }

  return { ok: true, data: body };
}

/**
 * Parses PUT /api/seller/collections/[id] body per contract §9.5:
 * always forwards `title`, `slug`, `description`, `cover_image_url`;
 * forwards `smart_rules`, `is_visible`, `position` strictly when present in body.
 */
export function parseUpdateCollectionBffBody(
  raw: unknown
): BffParseResult<GatewayUpdateCollectionRequest> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      ok: false,
      code: "INVALID_COLLECTION",
      message: "Thông tin cập nhật bộ sưu tập chưa hợp lệ.",
    };
  }
  const obj = raw as Record<string, unknown>;

  const title = typeof obj.title === "string" ? obj.title.trim() : "";
  if (title && (title.length > MAX_COLLECTION_TITLE_LEN || CONTROL_CHAR_RE.test(title))) {
    return {
      ok: false,
      code: "INVALID_COLLECTION",
      message: `Tên bộ sưu tập không vượt quá ${MAX_COLLECTION_TITLE_LEN} ký tự.`,
    };
  }
  const slug = typeof obj.slug === "string" ? obj.slug.trim() : "";
  if (slug && !isValidCollectionSlug(slug)) {
    return {
      ok: false,
      code: "INVALID_COLLECTION",
      message: "Đường dẫn bộ sưu tập chỉ gồm chữ thường không dấu, số và dấu gạch ngang.",
    };
  }
  const description = typeof obj.description === "string" ? obj.description.trim() : "";
  if (description.length > MAX_COLLECTION_DESCRIPTION_LEN) {
    return {
      ok: false,
      code: "INVALID_COLLECTION",
      message: `Mô tả bộ sưu tập không vượt quá ${MAX_COLLECTION_DESCRIPTION_LEN} ký tự.`,
    };
  }
  const coverImageUrl = typeof obj.cover_image_url === "string" ? obj.cover_image_url.trim() : "";
  const coverErr = validateCollectionCoverImageUrl(coverImageUrl);
  if (coverErr) {
    return { ok: false, code: "INVALID_COLLECTION", message: coverErr };
  }

  const body: GatewayUpdateCollectionRequest = {
    title,
    slug,
    description,
    cover_image_url: coverImageUrl,
  };

  if (typeof obj.sort_order === "string" && obj.sort_order.trim()) {
    const parsedSort = normalizeCollectionSortOrder(obj.sort_order);
    if (!parsedSort) {
      return {
        ok: false,
        code: "INVALID_COLLECTION",
        message: "Thứ tự sắp xếp sản phẩm không hợp lệ.",
      };
    }
    body.sort_order = parsedSort;
  }

  if ("smart_rules" in obj && obj.smart_rules !== undefined && obj.smart_rules !== null) {
    const rules = parseSmartRulesBff(obj.smart_rules);
    if (!rules.ok) return rules;
    body.smart_rules = rules.data;
  }

  if ("is_visible" in obj && obj.is_visible !== undefined) {
    if (typeof obj.is_visible !== "boolean") {
      return {
        ok: false,
        code: "INVALID_COLLECTION",
        message: "Trạng thái hiển thị chưa hợp lệ.",
      };
    }
    body.is_visible = obj.is_visible;
  }

  if ("position" in obj && obj.position !== undefined) {
    const pos = parseNonNegSafeInt(obj.position);
    if (pos === null || pos > 1_000_000) {
      return {
        ok: false,
        code: "INVALID_COLLECTION",
        message: "Thứ tự ưu tiên phải là số nguyên không âm.",
      };
    }
    body.position = pos;
  }

  return { ok: true, data: body };
}

export function clampPositiveIntParam(raw: unknown, fallback: number, max: number): number {
  if (typeof raw !== "string") return fallback;
  const clean = raw.trim();
  if (!clean) return fallback;
  if (!/^\d+$/.test(clean)) return fallback;
  const parsed = Number.parseInt(clean, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.min(max, parsed);
}
