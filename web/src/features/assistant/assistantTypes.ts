// Shared types, pure normalizers, and input validators for buyer & seller AI assistant features.
// Zero React or Next.js imports so this module runs identically in BFF routes, UI, and Node 22 tests.
import {
  formatDateVi,
  formatInt,
  formatPercent,
  formatVnd,
  getVnDateParts,
  resolveProductMaxPrice,
} from "../../lib/format.ts";
import { normalizeLegacyRelativeUrl } from "../../lib/legacyPaths.ts";
import { sanitizeSafeUrl } from "../../lib/site/theme.ts";
import type { GwVoucher } from "../commerce/types.ts";
import type { AssistantPageContext } from "./pageContext.ts";
import type { AssistantSseEvent } from "./sseParser.ts";

// ---- Public component prop contracts (aligned with docs/reports/g-web.md) ----

export type AssistantWidgetMode = "site" | "preview";

export interface SiteAssistantWidgetProps {
  shopId: string;
  brandName: string;
  mode?: AssistantWidgetMode;
  page?: AssistantPageContext;
  defaultOpen?: boolean;
  offsetBottomPx?: number;
  className?: string;
  onOpenShopChat?: () => void;
}

export interface ProductReviewSummaryProps {
  productId: string;
  productName?: string;
  className?: string;
}

// ---- Conversation & structured tool card models ----

export interface AssistantChatInputMessage {
  role: "user" | "assistant";
  content: string;
}

export interface AssistantProductCard {
  id: string;
  slug: string;
  name: string;
  priceVnd: number;
  maxPriceVnd?: number;
  originalPriceVnd?: number;
  isFlashSale?: boolean;
  flashSaleEndsAt?: string;
  image?: string;
  href: string;
  stockLabel?: string;
  skuId?: string;
  size?: string;
  color?: string;
}

export interface AssistantPendingCartAction {
  id: string;
  skuId: string;
  productId?: string;
  productName: string;
  variantLabel?: string;
  size?: string;
  priceVnd?: number;
  quantity: number;
  image?: string;
  status: "pending" | "adding" | "added" | "dismissed" | "expired" | "error";
  statusMessage?: string;
  requiresAuth?: boolean;
}

export interface AssistantOrderCard {
  id?: string;
  orderCode: string;
  status: string;
  statusLabel: string;
  totalVnd?: number;
  trackingCode?: string;
  updatedAt?: string;
  href: string;
}

export interface AssistantCitation {
  title: string;
  section?: string;
  href: string;
}

export interface AssistantVoucherCard extends GwVoucher {
  shortfall_vnd: number;
  estimated_discount_vnd: number;
}

export interface AssistantMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  streaming?: boolean;
  toolStatus?: string | null;
  serverMessageId?: string;
  conversationId?: string;
  products?: AssistantProductCard[];
  vouchers?: AssistantVoucherCard[];
  pendingCartActions?: AssistantPendingCartAction[];
  orders?: AssistantOrderCard[];
  citations?: AssistantCitation[];
  requiresAuthPrompt?: boolean;
  handoffOffer?: boolean;
  feedback?: "helpful" | "unhelpful" | null;
  feedbackStatus?: "idle" | "sending" | "sent" | "error";
  feedbackError?: string | null;
  error?: string | null;
  errorCode?: string | null;
}

export interface ExtractedToolCardData {
  products: AssistantProductCard[];
  vouchers: AssistantVoucherCard[];
  pendingCartActions: AssistantPendingCartAction[];
  orders: AssistantOrderCard[];
  citations: AssistantCitation[];
  requiresAuth: boolean;
}

export interface ReviewSummaryDTO {
  productId: string;
  available: boolean;
  reviewCount: number;
  minReviewsRequired: number;
  averageRating: number;
  summary: string;
  pros: string[];
  cons: string[];
  aiGenerated: boolean;
  updatedAt?: string;
}

export interface SellerReportKpi {
  label: string;
  value: string;
  caption?: string;
  tone?: "neutral" | "pos" | "neg" | "warn";
}

export interface SellerReportRow {
  label: string;
  subLabel?: string;
  unitsSold?: number;
  revenueVnd?: number;
  extra?: string;
}

export interface SellerReportResult {
  period: SellerReportPeriod;
  question?: string;
  answer: string;
  kpis: SellerReportKpi[];
  rows: SellerReportRow[];
  tableColumns?: string[];
  genericRows?: Array<Record<string, string | number>>;
  generatedAt?: string;
}

export type SellerReportPeriod = "7d" | "30d" | "90d";

export interface DescribeProductResult {
  titleSuggestion?: string;
  description: string;
  highlights: string[];
  aiGenerated: boolean;
}

export type ToolResultEventLike = Extract<AssistantSseEvent, { type: "tool_result" }>;

// ---- Internal coercion utilities ----

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function asInt(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.trunc(value);
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return Math.trunc(parsed);
  }
  return undefined;
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function asStringList(value: unknown, maxItems = 20): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    const clean = asString(item);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}

const ORDER_STATUS_LABELS: Record<string, string> = {
  PENDING: "Chờ thanh toán",
  PENDING_PAYMENT: "Chờ thanh toán",
  PAID: "Đã thanh toán",
  CONFIRMED: "Đã xác nhận",
  PREPARING: "Đang chuẩn bị",
  PROCESSING: "Đang chuẩn bị",
  PACKING: "Đang đóng gói",
  SHIPPING: "Đang giao",
  SHIPPED: "Đang giao",
  DELIVERED: "Đã giao",
  COMPLETED: "Hoàn tất",
  CANCELLED: "Đã hủy",
  RETURN_REQUESTED: "Yêu cầu trả hàng",
  RETURN_APPROVED: "Đã duyệt trả hàng",
  RETURNED: "Trả hàng/Hoàn tiền",
  REFUNDED: "Đã hoàn tiền",
};

export function getAssistantOrderStatusLabel(status: string): string {
  const key = status.trim().toUpperCase();
  return ORDER_STATUS_LABELS[key] || status.trim() || "Đang xử lý";
}

export function getToolActivityLabel(toolName: string): string {
  const name = toolName.trim().toLowerCase();
  if (name.includes("voucher")) return "Đang kiểm tra mã giảm giá của cửa hàng...";
  if (name.includes("cart")) return "Đang chuẩn bị thông tin thêm vào giỏ hàng...";
  if (name.includes("order") || name.includes("track")) {
    return "Đang tra cứu thông tin đơn hàng của bạn...";
  }
  if (name.includes("polic") || name.includes("return") || name.includes("shipping")) {
    return "Đang kiểm tra chính sách của cửa hàng...";
  }
  if (name.includes("handoff")) return "Đang kết nối với nhân viên cửa hàng...";
  if (name.includes("report")) return "Đang tổng hợp báo cáo kinh doanh...";
  if (name.includes("review")) return "Đang tổng hợp nhận xét từ khách hàng...";
  return "Đang tìm sản phẩm phù hợp trong cửa hàng...";
}

const TECHNICAL_JARGON_RE = /\b(jwt|sse|rag|pgvector|token|sandbox|grpc|sql|redis|nats)\b/i;
const VIETNAMESE_DIACRITIC_RE =
  /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/i;

