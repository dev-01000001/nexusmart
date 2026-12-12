// Pure page-context derivation, sanitization, starter prompts, and handoff reasons (H1).
// Zero external imports so SiteSupportDock can import this without affecting site First Load JS.

export const ASSISTANT_PAGE_KINDS = [
  "home",
  "catalog",
  "product",
  "cart",
  "checkout",
  "orders",
  "account",
  "other",
] as const;

export type AssistantPageKind = (typeof ASSISTANT_PAGE_KINDS)[number];

export interface AssistantPageContext {
  kind: AssistantPageKind;
  product_slug?: string;
}

const PAGE_KIND_SET: ReadonlySet<string> = new Set(ASSISTANT_PAGE_KINDS);
const PRODUCT_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const MAX_PRODUCT_SLUG_LENGTH = 120;

function stripSitePrefixAndQuery(rawPathname: string): string {
  const withoutQuery = rawPathname.split(/[?#]/)[0] ?? "";
  const trimmed = withoutQuery.trim();
  if (!trimmed) return "/";
  const sitePrefixMatch = trimmed.match(/^\/s\/[^/]+(\/.*)?$/);
  const visible = sitePrefixMatch ? sitePrefixMatch[1] || "/" : trimmed;
  const withLeadingSlash = visible.startsWith("/") ? visible : `/${visible}`;
  return withLeadingSlash.length > 1 ? withLeadingSlash.replace(/\/+$/, "") || "/" : "/";
}

function isValidProductSlug(slug: unknown): slug is string {
  return (
    typeof slug === "string" &&
    slug.length > 0 &&
    slug.length <= MAX_PRODUCT_SLUG_LENGTH &&
    PRODUCT_SLUG_RE.test(slug)
  );
}

/**
 * Derives the H1 page context from a storefront site pathname (with or without `/s/[host]` prefix).
 * Mapping:
 * - `/` -> `home`
 * - `/products`, `/collections/*`, `/search`, `/flash-sale`, `/vouchers` -> `catalog`
 * - `/products/<slug>` -> `product` (attaches `product_slug` only when matching H1 regex and <= 120 chars)
 * - `/cart` -> `cart`
 * - `/checkout*` -> `checkout`
 * - `/orders*`, `/track-order` -> `orders`
 * - `/account*` -> `account`
 * - everything else -> `other`
 */
export function deriveAssistantPageContext(rawPathname?: string | null): AssistantPageContext {
  const path = stripSitePrefixAndQuery(rawPathname ?? "/");
  if (path === "/") {
    return { kind: "home" };
  }
  if (
    path === "/products" ||
    path === "/collections" ||
    path.startsWith("/collections/") ||
    path === "/search" ||
    path === "/flash-sale" ||
    path === "/vouchers"
  ) {
    return { kind: "catalog" };
  }
  if (path.startsWith("/products/")) {
    const rest = path.slice("/products/".length);
    if (rest && !rest.includes("/")) {
      return isValidProductSlug(rest)
        ? { kind: "product", product_slug: rest }
        : { kind: "product" };
    }
    return { kind: "other" };
  }
  if (path === "/cart") {
    return { kind: "cart" };
  }
  if (path === "/checkout" || path.startsWith("/checkout/")) {
    return { kind: "checkout" };
  }
  if (
    path === "/orders" ||
    path.startsWith("/orders/") ||
    path === "/track-order" ||
    path.startsWith("/track-order/")
  ) {
    return { kind: "orders" };
  }
  if (path === "/account" || path.startsWith("/account/")) {
    return { kind: "account" };
  }
  return { kind: "other" };
}

/**
 * Validates and normalizes an untrusted client `page` object per H1:
 * - `undefined` / `null` -> `undefined` (omitted, preserving existing behavior)
 * - unknown `kind` (or non-object value) -> `{ kind: "other" }`
 * - `product_slug` kept ONLY when `kind === "product"`, matching `^[a-z0-9]+(?:-[a-z0-9]+)*$`, length <= 120
 */
export function sanitizeAssistantPageContext(raw: unknown): AssistantPageContext | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { kind: "other" };
  }
  const obj = raw as Record<string, unknown>;
  const rawKind = typeof obj.kind === "string" ? obj.kind.trim() : "";
  const kind: AssistantPageKind = PAGE_KIND_SET.has(rawKind)
    ? (rawKind as AssistantPageKind)
    : "other";

  if (kind === "product" && isValidProductSlug(obj.product_slug)) {
    return { kind: "product", product_slug: obj.product_slug };
  }
  return { kind };
}

const DEFAULT_STARTER_PROMPTS = [
  "Gợi ý sản phẩm dưới 300.000₫",
  "Chính sách đổi trả",
  "Kiểm tra đơn gần nhất",
] as const;

const CART_CHECKOUT_STARTER_PROMPTS = [
  "Mã giảm giá đang có",
  "Phí vận chuyển",
  "Chính sách đổi trả",
] as const;

