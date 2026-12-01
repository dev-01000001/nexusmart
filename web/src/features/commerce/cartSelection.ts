import type { GwCart, GwCartItem } from "./types";

export const MAX_CART_SELECTION_SKU_IDS = 200;

export type CartSelectionParseError = "INVALID_SELECTED" | "INVALID_SKU_IDS" | "TOO_MANY_SKU_IDS";

export type CartSelectionParseResult =
  { ok: true; skuIds: string[]; selected: boolean } | { ok: false; code: CartSelectionParseError };

export interface CartSelectionSummary {
  /** Total selected item quantity (available lines only). */
  selectedItemCount: number;
  /** Total selected subtotal in integer VND (available lines only). */
  selectedSubtotalVnd: number;
  /** Number of selected available SKU lines. */
  selectedLineCount: number;
  /** Number of selectable (available) SKU lines in the cart. */
  selectableLineCount: number;
  /** True when at least one selectable line exists and all are selected. */
  allSelected: boolean;
  /** True when some (but not all) selectable lines are selected. */
  someSelected: boolean;
  /** True when at least one available line is selected for checkout. */
  canCheckout: boolean;
}

/**
 * Whether a cart line counts as selected for totals, promo preview, and checkout.
 * Legacy fixtures omitting `selected` default to `true`; unavailable lines never count.
 */
export function isCartItemSelected(
  item: Pick<GwCartItem, "selected" | "unavailable"> | null | undefined
): boolean {
  return Boolean(item && !item.unavailable && item.selected !== false);
}

/**
 * Validate and normalize the buyer BFF payload for `PATCH /api/cart/selection`.
 * Client-supplied `shop_id` is intentionally ignored; the route derives `shop_id` from Host.
 */
export function parseCartSelectionRequest(raw: unknown): CartSelectionParseResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, code: "INVALID_SELECTED" };
  }
  const body = raw as Record<string, unknown>;
  if (typeof body.selected !== "boolean") {
    return { ok: false, code: "INVALID_SELECTED" };
  }

  let skuIds: string[] = [];
  if (body.sku_ids !== undefined && body.sku_ids !== null) {
    if (!Array.isArray(body.sku_ids)) {
      return { ok: false, code: "INVALID_SKU_IDS" };
    }
    if (body.sku_ids.length > MAX_CART_SELECTION_SKU_IDS) {
      return { ok: false, code: "TOO_MANY_SKU_IDS" };
    }
    const seen = new Set<string>();
    const cleaned: string[] = [];
    for (const entry of body.sku_ids) {
      if (typeof entry !== "string") {
        return { ok: false, code: "INVALID_SKU_IDS" };
      }
      const trimmed = entry.trim();
      if (!trimmed) {
        return { ok: false, code: "INVALID_SKU_IDS" };
      }
      if (!seen.has(trimmed)) {
        seen.add(trimmed);
        cleaned.push(trimmed);
      }
    }
    skuIds = cleaned;
  }

  return { ok: true, skuIds, selected: body.selected };
}

function nonNegativeInt(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return Math.trunc(value);
}

/**
 * Compute selected-item count and subtotal for a shop-scoped cart.
 * Uses server-provided `selected_total_items` / `selected_subtotal_vnd` when present,
 * falling back to summing selected & available items when absent.
 */
export function computeCartSelectionSummary(
  cart: Pick<GwCart, "selected_total_items" | "selected_subtotal_vnd"> | null | undefined,
  items: readonly Pick<GwCartItem, "price_vnd" | "quantity" | "selected" | "unavailable">[]
): CartSelectionSummary {
  let selectableLineCount = 0;
  let selectedLineCount = 0;
  let computedItems = 0;
  let computedSubtotalVnd = 0;

  for (const item of items) {
    if (item.unavailable) continue;
    selectableLineCount += 1;
    if (item.selected === false) continue;
    selectedLineCount += 1;
    const qty = Math.max(0, Math.trunc(Number(item.quantity) || 0));
    const unitVnd = Math.max(0, Math.trunc(Number(item.price_vnd) || 0));
    computedItems += qty;
    computedSubtotalVnd += unitVnd * qty;
  }

  const serverItems = nonNegativeInt(cart?.selected_total_items);
  const serverSubtotal = nonNegativeInt(cart?.selected_subtotal_vnd);
  const selectedItemCount = serverItems ?? computedItems;

  return {
    selectedItemCount,
    selectedSubtotalVnd: serverSubtotal ?? computedSubtotalVnd,
    selectedLineCount,
    selectableLineCount,
    allSelected: selectableLineCount > 0 && selectedLineCount === selectableLineCount,
    someSelected: selectedLineCount > 0 && selectedLineCount < selectableLineCount,
    canCheckout: selectedLineCount > 0 && (serverItems === null || serverItems > 0),
  };
}