export const ALLOWED_ASSISTANT_429_CODES: ReadonlySet<string> = new Set([
  "BUDGET_EXCEEDED",
  "SHOP_BUDGET_EXCEEDED",
  "CONVERSATION_LIMIT",
  "QUOTA_EXCEEDED",
  "USER_QUOTA_EXCEEDED",
  "TOKEN_QUOTA_EXCEEDED",
  "DAILY_QUOTA_EXCEEDED",
  "ABUSE_LOCKED",
  "HANDOFF_IN_PROGRESS",
  "RATE_LIMITED",
]);

/** Error codes that offer a direct "Nhắn tin cho cửa hàng" CTA when shop chat is available. */
export const SHOP_CHAT_FALLBACK_ERROR_CODES: ReadonlySet<string> = new Set([
  "ASSISTANT_DISABLED",
  "SHOP_BUDGET_EXCEEDED",
  "CONVERSATION_LIMIT",
]);

export function isShopChatFallbackErrorCode(code?: string | null): boolean {
  const normalized = (code ?? "").trim().toUpperCase();
  return normalized.length > 0 && SHOP_CHAT_FALLBACK_ERROR_CODES.has(normalized);
}

/**
 * Resolves an upstream HTTP 429 error code for assistant BFF routes:
 * - Preserves allowlisted specific codes (`BUDGET_EXCEEDED`, `SHOP_BUDGET_EXCEEDED`,
 *   `CONVERSATION_LIMIT`, `QUOTA_EXCEEDED`, `USER_QUOTA_EXCEEDED`, `TOKEN_QUOTA_EXCEEDED`,
 *   `DAILY_QUOTA_EXCEEDED`, `ABUSE_LOCKED`, `HANDOFF_IN_PROGRESS`).
 * - Upgrades generic `RESOURCE_EXHAUSTED` / `RATE_LIMITED` when server-only upstream detail
 *   identifies a shop budget, conversation limit, budget, daily token quota, abuse lock, or in-flight handoff condition.
 * - Normalizes any other/unknown 429 code safely to `RATE_LIMITED`.
 */
export function resolveAssistantRateLimitCode(rawCode?: string, rawDetail?: string): string {
  const upper = (rawCode ?? "").trim().toUpperCase();
  if (
    upper === "BUDGET_EXCEEDED" ||
    upper === "SHOP_BUDGET_EXCEEDED" ||
    upper === "CONVERSATION_LIMIT" ||
    upper === "QUOTA_EXCEEDED" ||
    upper === "USER_QUOTA_EXCEEDED" ||
    upper === "TOKEN_QUOTA_EXCEEDED" ||
    upper === "DAILY_QUOTA_EXCEEDED" ||
    upper === "ABUSE_LOCKED" ||
    upper === "HANDOFF_IN_PROGRESS"
  ) {
    return upper;
  }

  const detailLower = (rawDetail ?? "").trim().toLowerCase();
  if (detailLower) {
    if (
      detailLower.includes("abuse_locked") ||
      detailLower.includes("repeated policy violations") ||
      detailLower.includes("vi phạm chính sách") ||
      detailLower.includes("tạm thời bị khóa tính năng trợ lý")
    ) {
      return "ABUSE_LOCKED";
    }
    if (
      detailLower.includes("shop_budget_exceeded") ||
      detailLower.includes("trợ lý ai của cửa hàng tạm ngưng trong hôm nay") ||
      detailLower.includes("trợ lý ai của cửa hàng tạm ngừng trong hôm nay")
    ) {
      return "SHOP_BUDGET_EXCEEDED";
    }
    if (
      detailLower.includes("conversation_limit") ||
      detailLower.includes("cuộc trò chuyện đã dài") ||
      detailLower.includes("hội thoại đã dài")
    ) {
      return "CONVERSATION_LIMIT";
    }
    if (
      detailLower.includes("budget_exceeded") ||
      detailLower.includes("daily cost budget") ||
      detailLower.includes("giới hạn ngân sách") ||
      detailLower.includes("giới hạn sử dụng")
    ) {
      return "BUDGET_EXCEEDED";
    }
    if (
      detailLower.includes("quota_exceeded") ||
      detailLower.includes("user_quota_exceeded") ||
      detailLower.includes("token_quota_exceeded") ||
      detailLower.includes("daily_quota_exceeded") ||
      detailLower.includes("hạn mức sử dụng trợ lý ai trong ngày") ||
      detailLower.includes("hạn mức token")
    ) {
      return "QUOTA_EXCEEDED";
    }
    if (
      detailLower.includes("handoff_in_progress") ||
      detailLower.includes("yêu cầu kết nối nhân viên hỗ trợ đang được xử lý") ||
      detailLower.includes("yêu cầu kết nối nhân viên cửa hàng đang được xử lý")
    ) {
      return "HANDOFF_IN_PROGRESS";
    }
  }

  return "RATE_LIMITED";
}

export function sanitizeAssistantError(code?: string, rawMessage?: string): string {
  const normalizedCode = (code ?? "").trim().toUpperCase();
  if (normalizedCode === "ASSISTANT_DISABLED") {
    return "Cửa hàng chưa bật Trợ lý AI. Bạn có thể nhắn tin cho cửa hàng.";
  }
  if (normalizedCode === "SHOP_BUDGET_EXCEEDED") {
    return "Trợ lý AI của cửa hàng tạm ngừng trong hôm nay. Bạn có thể nhắn tin cho cửa hàng.";
  }
  if (normalizedCode === "CONVERSATION_LIMIT") {
    return "Hội thoại đã dài. Vui lòng đăng nhập hoặc tạo hội thoại mới.";
  }
  if (
    normalizedCode === "RATE_LIMITED" ||
    normalizedCode === "RATE_LIMIT_EXCEEDED" ||
    normalizedCode === "TOO_MANY_REQUESTS"
  ) {
    return "Bạn gửi câu hỏi quá nhanh. Vui lòng thử lại sau ít phút.";
  }
  if (normalizedCode === "BUDGET_EXCEEDED") {
    return "Trợ lý AI đã đạt giới hạn sử dụng hôm nay. Bạn có thể nhắn tin trực tiếp cho nhân viên cửa hàng.";
  }
  if (
    normalizedCode === "QUOTA_EXCEEDED" ||
    normalizedCode === "USER_QUOTA_EXCEEDED" ||
    normalizedCode === "TOKEN_QUOTA_EXCEEDED" ||
    normalizedCode === "DAILY_QUOTA_EXCEEDED"
  ) {
    return "Bạn đã đạt hạn mức sử dụng Trợ lý AI trong ngày. Vui lòng thử lại vào ngày mai hoặc nhắn trực tiếp với nhân viên cửa hàng.";
  }
  if (normalizedCode === "ABUSE_LOCKED") {
    return "Tính năng Trợ lý AI đang tạm khóa do có nhiều yêu cầu vi phạm chính sách. Vui lòng thử lại sau hoặc nhắn trực tiếp với nhân viên cửa hàng.";
  }
  if (normalizedCode === "HANDOFF_IN_PROGRESS") {
    return "Yêu cầu kết nối nhân viên cửa hàng đang được xử lý. Vui lòng chờ giây lát.";
  }
  if (normalizedCode === "UNAUTHENTICATED" || normalizedCode === "UNAUTHORIZED") {
    return "Vui lòng đăng nhập để sử dụng thao tác liên quan đến tài khoản và đơn hàng.";
  }
  const clean = (rawMessage ?? "").trim();
  if (!clean || TECHNICAL_JARGON_RE.test(clean) || !VIETNAMESE_DIACRITIC_RE.test(clean)) {
    return "Trợ lý AI hiện không thể trả lời. Vui lòng hỏi lại hoặc nhắn trực tiếp với nhân viên cửa hàng.";
  }
  return clean;
}

