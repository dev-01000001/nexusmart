import { isCartItemSelected } from "../commerce/cartSelection.ts";
import type { GwCart, GwCartItem } from "../commerce/types";

export const CART_DRIFT_WARNING_MESSAGE =
  "Giỏ hàng vừa thay đổi. Bạn kiểm tra lại sản phẩm rồi bấm Đặt hàng lần nữa.";

export const CART_REFRESH_FAILED_MESSAGE =
  "Không thể kiểm tra giỏ hàng lúc này. Bạn thử bấm Đặt hàng lại sau giây lát.";

export const CART_UNAVAILABLE_ITEMS_MESSAGE =
  "Giỏ hàng có sản phẩm không khả dụng. Bạn xóa các sản phẩm này khỏi giỏ trước khi đặt hàng.";

export const CART_STOCK_ISSUE_MESSAGE =
  "Có sản phẩm hết hàng hoặc vượt tồn kho. Bạn kiểm tra lại giỏ hàng.";

export interface CheckoutLineSnapshot {
  sku_id: string;
  quantity: number;
  flash_sale_item_id?: string | null;
  /** Optional integer unit price in VND; compared only when provided on both sides. */
  price_vnd?: number;
}

export interface CheckoutLineQuantityChange {
  sku_id: string;
  before: number;
  after: number;
}

export interface CheckoutLineFlashSaleChange {
  sku_id: string;
  before: string;
  after: string;
}

export interface CheckoutLinePriceChange {
  sku_id: string;
  before: number;
  after: number;
}

export interface CheckoutLinesDiff {
  drifted: boolean;
  added: CheckoutLineSnapshot[];
  removed: CheckoutLineSnapshot[];
  quantityChanged: CheckoutLineQuantityChange[];
  flashSaleChanged: CheckoutLineFlashSaleChange[];
  priceChanged: CheckoutLinePriceChange[];
}

interface NormalizedLine {
  sku_id: string;
  quantity: number;
  flash_sale_item_id: string;
  price_vnd?: number;
}

function normalizePriceVnd(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return Math.trunc(value);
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
    const priceVnd = normalizePriceVnd(raw?.price_vnd);
    const existing = map.get(skuId);
    if (existing) {
      existing.quantity += qty;
      if (flashId) existing.flash_sale_item_id = flashId;
      if (priceVnd !== undefined) existing.price_vnd = priceVnd;
    } else {
      map.set(skuId, {
        sku_id: skuId,
        quantity: qty,
        flash_sale_item_id: flashId,
        ...(priceVnd !== undefined ? { price_vnd: priceVnd } : {}),
      });
    }
  }
  return map;
}

function toSnapshot(line: NormalizedLine): CheckoutLineSnapshot {
  return {
    sku_id: line.sku_id,
    quantity: line.quantity,
    flash_sale_item_id: line.flash_sale_item_id,
    ...(line.price_vnd !== undefined ? { price_vnd: line.price_vnd } : {}),
  };
}

/**
 * Compare displayed checkout lines against authoritative server cart lines.
 * Order-insensitive: identical content in different order is treated as matched (`drifted: false`).
 * Compares `sku_id`, `quantity`, `flash_sale_item_id`, and (when present on both sides) `price_vnd`.
 */
export function diffCheckoutLines(
  displayed: readonly CheckoutLineSnapshot[],
  server: readonly CheckoutLineSnapshot[]
): CheckoutLinesDiff {
  const displayedMap = normalizeCheckoutLines(displayed);
  const serverMap = normalizeCheckoutLines(server);

  const allSkuIds = Array.from(new Set([...displayedMap.keys(), ...serverMap.keys()])).sort();

  const added: CheckoutLineSnapshot[] = [];
  const removed: CheckoutLineSnapshot[] = [];
  const quantityChanged: CheckoutLineQuantityChange[] = [];
  const flashSaleChanged: CheckoutLineFlashSaleChange[] = [];
  const priceChanged: CheckoutLinePriceChange[] = [];

  for (const skuId of allSkuIds) {
    const d = displayedMap.get(skuId);
    const s = serverMap.get(skuId);
    if (!d && s) {
      added.push(toSnapshot(s));
      continue;
    }
    if (d && !s) {
      removed.push(toSnapshot(d));
      continue;
    }
    if (!d || !s) continue;

    if (d.quantity !== s.quantity) {
      quantityChanged.push({ sku_id: skuId, before: d.quantity, after: s.quantity });
    }
    if (d.flash_sale_item_id !== s.flash_sale_item_id) {
      flashSaleChanged.push({
        sku_id: skuId,
        before: d.flash_sale_item_id,
        after: s.flash_sale_item_id,
      });
    }
    if (d.price_vnd !== undefined && s.price_vnd !== undefined && d.price_vnd !== s.price_vnd) {
      priceChanged.push({ sku_id: skuId, before: d.price_vnd, after: s.price_vnd });
    }
  }

  const drifted =
    added.length > 0 ||
    removed.length > 0 ||
    quantityChanged.length > 0 ||
    flashSaleChanged.length > 0 ||
    priceChanged.length > 0;

  return {
    drifted,
    added,
    removed,
    quantityChanged,
    flashSaleChanged,
    priceChanged,
  };
}

