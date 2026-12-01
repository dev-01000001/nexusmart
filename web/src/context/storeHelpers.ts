/**
 * Pure helpers shared by StoreContext and storefront PDP / account views.
 * Kept React-free so Node unit tests can exercise toast and wishlist logic directly.
 */

export const VIEWER_PREFS_STORAGE_KEY = "nexusmart_viewer_prefs_v1";

export interface WishlistEntry {
  productId: string;
  skuCode?: string;
  addedAt: string;
}

export interface StoredViewerPrefs {
  wishlist: WishlistEntry[];
  recentlyViewed: string[];
}

/**
 * Only suppress the global bottom-right success toast when the caller renders
 * its own confirmation surface (such as PDP's CartConfirmSheet) that would
 * otherwise be obscured by the toast.
 */
export function shouldShowAddToCartSuccessToast(input: { silentSuccessToast?: boolean }): boolean {
  return !input.silentSuccessToast;
}

export function isProductWishlisted(
  entries: ReadonlyArray<WishlistEntry>,
  productId: string,
  skuCode?: string
): boolean {
  return entries.some((w) => w.productId === productId && (skuCode ? w.skuCode === skuCode : true));
}

export function toggleWishlistEntries(
  entries: ReadonlyArray<WishlistEntry>,
  productId: string,
  skuCode?: string,
  nowIso: string = new Date().toISOString()
): { entries: WishlistEntry[]; added: boolean } {
  const exists = isProductWishlisted(entries, productId, skuCode);
  if (exists) {
    return {
      added: false,
      entries: entries.filter(
        (w) => !(w.productId === productId && (skuCode ? w.skuCode === skuCode : true))
      ),
    };
  }
  return {
    added: true,
    entries: [{ productId, skuCode, addedAt: nowIso }, ...entries],
  };
}

export function parseStoredViewerPrefs(raw: string | null): StoredViewerPrefs {
  if (!raw) return { wishlist: [], recentlyViewed: [] };
  try {
    const parsed = JSON.parse(raw) as Partial<StoredViewerPrefs>;
    const wishlist = Array.isArray(parsed.wishlist)
      ? parsed.wishlist.filter(
          (w): w is WishlistEntry =>
            Boolean(w) && typeof w.productId === "string" && typeof w.addedAt === "string"
        )
      : [];
    const recentlyViewed = Array.isArray(parsed.recentlyViewed)
      ? parsed.recentlyViewed.filter((id): id is string => typeof id === "string").slice(0, 12)
      : [];
    return { wishlist, recentlyViewed };
  } catch {
    return { wishlist: [], recentlyViewed: [] };
  }
}

export function serializeViewerPrefs(prefs: StoredViewerPrefs): string {
  return JSON.stringify({
    wishlist: prefs.wishlist,
    recentlyViewed: prefs.recentlyViewed,
  });
}