// ---- Site route allowlist & tool result card extractor ----

const SITE_STATIC_ROUTES = new Set([
  "/",
  "/products",
  "/search",
  "/flash-sale",
  "/vouchers",
  "/cart",
  "/checkout",
  "/orders",
  "/track-order",
  "/account",
  "/about",
  "/policies",
  "/login",
  "/register",
  "/forgot-password",
  "/reset-password",
]);

function normalizeSiteRouteHref(rawHref: string): string {
  const safe = sanitizeSafeUrl(rawHref);
  if (!safe) return "";
  if (safe.startsWith("https://")) return safe;

  const canonical = normalizeLegacyRelativeUrl(safe, "site");
  const hashIdx = canonical.indexOf("#");
  const withoutHash = hashIdx >= 0 ? canonical.slice(0, hashIdx) : canonical;
  const hash = hashIdx >= 0 ? canonical.slice(hashIdx) : "";
  const queryIdx = withoutHash.indexOf("?");
  const rawPath = queryIdx >= 0 ? withoutHash.slice(0, queryIdx) : withoutHash;
  const query = queryIdx >= 0 ? withoutHash.slice(queryIdx) : "";
  const path = rawPath.length > 1 ? rawPath.replace(/\/+$/, "") : rawPath;

  if (path.includes("..")) return "";

  if (
    path === "/policies" ||
    path.startsWith("/policies/") ||
    path === "/policy" ||
    path.startsWith("/policy/")
  ) {
    return "/policies#info-policies";
  }
  if (path === "/account/orders" || path === "/orders") return "/orders";

  if (SITE_STATIC_ROUTES.has(path)) {
    return `${path}${query}${hash}`;
  }
  if (
    (path.startsWith("/products/") && path.length > "/products/".length) ||
    (path.startsWith("/orders/") && path.length > "/orders/".length)
  ) {
    return `${path}${query}${hash}`;
  }
  return "";
}

function findCartItemBySku(cart: unknown, skuId: string): Record<string, unknown> | null {
  if (!isRecord(cart) || !skuId) return null;
  const checkItems = (items: unknown): Record<string, unknown> | null => {
    if (!Array.isArray(items)) return null;
    for (const item of items) {
      if (!isRecord(item)) continue;
      if (asString(item.sku_id ?? item.skuId) === skuId) return item;
    }
    return null;
  };
  if (Array.isArray(cart.shop_groups)) {
    for (const group of cart.shop_groups) {
      if (!isRecord(group)) continue;
      const found = checkItems(group.items);
      if (found) return found;
    }
  }
  return checkItems(cart.items);
}

function parseProductCard(raw: unknown): AssistantProductCard | null {
  if (!isRecord(raw)) return null;
  const id = asString(raw.id ?? raw.product_id ?? raw.productId);
  const slug = asString(raw.slug ?? raw.product_slug ?? raw.productSlug) || id;
  const name = asString(raw.name ?? raw.product_name ?? raw.productName ?? raw.title);
  if (!name || !slug) return null;

  const skus = Array.isArray(raw.skus) ? raw.skus.filter(isRecord) : [];
  const activeSkus = skus.filter((s) => s.is_active !== false && s.inactive !== true);
  const candidateSkus = activeSkus.length > 0 ? activeSkus : skus;
  const firstInStockSku = candidateSkus.find((s) => (asInt(s.available_stock ?? s.stock) ?? 0) > 0);
  const primarySku = firstInStockSku ?? candidateSkus[0];

  let bestFlash: { flashPriceVnd: number; originalPriceVnd?: number } | undefined;
  for (const s of activeSkus) {
    if ((asInt(s.available_stock ?? s.stock) ?? 0) <= 0) continue;
    const flashPrice = asInt(s.flash_price_vnd ?? s.flashPriceVnd);
    if (typeof flashPrice !== "number" || flashPrice <= 0) continue;
    const explicitOrig = asInt(s.original_price_vnd ?? s.originalPriceVnd);
    const fallbackOrig = asInt(s.price_vnd ?? s.priceVnd);
    const candidateOrig =
      typeof explicitOrig === "number" && explicitOrig > 0 ? explicitOrig : fallbackOrig;
    const resolvedOrig =
      typeof candidateOrig === "number" && candidateOrig > flashPrice ? candidateOrig : undefined;
    if (
      !bestFlash ||
      flashPrice < bestFlash.flashPriceVnd ||
      (flashPrice === bestFlash.flashPriceVnd &&
        !bestFlash.originalPriceVnd &&
        typeof resolvedOrig === "number")
    ) {
      bestFlash = {
        flashPriceVnd: flashPrice,
        originalPriceVnd: resolvedOrig,
      };
    }
  }

  const topPrice = asInt(
    raw.price_vnd ?? raw.priceVnd ?? raw.min_price_vnd ?? raw.minPriceVnd ?? raw.price
  );
  const skuPrice = primarySku ? asInt(primarySku.price_vnd ?? primarySku.priceVnd) : undefined;
  const regularPriceVnd = Math.max(
    0,
    (topPrice && topPrice > 0 ? topPrice : skuPrice) ?? topPrice ?? 0
  );
  const rawMaxPrice = asInt(raw.max_price_vnd ?? raw.maxPriceVnd);
  const skuPriceList = candidateSkus
    .map((s) => asInt(s.price_vnd ?? s.priceVnd))
    .filter((p): p is number => typeof p === "number" && p > 0)
    .map((price) => ({ price }));
  const regularMaxPriceVnd =
    regularPriceVnd > 0
      ? resolveProductMaxPrice({
          price: regularPriceVnd,
          maxPrice: rawMaxPrice && rawMaxPrice > 0 ? rawMaxPrice : undefined,
          skus: skuPriceList,
        })
      : undefined;
  const topOrig = asInt(raw.original_price_vnd ?? raw.originalPriceVnd);

  const priceVnd = bestFlash ? bestFlash.flashPriceVnd : regularPriceVnd;
  const maxPriceVnd = bestFlash ? undefined : regularMaxPriceVnd;
  const originalPriceVnd = bestFlash
    ? bestFlash.originalPriceVnd
    : topOrig && topOrig > regularPriceVnd
      ? topOrig
      : undefined;
  const flashSaleEndsAt = bestFlash
    ? asString(raw.flash_sale_ends_at ?? raw.flashSaleEndsAt) || undefined
    : undefined;
  const rawImg =
    asString(
      raw.image ??
        raw.image_url ??
        raw.imageUrl ??
        raw.thumbnail_url ??
        raw.thumbnailUrl ??
        raw.thumbnail
    ) || (Array.isArray(raw.images) ? asString(raw.images[0]) : "");
  const safeImg = sanitizeSafeUrl(rawImg) || undefined;

  const rawHref = asString(raw.href ?? raw.url);
  const normalizedExplicit = rawHref ? normalizeLegacyRelativeUrl(rawHref, "site") : "";
  const safeExplicitHref =
    normalizedExplicit.startsWith("/products/") &&
    normalizedExplicit.length > "/products/".length &&
    !normalizedExplicit.includes("..")
      ? sanitizeSafeUrl(normalizedExplicit)
      : "";
  const href = safeExplicitHref || `/products/${encodeURIComponent(slug)}`;

  const stockCount = asInt(raw.available_stock ?? raw.availableStock ?? raw.stock);
  const inStockFlag =
    typeof raw.in_stock === "boolean"
      ? raw.in_stock
      : typeof raw.inStock === "boolean"
        ? raw.inStock
        : undefined;
  let stockLabel: string | undefined;
  if (typeof stockCount === "number") {
    stockLabel = stockCount > 0 ? "Còn hàng" : "Hết hàng";
  } else if (typeof inStockFlag === "boolean") {
    stockLabel = inStockFlag ? "Còn hàng" : "Hết hàng";
  } else if (candidateSkus.length > 0) {
    const skuStocks = candidateSkus
      .map((s) => asInt(s.available_stock ?? s.stock))
      .filter((v): v is number => typeof v === "number");
    if (skuStocks.length > 0) {
      stockLabel = skuStocks.some((v) => v > 0) ? "Còn hàng" : "Hết hàng";
    }
  } else if (asString(raw.status).toUpperCase() === "OUT_OF_STOCK") {
    stockLabel = "Hết hàng";
  }

  const skuIds = Array.isArray(raw.sku_ids) ? raw.sku_ids : [];
  const skuId =
    asString(raw.sku_id ?? raw.skuId ?? raw.default_sku_id ?? raw.defaultSkuId) ||
    (primarySku ? asString(primarySku.id ?? primarySku.sku_id) : "") ||
    asString(skuIds[0]) ||
    undefined;

  return {
    id: id || slug,
    slug,
    name,
    priceVnd,
    maxPriceVnd,
    originalPriceVnd,
    ...(bestFlash ? { isFlashSale: true, ...(flashSaleEndsAt ? { flashSaleEndsAt } : {}) } : {}),
    image: safeImg,
    href,
    stockLabel,
    skuId,
    size: asString(raw.size) || undefined,
    color: asString(raw.color ?? raw.color_name) || undefined,
  };
}

