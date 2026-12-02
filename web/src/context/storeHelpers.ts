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

export interface CartLike {
  shop_groups?: ReadonlyArray<{
    items?: ReadonlyArray<{ sku_id?: string; quantity?: number }>;
  }>;
}

export interface AddToCartOutcome {
  addedQuantity: number;
  cartQuantity: number;
  atStockLimit: boolean;
  shouldOpenDrawer: boolean;
  message: string;
}

/**
 * Only suppress the global bottom-right success toast when the caller renders
 * its own confirmation surface (such as PDP's CartConfirmSheet) that would
 * otherwise be obscured by the toast. When actual addedQuantity === 0, the
 * sheet does not open so the toast must still fire.
 */
export function shouldShowAddToCartSuccessToast(input: {
  silentSuccessToast?: boolean;
  addedQuantity?: number;
}): boolean {
  if (input.addedQuantity === 0) return true;
  return !input.silentSuccessToast;
}

export function getCartSkuQuantity(cart: CartLike | null | undefined, skuId: string): number {
  const cleanId = skuId.trim();
  if (!cart || !cleanId) return 0;
  let total = 0;
  for (const group of cart.shop_groups ?? []) {
    for (const item of group.items ?? []) {
      if (item.sku_id === cleanId && typeof item.quantity === "number" && item.quantity > 0) {
        total += Math.trunc(item.quantity);
      }
    }
  }
  return total;
}

/**
 * Computes the actual quantity added to the cart (`after - before`) so UI surfaces
 * never claim items were added when the backend clamped the request at stock limit.
 */
export function resolveAddToCartOutcome(input: {
  requestedQty: number;
  beforeCart: CartLike | null | undefined;
  afterCart: CartLike | null | undefined;
  skuId: string;
  clampedToStock: boolean;
  label: string;
}): AddToCartOutcome {
  const requested = Math.max(1, Math.trunc(input.requestedQty));
  const beforeQty = getCartSkuQuantity(input.beforeCart, input.skuId);
  const afterQty = getCartSkuQuantity(input.afterCart, input.skuId);
  const actualAdded = input.afterCart
    ? Math.min(requested, Math.max(0, afterQty - beforeQty))
    : input.clampedToStock
      ? 0
      : requested;

  if (actualAdded <= 0) {
    const message =
      afterQty > 0
        ? `Giỏ hàng đã có tối đa ${afterQty} sản phẩm theo tồn kho.`
        : "Sản phẩm hiện không đủ tồn kho để thêm vào giỏ hàng.";
    return {
      addedQuantity: 0,
      cartQuantity: afterQty,
      atStockLimit: true,
      shouldOpenDrawer: false,
      message,
    };
  }

  if (input.clampedToStock || actualAdded < requested) {
    return {
      addedQuantity: actualAdded,
      cartQuantity: afterQty,
      atStockLimit: false,
      shouldOpenDrawer: true,
      message: `Đã thêm ${actualAdded} ${input.label} vào giỏ hàng (đã điều chỉnh theo tồn kho hiện có).`,
    };
  }

  return {
    addedQuantity: actualAdded,
    cartQuantity: afterQty,
    atStockLimit: false,
    shouldOpenDrawer: true,
    message: `Đã thêm ${input.label} vào giỏ hàng.`,
  };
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
