// Single source of truth for legacy Vietnamese URL -> canonical English URL mappings (308),
// legacy query/hash aliases, and shared legacy path helpers (middleware, safeNextPath, pay_url).
// Zero I/O and zero imports so it runs identically in middleware, Server/Client Components, and node --test.

export type LegacyHostKind = "root" | "site";

export interface LegacyPathRule {
  readonly from: string;
  readonly to: string;
}

/**
 * Legacy 308 route handlers kept alive on the root host (`/gian-hang/[slug]`, `/san-pham/[slug]`).
 * Middleware MUST NOT statically redirect these on the root host; they resolve dynamically to the shop site.
 */
export const ROOT_DYNAMIC_LEGACY_PREFIXES = ["/gian-hang", "/san-pham"] as const;

/**
 * Legacy storefront paths on a tenant site host (`(site)/s/[host]`).
 * Longer/more-specific prefixes MUST appear before shorter ones.
 */
export const SITE_LEGACY_PATH_RULES: readonly LegacyPathRule[] = [
  { from: "/thanh-toan/cho", to: "/checkout/pending" },
  { from: "/thanh-toan", to: "/checkout" },
  { from: "/san-pham", to: "/products" },
  { from: "/tim-kiem", to: "/search" },
  { from: "/voucher", to: "/vouchers" },
  { from: "/gio-hang", to: "/cart" },
  { from: "/don-hang", to: "/orders" },
  { from: "/tra-cuu-don-hang", to: "/track-order" },
  { from: "/tra-cuu-don", to: "/track-order" },
  { from: "/tai-khoan", to: "/account" },
  { from: "/gioi-thieu", to: "/about" },
  { from: "/chinh-sach", to: "/policies" },
  { from: "/dang-nhap", to: "/login" },
  { from: "/dang-ky", to: "/register" },
  { from: "/quen-mat-khau", to: "/forgot-password" },
  { from: "/dat-lai-mat-khau", to: "/reset-password" },
];

/**
 * Legacy paths on the root platform host (`(shop)`, `(seller)`, `(admin)`).
 * Longer/more-specific prefixes MUST appear before shorter ones.
 * Deliberately excludes `/gian-hang` and `/san-pham` so the existing root-host 308 handlers keep running.
 */
export const ROOT_LEGACY_PATH_RULES: readonly LegacyPathRule[] = [
  { from: "/ve-nexusmart", to: "/about" },
  { from: "/tro-giup", to: "/help" },
  { from: "/cua-hang", to: "/shops" },
  { from: "/dang-nhap", to: "/login" },
  { from: "/dang-ky", to: "/register" },
  { from: "/quen-mat-khau", to: "/forgot-password" },
  { from: "/dat-lai-mat-khau", to: "/reset-password" },
  { from: "/seller/san-pham/moi", to: "/seller/products/new" },
  { from: "/seller/san-pham", to: "/seller/products" },
  { from: "/seller/don-hang", to: "/seller/orders" },
  { from: "/seller/tra-hang", to: "/seller/returns" },
  { from: "/seller/khuyen-mai", to: "/seller/promotions" },
  { from: "/seller/tai-chinh", to: "/seller/finance" },
  { from: "/seller/site/ten-mien", to: "/seller/site/domains" },
  { from: "/seller/site/xem-truoc", to: "/seller/site/preview" },
  { from: "/seller/bao-cao-ai", to: "/seller/ai-reports" },
  { from: "/seller/ho-so", to: "/seller/profile" },
  { from: "/seller/tuong-tac", to: "/seller/engagement" },
  { from: "/admin/gian-hang", to: "/admin/shops" },
  { from: "/admin/kiem-duyet", to: "/admin/moderation" },
  { from: "/admin/doi-soat", to: "/admin/reconciliation" },
  { from: "/admin/khieu-nai", to: "/admin/disputes" },
  { from: "/admin/cau-hinh", to: "/admin/settings" },
];