function parsePendingCartAction(
  raw: unknown,
  requiresAuth: boolean,
  fallbackId: string,
  opts: { status?: AssistantPendingCartAction["status"]; statusMessage?: string } = {}
): AssistantPendingCartAction | null {
  if (!isRecord(raw)) return null;
  const skuId = asString(raw.sku_id ?? raw.skuId);
  if (!skuId) return null;
  const productName =
    asString(raw.product_name ?? raw.productName ?? raw.name ?? raw.title) || "Sản phẩm đã chọn";
  const quantity = Math.max(1, Math.min(999, asInt(raw.quantity ?? raw.qty) ?? 1));
  const priceVnd = asInt(raw.price_vnd ?? raw.priceVnd ?? raw.unit_price_vnd);
  const rawSize = asString(raw.size);
  const size = rawSize && !/^default$/i.test(rawSize) ? rawSize : undefined;
  const rawColor = asString(raw.color ?? raw.color_name);
  const color = rawColor && !/^default$/i.test(rawColor) ? rawColor : "";
  const rawVariant = asString(raw.variant_label ?? raw.variantLabel ?? raw.sku_name ?? raw.skuName);
  const cleanVariant = rawVariant && !/^default$/i.test(rawVariant) ? rawVariant : "";
  const variantLabel = cleanVariant || [color, size].filter(Boolean).join(" / ") || undefined;
  const safeImage = sanitizeSafeUrl(asString(raw.image ?? raw.image_url ?? raw.imageUrl));

  return {
    id: fallbackId,
    skuId,
    productId: asString(raw.product_id ?? raw.productId) || undefined,
    productName,
    variantLabel,
    size,
    priceVnd: typeof priceVnd === "number" && priceVnd > 0 ? priceVnd : undefined,
    quantity,
    image: safeImage || undefined,
    status: opts.status ?? "pending",
    statusMessage: opts.statusMessage,
    requiresAuth,
  };
}

function parseOrderCard(raw: unknown): AssistantOrderCard | null {
  if (!isRecord(raw)) return null;
  const id = asString(raw.id ?? raw.order_id ?? raw.orderId);
  const orderCode = asString(raw.order_code ?? raw.orderCode ?? raw.code) || id;
  if (!orderCode) return null;
  const status = asString(raw.status) || "PENDING";
  const totalVnd = asInt(
    raw.total_payable_vnd ??
      raw.totalPayableVnd ??
      raw.total_vnd ??
      raw.totalVnd ??
      raw.grand_total_vnd ??
      raw.subtotal_vnd
  );
  const trackingCode = asString(raw.tracking_code ?? raw.trackingCode) || undefined;
  const updatedAt = asString(raw.updated_at ?? raw.updatedAt ?? raw.created_at) || undefined;
  const href = id ? `/orders/${encodeURIComponent(id)}` : "/orders";
  return {
    id: id || undefined,
    orderCode,
    status,
    statusLabel: getAssistantOrderStatusLabel(status),
    totalVnd: typeof totalVnd === "number" && totalVnd >= 0 ? totalVnd : undefined,
    trackingCode,
    updatedAt,
    href,
  };
}

function parseCitation(raw: unknown): AssistantCitation | null {
  if (!isRecord(raw)) return null;
  const title = asString(
    raw.doc_title ?? raw.docTitle ?? raw.title ?? raw.policy_title ?? raw.section
  );
  const section = asString(raw.section ?? raw.heading);
  const rawHref = asString(raw.citation ?? raw.href ?? raw.url ?? raw.link);
  let href = rawHref ? normalizeSiteRouteHref(rawHref) : "";
  if (!href && !rawHref) {
    const slug = asString(raw.doc_slug ?? raw.docSlug);
    if (slug && /^[a-z0-9-]+$/i.test(slug)) {
      href = "/policies#info-policies";
    }
  }
  if (!href || !title) return null;
  return {
    title,
    section: section && section !== title ? section : undefined,
    href,
  };
}

function parseVoucherCard(raw: unknown): AssistantVoucherCard | null {
  if (!isRecord(raw)) return null;
  const code = asString(raw.code);
  if (!code) return null;
  const id = asString(raw.id) || code;
  const name = asString(raw.name) || code;
  const rawDiscountType = asString(raw.discount_type).toUpperCase();
  const discountType = rawDiscountType === "PERCENT" ? "PERCENT" : rawDiscountType || "FIXED";

  return {
    id,
    code,
    name,
    scope: asString(raw.scope) || "SHOP",
    shop_id: asString(raw.shop_id),
    discount_type: discountType,
    value_vnd: Math.max(0, asInt(raw.value_vnd) ?? 0),
    discount_percent: Math.max(0, asInt(raw.discount_percent) ?? 0),
    max_discount_vnd: Math.max(0, asInt(raw.max_discount_vnd) ?? 0),
    min_order_vnd: Math.max(0, asInt(raw.min_order_vnd) ?? 0),
    quota: Math.max(0, asInt(raw.quota) ?? 0),
    used_count: Math.max(0, asInt(raw.used_count) ?? 0),
    remaining_quota: Math.max(0, asInt(raw.remaining_quota) ?? 0),
    per_user_limit: Math.max(0, asInt(raw.per_user_limit) ?? 0),
    budget_vnd: Math.max(0, asInt(raw.budget_vnd) ?? 0),
    used_budget_vnd: Math.max(0, asInt(raw.used_budget_vnd) ?? 0),
    starts_at: asString(raw.starts_at) || undefined,
    ends_at: asString(raw.ends_at) || undefined,
    is_active: typeof raw.is_active === "boolean" ? raw.is_active : true,
    saved: Boolean(raw.saved),
    eligible: typeof raw.eligible === "boolean" ? raw.eligible : true,
    ineligible_reason: asString(raw.ineligible_reason),
    shortfall_vnd: Math.max(0, asInt(raw.shortfall_vnd) ?? 0),
    estimated_discount_vnd: Math.max(0, asInt(raw.estimated_discount_vnd) ?? 0),
  };
}

