// Pure rules for redirecting legacy marketplace URLs on the root host to the matching shop site.
// Client-safe, unit tested.
import { foldVietnamese } from "../../lib/text.ts";
import type { DirectorySite } from "./directoryModel";

/**
 * True when an old shop slug points at this site: the backend shop id, the site's subdomain,
 * or the display name of the old storefront profile that used `slug`.
 */
export function shopMatchesLegacySlug(
  site: DirectorySite,
  slug: string,
  profileName: string | null | undefined
): boolean {
  const clean = slug.trim().toLowerCase();
  if (!clean) return false;
  if (site.shopId.toLowerCase() === clean) return true;
  if (site.host.split(".")[0] === clean) return true;
  return Boolean(profileName) && foldVietnamese(site.name) === foldVietnamese(profileName ?? "");
}

/** Absolute URL on the shop site: its home page, or a product page when `productSlug` is set. */
export function legacySiteTarget(origin: string, productSlug?: string): string {
  const base = origin.replace(/\/+$/, "");
  return productSlug ? `${base}/products/${encodeURIComponent(productSlug)}` : `${base}/`;
}