export type CheckoutCartGateState =
  "ready" | "order_check_notice" | "no_selected_items" | "only_unavailable" | "empty_cart";

export interface CheckoutCartGateInput {
  /** Authoritative shop-scoped cart items (available + unavailable). */
  items: readonly Pick<GwCartItem, "selected" | "unavailable">[];
  /** Optional server-provided `cart.selected_total_items`. */
  selectedTotalItems?: number | null;
  /** True when an uncertain/F5 checkout attempt may already have created an order. */
  showOrderCheckNotice?: boolean;
}

/**
 * Pure decision helper for `/checkout`: determines whether the buyer can place an order
 * or must be blocked (e.g. direct URL / stale tab with 0 selected items -> prompt + `/cart` link).
 */
export function resolveCheckoutCartGate(input: CheckoutCartGateInput): CheckoutCartGateState {
  const items = input.items ?? [];
  let availableCount = 0;
  let selectedAvailableCount = 0;
  let unavailableCount = 0;

  for (const item of items) {
    if (item.unavailable) {
      unavailableCount += 1;
      continue;
    }
    availableCount += 1;
    if (item.selected !== false) {
      selectedAvailableCount += 1;
    }
  }

  const serverSelected = nonNegativeInt(input.selectedTotalItems);
  const hasSelectedItems =
    selectedAvailableCount > 0 && (serverSelected === null || serverSelected > 0);

  if (hasSelectedItems) {
    return "ready";
  }
  if (input.showOrderCheckNotice) {
    return "order_check_notice";
  }
  if (availableCount > 0) {
    return "no_selected_items";
  }
  if (unavailableCount > 0) {
    return "only_unavailable";
  }
  return "empty_cart";
}

/**
 * Return a new `GwCart` with `selected` toggled optimistically on the targeted available SKUs
 * (or all available SKUs when `skuIds` is empty) and `selected_total_items` /
 * `selected_subtotal_vnd` recomputed. Never mutates the input cart so rollback is trivial.
 */
export function applyOptimisticCartSelection(
  cart: GwCart | null,
  skuIds: readonly string[],
  selected: boolean
): GwCart | null {
  if (!cart) return null;
  const applyAll = skuIds.length === 0;
  const targetSet = applyAll ? null : new Set(skuIds.map((id) => id.trim()).filter(Boolean));
  if (!applyAll && (!targetSet || targetSet.size === 0)) {
    return cart;
  }

  let selectedTotalItems = 0;
  let selectedSubtotalVnd = 0;

  const shopGroups = (cart.shop_groups ?? []).map((group) => {
    const items = (group.items ?? []).map((item) => {
      const shouldUpdate = !item.unavailable && (applyAll || Boolean(targetSet?.has(item.sku_id)));
      const nextItem = shouldUpdate ? { ...item, selected } : item;
      if (!nextItem.unavailable && nextItem.selected !== false) {
        const qty = Math.max(0, Math.trunc(Number(nextItem.quantity) || 0));
        const unitVnd = Math.max(0, Math.trunc(Number(nextItem.price_vnd) || 0));
        selectedTotalItems += qty;
        selectedSubtotalVnd += unitVnd * qty;
      }
      return nextItem;
    });
    return { ...group, items };
  });

  return {
    ...cart,
    shop_groups: shopGroups,
    selected_total_items: selectedTotalItems,
    selected_subtotal_vnd: selectedSubtotalVnd,
  };
}
