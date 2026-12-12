import { isCartItemSelected } from "../commerce/cartSelection.ts";
import type { GwCart, GwCartItem } from "../commerce/types";

export const CART_DRIFT_WARNING_MESSAGE =
  "Giỏ hàng vừa thay đổi. Bạn kiểm tra lại sản phẩm rồi bấm Đặt hàng lần nữa.";

const CART_REFRESH_FAILED_MESSAGE =
  "Không thể kiểm tra giỏ hàng lúc này. Bạn thử bấm Đặt hàng lại sau giây lát.";

const CART_UNAVAILABLE_ITEMS_MESSAGE =
  "Giỏ hàng có sản phẩm không khả dụng. Bạn xóa các sản phẩm này khỏi giỏ trước khi đặt hàng.";

const CART_STOCK_ISSUE_MESSAGE =
  "Có sản phẩm hết hàng hoặc vượt tồn kho. Bạn kiểm tra lại giỏ hàng.";

export interface CheckoutLineSnapshot {
  sku_id: string;
  quantity: number;
  flash_sale_item_id?: string | null;
}

interface NormalizedLine {
  quantity: number;
  flash_sale_item_id: string;
}

function normalizeCheckoutLines(
  lines: readonly CheckoutLineSnapshot[]
): Map<string, NormalizedLine> {
  const map = new Map<string, NormalizedLine>();
  for (const raw of lines ?? []) {
    const skuId = typeof raw?.sku_id === "string" ? raw.sku_id.trim() : "";
    const qty = Math.max(0, Math.trunc(Number(raw?.quantity) || 0));
    if (!skuId || qty <= 0) continue;
    const flashId =
      typeof raw?.flash_sale_item_id === "string" ? raw.flash_sale_item_id.trim() : "";
    const existing = map.get(skuId);
    if (existing) {
      existing.quantity += qty;
      if (flashId) existing.flash_sale_item_id = flashId;
    } else {
      map.set(skuId, { quantity: qty, flash_sale_item_id: flashId });
    }
  }
  return map;
}

/**
 * Compare displayed checkout lines against authoritative server cart lines.
 * Order-insensitive: identical content in different order is treated as matched (`drifted: false`).
 * Compares `sku_id`, `quantity`, and `flash_sale_item_id`.
 */
export function diffCheckoutLines(
  displayed: readonly CheckoutLineSnapshot[],
  server: readonly CheckoutLineSnapshot[]
): { drifted: boolean } {
  const displayedMap = normalizeCheckoutLines(displayed);
  const serverMap = normalizeCheckoutLines(server);
  if (displayedMap.size !== serverMap.size) {
    return { drifted: true };
  }
  for (const [skuId, d] of displayedMap) {
    const s = serverMap.get(skuId);
    if (!s || d.quantity !== s.quantity || d.flash_sale_item_id !== s.flash_sale_item_id) {
      return { drifted: true };
    }
  }
  return { drifted: false };
}

function extractShopItemsFromCart(
  cart: Pick<GwCart, "shop_groups"> | null | undefined,
  shopId?: string
): GwCartItem[] {
  const groups = cart?.shop_groups ?? [];
  if (groups.length === 0) return [];
  const cleanShopId = (shopId ?? "").trim();
  const matched = cleanShopId ? groups.find((g) => g.shop_id === cleanShopId) : groups[0];
  return matched?.items ?? [];
}

/**
 * Extract selected, available cart items for the active shop from a `GwCart`.
 * Respects `cart.selected_total_items === 0` so an empty selection never slips through.
 */
export function extractSelectedCartItems(
  cart: Pick<GwCart, "shop_groups" | "selected_total_items"> | null | undefined,
  shopId?: string
): GwCartItem[] {
  if (!cart || cart.selected_total_items === 0) return [];
  return extractShopItemsFromCart(cart, shopId).filter((it) => isCartItemSelected(it));
}

/**
 * Build comparable `CheckoutLineSnapshot` entries from selected cart items and active flash-sale IDs.
 */
export function buildCheckoutLineSnapshots(
  items: readonly Pick<GwCartItem, "sku_id" | "quantity">[],
  flashItemIdBySku: Record<string, string> = {}
): CheckoutLineSnapshot[] {
  return items
    .map((item) => {
      const skuId = (item.sku_id ?? "").trim();
      const qty = Math.max(0, Math.trunc(Number(item.quantity) || 0));
      return {
        sku_id: skuId,
        quantity: qty,
        flash_sale_item_id: (flashItemIdBySku[skuId] ?? "").trim(),
      };
    })
    .filter((line) => line.sku_id.length > 0 && line.quantity > 0);
}