const PRODUCT_STARTER_PROMPTS = [
  "Tư vấn phân loại sản phẩm này",
  "Sản phẩm này còn hàng không?",
  "Chính sách đổi trả",
] as const;

const ORDERS_STARTER_PROMPTS = [
  "Kiểm tra đơn gần nhất",
  "Cách yêu cầu trả hàng/hoàn tiền",
] as const;

/** Contextual starter prompts shown before the buyer sends any message (brief item 9). */
export function getStarterPromptsForPage(kind: AssistantPageKind): readonly string[] {
  if (kind === "cart" || kind === "checkout") {
    return CART_CHECKOUT_STARTER_PROMPTS;
  }
  if (kind === "product") {
    return PRODUCT_STARTER_PROMPTS;
  }
  if (kind === "orders") {
    return ORDERS_STARTER_PROMPTS;
  }
  return DEFAULT_STARTER_PROMPTS;
}

/**
 * Selects starter prompts for the empty state:
 * - On the home page (`kind === "home"`), uses non-empty shop `starter_prompts` when configured.
 * - On product, cart, checkout, orders, and other pages (or when `starter_prompts` is empty),
 *   keeps contextual prompts from `getStarterPromptsForPage`.
 */
export function resolveStarterPromptsForPage(
  kind: AssistantPageKind,
  customStarterPrompts?: readonly string[] | null
): readonly string[] {
  if (kind === "home" && Array.isArray(customStarterPrompts)) {
    const cleaned: string[] = [];
    const seen = new Set<string>();
    for (const raw of customStarterPrompts) {
      if (typeof raw !== "string") continue;
      const trimmed = raw.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      cleaned.push(trimmed);
      if (cleaned.length >= 4) break;
    }
    if (cleaned.length > 0) {
      return cleaned;
    }
  }
  return getStarterPromptsForPage(kind);
}

/** Human-readable Vietnamese handoff reason derived from `page.kind` (brief item 3). */
export function getHandoffReasonForPage(page: AssistantPageContext): string {
  switch (page.kind) {
    case "cart":
      return "Khách hàng cần nhân viên cửa hàng hỗ trợ tại trang giỏ hàng";
    case "checkout":
      return "Khách hàng cần nhân viên cửa hàng hỗ trợ tại trang thanh toán";
    case "product":
      return "Khách hàng cần nhân viên cửa hàng tư vấn thêm về sản phẩm đang xem";
    case "orders":
      return "Khách hàng cần nhân viên cửa hàng hỗ trợ về đơn hàng";
    case "account":
      return "Khách hàng cần nhân viên cửa hàng hỗ trợ về tài khoản";
    case "catalog":
      return "Khách hàng cần nhân viên cửa hàng tư vấn chọn sản phẩm";
    default:
      return "Khách hàng yêu cầu trao đổi trực tiếp với nhân viên cửa hàng";
  }
}

export type SupportDockMode = "closed" | "chooser" | "assistant" | "chat";

/**
 * Determines whether SiteSupportDock should render for the given storefront pathname & mode:
 * - Always visible when open (`mode !== "closed"`), including after navigating to `/cart` or `/checkout`.
 * - When closed (`mode === "closed"`), hidden only on `/checkout`; visible on `/cart` so buyers
 *   can open the assistant directly from the cart page to ask about and apply shop vouchers.
 */
export function shouldShowSupportLauncher(
  rawPathname: string | null | undefined,
  mode: SupportDockMode
): boolean {
  if (mode !== "closed") return true;
  const path = stripSitePrefixAndQuery(rawPathname ?? "/");
  return path !== "/checkout";
}

/**
 * True on storefront routes that render a fixed mobile bottom CTA bar (`/cart`, `/checkout*`,
 * `/products/*`), lifting the floating support launcher above the CTA bar.
 */
export function isAboveMobileStickyBar(rawPathname: string | null | undefined): boolean {
  const path = stripSitePrefixAndQuery(rawPathname ?? "/");
  return (
    path === "/cart" ||
    path.startsWith("/cart/") ||
    path === "/checkout" ||
    path.startsWith("/checkout/") ||
    path.startsWith("/products/")
  );
}

export type SupportDockDesktopSide = "left" | "right";

/**
 * Determines which horizontal corner SiteSupportDock anchors to on desktop (`lg` and up).
 * On `/cart`, anchors to `"left"` so the open assistant/chat panel never overlaps the
 * right-hand sticky order summary column ("Tổng tạm tính" and "Tiến hành thanh toán").
 * All other storefront routes keep the default `"right"` corner.
 */
export function getSupportDockDesktopSide(
  rawPathname: string | null | undefined
): SupportDockDesktopSide {
  const path = stripSitePrefixAndQuery(rawPathname ?? "/");
  return path === "/cart" || path.startsWith("/cart/") ? "left" : "right";
}