/**
 * Shop subdomains renamed on 2026-12-16 (old -> new). Middleware 308s an old name only when no live
 * site answers on it, so a shop that registers the name later wins.
 */
export const RENAMED_SITE_SUBDOMAINS: ReadonlyMap<string, string> = new Map([
  ["bach-dang", "bachdang-cotton"],
  ["sai-gon", "saigon-basics"],
  ["da-nang", "danang-naturals"],
  ["ha-noi", "hanoi-knit"],
  ["tra-ca-phe-cao-nguyen", "caonguyen-coffee"],
  ["gom-men-lam", "menlam-ceramics"],
  ["do-go-dong-ky", "dongky-woodworks"],
  ["bep-nho-tien-ich", "bepnho-kitchen"],
  ["linh-kien-so-pho-hue", "phohue-tech"],
  ["nha-co-be", "nhacobe-kids"],
  ["may-tre-phu-vinh", "phuvinh-rattan"],
  ["moc-lan-thao-moc", "moclan-botanics"],
  ["dac-san-miet-vuon", "mietvuon-pantry"],
  ["giay-do-so-tay-hue", "hue-paperworks"],
]);

/** Local checkout path prefixes allowed by `validateSafePayUrl` (canonical + legacy DB rows). */
export const ALLOWED_LOCAL_CHECKOUT_PREFIXES = ["/checkout/", "/thanh-toan/"] as const;

export type AccountTabKey = "overview" | "notifications" | "addresses" | "vouchers" | "wishlist";

const CANONICAL_ACCOUNT_TABS = new Set<AccountTabKey>([
  "overview",
  "notifications",
  "addresses",
  "vouchers",
  "wishlist",
]);

export const LEGACY_ACCOUNT_TAB_MAP: Readonly<Record<string, AccountTabKey>> = {
  "tong-quan": "overview",
  "thong-bao": "notifications",
  "dia-chi": "addresses",
  voucher: "vouchers",
  "yeu-thich": "wishlist",
};

export function normalizeAccountTab(raw: string | null | undefined): AccountTabKey | null {
  const key = (raw ?? "").trim().toLowerCase();
  if (!key) return null;
  if (CANONICAL_ACCOUNT_TABS.has(key as AccountTabKey)) {
    return key as AccountTabKey;
  }
  return LEGACY_ACCOUNT_TAB_MAP[key] ?? null;
}

export const LEGACY_HASH_MAP: Readonly<Record<string, string>> = {
  "danh-ba-gian-hang": "shop-directory",
  "xac-minh-sdt": "verify-phone",
  "thong-tin-ho-so": "profile-info",
  "cai-dat-thong-bao": "notification-settings",
  "don-gan-day": "recent-orders",
  "doi-tra": "returns",
  "thanh-toan-doi-soat": "payment-reconciliation",
  "bao-mat": "security",
};

export function normalizeLegacyHash(rawHash: string): string {
  if (!rawHash) return "";
  const hasPrefix = rawHash.startsWith("#");
  const key = hasPrefix ? rawHash.slice(1) : rawHash;
  const mapped = LEGACY_HASH_MAP[key];
  if (!mapped) return rawHash;
  return hasPrefix ? `#${mapped}` : mapped;
}

function applyRules(pathname: string, rules: readonly LegacyPathRule[]): string | null {
  for (const rule of rules) {
    if (pathname === rule.from) {
      return rule.to;
    }
    if (pathname.startsWith(`${rule.from}/`)) {
      const rest = pathname.slice(rule.from.length);
      return rest === "/" ? rule.to : `${rule.to}${rest}`;
    }
  }
  return null;
}

/**
 * Maps a legacy Vietnamese pathname on `hostKind` to its canonical English pathname, or returns
 * `null` when `pathname` is already canonical or not a legacy route for that host kind.
 */
