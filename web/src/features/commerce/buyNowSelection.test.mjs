// Unit tests for L1 ("Mua ngay" selects only the bought SKU, keeping other cart items unselected).
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/commerce/buyNowSelection.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import * as cartSelection from "./cartSelection.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SITE_PDP_VIEW_PATH = resolve(__dirname, "../site/SitePdpView.tsx");
const CART_CONFIRM_SHEET_PATH = resolve(__dirname, "../site/catalog/CartConfirmSheet.tsx");

function makeCart(items) {
  return {
    user_id: "buyer-1",
    shop_groups: [
      {
        shop_id: "shop-bach-dang",
        shop_name: "Xưởng Dệt Bạch Đằng",
        subtotal_vnd: 0,
        total_weight_grams: 0,
        items,
      },
    ],
    total_items: items.reduce((s, it) => s + (it.quantity ?? 1), 0),
    total_vnd: 0,
  };
}

test("L1: buildBuyNowSelectionPlan computes exact deselect/select lists across cart scenarios", () => {
  assert.equal(typeof cartSelection.buildBuyNowSelectionPlan, "function");
  const { buildBuyNowSelectionPlan } = cartSelection;

  // 1. Cart has 2 other selected items + bought SKU (selected=true after addToCart) -> deselect only the 2 others
  const cartWithTwoOthers = makeCart([
    { sku_id: "sku-boxer", quantity: 1, selected: true, unavailable: false },
    { sku_id: "sku-socks", quantity: 2, selected: true, unavailable: false },
    { sku_id: "sku-xam-da", quantity: 1, selected: true, unavailable: false },
  ]);
  assert.deepEqual(buildBuyNowSelectionPlan(cartWithTwoOthers, "sku-xam-da"), {
    deselectSkuIds: ["sku-boxer", "sku-socks"],
    selectSkuIds: [],
  });

  // 2. Cart has ONLY the bought SKU (selected=true) -> nothing to deselect, nothing to re-select
  const cartOnlyTarget = makeCart([
    { sku_id: "sku-xam-da", quantity: 1, selected: true, unavailable: false },
  ]);
  assert.deepEqual(buildBuyNowSelectionPlan(cartOnlyTarget, "sku-xam-da"), {
    deselectSkuIds: [],
    selectSkuIds: [],
  });

  // 3. Bought SKU was already in cart (previously selected=false) alongside another selected item
  //    and an already-unselected item -> deselect the other selected item, select target SKU
  const cartTargetExistingUnselected = makeCart([
    { sku_id: "sku-boxer", quantity: 1, selected: true, unavailable: false },
    { sku_id: "sku-old-off", quantity: 1, selected: false, unavailable: false },
    { sku_id: "sku-xam-da", quantity: 3, selected: false, unavailable: false },
  ]);
  assert.deepEqual(buildBuyNowSelectionPlan(cartTargetExistingUnselected, "sku-xam-da"), {
    deselectSkuIds: ["sku-boxer"],
    selectSkuIds: ["sku-xam-da"],
  });

  // 4. Bought SKU already in cart (accumulated qty, selected=true) + selected unavailable other item
  //    -> unavailable selected item must also be deselected so order checkout does not reject it
  const cartTargetExistingWithUnavailable = makeCart([
    { sku_id: "sku-dead", quantity: 1, selected: true, unavailable: true },
    { sku_id: "sku-xam-da", quantity: 2, selected: true, unavailable: false },
  ]);
  assert.deepEqual(buildBuyNowSelectionPlan(cartTargetExistingWithUnavailable, "sku-xam-da"), {
    deselectSkuIds: ["sku-dead"],
    selectSkuIds: [],
  });

  // 5. Null/empty cart snapshot -> never returns deselect list, asks to select target SKU
  assert.deepEqual(buildBuyNowSelectionPlan(null, "sku-xam-da"), {
    deselectSkuIds: [],
    selectSkuIds: ["sku-xam-da"],
  });
});