/**
 * Extract all cart items for the active shop from a shop-scoped `GwCart`.
 */
export function extractShopItemsFromCart(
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
  items: readonly Pick<GwCartItem, "sku_id" | "quantity" | "price_vnd">[],
  flashItemIdBySku: Record<string, string> = {}
): CheckoutLineSnapshot[] {
  return items
    .map((item) => {
      const skuId = (item.sku_id ?? "").trim();
      const qty = Math.max(0, Math.trunc(Number(item.quantity) || 0));
      const priceVnd = normalizePriceVnd(item.price_vnd);
      return {
        sku_id: skuId,
        quantity: qty,
        flash_sale_item_id: (flashItemIdBySku[skuId] ?? "").trim(),
        ...(priceVnd !== undefined ? { price_vnd: priceVnd } : {}),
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
  | {
      allowSubmit: true;
      reason: "ok";
      diff: CheckoutLinesDiff;
    }
  | {
      allowSubmit: false;
      reason:
        "refresh_failed" | "cart_changed" | "empty_selection" | "unavailable_items" | "stock_issue";
      diff: CheckoutLinesDiff | null;
      warningMessage: string | null;
      errorMessage: string | null;
    };

export interface EvaluateCheckoutCartBeforeSubmitInput {
  displayedLines: readonly CheckoutLineSnapshot[];
  refreshedCart: Pick<GwCart, "shop_groups" | "selected_total_items"> | null;
  shopId?: string;
  serverFlashItemIdBySku?: Record<string, string>;
}

/**
 * Pure gate run right before `POST /api/checkout` after refreshing the server cart:
 * allows submitting ONLY when the refreshed server cart is readable, has at least one selected
 * available item with valid stock, has no selected unavailable items, and matches the displayed
 * checkout lines (`sku_id`, `quantity`, `flash_sale_item_id`, and `price_vnd` when available).
 */
export function evaluateCheckoutCartBeforeSubmit(
  input: EvaluateCheckoutCartBeforeSubmitInput
): CheckoutPreSubmitDecision {
  if (!input.refreshedCart) {
    return {
      allowSubmit: false,
      reason: "refresh_failed",
      diff: null,
      warningMessage: null,
      errorMessage: CART_REFRESH_FAILED_MESSAGE,
    };
  }

  const allShopItems = extractShopItemsFromCart(input.refreshedCart, input.shopId);
  const selectedItems = extractSelectedCartItems(input.refreshedCart, input.shopId);
  const serverLines = buildCheckoutLineSnapshots(selectedItems, input.serverFlashItemIdBySku ?? {});
  const diff = diffCheckoutLines(input.displayedLines, serverLines);

  if (selectedItems.length === 0) {
    return {
      allowSubmit: false,
      reason: "empty_selection",
      diff,
      warningMessage: null,
      errorMessage: null,
    };
  }

  if (diff.drifted) {
    return {
      allowSubmit: false,
      reason: "cart_changed",
      diff,
      warningMessage: CART_DRIFT_WARNING_MESSAGE,
      errorMessage: null,
    };
  }

  const hasSelectedUnavailable = allShopItems.some(
    (it) => Boolean(it.unavailable) && it.selected !== false
  );
  if (hasSelectedUnavailable) {
    return {
      allowSubmit: false,
      reason: "unavailable_items",
      diff,
      warningMessage: null,
      errorMessage: CART_UNAVAILABLE_ITEMS_MESSAGE,
    };
  }

  const hasStockIssue = selectedItems.some(
    (it) => it.available_stock <= 0 || it.quantity > it.available_stock
  );
  if (hasStockIssue) {
    return {
      allowSubmit: false,
      reason: "stock_issue",
      diff,
      warningMessage: null,
      errorMessage: CART_STOCK_ISSUE_MESSAGE,
    };
  }

  return {
    allowSubmit: true,
    reason: "ok",
    diff,
  };
}