export function resolveLegacyPathname(pathname: string, hostKind: LegacyHostKind): string | null {
  if (!pathname || !pathname.startsWith("/") || pathname.startsWith("//")) return null;
  const rules = hostKind === "site" ? SITE_LEGACY_PATH_RULES : ROOT_LEGACY_PATH_RULES;
  return applyRules(pathname, rules);
}

/**
 * Builds a same-host 308 redirect URL for a legacy Vietnamese pathname, preserving query string
 * and the exact incoming protocol + host (never switching hosts). Returns `null` if no redirect applies.
 */
export function buildLegacyRedirectUrl(opts: {
  pathname: string;
  search?: string;
  hostKind: LegacyHostKind;
  proto: string;
  host: string;
}): string | null {
  const mapped = resolveLegacyPathname(opts.pathname, opts.hostKind);
  if (!mapped || !mapped.startsWith("/") || mapped.startsWith("//")) return null;

  const scheme = opts.proto === "https" ? "https" : "http";
  const cleanHost = opts.host.trim();
  if (!cleanHost) return null;

  const origin = `${scheme}://${cleanHost}`;
  try {
    const base = new URL(origin);
    const target = new URL(`${mapped}${opts.search || ""}`, base);
    if (target.origin !== base.origin) return null;
    return target.href;
  } catch {
    return null;
  }
}

/**
 * Normalizes a relative internal URL (e.g. `?next=` target, notification link, or local pay_url):
 * maps legacy pathnames, known legacy query params (`?tab=`, `?trang=`, `?ten=`), and fixed legacy
 * `#hash` anchors to their canonical English counterparts.
 */
export function normalizeLegacyRelativeUrl(
  rawUrl: string,
  hostKind: LegacyHostKind | "auto" = "auto"
): string {
  if (!rawUrl || !rawUrl.startsWith("/") || rawUrl.startsWith("//")) return rawUrl;

  const hashIdx = rawUrl.indexOf("#");
  const withoutHash = hashIdx >= 0 ? rawUrl.slice(0, hashIdx) : rawUrl;
  const rawHash = hashIdx >= 0 ? rawUrl.slice(hashIdx) : "";
  const queryIdx = withoutHash.indexOf("?");
  const pathname = queryIdx >= 0 ? withoutHash.slice(0, queryIdx) : withoutHash;
  const rawQuery = queryIdx >= 0 ? withoutHash.slice(queryIdx + 1) : "";

  const mappedPath =
    hostKind === "auto"
      ? (resolveLegacyPathname(pathname, "root") ??
        resolveLegacyPathname(pathname, "site") ??
        pathname)
      : (resolveLegacyPathname(pathname, hostKind) ?? pathname);

  let nextSearch = queryIdx >= 0 ? `?${rawQuery}` : "";
  if (rawQuery) {
    const sp = new URLSearchParams(rawQuery);
    let mutated = false;

    if (mappedPath === "/account" && sp.has("tab")) {
      const rawTab = sp.get("tab") ?? "";
      const mappedTab = LEGACY_ACCOUNT_TAB_MAP[rawTab.trim().toLowerCase()];
      if (mappedTab) {
        sp.set("tab", mappedTab);
        mutated = true;
      }
    }
    if ((mappedPath === "/" || mappedPath === "/shops") && sp.has("trang") && !sp.has("page")) {
      const val = sp.get("trang") ?? "";
      sp.delete("trang");
      sp.set("page", val);
      mutated = true;
    }
    if (mappedPath === "/register" && sp.has("ten") && !sp.has("name")) {
      const val = sp.get("ten") ?? "";
      sp.delete("ten");
      sp.set("name", val);
      mutated = true;
    }

    if (mutated) {
      const serialized = sp.toString();
      nextSearch = serialized ? `?${serialized}` : "";
    }
  }

  const nextHash = rawHash ? normalizeLegacyHash(rawHash) : "";
  return `${mappedPath}${nextSearch}${nextHash}`;
}