/** Formats the voucher condition line: `"Đơn từ X · Hạn sử dụng: dd/mm/yyyy"` (omitting expiry if invalid). */
export function formatAssistantVoucherCondition(
  voucher: Pick<AssistantVoucherCard, "min_order_vnd" | "ends_at">
): string {
  const parts: string[] = [];
  parts.push(
    voucher.min_order_vnd > 0
      ? `Đơn từ ${formatVnd(voucher.min_order_vnd)}`
      : "Áp dụng toàn cửa hàng"
  );
  if (voucher.ends_at && getVnDateParts(voucher.ends_at)) {
    parts.push(`Hạn sử dụng: ${formatDateVi(voucher.ends_at)}`);
  }
  return parts.join(" · ");
}

/** Formats the voucher eligibility line: shortfall hint when `shortfall_vnd > 0`, otherwise raw server Vietnamese `ineligible_reason`. */
export function formatAssistantVoucherEligibility(
  voucher: Pick<AssistantVoucherCard, "shortfall_vnd" | "ineligible_reason">
): string | null {
  if (voucher.shortfall_vnd > 0) {
    return `Mua thêm ${formatVnd(voucher.shortfall_vnd)} để dùng`;
  }
  const raw = voucher.ineligible_reason.trim();
  return raw || null;
}

