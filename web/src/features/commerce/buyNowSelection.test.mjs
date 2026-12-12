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