test("L1: selectOnlyBuyNowSku avoids empty-array PATCH calls and blocks navigation on failure", async () => {
  assert.equal(typeof cartSelection.selectOnlyBuyNowSku, "function");
  const { selectOnlyBuyNowSku } = cartSelection;

  // 1. Cart with 2 other items + selected bought SKU -> single PATCH with explicit other SKUs
  const calls1 = [];
  const res1 = await selectOnlyBuyNowSku(
    makeCart([
      { sku_id: "sku-boxer", quantity: 1, selected: true },
      { sku_id: "sku-socks", quantity: 1, selected: true },
      { sku_id: "sku-xam-da", quantity: 1, selected: true },
    ]),
    "sku-xam-da",
    async (skuIds, selected) => {
      calls1.push({ skuIds, selected });
      return { ok: true };
    }
  );
  assert.equal(res1.ok, true);
  assert.deepEqual(calls1, [{ skuIds: ["sku-boxer", "sku-socks"], selected: false }]);

  // 2. Cart with only bought SKU -> zero PATCH calls (never calls setCartSelection([], false))
  const calls2 = [];
  const res2 = await selectOnlyBuyNowSku(
    makeCart([{ sku_id: "sku-xam-da", quantity: 1, selected: true }]),
    "sku-xam-da",
    async (skuIds, selected) => {
      calls2.push({ skuIds, selected });
      return { ok: true };
    }
  );
  assert.equal(res2.ok, true);
  assert.deepEqual(calls2, []);

  // 3. Deselect fails -> returns ok: false with Vietnamese message and stops before select call
  const calls3 = [];
  const res3 = await selectOnlyBuyNowSku(
    makeCart([
      { sku_id: "sku-boxer", quantity: 1, selected: true },
      { sku_id: "sku-xam-da", quantity: 1, selected: false },
    ]),
    "sku-xam-da",
    async (skuIds, selected) => {
      calls3.push({ skuIds, selected });
      return { ok: false, message: "Không thể cập nhật sản phẩm đã chọn. Vui lòng thử lại." };
    }
  );
  assert.equal(res3.ok, false);
  assert.match(res3.message ?? "", /Không thể/);
  assert.equal(calls3.length, 1);

  // 4. Deselect succeeds, then select fails -> returns ok: false with fallback Vietnamese message
  const calls4 = [];
  const res4 = await selectOnlyBuyNowSku(
    makeCart([
      { sku_id: "sku-boxer", quantity: 1, selected: true },
      { sku_id: "sku-xam-da", quantity: 1, selected: false },
    ]),
    "sku-xam-da",
    async (skuIds, selected) => {
      calls4.push({ skuIds, selected });
      if (!selected) return { ok: true };
      return { ok: false };
    }
  );
  assert.equal(res4.ok, false);
  assert.match(res4.message ?? "", /Không thể/);
  assert.deepEqual(calls4, [
    { skuIds: ["sku-boxer"], selected: false },
    { skuIds: ["sku-xam-da"], selected: true },
  ]);
});

