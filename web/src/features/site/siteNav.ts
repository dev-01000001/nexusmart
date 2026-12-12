export type SiteNavKey = "home" | "products" | "flash" | "vouchers" | "policies" | "about";

export interface ResolvedSiteNavItem {
  id: string;
  label: string;
  href: string;
  external?: boolean;
  openInNewTab?: boolean;
}

export const SITE_NAV_ITEMS: ReadonlyArray<{ key: SiteNavKey; label: string; href: string }> = [
  { key: "products", label: "Sản phẩm", href: "/products" },
  { key: "flash", label: "Flash Sale", href: "/flash-sale" },
  { key: "vouchers", label: "Mã giảm giá", href: "/vouchers" },
  { key: "about", label: "Giới thiệu", href: "/about" },
];

export const DEFAULT_NAV_ITEMS: ReadonlyArray<ResolvedSiteNavItem> = SITE_NAV_ITEMS.map((item) => ({
  id: item.key,
  label: item.label,
  href: item.href,
  external: false,
  openInNewTab: false,
}));

/**
 * Strips the internal `/s/<host>` rewrite prefix so storefront paths stay visible-relative (`/`..).
 */
export function stripInternalSitePrefix(rawPath: string | null | undefined): string {
  const path = rawPath || "/";
  const m = path.match(/^\/s\/[^/]+(\/.*)?$/);
  return m ? m[1] || "/" : path;
}

/**
 * Removes internal links targeting `/flash-sale` (after stripping `?query`, `#hash`, and
 * trailing slashes) while preserving external links and distinct paths such as `/flash-sale-x`.
 */
export function withoutFlashSaleLinks<T extends { href: string; external?: boolean }>(
  items: readonly T[]
): T[] {
  return items.filter((item) => {
    if (item.external) return true;
    const rawPath = (item.href ?? "").trim().split(/[?#]/, 1)[0] ?? "";
    const normalized = rawPath.replace(/\/+$/, "");
    return normalized !== "/flash-sale";
  });
}
