// Pure preview-link resolver for Seller Center "Hỏi thử" assistant preview (zero React/Next imports).

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * Resolves a site-relative storefront path (e.g. `/products/ao-thun?x=1#y`) against a seller's
 * published storefront site URL (`http:`/`https:`).
 *
 * Returns `null` when no valid site URL is present or `href` is not a safe site-relative path,
 * so preview mode renders non-clickable text instead of targeting the root host.
 */
export function resolvePreviewHref(href: string, previewSiteUrl: string): string | null {
  if (typeof href !== "string" || typeof previewSiteUrl !== "string") return null;

  const trimmedSite = previewSiteUrl.trim();
  const trimmedHref = href.trim();
  if (!trimmedSite || !trimmedHref) return null;

  if (
    !trimmedHref.startsWith("/") ||
    trimmedHref.startsWith("//") ||
    trimmedHref.includes("\\") ||
    hasControlChar(trimmedHref)
  ) {
    return null;
  }

  let site: URL;
  try {
    site = new URL(trimmedSite);
  } catch {
    return null;
  }

  if (site.protocol !== "http:" && site.protocol !== "https:") {
    return null;
  }

  try {
    const resolved = new URL(trimmedHref, site.origin);
    if (resolved.origin !== site.origin) {
      return null;
    }
    return resolved.toString();
  } catch {
    return null;
  }
}
