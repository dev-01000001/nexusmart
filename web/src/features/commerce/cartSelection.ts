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

export interface BuyNowSelectionPlan {
  /** Other SKUs in this shop's cart that need to be deselected (`selected: false`). */
  deselectSkuIds: string[];
  /** Target SKU IDs that need to be explicitly selected (`selected: true`). */
  selectSkuIds: string[];
}

const DEFAULT_BUY_NOW_SELECTION_ERROR =
  "Không thể cập nhật giỏ hàng để mua ngay. Vui lòng thử lại.";

/**
 * Compute which SKUs must be deselected and/or selected so a "Mua ngay" checkout
 * includes ONLY `targetSkuId` while leaving every other cart line intact (unselected).
 *
 * Callers MUST NOT send an empty `sku_ids` array to `PATCH /api/cart/selection`,
 * because the cart service interprets empty `sku_ids` as "all items in this shop".
 */
export function buildBuyNowSelectionPlan(
  cart: Pick<GwCart, "shop_groups"> | null | undefined,
  targetSkuId: string
): BuyNowSelectionPlan {
  const cleanTarget = targetSkuId.trim();
  if (!cleanTarget) {
    return { deselectSkuIds: [], selectSkuIds: [] };
  }

  const deselectSkuIds: string[] = [];
  const seenDeselect = new Set<string>();
  let targetAlreadySelected = false;

  for (const group of cart?.shop_groups ?? []) {
    for (const item of group.items ?? []) {
      const id = item.sku_id?.trim();
      if (!id) continue;
      if (id === cleanTarget) {
        if (item.selected === true && !item.unavailable) {
          targetAlreadySelected = true;
        }
        continue;
      }
      if (item.selected !== false && !seenDeselect.has(id)) {
        seenDeselect.add(id);
        deselectSkuIds.push(id);
      }
    }
  }

  return {
    deselectSkuIds,
    selectSkuIds: targetAlreadySelected ? [] : [cleanTarget],
  };
}

export interface BuyNowSelectionMutationResult {
  ok: boolean;
  unauthenticated?: boolean;
  message?: string;
}

export interface BuyNowSelectionOutcome {
  ok: boolean;
  unauthenticated?: boolean;
  message?: string;
  /** True when the underlying `setCartSelection` already returned (and toasted) an error message. */
  notified?: boolean;
}

/**
 * Narrow the current shop cart selection to ONLY `targetSkuId` after `addToCart`.
 * Uses explicit non-empty `skuIds` lists so empty arrays never trigger a shop-wide toggle.
 */
export async function selectOnlyBuyNowSku(
  cart: Pick<GwCart, "shop_groups"> | null | undefined,
  targetSkuId: string,
  setCartSelection: (skuIds: string[], selected: boolean) => Promise<BuyNowSelectionMutationResult>
): Promise<BuyNowSelectionOutcome> {
  const plan = buildBuyNowSelectionPlan(cart, targetSkuId);

  if (plan.deselectSkuIds.length > 0) {
    const deselectRes = await setCartSelection(plan.deselectSkuIds, false);
    if (!deselectRes.ok) {
      return {
        ok: false,
        unauthenticated: deselectRes.unauthenticated,
        message: deselectRes.message || DEFAULT_BUY_NOW_SELECTION_ERROR,
        notified: Boolean(deselectRes.message),
      };
    }
  }

  if (plan.selectSkuIds.length > 0) {
    const selectRes = await setCartSelection(plan.selectSkuIds, true);
    if (!selectRes.ok) {
      return {
        ok: false,
        unauthenticated: selectRes.unauthenticated,
        message: selectRes.message || DEFAULT_BUY_NOW_SELECTION_ERROR,
        notified: Boolean(selectRes.message),
      };
    }
  }

  return { ok: true };
}

export interface FullCartSummary {
  /** Total quantity across all available lines in this shop's cart. */
  itemCount: number;
  /** Subtotal in integer VND across all available lines (matches `/cart` when all selected). */
  subtotalVnd: number;
}

/**
 * Summarize the full shop-scoped cart as if every available line were selected,
 * reusing `applyOptimisticCartSelection` + `computeCartSelectionSummary` so totals
 * match `/cart` with all items selected without duplicating pricing formulas.
 */
export function computeFullCartSummary(cart: GwCart | null | undefined): FullCartSummary {
  if (!cart) {
    return { itemCount: 0, subtotalVnd: 0 };
  }
  const allSelectedCart = applyOptimisticCartSelection(cart, [], true);
  const items = (allSelectedCart?.shop_groups ?? []).flatMap((group) => group.items ?? []);
  const summary = computeCartSelectionSummary(allSelectedCart, items);
  return {
    itemCount: summary.selectedItemCount,
    subtotalVnd: summary.selectedSubtotalVnd,
  };
}

export interface BuyNowCartMutationPlan {
  kind: "add" | "set";
  quantity: number;
}

/**
 * Plan how "Mua ngay" should mutate the cart for `skuId` so the line ends up with
 * the exact `quantity` chosen on PDP instead of accumulating onto an existing cart line:
 * - SKU already in cart -> `{ kind: "set", quantity }` (update exact quantity).
 * - SKU absent, or cart empty/null -> `{ kind: "add", quantity }` (add new line).
 */
export function planBuyNowCartMutation(
  cart: Pick<GwCart, "shop_groups"> | null | undefined,
  skuId: string,
  quantity: number
): BuyNowCartMutationPlan {
  const safeQty = Math.max(1, Math.trunc(Number(quantity) || 1));
  const cleanSkuId = skuId.trim();
  if (!cleanSkuId || !cart) {
    return { kind: "add", quantity: safeQty };
  }
  const hasExistingLine = (cart.shop_groups ?? []).some((group) =>
    (group.items ?? []).some((item) => item.sku_id?.trim() === cleanSkuId)
  );
  return {
    kind: hasExistingLine ? "set" : "add",
    quantity: safeQty,
  };
}

export interface BuyNowCartMutationResult {
  ok: boolean;
  unauthenticated?: boolean;
  message?: string;
  cart?: GwCart | null;
}

/**
 * Execute the "Mua ngay" cart mutation according to `planBuyNowCartMutation`:
 * updates existing SKU quantity in-place (preserving Flash Sale opt-in) or adds a new line.
 */
export async function executeBuyNowCartMutation(input: {
  cart: Pick<GwCart, "shop_groups"> | null | undefined;
  skuId: string;
  quantity: number;
  flashSaleItemId?: string;
  addToCart: (quantity: number) => Promise<BuyNowCartMutationResult>;
  updateCartItemQty: (skuId: string, quantity: number) => Promise<BuyNowCartMutationResult>;
  restoreFlashSaleSku?: (skuId: string) => void;
}): Promise<BuyNowCartMutationResult & { plan: BuyNowCartMutationPlan }> {
  const cleanSkuId = input.skuId.trim();
  const plan = planBuyNowCartMutation(input.cart, cleanSkuId, input.quantity);
  if (plan.kind === "set") {
    const res = await input.updateCartItemQty(cleanSkuId, plan.quantity);
    if (res.ok && input.flashSaleItemId) {
      input.restoreFlashSaleSku?.(cleanSkuId);
    }
    return { ...res, plan };
  }
  const res = await input.addToCart(plan.quantity);
  return { ...res, plan };
}