function normalizeProductMatchText(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Filters product cards displayed under an assistant reply:
 * - While `streaming` is true, returns `[]` so cards do not jump in/out mid-stream.
 * - After streaming finishes, if the reply text mentions at least one card's name
 *   (accent-folded, case-insensitive), keeps only the mentioned cards in their original order.
 * - Otherwise, if viewing a product detail page (`page.kind === "product"` with `product_slug`)
 *   and a card matches that slug, keeps only that product's card.
 * - In all other cases, keeps all cards as before.
 */
export function filterDisplayProductCards(
  products: ReadonlyArray<AssistantProductCard> | undefined,
  markdownContent: string,
  streaming = false,
  page?: AssistantPageContext | null
): AssistantProductCard[] {
  if (streaming || !products || products.length === 0) return [];
  const normalizedBody = normalizeProductMatchText(markdownContent);
  if (normalizedBody) {
    const paddedBody = ` ${normalizedBody} `;
    const mentioned = products.filter((prod) => {
      const normalizedName = normalizeProductMatchText(prod.name);
      if (!normalizedName) return false;
      return paddedBody.includes(` ${normalizedName} `);
    });
    if (mentioned.length > 0) return mentioned;
  }
  const currentSlug =
    page?.kind === "product" ? (page.product_slug ?? "").trim().toLowerCase() : "";
  if (currentSlug) {
    const currentHref = `/products/${currentSlug}`;
    const matchingCurrent = products.filter(
      (prod) =>
        prod.slug.trim().toLowerCase() === currentSlug ||
        (prod.href.split(/[?#]/)[0] ?? "").toLowerCase() === currentHref
    );
    if (matchingCurrent.length > 0) return matchingCurrent;
  }
  return [...products];
}

/**
 * Safely extracts structured UI cards (recommended products, shop vouchers, pending add-to-cart
 * confirmation, order status cards, policy citations) from an assistant `tool_result` SSE event.
 * All image and link URLs are passed through `sanitizeSafeUrl` and restricted to real site routes.
 */
export function extractToolCardData(event: ToolResultEventLike): ExtractedToolCardData {
  const products: AssistantProductCard[] = [];
  const vouchers: AssistantVoucherCard[] = [];
  const pendingCartActions: AssistantPendingCartAction[] = [];
  const orders: AssistantOrderCard[] = [];
  const citations: AssistantCitation[] = [];

  const toolName = (event.name ?? "").trim().toLowerCase();
  const data = isRecord(event.data) ? event.data : {};
  const requiresAuth = Boolean(event.requiresAuth || data.requires_auth || data.requiresAuth);
  const requiresConfirmation = Boolean(
    event.requiresConfirmation || data.requires_confirmation || data.requiresConfirmation
  );

  // 1. Add-to-cart confirmation or completed cart-add payload (UC-AI04: never auto-checkout!)
  const isCartTool = toolName.includes("cart");
  const isPolicyTool = toolName.includes("polic");
  const isVoucherTool = toolName === "list_vouchers";
  const explicitCartCandidate = data.pending_cart_action ?? data.cart_action;
  if (explicitCartCandidate) {
    const action = parsePendingCartAction(
      explicitCartCandidate,
      requiresAuth,
      `cart-${event.id || asString((explicitCartCandidate as Record<string, unknown>).sku_id ?? (explicitCartCandidate as Record<string, unknown>).skuId) || "1"}`
    );
    if (action) pendingCartActions.push(action);
  } else if (requiresConfirmation || (isCartTool && event.ok)) {
    const alreadyAdded = isCartTool && event.ok && !requiresConfirmation && isRecord(data.cart);
    const skuId = asString(data.sku_id ?? data.skuId);
    const cartItem = alreadyAdded ? findCartItemBySku(data.cart, skuId) : null;
    const mergedCartPayload = cartItem
      ? {
          ...cartItem,
          ...data,
          quantity: data.clamped_to_stock ? (cartItem.quantity ?? data.quantity) : data.quantity,
        }
      : data;
    const action = parsePendingCartAction(
      mergedCartPayload,
      requiresAuth,
      `cart-${event.id || skuId || "1"}`,
      alreadyAdded
        ? {
            status: "added",
            statusMessage: data.clamped_to_stock
              ? "Đã thêm số lượng tối đa còn sẵn vào giỏ hàng."
              : "Đã thêm vào giỏ hàng.",
          }
        : {}
    );
    if (action) pendingCartActions.push(action);
  }

  // 2. Product cards
  const productSources: unknown[] = [];
  if (Array.isArray(data.products)) productSources.push(...data.products);
  if (
    Array.isArray(data.items) &&
    !toolName.includes("order") &&
    !isPolicyTool &&
    !isCartTool &&
    !isVoucherTool
  ) {
    productSources.push(...data.items);
  }
  if (Array.isArray(data.recommendations)) productSources.push(...data.recommendations);
  if (isRecord(data.product)) productSources.push(data.product);

  const seenProductKeys = new Set<string>();
  for (const item of productSources) {
    const card = parseProductCard(item);
    if (!card) continue;
    const key = card.id || card.slug;
    if (seenProductKeys.has(key)) continue;
    seenProductKeys.add(key);
    products.push(card);
    if (products.length >= 6) break;
  }

  // 2b. Shop voucher cards from `list_vouchers` (H2/H3: max 4, preserve server order)
  if (isVoucherTool && event.ok !== false && Array.isArray(data.vouchers)) {
    const seenVouchers = new Set<string>();
    for (const item of data.vouchers) {
      const card = parseVoucherCard(item);
      if (!card) continue;
      const key = `${card.id}|${card.code.toUpperCase()}`;
      if (seenVouchers.has(key)) continue;
      seenVouchers.add(key);
      vouchers.push(card);
      if (vouchers.length >= 4) break;
    }
  }

  // 3. Order status cards
  const orderSources: unknown[] = [];
  if (Array.isArray(data.orders)) orderSources.push(...data.orders);
  if (isRecord(data.order)) orderSources.push(data.order);
  if (toolName.includes("order") && Array.isArray(data.items)) {
    orderSources.push(...data.items);
  }
  if (toolName.includes("order") && (data.order_code || data.orderCode)) {
    orderSources.push(data);
  }

  const seenOrders = new Set<string>();
  for (const item of orderSources) {
    const card = parseOrderCard(item);
    if (!card || seenOrders.has(card.orderCode)) continue;
    seenOrders.add(card.orderCode);
    orders.push(card);
    if (orders.length >= 4) break;
  }

  // 4. Policy citations
  const citationSources: unknown[] = [];
  if (Array.isArray(data.citations)) citationSources.push(...data.citations);
  if (Array.isArray(data.chunks)) citationSources.push(...data.chunks);
  if (Array.isArray(data.policies)) citationSources.push(...data.policies);
  if (isPolicyTool && Array.isArray(data.items)) {
    citationSources.push(...data.items);
  }

  const seenCitations = new Set<string>();
  for (const item of citationSources) {
    const citation = parseCitation(item);
    if (!citation) continue;
    const key = `${citation.href}|${citation.title}`;
    if (seenCitations.has(key)) continue;
    seenCitations.add(key);
    citations.push(citation);
    if (citations.length >= 5) break;
  }

  return {
    products,
    vouchers,
    pendingCartActions,
    orders,
    citations,
    requiresAuth,
  };
}

/**
 * Returns true when an assistant `tool_result` completed an `add_to_cart` mutation server-side
 * (`status === "added"`), signalling the widget to sync `StoreContext` via `refreshCart()`.
 */
export function shouldRefreshCartAfterToolResult(
  extracted: Pick<ExtractedToolCardData, "pendingCartActions">
): boolean {
  return extracted.pendingCartActions.some((action) => action.status === "added");
}

// ---- Review summary normalizer ----

export const MIN_REVIEWS_FOR_SUMMARY = 10;

export function normalizeReviewSummary(
  raw: unknown,
  fallbackProductId = ""
): ReviewSummaryDTO | null {
  if (!isRecord(raw)) return null;
  const src = isRecord(raw.summary)
    ? raw.summary
    : isRecord(raw.review_summary)
      ? raw.review_summary
      : raw;

  const productId = asString(src.product_id ?? src.productId) || fallbackProductId;
  const reviewCount = Math.max(
    0,
    asInt(src.review_count ?? src.reviewCount ?? src.total_reviews ?? src.totalReviews) ?? 0
  );
  const minReviewsRequired = Math.max(
    1,
    asInt(src.min_reviews_required ?? src.minReviewsRequired) ?? MIN_REVIEWS_FOR_SUMMARY
  );
  const averageRating = Math.max(
    0,
    Math.min(5, asNumber(src.average_rating ?? src.averageRating ?? src.rating) ?? 0)
  );
  const summaryText = asString(
    typeof src.summary === "string" ? src.summary : (src.overview ?? src.summary_text)
  );
  const pros = asStringList(src.pros ?? src.strengths ?? src.highlights, 8);
  const cons = asStringList(src.cons ?? src.weaknesses ?? src.drawbacks, 8);
  const availableFlag = typeof src.available === "boolean" ? src.available : true;
  const aiGenerated =
    typeof src.ai_generated === "boolean" ? src.ai_generated : src.aiGenerated !== false;
  const updatedAt = asString(src.updated_at ?? src.updatedAt) || undefined;

  const hasContent = summaryText.length > 0 || pros.length > 0 || cons.length > 0;
  const available =
    availableFlag &&
    reviewCount >= Math.max(MIN_REVIEWS_FOR_SUMMARY, minReviewsRequired) &&
    hasContent;

  return {
    productId,
    available,
    reviewCount,
    minReviewsRequired,
    averageRating: Number(averageRating.toFixed(1)),
    summary: summaryText,
    pros,
    cons,
    aiGenerated,
    updatedAt,
  };
}

export function shouldDisplayReviewSummary(dto: ReviewSummaryDTO | null): boolean {
  if (!dto) return false;
  const threshold = Math.max(MIN_REVIEWS_FOR_SUMMARY, dto.minReviewsRequired);
  if (!dto.available || dto.reviewCount < threshold) return false;
  return dto.summary.length > 0 || dto.pros.length > 0 || dto.cons.length > 0;
}

// ---- Seller AI report normalizer ----

export function normalizeSellerPeriod(raw: unknown): SellerReportPeriod {
  const clean = asString(raw).toLowerCase();
  if (clean === "7d" || clean === "30d" || clean === "90d") return clean;
  return "30d";
}

export function normalizeSellerReport(
  raw: unknown,
  fallback: { period?: SellerReportPeriod; question?: string } = {}
): SellerReportResult {
  const src = isRecord(raw) && isRecord(raw.report) ? raw.report : isRecord(raw) ? raw : {};
  const period = normalizeSellerPeriod(src.period ?? fallback.period);
  const answer = asString(src.answer ?? src.narrative ?? src.analysis ?? src.summary ?? src.text);
  const generatedAt = asString(src.generated_at ?? src.generatedAt) || undefined;

  const kpis: SellerReportKpi[] = [];
  if (Array.isArray(src.kpis)) {
    for (const item of src.kpis) {
      if (!isRecord(item)) continue;
      const label = asString(item.label ?? item.name ?? item.title);
      const rawVal = item.value;
      const value =
        typeof rawVal === "string"
          ? rawVal.trim()
          : typeof rawVal === "number" && Number.isFinite(rawVal)
            ? formatInt(rawVal)
            : "";
      if (!label || !value) continue;
      const rawTone = asString(item.tone).toLowerCase();
      const tone =
        rawTone === "pos" || rawTone === "neg" || rawTone === "warn" ? rawTone : "neutral";
      const caption = asString(item.caption ?? item.sub_label ?? item.delta) || undefined;
      kpis.push({
        label,
        value,
        ...(caption ? { caption } : {}),
        tone,
      });
    }
  }

  const rows: SellerReportRow[] = [];
  const hasInlineMetrics =
    src.gross_revenue_vnd !== undefined ||
    src.grossRevenueVnd !== undefined ||
    src.gmv_vnd !== undefined ||
    src.gmvVnd !== undefined ||
    src.total_orders !== undefined ||
    src.totalOrders !== undefined ||
    src.available_balance_vnd !== undefined ||
    src.availableBalanceVnd !== undefined ||
    src.available_vnd !== undefined ||
    Array.isArray(src.top_products) ||
    Array.isArray(src.topProducts);
  const metrics = isRecord(src.metrics) ? src.metrics : hasInlineMetrics ? src : null;
  if (metrics) {
    if (kpis.length === 0) {
      const grossRevenue = asInt(
        metrics.gross_revenue_vnd ?? metrics.grossRevenueVnd ?? metrics.gmv_vnd ?? metrics.gmvVnd
      );
      const totalOrders = asInt(metrics.total_orders ?? metrics.totalOrders);
      const completedOrders = asInt(metrics.completed_orders ?? metrics.completedOrders);
      const cancelledOrders = asInt(metrics.cancelled_orders ?? metrics.cancelledOrders);
      const cancelRateBps = asNumber(metrics.cancel_rate_bps ?? metrics.cancelRateBps);
      const cancelRatePct =
        asNumber(metrics.cancel_rate_pct ?? metrics.cancelRatePct) ??
        (typeof cancelRateBps === "number" ? cancelRateBps / 100 : undefined);
      const availableBal = asInt(
        metrics.available_balance_vnd ?? metrics.availableBalanceVnd ?? metrics.available_vnd
      );
      const pendingBal = asInt(
        metrics.pending_balance_vnd ?? metrics.pendingBalanceVnd ?? metrics.pending_vnd
      );

      if (typeof grossRevenue === "number") {
        kpis.push({ label: "Doanh thu gộp", value: formatVnd(grossRevenue), tone: "pos" });
      }
      if (typeof totalOrders === "number") {
        kpis.push({
          label: "Tổng số đơn",
          value: formatInt(totalOrders),
          ...(typeof completedOrders === "number"
            ? { caption: `${formatInt(completedOrders)} đơn hoàn tất` }
            : {}),
          tone: "neutral",
        });
      }
      if (typeof cancelRatePct === "number") {
        kpis.push({
          label: "Tỷ lệ hủy đơn",
          value: formatPercent(cancelRatePct, 1, false),
          ...(typeof cancelledOrders === "number"
            ? { caption: `${formatInt(cancelledOrders)} đơn đã hủy` }
            : {}),
          tone: cancelRatePct >= 10 ? "neg" : cancelRatePct >= 5 ? "warn" : "neutral",
        });
      }
      if (typeof availableBal === "number") {
        kpis.push({
          label: "Số dư khả dụng",
          value: formatVnd(availableBal),
          ...(typeof pendingBal === "number"
            ? { caption: `Chờ đối soát: ${formatVnd(pendingBal)}` }
            : {}),
          tone: "neutral",
        });
      }
    }

    const uuidLikeRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const cleanSubLabel = (raw: unknown): string | undefined => {
      const value = asString(raw);
      return value && !uuidLikeRe.test(value) ? value : undefined;
    };

    const topProducts = Array.isArray(metrics.top_products)
      ? metrics.top_products
      : Array.isArray(metrics.topProducts)
        ? metrics.topProducts
        : [];
    for (const item of topProducts) {
      if (!isRecord(item)) continue;
      const label = asString(item.product_name ?? item.productName ?? item.name);
      if (!label) continue;
      rows.push({
        label,
        subLabel: cleanSubLabel(item.sku_code ?? item.skuCode),
        unitsSold: asInt(item.units_sold ?? item.unitsSold ?? item.quantity),
        revenueVnd: asInt(item.revenue_vnd ?? item.revenueVnd),
      });
    }
  }

  let tableColumns: string[] | undefined;
  let genericRows: Array<Record<string, string | number>> | undefined;
  if (rows.length === 0 && Array.isArray(src.rows) && src.rows.length > 0) {
    const uuidLikeRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const parsedGeneric: Array<Record<string, string | number>> = [];
    const colSet = new Set<string>();
    for (const row of src.rows) {
      if (!isRecord(row)) continue;
      const label = asString(
        row.product_name ?? row.productName ?? row.name ?? row.label ?? row.sku_code
      );
      const units = asInt(row.units_sold ?? row.unitsSold ?? row.quantity ?? row.orders);
      const rev = asInt(row.revenue_vnd ?? row.revenueVnd ?? row.amount_vnd ?? row.revenue);
      if (label && (typeof units === "number" || typeof rev === "number")) {
        const extra = asString(row.status ?? row.note ?? row.extra) || undefined;
        const rawSub = asString(row.sku_code ?? row.category ?? row.sub_label ?? row.subLabel);
        rows.push({
          label,
          subLabel: rawSub && !uuidLikeRe.test(rawSub) ? rawSub : undefined,
          unitsSold: units,
          revenueVnd: rev,
          ...(extra ? { extra } : {}),
        });
      } else {
        const cleanObj: Record<string, string | number> = {};
        for (const [k, v] of Object.entries(row)) {
          if (typeof v === "string" || (typeof v === "number" && Number.isFinite(v))) {
            cleanObj[k] = v;
            colSet.add(k);
          }
        }
        if (Object.keys(cleanObj).length > 0) parsedGeneric.push(cleanObj);
      }
    }
    if (rows.length === 0 && parsedGeneric.length > 0) {
      tableColumns = Array.from(colSet);
      genericRows = parsedGeneric;
    }
  }
  if (
    rows.length === 0 &&
    !genericRows &&
    Array.isArray(src.genericRows) &&
    src.genericRows.length > 0
  ) {
    const parsedGeneric: Array<Record<string, string | number>> = [];
    const colSet = new Set<string>(
      Array.isArray(src.tableColumns) ? asStringList(src.tableColumns, 20) : []
    );
    for (const row of src.genericRows) {
      if (!isRecord(row)) continue;
      const cleanObj: Record<string, string | number> = {};
      for (const [k, v] of Object.entries(row)) {
        if (typeof v === "string" || (typeof v === "number" && Number.isFinite(v))) {
          cleanObj[k] = v;
          colSet.add(k);
        }
      }
      if (Object.keys(cleanObj).length > 0) parsedGeneric.push(cleanObj);
    }
    if (parsedGeneric.length > 0) {
      tableColumns = Array.from(colSet);
      genericRows = parsedGeneric;
    }
  }

  return {
    period,
    question: fallback.question,
    answer:
      answer ||
      "Chưa có nội dung phân tích chi tiết cho câu hỏi này. Vui lòng đặt câu hỏi cụ thể hơn về doanh thu, đơn hàng hoặc tồn kho.",
    kpis,
    rows,
    tableColumns,
    genericRows,
    generatedAt,
  };
}

// ---- Seller describe-product & suggest-reply normalizers ----

export function normalizeDescribeProduct(raw: unknown): DescribeProductResult {
  const src = isRecord(raw) && isRecord(raw.result) ? raw.result : isRecord(raw) ? raw : {};
  const titleSuggestion =
    asString(src.title_suggestion ?? src.titleSuggestion ?? src.title) || undefined;
  const description = asString(src.description ?? src.content ?? src.text);
  const highlights = asStringList(src.highlights ?? src.bullets ?? src.key_points, 10);
  const aiGenerated =
    typeof src.ai_generated === "boolean" ? src.ai_generated : src.aiGenerated !== false;

  return {
    titleSuggestion,
    description,
    highlights,
    aiGenerated,
  };
}

// ---- Pure request validators (used by BFF routes & unit-tested directly) ----

export const MAX_CHAT_MESSAGES = 30;
export const MAX_CHAT_MESSAGE_LENGTH = 2000;
/** Matches backend `maxAssistantMsgRunes` in services/assistant/internal/service/chat.go. */
export const MAX_ASSISTANT_MESSAGE_LENGTH = 2000;

/**
 * Truncate an assistant history message to at most `maxLength` UTF-16 code units
 * (which also guarantees Unicode rune count <= maxLength) without splitting surrogate pairs.
 */
export function truncateAssistantHistoryMessage(
  content: string,
  maxLength = MAX_ASSISTANT_MESSAGE_LENGTH
): string {
  const trimmed = content.trim();
  if (trimmed.length <= maxLength) return trimmed;
  let cut = maxLength;
  const lastCode = trimmed.charCodeAt(cut - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    cut -= 1;
  }
  return trimmed.slice(0, cut).trimEnd();
}

export function validateAssistantMessages(
  raw: unknown
):
  | { ok: true; messages: AssistantChatInputMessage[] }
  | { ok: false; code: "INVALID_MESSAGES"; reason: string } {
  if (!Array.isArray(raw) || raw.length === 0) {
    return { ok: false, code: "INVALID_MESSAGES", reason: "Vui lòng nhập nội dung câu hỏi." };
  }
  if (raw.length > MAX_CHAT_MESSAGES) {
    return {
      ok: false,
      code: "INVALID_MESSAGES",
      reason: `Hội thoại tối đa ${MAX_CHAT_MESSAGES} lượt tin nhắn.`,
    };
  }
  const messages: AssistantChatInputMessage[] = [];
  for (const item of raw) {
    if (!isRecord(item)) {
      return {
        ok: false,
        code: "INVALID_MESSAGES",
        reason: "Định dạng tin nhắn không hợp lệ. Vui lòng tải lại và thử lại.",
      };
    }
    const role = item.role;
    if (role !== "user" && role !== "assistant") {
      return {
        ok: false,
        code: "INVALID_MESSAGES",
        reason: "Thông tin người gửi tin nhắn không hợp lệ. Vui lòng tải lại và thử lại.",
      };
    }
    if (typeof item.content !== "string") {
      return {
        ok: false,
        code: "INVALID_MESSAGES",
        reason: "Nội dung tin nhắn không hợp lệ. Vui lòng nhập lại câu hỏi.",
      };
    }
    const content = item.content.trim();
    if (!content) {
      return {
        ok: false,
        code: "INVALID_MESSAGES",
        reason: "Nội dung tin nhắn không được để trống.",
      };
    }
    if (role === "assistant") {
      messages.push({
        role,
        content: truncateAssistantHistoryMessage(content, MAX_ASSISTANT_MESSAGE_LENGTH),
      });
      continue;
    }
    if (content.length > MAX_CHAT_MESSAGE_LENGTH) {
      return {
        ok: false,
        code: "INVALID_MESSAGES",
        reason: `Câu hỏi tối đa ${formatInt(MAX_CHAT_MESSAGE_LENGTH)} ký tự.`,
      };
    }
    messages.push({ role, content });
  }
  return { ok: true, messages };
}

export const MAX_FEEDBACK_COMMENT_LENGTH = 1000;
const MAX_FEEDBACK_ID_LENGTH = 128;

export interface ValidatedAssistantFeedbackInput {
  conversation_id: string;
  message_id: string;
  helpful: boolean;
  comment: string;
}

export function validateAssistantFeedbackInput(
  raw: unknown
):
  | { ok: true; data: ValidatedAssistantFeedbackInput }
  | { ok: false; code: "INVALID_FEEDBACK"; reason: string } {
  if (!isRecord(raw)) {
    return {
      ok: false,
      code: "INVALID_FEEDBACK",
      reason: "Dữ liệu phản hồi không hợp lệ. Vui lòng thử lại.",
    };
  }
  if (typeof raw.conversation_id !== "string" || typeof raw.message_id !== "string") {
    return {
      ok: false,
      code: "INVALID_FEEDBACK",
      reason: "Thiếu mã hội thoại hoặc mã tin nhắn. Vui lòng tải lại và thử lại.",
    };
  }
  const conversationId = raw.conversation_id.trim();
  const messageId = raw.message_id.trim();
  if (!conversationId || conversationId.length > MAX_FEEDBACK_ID_LENGTH) {
    return {
      ok: false,
      code: "INVALID_FEEDBACK",
      reason: "Mã hội thoại không hợp lệ. Vui lòng tải lại và thử lại.",
    };
  }
  if (!messageId || messageId.length > MAX_FEEDBACK_ID_LENGTH) {
    return {
      ok: false,
      code: "INVALID_FEEDBACK",
      reason: "Mã tin nhắn không hợp lệ. Vui lòng tải lại và thử lại.",
    };
  }
  if (typeof raw.helpful !== "boolean") {
    return {
      ok: false,
      code: "INVALID_FEEDBACK",
      reason: "Vui lòng chọn đánh giá Hữu ích hoặc Chưa đúng.",
    };
  }
  if (raw.comment !== undefined && raw.comment !== null && typeof raw.comment !== "string") {
    return {
      ok: false,
      code: "INVALID_FEEDBACK",
      reason: "Nội dung góp ý không hợp lệ. Vui lòng kiểm tra và thử lại.",
    };
  }
  const comment = typeof raw.comment === "string" ? raw.comment.trim() : "";
  if (comment.length > MAX_FEEDBACK_COMMENT_LENGTH) {
    return {
      ok: false,
      code: "INVALID_FEEDBACK",
      reason: `Nội dung góp ý tối đa ${formatInt(MAX_FEEDBACK_COMMENT_LENGTH)} ký tự.`,
    };
  }
  return {
    ok: true,
    data: {
      conversation_id: conversationId,
      message_id: messageId,
      helpful: raw.helpful,
      comment,
    },
  };
}

export interface ValidatedDescribeProductInput {
  name: string;
  category_name: string;
  attributes: Record<string, string>;
  colors: string[];
  sizes: string[];
  price_vnd: number;
  tone: string;
}

export function validateDescribeProductInput(
  raw: unknown
): { ok: true; data: ValidatedDescribeProductInput } | { ok: false; reason: string } {
  if (!isRecord(raw)) {
    return { ok: false, reason: "Dữ liệu sản phẩm không hợp lệ. Vui lòng kiểm tra và thử lại." };
  }
  const name = asString(raw.name);
  if (name.length < 3) {
    return { ok: false, reason: "Tên sản phẩm cần tối thiểu 3 ký tự để AI tạo mô tả." };
  }
  if (name.length > 200) {
    return { ok: false, reason: "Tên sản phẩm tối đa 200 ký tự." };
  }
  const categoryName = asString(raw.category_name ?? raw.category).slice(0, 120);
  const colors = asStringList(raw.colors, 20);
  const sizes = asStringList(raw.sizes, 20);
  const priceVnd = Math.max(0, asInt(raw.price_vnd) ?? 0);
  const tone = asString(raw.tone).slice(0, 40) || "practical";

  const attributes: Record<string, string> = {};
  if (isRecord(raw.attributes)) {
    let count = 0;
    for (const [k, v] of Object.entries(raw.attributes)) {
      const cleanKey = k.trim().slice(0, 60);
      const cleanVal = asString(v).slice(0, 200);
      if (cleanKey && cleanVal) {
        attributes[cleanKey] = cleanVal;
        count++;
        if (count >= 20) break;
      }
    }
  }
  if (colors.length > 0 && !attributes.colors) {
    attributes.colors = colors.join(", ");
  }
  if (sizes.length > 0 && !attributes.sizes) {
    attributes.sizes = sizes.join(", ");
  }

  return {
    ok: true,
    data: {
      name,
      category_name: categoryName,
      attributes,
      colors,
      sizes,
      price_vnd: priceVnd,
      tone,
    },
  };
}

export interface ValidatedSellerReportInput {
  question: string;
  period: SellerReportPeriod;
}

export function validateSellerReportInput(
  raw: unknown
): { ok: true; data: ValidatedSellerReportInput } | { ok: false; reason: string } {
  if (!isRecord(raw)) {
    return { ok: false, reason: "Vui lòng nhập câu hỏi cần phân tích." };
  }
  const question = asString(raw.question);
  if (question.length < 3) {
    return { ok: false, reason: "Câu hỏi cần tối thiểu 3 ký tự." };
  }
  if (question.length > 500) {
    return { ok: false, reason: "Câu hỏi tối đa 500 ký tự." };
  }
  const period = normalizeSellerPeriod(raw.period);
  return { ok: true, data: { question, period } };
}