test("L1: SitePdpView handleCartAction(buy) narrows cart selection before pushing /checkout", () => {
  const src = readFileSync(SITE_PDP_VIEW_PATH, "utf8");
  const buyBranchStart = src.indexOf('if (mode === "buy")');
  assert.ok(buyBranchStart >= 0, 'Expected mode === "buy" branch in SitePdpView.tsx');
  const buyBranch = src.slice(buyBranchStart, buyBranchStart + 900);
  assert.match(
    buyBranch,
    /selectOnlyBuyNowSku\s*\(/,
    'mode === "buy" must narrow cart selection via selectOnlyBuyNowSku before navigating'
  );
  assert.ok(
    buyBranch.indexOf("selectOnlyBuyNowSku") < buyBranch.indexOf('router.push("/checkout")'),
    "selectOnlyBuyNowSku must run before router.push('/checkout')"
  );
  assert.match(
    buyBranch,
    /if\s*\(\s*!\w+\.ok\s*\)/,
    'mode === "buy" must abort navigation when selection update fails'
  );
});

test("L3: computeFullCartSummary sums all 5 available lines matching /cart when all selected", () => {
  assert.equal(typeof cartSelection.computeFullCartSummary, "function");
  const { computeFullCartSummary, computeCartSelectionSummary } = cartSelection;

  // Cart previously had 4 items (total 545.000₫, including an unselected item) + 1 newly added item (179.000₫)
  const cartAfterAdd = makeCart([
    { sku_id: "sku-1", price_vnd: 120000, quantity: 1, selected: true, unavailable: false },
    { sku_id: "sku-2", price_vnd: 150000, quantity: 1, selected: true, unavailable: false },
    { sku_id: "sku-3", price_vnd: 135000, quantity: 1, selected: false, unavailable: false },
    { sku_id: "sku-4", price_vnd: 140000, quantity: 1, selected: true, unavailable: false },
    { sku_id: "sku-5", price_vnd: 179000, quantity: 1, selected: true, unavailable: false },
  ]);

  const fullSummary = computeFullCartSummary(cartAfterAdd);
  assert.equal(fullSummary.itemCount, 5);
  assert.equal(fullSummary.subtotalVnd, 724000);

  // Must match /cart computeCartSelectionSummary when all items are selected
  const allSelectedItems = cartAfterAdd.shop_groups[0].items.map((it) => ({
    ...it,
    selected: true,
  }));
  const cartPageAllSelected = computeCartSelectionSummary({}, allSelectedItems);
  assert.equal(fullSummary.itemCount, cartPageAllSelected.selectedItemCount);
  assert.equal(fullSummary.subtotalVnd, cartPageAllSelected.selectedSubtotalVnd);

  // Original cart must not be mutated
  assert.equal(cartAfterAdd.shop_groups[0].items[2].selected, false);

  // Unavailable items are excluded; multi-quantity lines count full quantity and price * qty
  const cartWithUnavailable = makeCart([
    { sku_id: "sku-a", price_vnd: 100000, quantity: 2, selected: true, unavailable: false },
    { sku_id: "sku-b", price_vnd: 50000, quantity: 3, selected: false, unavailable: false },
    { sku_id: "sku-dead", price_vnd: 999000, quantity: 1, selected: true, unavailable: true },
  ]);
  assert.deepEqual(computeFullCartSummary(cartWithUnavailable), {
    itemCount: 5,
    subtotalVnd: 350000,
  });

  // Empty or null cart
  assert.deepEqual(computeFullCartSummary(null), { itemCount: 0, subtotalVnd: 0 });
  assert.deepEqual(computeFullCartSummary(makeCart([])), { itemCount: 0, subtotalVnd: 0 });
});

test("R6-ui-07: CartConfirmSheet and SitePdpView show added item effective price and cart item count without undiscounted cart subtotal", () => {
  const sheetSrc = readFileSync(CART_CONFIRM_SHEET_PATH, "utf8");
  const pdpSrc = readFileSync(SITE_PDP_VIEW_PATH, "utf8");

  assert.match(sheetSrc, /addedSubtotalVnd/, "CartConfirmSheet must accept addedSubtotalVnd");
  assert.match(sheetSrc, /cartItemCount/, "CartConfirmSheet must accept cartItemCount");
  assert.doesNotMatch(
    sheetSrc,
    /cartSubtotalVnd/,
    "CartConfirmSheet must not accept or render undiscounted cartSubtotalVnd"
  );
  assert.doesNotMatch(
    sheetSrc,
    /Tạm tính giỏ hàng/,
    "CartConfirmSheet must not display full cart subtotal that diverges from effective promo price"
  );
  assert.match(
    sheetSrc,
    /Xem giỏ hàng\s*\(\s*<span[^>]*>\s*\{formatInt\(cartItemCount\)\}\s*<\/span>\s*\)/,
    "CartConfirmSheet primary cart link must show 'Xem giỏ hàng (n)' when cartItemCount > 0"
  );
  assert.match(
    pdpSrc,
    /computeFullCartSummary\s*\(/,
    "SitePdpView must compute full cart item count from res.cart via computeFullCartSummary"
  );
  assert.doesNotMatch(
    pdpSrc,
    /cartSubtotalVnd/,
    "SitePdpView must not store or pass cartSubtotalVnd to CartConfirmSheet"
  );
});

test("L13: planBuyNowCartMutation returns add when absent/empty/null and set when SKU already exists in cart", () => {
  assert.equal(typeof cartSelection.planBuyNowCartMutation, "function");
  const { planBuyNowCartMutation } = cartSelection;

  // Null or empty cart -> add
  assert.deepEqual(planBuyNowCartMutation(null, "sku-m", 2), { kind: "add", quantity: 2 });
  assert.deepEqual(planBuyNowCartMutation(undefined, "sku-m", 2), { kind: "add", quantity: 2 });
  assert.deepEqual(planBuyNowCartMutation(makeCart([]), "sku-m", 2), { kind: "add", quantity: 2 });

  // SKU not in cart -> add
  assert.deepEqual(
    planBuyNowCartMutation(makeCart([{ sku_id: "sku-other", quantity: 3 }]), "sku-m", 2),
    { kind: "add", quantity: 2 }
  );

  // SKU already in cart with smaller quantity -> set exact requested qty
  assert.deepEqual(
    planBuyNowCartMutation(makeCart([{ sku_id: "sku-m", quantity: 1 }]), "sku-m", 2),
    { kind: "set", quantity: 2 }
  );

  // SKU already in cart with equal quantity (repeat Buy Now SL 2) -> set exact requested qty (no accumulation)
  assert.deepEqual(
    planBuyNowCartMutation(makeCart([{ sku_id: "sku-m", quantity: 2 }]), "sku-m", 2),
    { kind: "set", quantity: 2 }
  );

  // SKU already in cart with larger quantity -> set exact requested qty
  assert.deepEqual(
    planBuyNowCartMutation(makeCart([{ sku_id: "sku-m", quantity: 5 }]), "sku-m", 2),
    { kind: "set", quantity: 2 }
  );
});

test("L13: executeBuyNowCartMutation sets exact qty on existing SKU (including Flash Sale) and adds when absent", async () => {
  assert.equal(typeof cartSelection.executeBuyNowCartMutation, "function");
  const { executeBuyNowCartMutation } = cartSelection;

  // 1. Existing SKU with Flash Sale -> calls updateCartItemQty (not addToCart) and restores Flash Sale opt-in
  const callsExisting = [];
  const restored = [];
  const resExisting = await executeBuyNowCartMutation({
    cart: makeCart([{ sku_id: "sku-m", quantity: 2, selected: true }]),
    skuId: "sku-m",
    quantity: 2,
    flashSaleItemId: "fsi-1",
    addToCart: async (qty) => {
      callsExisting.push({ fn: "add", qty });
      return { ok: true };
    },
    updateCartItemQty: async (skuId, qty) => {
      callsExisting.push({ fn: "set", skuId, qty });
      return { ok: true, cart: makeCart([{ sku_id: skuId, quantity: qty, selected: true }]) };
    },
    restoreFlashSaleSku: (skuId) => restored.push(skuId),
  });
  assert.equal(resExisting.ok, true);
  assert.deepEqual(resExisting.plan, { kind: "set", quantity: 2 });
  assert.deepEqual(callsExisting, [{ fn: "set", skuId: "sku-m", qty: 2 }]);
  assert.deepEqual(restored, ["sku-m"]);

  // 2. Absent SKU -> calls addToCart (not updateCartItemQty)
  const callsAbsent = [];
  const resAbsent = await executeBuyNowCartMutation({
    cart: makeCart([{ sku_id: "sku-other", quantity: 1, selected: true }]),
    skuId: "sku-m",
    quantity: 3,
    flashSaleItemId: "fsi-1",
    addToCart: async (qty) => {
      callsAbsent.push({ fn: "add", qty });
      return { ok: true, cart: makeCart([{ sku_id: "sku-m", quantity: qty, selected: true }]) };
    },
    updateCartItemQty: async (skuId, qty) => {
      callsAbsent.push({ fn: "set", skuId, qty });
      return { ok: true };
    },
  });
  assert.equal(resAbsent.ok, true);
  assert.deepEqual(resAbsent.plan, { kind: "add", quantity: 3 });
  assert.deepEqual(callsAbsent, [{ fn: "add", qty: 3 }]);
});

test("L13: SitePdpView uses executeBuyNowCartMutation for Buy Now while keeping addToCart for regular Add", () => {
  const src = readFileSync(SITE_PDP_VIEW_PATH, "utf8");
  assert.match(src, /executeBuyNowCartMutation\s*\(/);
  assert.match(src, /updateCartItemQty/);
});