/**
 * Compute integer VND subtotal across previewable selected cart lines.
 * Matches server `isPreviewableCartItem` (`!unavailable && selected !== false && available_stock > 0 && quantity > 0`)
 * so out-of-stock lines do not cause false preview drift loops.
 */
export function computePreviewableSubtotalVnd(
  items: readonly Pick<
    GwCartItem,
    "price_vnd" | "quantity" | "selected" | "unavailable" | "available_stock"
  >[]
): number {
  let sum = 0;
  for (const item of items ?? []) {
    if (!isCartItemSelected(item)) continue;
    const stock = Number(item.available_stock);
    const qty = Math.trunc(Number(item.quantity) || 0);
    if (!Number.isFinite(stock) || stock <= 0 || qty <= 0) continue;
    const unitVnd = Math.max(0, Math.trunc(Number(item.price_vnd) || 0));
    sum += unitVnd * qty;
  }
  return sum;
}

/**
 * Detect when `/api/vouchers/preview` (or `/api/vouchers/validate`) computed discounts against a
 * different server cart than the lines currently displayed on `/checkout`.
 */
export function hasPreviewSubtotalDrift(
  displayedPreviewableSubtotalVnd: number,
  previewTotalSubtotalVnd: number | null | undefined
): boolean {
  if (typeof previewTotalSubtotalVnd !== "number" || !Number.isFinite(previewTotalSubtotalVnd)) {
    return false;
  }
  return Math.trunc(previewTotalSubtotalVnd) !== Math.trunc(displayedPreviewableSubtotalVnd);
}

export type CheckoutPreSubmitDecision =
  | { allowSubmit: true; reason: "ok" }
  | {
      allowSubmit: false;
      reason:
        "refresh_failed" | "cart_changed" | "empty_selection" | "unavailable_items" | "stock_issue";
      warningMessage: string | null;
      errorMessage: string | null;
    };

export interface EvaluateCheckoutCartBeforeSubmitInput {
  displayedLines: readonly CheckoutLineSnapshot[];
  refreshedCart: Pick<GwCart, "shop_groups" | "selected_total_items"> | null;
  shopId?: string;
  serverFlashItemIdBySku?: Record<string, string>;
  /** Optional displayed previewable subtotal; catches server price drift without comparing per-line price. */
  expectedSubtotalVnd?: number;
}

/**
 * Pure gate run right before `POST /api/checkout` (and after preview drift refresh):
 * allows submitting ONLY when the refreshed server cart is readable, has at least one selected
 * available item with valid stock, has no selected unavailable items, and matches the displayed
 * checkout lines (`sku_id`, `quantity`, `flash_sale_item_id`) and expected subtotal (when given).
 */
export function evaluateCheckoutCartBeforeSubmit(
  input: EvaluateCheckoutCartBeforeSubmitInput
): CheckoutPreSubmitDecision {
  if (!input.refreshedCart) {
    return {
      allowSubmit: false,
      reason: "refresh_failed",
      warningMessage: null,
      errorMessage: CART_REFRESH_FAILED_MESSAGE,
    };
  }

  const allShopItems = extractShopItemsFromCart(input.refreshedCart, input.shopId);
  const selectedItems = extractSelectedCartItems(input.refreshedCart, input.shopId);
  if (selectedItems.length === 0) {
    return {
      allowSubmit: false,
      reason: "empty_selection",
      warningMessage: null,
      errorMessage: null,
    };
  }

  const serverLines = buildCheckoutLineSnapshots(selectedItems, input.serverFlashItemIdBySku ?? {});
  const lineDrifted = diffCheckoutLines(input.displayedLines, serverLines).drifted;
  const subtotalDrifted =
    typeof input.expectedSubtotalVnd === "number" &&
    Number.isFinite(input.expectedSubtotalVnd) &&
    computePreviewableSubtotalVnd(selectedItems) !== Math.trunc(input.expectedSubtotalVnd);

  if (lineDrifted || subtotalDrifted) {
    return {
      allowSubmit: false,
      reason: "cart_changed",
      warningMessage: CART_DRIFT_WARNING_MESSAGE,
      errorMessage: null,
    };
  }

  if (allShopItems.some((it) => Boolean(it.unavailable) && it.selected !== false)) {
    return {
      allowSubmit: false,
      reason: "unavailable_items",
      warningMessage: null,
      errorMessage: CART_UNAVAILABLE_ITEMS_MESSAGE,
    };
  }

  if (selectedItems.some((it) => it.available_stock <= 0 || it.quantity > it.available_stock)) {
    return {
      allowSubmit: false,
      reason: "stock_issue",
      warningMessage: null,
      errorMessage: CART_STOCK_ISSUE_MESSAGE,
    };
  }

  return { allowSubmit: true, reason: "ok" };
}
