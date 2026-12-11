// Pure account types & helpers (safe for client, server, and `node --test`).
import { normalizeLegacyRelativeUrl, type LegacyHostKind } from "../../lib/legacyPaths.ts";
import { sanitizeNextPath } from "../../lib/redirect.ts";
import { isValidSubdomainSyntax } from "../../lib/site/host.ts";

export interface GwAddress {
  id: string;
  user_id?: string;
  recipient_name: string;
  recipient_phone: string;
  province_code: string;
  province_name: string;
  ward_code: string;
  ward_name: string;
  street_address: string;
  legacy_province_code?: string;
  legacy_district_code?: string;
  legacy_ward_code?: string;
  is_default: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface AddressView {
  id: string;
  recipientName: string;
  phone: string;
  provinceCode: string;
  provinceName: string;
  wardCode: string;
  wardName: string;
  streetDetail: string;
  legacyProvinceCode?: string;
  legacyDistrictCode?: string;
  legacyWardCode?: string;
  isDefault: boolean;
}

export interface GwProvince {
  code: string;
  name: string;
}

export interface GwWard {
  code: string;
  province_code: string;
  name: string;
}

export interface AccountProfile {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  role: string;
  shopId: string;
  avatarUrl: string;
  dateOfBirth?: string;
  phoneVerified: boolean;
  memberSince: string;
  coins: number;
}

export function mapGatewayAddress(a: GwAddress): AddressView {
  const legacyProvinceCode = (a.legacy_province_code ?? "").trim();
  const legacyDistrictCode = (a.legacy_district_code ?? "").trim();
  const legacyWardCode = (a.legacy_ward_code ?? "").trim();
  return {
    id: a.id,
    recipientName: a.recipient_name,
    phone: a.recipient_phone,
    provinceCode: a.province_code,
    provinceName: a.province_name,
    wardCode: a.ward_code,
    wardName: a.ward_name,
    streetDetail: a.street_address,
    ...(legacyProvinceCode ? { legacyProvinceCode } : {}),
    ...(legacyDistrictCode ? { legacyDistrictCode } : {}),
    ...(legacyWardCode ? { legacyWardCode } : {}),
    isDefault: Boolean(a.is_default),
  };
}

export interface OrderAddressBookItem extends GwAddress {
  user_id: string;
  legacy_province_code: string;
  legacy_district_code: string;
  legacy_ward_code: string;
}

/** Converts an `AddressView` saved by `AccountAddressForm` into the gateway address shape used by order detail. */
export function toOrderAddressBookItem(view: AddressView): OrderAddressBookItem {
  return {
    id: view.id,
    user_id: "",
    recipient_name: view.recipientName,
    recipient_phone: view.phone,
    province_code: view.provinceCode,
    province_name: view.provinceName,
    ward_code: view.wardCode,
    ward_name: view.wardName,
    street_address: view.streetDetail,
    legacy_province_code: (view.legacyProvinceCode ?? "").trim(),
    legacy_district_code: (view.legacyDistrictCode ?? "").trim(),
    legacy_ward_code: (view.legacyWardCode ?? "").trim(),
    is_default: Boolean(view.isDefault),
  };
}

/**
 * Merges a newly created address into the order detail's local address book and selects it
 * immediately so the buyer can preview shipping fees and confirm the order address update.
 */
export function upsertOrderAddressOption<T extends GwAddress>(
  current: readonly T[],
  saved: AddressView
): { addresses: T[]; selectedAddressId: string } {
  const nextEntry = toOrderAddressBookItem(saved) as unknown as T;
  let replaced = false;
  const updated = current.map((item) => {
    if (item.id === saved.id) {
      replaced = true;
      return { ...item, ...nextEntry };
    }
    if (saved.isDefault && item.is_default) {
      return { ...item, is_default: false };
    }
    return item;
  });
  return {
    addresses: replaced ? updated : [nextEntry, ...updated],
    selectedAddressId: saved.id,
  };
}

/** Auto-opens the inline new-address form when the buyer's address book is empty (UC-B26). */
export function shouldAutoOpenNewAddressForm(addresses: readonly { id: string }[]): boolean {
  return addresses.length === 0;
}

/**
 * Validates that a redirect target is a same-origin relative path starting with a single `/`.
 * Normalizes dot-segments via `new URL()` (blocking `/..//evil.com`, `/%2e%2e//evil.com`),
 * rejects protocol-relative `//`, any backslash `\`, and all ASCII control characters.
 */
export function safeInternalPath(raw: string | null | undefined, fallback = "/"): string {
  return sanitizeNextPath(raw, fallback);
}

const AUTH_PAGE_PATHS = new Set(["/login", "/register", "/forgot-password", "/reset-password"]);

/**
 * Validates a `?next=` query parameter to prevent open redirects and auth-page loops.
 * Only accepts same-origin relative paths starting with a single `/`.
 * Normalizes legacy Vietnamese paths to their canonical English equivalents.
 */
export function safeNextPath(
  raw: string | null | undefined,
  fallback = "/account",
  hostKind: LegacyHostKind | "auto" = "auto"
): string {
  const safe = safeInternalPath(raw, "");
  if (!safe) return fallback;
  const normalized = normalizeLegacyRelativeUrl(safe, hostKind);
  const pathname = normalized.split(/[?#]/)[0] ?? "";
  if (AUTH_PAGE_PATHS.has(pathname)) {
    return fallback;
  }
  return normalized;
}

/** Map backend numeric province codes to the storefront ETA/shipping preview table codes. */
const NUMERIC_TO_LEGACY_PROVINCE: Record<number, string> = {
  1: "HN",
  4: "CB",
  8: "TQ",
  11: "DB",
  12: "LCH",
  14: "SL",
  15: "LC",
  19: "TNG",
  20: "LS",
  22: "QN",
  24: "BN",
  25: "PT",
  31: "HP",
  33: "HY",
  37: "NB",
  38: "TH",
  40: "NA",
  42: "HT",
  44: "QTR",
  46: "HUE",
  48: "DN",
  51: "QNG",
  52: "GL",
  56: "KH",
  66: "DL",
  68: "LD",
  75: "DNI",
  79: "HCM",
  80: "TNI",
  82: "DT",
  86: "VL",
  91: "AG",
  92: "CT",
  96: "CM",
};

export function toStorefrontProvinceCode(code: string): string {
  const num = Number.parseInt(code, 10);
  if (!Number.isNaN(num) && num in NUMERIC_TO_LEGACY_PROVINCE) {
    return NUMERIC_TO_LEGACY_PROVINCE[num];
  }
  return code;
}

export type BuyerNotificationCategory = "ORDER" | "PROMOTION" | "SYSTEM";

export interface BuyerNotificationItem {
  id: string;
  category: BuyerNotificationCategory;
  title: string;
  body: string;
  /** Sanitized relative storefront link or trusted platform/shop absolute URL, or `null` when unsafe. */
  link: string | null;
  /** Storefront label when a notification points to another shop on the platform (explicit shop name or subdomain). */
  siteLabel?: string;
  isRead: boolean;
  createdAt: string;
}

export interface BuyerNotificationsState {
  items: BuyerNotificationItem[];
  unreadCount: number;
  total: number;
  page: number;
  pageSize: number;
}

const SITE_EXACT_NOTIFICATION_ROUTES = new Set([
  "/",
  "/about",
  "/account",
  "/cart",
  "/checkout",
  "/flash-sale",
  "/forgot-password",
  "/login",
  "/policies",
  "/register",
  "/reset-password",
  "/search",
  "/track-order",
  "/vouchers",
]);

const SITE_OPTIONAL_CHILD_NOTIFICATION_ROUTES = new Set(["/products", "/orders"]);
const SITE_REQUIRED_CHILD_NOTIFICATION_PREFIXES = [
  "/collections/",
  "/pages/",
  "/checkout/pending/",
] as const;

const ROOT_PLATFORM_EXACT_NOTIFICATION_ROUTES = new Set([
  "/",
  "/shops",
  "/about",
  "/help",
  "/seller",
]);

function isLocalhostHostname(hostname: string): boolean {
  return hostname === "localhost" || hostname.endsWith(".localhost");
}

function normalizeStandardPort(port: string, protocol?: "http:" | "https:" | null): string {
  if (!port) return "";
  if (protocol === "https:") return port === "443" ? "" : port;
  if (protocol === "http:") return port === "80" ? "" : port;
  return port === "443" || port === "80" ? "" : port;
}

function isValidPortString(port: string): boolean {
  if (!/^\d{1,5}$/.test(port)) return false;
  const n = Number(port);
  return n >= 1 && n <= 65535;
}

interface ParsedHostSpec {
  protocol: "http:" | "https:" | null;
  hostname: string;
  /** Explicit non-default port (443/80 normalized to ""). */
  port: string;
  /** True when the input fixed a port or full origin (scheme + host). */
  hasConfiguredPort: boolean;
}

function parseHostSpec(
  raw: string | null | undefined,
  fallbackProtocol?: string | null
): ParsedHostSpec | null {
  const clean = (raw ?? "").trim().toLowerCase();
  if (!clean) return null;
  const normalizedFallbackProto =
    fallbackProtocol === "http:" || fallbackProtocol === "https:" ? fallbackProtocol : null;

  if (/^https?:\/\//i.test(clean)) {
    try {
      const parsedUrl = new URL(clean);
      if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") return null;
      const hostname = parsedUrl.hostname.toLowerCase().replace(/\.$/, "");
      if (!hostname) return null;
      return {
        protocol: parsedUrl.protocol,
        hostname,
        port: normalizeStandardPort(parsedUrl.port, parsedUrl.protocol),
        hasConfiguredPort: true,
      };
    } catch {
      return null;
    }
  }

  const hostPortMatch = clean.startsWith("[")
    ? /^(\[[^\]]+\])(?::(\d+))?$/.exec(clean)
    : /^([^:/?#]+)(?::(\d+))?$/.exec(clean);
  if (!hostPortMatch) return null;
  const hostname = hostPortMatch[1].replace(/\.$/, "");
  if (!hostname) return null;
  const rawPort = hostPortMatch[2] ?? "";
  if (rawPort && !isValidPortString(rawPort)) return null;
  return {
    protocol: null,
    hostname,
    port: normalizeStandardPort(rawPort, normalizedFallbackProto),
    hasConfiguredPort: Boolean(rawPort),
  };
}

function resolveCurrentProtocol(
  currentProtocol: string | null | undefined,
  currentHost: ParsedHostSpec | null
): "http:" | "https:" | null {
  if (currentProtocol === "http:" || currentProtocol === "https:") {
    return currentProtocol;
  }
  return currentHost?.protocol ?? null;
}

function matchesSchemeAndPort(
  parsed: URL,
  opts: {
    configuredProtocol: "http:" | "https:" | null;
    currentProtocol: "http:" | "https:" | null;
    expectedPort: string;
    allowHttp: boolean;
  }
): boolean {
  if (parsed.protocol === "http:" && !opts.allowHttp) {
    return false;
  }
  const expectedProtocol = opts.configuredProtocol ?? opts.currentProtocol;
  if (expectedProtocol && parsed.protocol !== expectedProtocol) {
    return false;
  }
  const linkPort = normalizeStandardPort(parsed.port, parsed.protocol as "http:" | "https:");
  return linkPort === opts.expectedPort;
}

function matchesSameSite(
  parsed: URL,
  targetHostname: string,
  currentHost: ParsedHostSpec | null,
  configuredRoot: ParsedHostSpec | null,
  currentProtocol?: string | null
): boolean {
  if (!currentHost || targetHostname !== currentHost.hostname) return false;
  const expectedPort = currentHost.hasConfiguredPort
    ? currentHost.port
    : configuredRoot?.hasConfiguredPort
      ? configuredRoot.port
      : "";
  const resolvedCurrentProto = resolveCurrentProtocol(currentProtocol, currentHost);
  return matchesSchemeAndPort(parsed, {
    configuredProtocol:
      currentHost.protocol ?? resolvedCurrentProto ?? configuredRoot?.protocol ?? null,
    currentProtocol: resolvedCurrentProto,
    expectedPort,
    allowHttp: isLocalhostHostname(targetHostname),
  });
}

function matchesTrustedRoot(
  parsed: URL,
  targetHostname: string,
  configuredRoot: ParsedHostSpec | null,
  currentHost: ParsedHostSpec | null,
  currentProtocol?: string | null
): boolean {
  if (!configuredRoot || targetHostname !== configuredRoot.hostname) return false;
  const expectedPort = configuredRoot.hasConfiguredPort
    ? configuredRoot.port
    : (currentHost?.port ?? "");
  return matchesSchemeAndPort(parsed, {
    configuredProtocol: configuredRoot.protocol,
    currentProtocol: resolveCurrentProtocol(currentProtocol, currentHost),
    expectedPort,
    allowHttp: isLocalhostHostname(configuredRoot.hostname),
  });
}

function matchPlatformShopSubdomain(
  parsed: URL,
  targetHostname: string,
  configuredRoot: ParsedHostSpec | null,
  currentHost: ParsedHostSpec | null,
  currentProtocol?: string | null
): string | null {
  if (!configuredRoot) return null;
  const suffix = `.${configuredRoot.hostname}`;
  if (!targetHostname.endsWith(suffix)) return null;
  const sub = targetHostname.slice(0, -suffix.length);
  if (!sub || sub.includes(".") || !isValidSubdomainSyntax(sub)) return null;

  const expectedPort = configuredRoot.hasConfiguredPort
    ? configuredRoot.port
    : (currentHost?.port ?? "");
  const ok = matchesSchemeAndPort(parsed, {
    configuredProtocol: configuredRoot.protocol,
    currentProtocol: resolveCurrentProtocol(currentProtocol, currentHost),
    expectedPort,
    allowHttp: isLocalhostHostname(configuredRoot.hostname) && isLocalhostHostname(targetHostname),
  });
  return ok ? sub : null;
}

function isValidRootPlatformPathname(pathname: string): boolean {
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (ROOT_PLATFORM_EXACT_NOTIFICATION_ROUTES.has(normalized)) return true;
  if (normalized.startsWith("/seller/")) {
    const rest = normalized.slice("/seller/".length);
    return rest.length > 0 && !rest.includes("..");
  }
  return false;
}

function isRealSitePathname(pathname: string): boolean {
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (SITE_EXACT_NOTIFICATION_ROUTES.has(normalized)) {
    return true;
  }
  for (const base of SITE_OPTIONAL_CHILD_NOTIFICATION_ROUTES) {
    if (normalized === base) return true;
    if (normalized.startsWith(`${base}/`)) {
      const rest = normalized.slice(base.length + 1);
      return rest.length > 0 && !rest.includes("/");
    }
  }
  for (const prefix of SITE_REQUIRED_CHILD_NOTIFICATION_PREFIXES) {
    if (normalized.startsWith(prefix)) {
      const rest = normalized.slice(prefix.length);
      return rest.length > 0 && !rest.includes("/");
    }
  }
  return false;
}

export interface SanitizeNotificationLinkOptions {
  /** Current browser/site host (e.g. `gom.nexusmart.localhost:3000`). */
  currentHost?: string | null;
  /** Optional active browser protocol (`http:` or `https:`) to enforce same-protocol cross-shop links. */
  currentProtocol?: string | null;
  /** Optional explicit platform root host or origin (e.g. `https://nexusmartai.store`). */
  rootHost?: string | null;
}

/**
 * Validates and resolves a notification `link` for a storefront site host:
 * - Relative paths targeting real site routes (including legacy VI slugs) are returned as relative paths.
 * - Absolute `http(s)` URLs on the current site host or trusted platform root host are converted to
 *   site-relative paths when targeting storefront routes, or preserved as absolute URLs when targeting
 *   valid root-platform routes (e.g. `/shops`, `/seller`).
 * - Absolute `http(s)` URLs on another platform shop subdomain (`<shop>.<rootHost>`, matching protocol/port
 *   and non-reserved DNS label) targeting a real storefront route are preserved as absolute URLs so
 *   cross-shop order notifications remain navigable in the same tab.
 * - Rejects untrusted external URLs, protocol-relative URLs, `/admin/*`, `/s/*`, `/api/*`, and unknown paths.
 */
export function sanitizeNotificationSiteLink(
  raw: string | null | undefined,
  opts?: SanitizeNotificationLinkOptions
): string | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return null;

  if (/^https?:\/\//i.test(trimmed)) {
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      return null;
    }
    if (
      (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
      parsed.username ||
      parsed.password
    ) {
      return null;
    }
    const targetHostname = parsed.hostname.toLowerCase().replace(/\.$/, "");
    if (!targetHostname) return null;

    const currentHost = parseHostSpec(opts?.currentHost, opts?.currentProtocol);
    const configuredRoot = parseHostSpec(opts?.rootHost, opts?.currentProtocol);
    const isSameSite = matchesSameSite(
      parsed,
      targetHostname,
      currentHost,
      configuredRoot,
      opts?.currentProtocol
    );
    const isTrustedRoot = matchesTrustedRoot(
      parsed,
      targetHostname,
      configuredRoot,
      currentHost,
      opts?.currentProtocol
    );
    const crossShopSubdomain =
      !isSameSite && !isTrustedRoot
        ? matchPlatformShopSubdomain(
            parsed,
            targetHostname,
            configuredRoot,
            currentHost,
            opts?.currentProtocol
          )
        : null;

    if (!isSameSite && !isTrustedRoot && !crossShopSubdomain) {
      return null;
    }

    const relative = sanitizeNextPath(`${parsed.pathname}${parsed.search}${parsed.hash}`, "");
    if (!relative) return null;

    if (crossShopSubdomain) {
      const siteNormalized = normalizeLegacyRelativeUrl(relative, "site");
      const sitePathname = siteNormalized.split(/[?#]/)[0] ?? "";
      if (!isRealSitePathname(sitePathname)) {
        return null;
      }
      return `${parsed.origin}${siteNormalized}`;
    }

    if (isTrustedRoot && !isSameSite && isValidRootPlatformPathname(parsed.pathname)) {
      return parsed.toString();
    }

    const siteNormalized = normalizeLegacyRelativeUrl(relative, "site");
    const sitePathname = siteNormalized.split(/[?#]/)[0] ?? "";
    if (isRealSitePathname(sitePathname)) {
      return siteNormalized;
    }
    if (isTrustedRoot && isValidRootPlatformPathname(parsed.pathname)) {
      return parsed.toString();
    }
    return null;
  }

  const safe = sanitizeNextPath(trimmed, "");
  if (!safe) return null;
  const normalized = normalizeLegacyRelativeUrl(safe, "site");
  const pathname = normalized.split(/[?#]/)[0] ?? "";
  if (!isRealSitePathname(pathname)) {
    return null;
  }
  return normalized;
}

function extractCrossShopNotificationLabel(
  sanitizedLink: string | null,
  rawRecord: Record<string, unknown>,
  opts?: SanitizeNotificationLinkOptions
): string | undefined {
  const explicitName =
    typeof rawRecord.shop_name === "string"
      ? rawRecord.shop_name.trim()
      : typeof rawRecord.shopName === "string"
        ? rawRecord.shopName.trim()
        : "";
  if (!sanitizedLink || !/^https?:\/\//i.test(sanitizedLink)) {
    return undefined;
  }
  try {
    const parsed = new URL(sanitizedLink);
    const targetHostname = parsed.hostname.toLowerCase().replace(/\.$/, "");
    const currentHost = parseHostSpec(opts?.currentHost, opts?.currentProtocol);
    const configuredRoot = parseHostSpec(opts?.rootHost, opts?.currentProtocol);
    if (!targetHostname) return undefined;
    if (
      matchesSameSite(parsed, targetHostname, currentHost, configuredRoot, opts?.currentProtocol)
    ) {
      return undefined;
    }
    if (
      matchesTrustedRoot(parsed, targetHostname, configuredRoot, currentHost, opts?.currentProtocol)
    ) {
      return undefined;
    }
    if (explicitName) return explicitName;
    const sub = matchPlatformShopSubdomain(
      parsed,
      targetHostname,
      configuredRoot,
      currentHost,
      opts?.currentProtocol
    );
    return sub || targetHostname;
  } catch {
    return undefined;
  }
}

function normalizeNotificationCategory(raw: unknown): BuyerNotificationCategory {
  const clean = typeof raw === "string" ? raw.trim().toUpperCase() : "";
  if (clean === "ORDER" || clean === "NOTIFICATION_CATEGORY_ORDER") return "ORDER";
  if (clean === "PROMOTION" || clean === "NOTIFICATION_CATEGORY_PROMOTION") return "PROMOTION";
  return "SYSTEM";
}

export function getNotificationCategoryLabel(category: BuyerNotificationCategory): string {
  switch (category) {
    case "ORDER":
      return "Đơn hàng";
    case "PROMOTION":
      return "Khuyến mãi";
    default:
      return "Hệ thống";
  }
}

function parseTimestampMs(iso: string): number {
  if (!iso) return Number.NEGATIVE_INFINITY;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : Number.NEGATIVE_INFINITY;
}

function toNonNegativeInt(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return Math.max(0, Math.trunc(raw));
  }
  if (typeof raw === "string" && /^\d+$/.test(raw.trim())) {
    return Math.max(0, Number.parseInt(raw.trim(), 10));
  }
  return null;
}

/**
 * Normalizes gateway `GET /api/notifications` payloads into newest-first buyer notification items
 * with safe storefront links and non-negative unread/total counts.
 */
export function normalizeBuyerNotificationsResponse(
  raw: unknown,
  linkOpts?: SanitizeNotificationLinkOptions
): BuyerNotificationsState {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const rawList = Array.isArray(obj.items)
    ? obj.items
    : Array.isArray(obj.notifications)
      ? obj.notifications
      : [];

  const parsed: Array<{ item: BuyerNotificationItem; index: number; ts: number }> = [];
  const seenIds = new Set<string>();
  for (let i = 0; i < rawList.length; i += 1) {
    const entry = rawList[i];
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as Record<string, unknown>;
    const id = typeof rec.id === "string" ? rec.id.trim() : "";
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);

    const title = typeof rec.title === "string" ? rec.title.trim() : "";
    const body = typeof rec.body === "string" ? rec.body.trim() : "";
    const createdAt =
      typeof rec.created_at === "string"
        ? rec.created_at.trim()
        : typeof rec.createdAt === "string"
          ? rec.createdAt.trim()
          : "";
    const isRead = Boolean(rec.is_read ?? rec.isRead);
    const link = sanitizeNotificationSiteLink(
      typeof rec.link === "string" ? rec.link : null,
      linkOpts
    );
    const siteLabel = extractCrossShopNotificationLabel(link, rec, linkOpts);

    parsed.push({
      item: {
        id,
        category: normalizeNotificationCategory(rec.category),
        title: title || "Thông báo mới",
        body,
        link,
        ...(siteLabel ? { siteLabel } : {}),
        isRead,
        createdAt,
      },
      index: i,
      ts: parseTimestampMs(createdAt),
    });
  }

  parsed.sort((a, b) => {
    if (b.ts !== a.ts) return b.ts - a.ts;
    return a.index - b.index;
  });

  const items = parsed.map((p) => p.item);
  const unreadFromPayload = toNonNegativeInt(obj.unread_count ?? obj.unreadCount);
  const totalFromPayload = toNonNegativeInt(obj.total);
  const pageFromPayload = toNonNegativeInt(obj.page);
  const pageSizeFromPayload = toNonNegativeInt(obj.page_size ?? obj.pageSize);

  const unreadCount =
    unreadFromPayload !== null ? unreadFromPayload : items.filter((item) => !item.isRead).length;
  const total = totalFromPayload !== null ? Math.max(totalFromPayload, items.length) : items.length;

  return {
    items,
    unreadCount,
    total,
    page: pageFromPayload && pageFromPayload >= 1 ? pageFromPayload : 1,
    pageSize: pageSizeFromPayload && pageSizeFromPayload >= 1 ? pageSizeFromPayload : 20,
  };
}

export function applyMarkReadLocally(
  state: BuyerNotificationsState,
  opts: {
    notificationIds?: readonly string[];
    markAll?: boolean;
    serverUnreadCount?: number;
  }
): BuyerNotificationsState {
  const idSet = new Set((opts.notificationIds ?? []).map((id) => id.trim()).filter(Boolean));
  let newlyRead = 0;
  const items = state.items.map((item) => {
    const shouldMark = Boolean(opts.markAll) || idSet.has(item.id);
    if (!shouldMark || item.isRead) return item;
    newlyRead += 1;
    return { ...item, isRead: true };
  });

  const unreadCount =
    typeof opts.serverUnreadCount === "number" && Number.isFinite(opts.serverUnreadCount)
      ? Math.max(0, Math.trunc(opts.serverUnreadCount))
      : opts.markAll
        ? 0
        : Math.max(0, state.unreadCount - newlyRead);

  return {
    ...state,
    items,
    unreadCount,
  };
}

/**
 * Reverts ONLY the targeted notification IDs back to unread (`isRead: false`), adjusting
 * `unreadCount` without overwriting concurrent read-state mutations to other items.
 */
export function revertMarkReadLocally(
  state: BuyerNotificationsState,
  opts: { notificationIds: readonly string[]; minimumUnreadCount?: number }
): BuyerNotificationsState {
  const idSet = new Set(opts.notificationIds.map((id) => id.trim()).filter(Boolean));
  let reverted = 0;
  const items =
    idSet.size > 0
      ? state.items.map((item) => {
          if (!idSet.has(item.id) || !item.isRead) return item;
          reverted += 1;
          return { ...item, isRead: false };
        })
      : state.items;

  const baseUnread = state.unreadCount + reverted;
  const nextUnread =
    typeof opts.minimumUnreadCount === "number" && Number.isFinite(opts.minimumUnreadCount)
      ? Math.max(baseUnread, Math.max(0, Math.trunc(opts.minimumUnreadCount)))
      : baseUnread;

  if (reverted === 0 && nextUnread === state.unreadCount) {
    return state;
  }

  return {
    ...state,
    items,
    unreadCount: nextUnread,
  };
}

export interface NotificationReadTransitionInput {
  /** Generation counter captured when the request started (`seqRef.current`). */
  startedSeq: number;
  /** Current generation counter when the request settles (`seqRef.current`). */
  currentSeq: number;
  /**
   * Monotonic mutation counter captured when the request started (`mutationSeqRef.current`).
   * Incremented on every mark-one, mark-all, tab switch, or reload. Defaults to `startedSeq`.
   */
  mutationSeq?: number;
  /**
   * Latest monotonic mutation counter when the request settles (`mutationSeqRef.current`).
   * Only the latest mutation (with no other concurrent in-flight mark-read) may overwrite
   * `unreadCount` from `serverUnreadCount`. Defaults to `currentSeq`.
   */
  latestMutationSeq?: number;
  /**
   * True when another mark-read request in the same generation is still in flight; keeps local
   * `unreadCount` until concurrent mutations settle so an earlier server count cannot skew rollbacks.
   */
  hasOtherInFlight?: boolean;
  /** IDs targeted by this mutation (used for single-item confirm/revert or mark-all revert). */
  notificationIds?: readonly string[];
  markAll?: boolean;
  phase: "confirm" | "revert";
  serverUnreadCount?: number;
  minimumUnreadCount?: number;
}

/**
 * Pure generation- and mutation-order-aware functional updater for async notification mark-read:
 * - If `currentSeq !== startedSeq` (tab switched, list reloaded, or superseded by mark-all),
 *   returns `state` unchanged so stale responses never overwrite items, unreadCount, or roll back items.
 * - On `confirm` in the same generation, merges read state onto the latest `state` and only applies
 *   `serverUnreadCount` when this mutation is the latest (`mutationSeq === latestMutationSeq`) and
 *   no sibling mutation is still in flight; otherwise computes `unreadCount` from local state.
 * - On `revert` in the same generation, rolls back ONLY the targeted IDs.
 */
export function reconcileNotificationMarkRead(
  state: BuyerNotificationsState,
  input: NotificationReadTransitionInput
): BuyerNotificationsState {
  if (input.currentSeq !== input.startedSeq) {
    return state;
  }

  const startedMutation = input.mutationSeq ?? input.startedSeq;
  const latestMutation = input.latestMutationSeq ?? input.currentSeq;
  const canAcceptServerUnread = startedMutation === latestMutation && !input.hasOtherInFlight;

  if (input.phase === "confirm") {
    return applyMarkReadLocally(state, {
      notificationIds: input.notificationIds,
      markAll: input.markAll,
      serverUnreadCount: canAcceptServerUnread ? input.serverUnreadCount : undefined,
    });
  }

  return revertMarkReadLocally(state, {
    notificationIds: input.notificationIds ?? [],
    minimumUnreadCount: input.minimumUnreadCount,
  });
}

/** Builds a `fetch` init with `keepalive: true` so mark-read survives off-SPA navigation. */
export function buildMarkNotificationReadKeepaliveInit(notificationId: string): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    credentials: "same-origin",
    keepalive: true,
    body: JSON.stringify({ notification_ids: [notificationId], mark_all: false }),
  };
}

export interface ProfileUpdatePatch {
  fullName?: string;
  phone?: string;
  avatarUrl?: string;
  dateOfBirth?: string;
  phoneVerified?: boolean;
}

const DATE_OF_BIRTH_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const VN_YMD_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Ho_Chi_Minh",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export const INVALID_DATE_OF_BIRTH_MESSAGE =
  "Ngày sinh không hợp lệ. Vui lòng nhập theo định dạng YYYY-MM-DD (độ tuổi từ 13 đến 120).";

export type OptionalDateOfBirthResult =
  { ok: true; dateOfBirth: string } | { ok: false; error: string };

export type ProfileDateOfBirthSubmissionResult =
  | {
      ok: true;
      /** Defined only when changed (including `""` to clear an existing value). */
      dateOfBirth?: string;
    }
  | { ok: false; error: string };

/**
 * Validates optional `date_of_birth` (`YYYY-MM-DD`, valid calendar date, age 13..120 in Vietnam time).
 */
export function parseOptionalDateOfBirth(
  raw: string | null | undefined,
  nowMs = Date.now()
): OptionalDateOfBirthResult {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) {
    return { ok: true, dateOfBirth: "" };
  }
  const match = DATE_OF_BIRTH_RE.exec(trimmed);
  if (!match) {
    return { ok: false, error: INVALID_DATE_OF_BIRTH_MESSAGE };
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() + 1 !== month ||
    probe.getUTCDate() !== day
  ) {
    return { ok: false, error: INVALID_DATE_OF_BIRTH_MESSAGE };
  }

  const parts = VN_YMD_FORMATTER.formatToParts(new Date(nowMs));
  const nowYear = Number(parts.find((p) => p.type === "year")?.value ?? 0);
  const nowMonth = Number(parts.find((p) => p.type === "month")?.value ?? 0);
  const nowDay = Number(parts.find((p) => p.type === "day")?.value ?? 0);
  if (!nowYear || !nowMonth || !nowDay) {
    return { ok: false, error: INVALID_DATE_OF_BIRTH_MESSAGE };
  }

  let age = nowYear - year;
  if (nowMonth < month || (nowMonth === month && nowDay < day)) {
    age -= 1;
  }
  if (age < 13 || age > 120) {
    return { ok: false, error: INVALID_DATE_OF_BIRTH_MESSAGE };
  }

  return { ok: true, dateOfBirth: trimmed };
}

export function resolveProfileDateOfBirthSubmission(
  draftDob: string | null | undefined,
  existingDob: string | null | undefined,
  nowMs = Date.now()
): ProfileDateOfBirthSubmissionResult {
  const draft = (draftDob ?? "").trim();
  const existing = (existingDob ?? "").trim();
  if (draft === existing) {
    return { ok: true };
  }
  const check = parseOptionalDateOfBirth(draft, nowMs);
  if (!check.ok) {
    return check;
  }
  return { ok: true, dateOfBirth: check.dateOfBirth };
}

export function formatDateOfBirthDisplay(isoDate: string | null | undefined): string {
  const trimmed = (isoDate ?? "").trim();
  const match = DATE_OF_BIRTH_RE.exec(trimmed);
  if (!match) return "";
  return `${match[3]}/${match[2]}/${match[1]}`;
}

const MAX_AVATAR_URL_LENGTH = 500;
const INTERNAL_MEDIA_PATH_RE = /^\/media\/[A-Za-z0-9._/-]+$/;

export type OptionalAvatarUrlResult = { ok: true; url: string } | { ok: false; error: string };

export type ProfileAvatarSubmissionResult =
  | {
      ok: true;
      /** Defined only when the avatar changed (including `""` to clear an existing avatar). */
      avatarUrl?: string;
    }
  | { ok: false; error: string };

/**
 * Validates an optional buyer avatar URL:
 * - Blank / whitespace clears the avatar (`""`).
 * - Allows safe `https://` URLs (no credentials, ≤ 500 chars) or internal `/media/...` paths.
 * - Rejects `http://`, `javascript:`, `data:`, and malformed URLs.
 */
export function parseOptionalHttpsAvatarUrl(
  raw: string | null | undefined
): OptionalAvatarUrlResult {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) {
    return { ok: true, url: "" };
  }
  if (trimmed.length > MAX_AVATAR_URL_LENGTH || /[\u0000-\u001F\u007F]/.test(trimmed)) {
    return {
      ok: false,
      error: "Đường dẫn ảnh đại diện phải là URL https:// hợp lệ (tối đa 500 ký tự).",
    };
  }
  if (/\s/.test(trimmed)) {
    return {
      ok: false,
      error: "Đường dẫn ảnh đại diện không được chứa khoảng trắng.",
    };
  }
  if (INTERNAL_MEDIA_PATH_RE.test(trimmed) && !trimmed.includes("..")) {
    return { ok: true, url: trimmed };
  }
  if (!/^https:\/\//i.test(trimmed)) {
    return {
      ok: false,
      error: "Đường dẫn ảnh đại diện phải bắt đầu bằng https:// hợp lệ.",
    };
  }
  const afterScheme = trimmed.slice("https://".length);
  const authorityEnd = afterScheme.search(/[/?#]/);
  const rawAuthority = authorityEnd === -1 ? afterScheme : afterScheme.slice(0, authorityEnd);
  if (!rawAuthority || rawAuthority.includes("@") || rawAuthority.includes("\\")) {
    return {
      ok: false,
      error: "Đường dẫn ảnh đại diện phải bắt đầu bằng https:// hợp lệ.",
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      error: "Đường dẫn ảnh đại diện phải bắt đầu bằng https:// hợp lệ.",
    };
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.username ||
    parsed.password ||
    !parsed.hostname ||
    (!parsed.hostname.includes(".") && parsed.hostname !== "localhost")
  ) {
    return {
      ok: false,
      error: "Đường dẫn ảnh đại diện phải bắt đầu bằng https:// hợp lệ.",
    };
  }
  return { ok: true, url: trimmed };
}

/**
 * Resolves the optional `avatarUrl` field for `PATCH /api/auth/me`:
 * - Unchanged from `existingAvatarUrl` -> omits `avatarUrl` so backend keeps the current value
 *   (checked before parsing so legacy `http://` avatars never block updating name/phone).
 * - Cleared while an avatar exists -> returns `avatarUrl: ""` so backend clears the avatar.
 * - Changed to a valid `https://` or `/media/*` URL -> returns the trimmed URL.
 */
export function resolveProfileAvatarSubmission(
  draftAvatarUrl: string | null | undefined,
  existingAvatarUrl: string | null | undefined
): ProfileAvatarSubmissionResult {
  const draft = (draftAvatarUrl ?? "").trim();
  const existing = (existingAvatarUrl ?? "").trim();
  if (draft === existing) {
    return { ok: true };
  }
  const check = parseOptionalHttpsAvatarUrl(draft);
  if (!check.ok) {
    return check;
  }
  return { ok: true, avatarUrl: check.url };
}

/**
 * Splits a shop's voucher list cleanly into the buyer's saved wallet (`saved: true`)
 * and remaining unsaved shop vouchers (`saved !== true`) so `/account?tab=vouchers`
 * never mixes saved and unsaved vouchers together.
 */
export function partitionAccountVouchers<T extends { saved?: boolean }>(
  vouchers: readonly T[]
): { saved: T[]; discoverable: T[] } {
  const saved: T[] = [];
  const discoverable: T[] = [];
  for (const v of vouchers) {
    if (v.saved) {
      saved.push(v);
    } else {
      discoverable.push(v);
    }
  }
  return { saved, discoverable };
}

/**
 * Merges a `PATCH /api/auth/me` response user into local `AccountProfile` state.
 * Authoritatively reflects backend `phoneVerified` and defensively clears verification whenever
 * the normalized phone number changes.
 */
export function mergeUpdatedAccountProfile(
  prev: AccountProfile,
  updatedUser: ProfileUpdatePatch | null | undefined,
  submitted?: { fullName?: string; phone?: string; avatarUrl?: string; dateOfBirth?: string }
): { profile: AccountProfile; phoneChanged: boolean } {
  const nextFullName = (updatedUser?.fullName ?? submitted?.fullName ?? prev.fullName).trim();
  const nextPhone = (updatedUser?.phone ?? submitted?.phone ?? prev.phone).trim();
  const prevNormPhone = prev.phone.replace(/\s+/g, "").trim();
  const nextNormPhone = nextPhone.replace(/\s+/g, "").trim();
  const phoneChanged = prevNormPhone !== nextNormPhone;

  const nextPhoneVerified =
    typeof updatedUser?.phoneVerified === "boolean"
      ? updatedUser.phoneVerified
      : phoneChanged
        ? false
        : prev.phoneVerified;

  const nextAvatarUrl =
    updatedUser?.avatarUrl !== undefined
      ? updatedUser.avatarUrl.trim()
      : submitted?.avatarUrl !== undefined
        ? submitted.avatarUrl.trim()
        : prev.avatarUrl;

  const nextDateOfBirth =
    updatedUser?.dateOfBirth !== undefined
      ? updatedUser.dateOfBirth.trim()
      : submitted?.dateOfBirth !== undefined
        ? submitted.dateOfBirth.trim()
        : (prev.dateOfBirth ?? "");

  return {
    profile: {
      ...prev,
      fullName: nextFullName,
      phone: nextPhone,
      avatarUrl: nextAvatarUrl,
      dateOfBirth: nextDateOfBirth,
      phoneVerified: nextPhoneVerified,
    },
    phoneChanged,
  };
}

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MIN_LENGTH_MESSAGE = "Mật khẩu cần tối thiểu 8 ký tự.";
export const PASSWORD_CHANGED_LOGIN_HREF = "/login?passwordChanged=1";
export const PASSWORD_CHANGED_NOTICE = "Đã đổi mật khẩu. Vui lòng đăng nhập lại.";
export const EMAIL_CHANGED_LOGIN_HREF = "/login?emailChanged=1";
export const EMAIL_CHANGED_NOTICE = "Email đã đổi, vui lòng đăng nhập lại bằng email mới.";

export interface PasswordStrength {
  score: number;
  label: string;
  indicatorClass: string;
  textClass: string;
}

export function calcPasswordStrength(pw: string): PasswordStrength {
  if (!pw) {
    return {
      score: 0,
      label: "Chưa nhập",
      indicatorClass: "[&>[data-slot=progress-indicator]]:bg-muted-foreground",
      textClass: "text-muted-foreground",
    };
  }
  let points = 0;
  if (pw.length >= 8) points += 25;
  if (pw.length >= 12) points += 15;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) points += 20;
  if (/\d/.test(pw)) points += 20;
  if (/[^a-zA-Z0-9]/.test(pw)) points += 20;
  if (points >= 80) {
    return {
      score: 100,
      label: "Mạnh",
      indicatorClass: "[&>[data-slot=progress-indicator]]:bg-badge-success-ink",
      textClass: "text-badge-success-ink",
    };
  }
  if (points >= 55) {
    return {
      score: 65,
      label: "Tốt",
      indicatorClass: "[&>[data-slot=progress-indicator]]:bg-brand",
      textClass: "text-brand",
    };
  }
  if (points >= 35) {
    return {
      score: 40,
      label: "Trung bình",
      indicatorClass: "[&>[data-slot=progress-indicator]]:bg-badge-warning-ink",
      textClass: "text-badge-warning-ink",
    };
  }
  return {
    score: 20,
    label: "Yếu",
    indicatorClass: "[&>[data-slot=progress-indicator]]:bg-destructive",
    textClass: "text-destructive",
  };
}

export type ChangePasswordFieldKey = "currentPassword" | "newPassword" | "confirmPassword";

export interface ChangePasswordFormValues {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}

export type ChangePasswordValidationResult =
  { ok: true } | { ok: false; errors: Partial<Record<ChangePasswordFieldKey, string>> };

/**
 * Validates the buyer "Đổi mật khẩu" form without trimming passwords, matching Register strength rules.
 */
export function validateChangePasswordForm(
  values: ChangePasswordFormValues
): ChangePasswordValidationResult {
  const errors: Partial<Record<ChangePasswordFieldKey, string>> = {};
  if (values.currentPassword.length === 0) {
    errors.currentPassword = "Vui lòng nhập mật khẩu hiện tại.";
  }
  if (values.newPassword.length === 0) {
    errors.newPassword = "Vui lòng nhập mật khẩu mới.";
  } else if (values.newPassword.length < PASSWORD_MIN_LENGTH) {
    errors.newPassword = PASSWORD_MIN_LENGTH_MESSAGE;
  }
  if (values.confirmPassword !== values.newPassword) {
    errors.confirmPassword = "Mật khẩu nhập lại chưa khớp.";
  }
  return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true };
}

export interface ChangePasswordRequestPayload {
  current_password: string;
  new_password: string;
}

export type ChangePasswordParseResult =
  { ok: true; payload: ChangePasswordRequestPayload } | { ok: false; error: string };

/**
 * Parses a BFF `POST /api/auth/password` body strictly: keeps only `current_password` and
 * `new_password` as verbatim untrimmed strings (never forwards `user_id` or extra client fields).
 */
export function parseChangePasswordRequest(raw: unknown): ChangePasswordParseResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Vui lòng nhập đầy đủ mật khẩu hiện tại và mật khẩu mới." };
  }
  const body = raw as Record<string, unknown>;
  const currentPassword = body.current_password;
  const newPassword = body.new_password;
  if (
    typeof currentPassword !== "string" ||
    currentPassword.length === 0 ||
    typeof newPassword !== "string" ||
    newPassword.length === 0
  ) {
    return { ok: false, error: "Vui lòng nhập đầy đủ mật khẩu hiện tại và mật khẩu mới." };
  }
  return {
    ok: true,
    payload: {
      current_password: currentPassword,
      new_password: newPassword,
    },
  };
}
