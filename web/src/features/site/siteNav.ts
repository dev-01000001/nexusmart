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

export const POLICIES_NAV_ITEM: ResolvedSiteNavItem = {
  id: "policies",
  label: "Chính sách",
  href: "/policies",
  external: false,
  openInNewTab: false,
};

/**
 * Strips the internal `/s/<host>` rewrite prefix so storefront paths stay visible-relative (`/`..).
 */
export function stripInternalSitePrefix(rawPath: string | null | undefined): string {
  const path = rawPath || "/";
  const m = path.match(/^\/s\/[^/]+(\/.*)?$/);
  return m ? m[1] || "/" : path;
}

function normalizeInternalNavPath(href: string | undefined): string {
  const rawPath = (href ?? "").trim().split(/[?#]/, 1)[0] ?? "";
  return rawPath.replace(/\/+$/, "");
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
    return normalizeInternalNavPath(item.href) !== "/flash-sale";
  });
}

/**
 * Appends `POLICIES_NAV_ITEM` when no internal item targets `/policies` (after stripping
 * `?query`, `#hash`, and trailing slashes). Returns the list unchanged if one already exists.
 */
export function withPoliciesLink(
  items: ReadonlyArray<ResolvedSiteNavItem>
): ReadonlyArray<ResolvedSiteNavItem> {
  const hasPolicies = items.some(
    (item) => !item.external && normalizeInternalNavPath(item.href) === "/policies"
  );
  if (hasPolicies) return items;
  return [...items, POLICIES_NAV_ITEM];
}
