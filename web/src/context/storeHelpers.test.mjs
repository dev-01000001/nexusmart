import test from "node:test";
import assert from "node:assert/strict";
import {
  VIEWER_PREFS_STORAGE_KEY,
  getCartSkuQuantity,
  isProductWishlisted,
  parseStoredViewerPrefs,
  resolveAddToCartOutcome,
  shouldShowAddToCartSuccessToast,
  toggleWishlistEntries,
} from "./storeHelpers.ts";

test("shouldShowAddToCartSuccessToast suppresses global toast when CartConfirmSheet is shown", () => {
  assert.equal(shouldShowAddToCartSuccessToast({}), true);
  assert.equal(shouldShowAddToCartSuccessToast({ silentSuccessToast: false }), true);
  assert.equal(shouldShowAddToCartSuccessToast({ silentSuccessToast: true }), false);
  assert.equal(
    shouldShowAddToCartSuccessToast({ silentSuccessToast: true, addedQuantity: 2 }),
    false
  );
  // When actual added quantity is 0, CartConfirmSheet does not open so toast must fire.
  assert.equal(
    shouldShowAddToCartSuccessToast({ silentSuccessToast: true, addedQuantity: 0 }),
    true
  );
});

test("qa-buyer6-02: resolveAddToCartOutcome computes actual delta and suppresses drawer when cart is already at stock limit", () => {
  const makeCart = (skuId, qty) => ({
    shop_groups: [{ items: qty > 0 ? [{ sku_id: skuId, quantity: qty }] : [] }],
  });

  assert.equal(getCartSkuQuantity(makeCart("sku-1", 4), "sku-1"), 4);
  assert.equal(getCartSkuQuantity(makeCart("sku-1", 4), "sku-other"), 0);
  assert.equal(getCartSkuQuantity(null, "sku-1"), 0);

  // Already at max stock (4/4): requesting +2 adds 0 -> do not open sheet, report limit 4
  const atLimit = resolveAddToCartOutcome({
    requestedQty: 2,
    beforeCart: makeCart("sku-1", 4),
    afterCart: makeCart("sku-1", 4),
    skuId: "sku-1",
    clampedToStock: true,
    label: "Gối tựa lưng",
  });
  assert.equal(atLimit.addedQuantity, 0);
  assert.equal(atLimit.cartQuantity, 4);
  assert.equal(atLimit.atStockLimit, true);
  assert.equal(atLimit.shouldOpenDrawer, false);
  assert.equal(atLimit.message, "Giỏ hàng đã có tối đa 4 sản phẩm theo tồn kho.");

  // Partially clamped (2 -> 4 while requesting +3): actual added is 2 -> open sheet with 2
  const partial = resolveAddToCartOutcome({
    requestedQty: 3,
    beforeCart: makeCart("sku-1", 2),
    afterCart: makeCart("sku-1", 4),
    skuId: "sku-1",
    clampedToStock: true,
    label: "Gối tựa lưng",
  });
  assert.equal(partial.addedQuantity, 2);
  assert.equal(partial.cartQuantity, 4);
  assert.equal(partial.atStockLimit, false);
  assert.equal(partial.shouldOpenDrawer, true);
  assert.equal(
    partial.message,
    "Đã thêm 2 Gối tựa lưng vào giỏ hàng (đã điều chỉnh theo tồn kho hiện có)."
  );

  // Normal add (0 -> 2 while requesting +2)
  const normal = resolveAddToCartOutcome({
    requestedQty: 2,
    beforeCart: makeCart("sku-1", 0),
    afterCart: makeCart("sku-1", 2),
    skuId: "sku-1",
    clampedToStock: false,
    label: "Gối tựa lưng",
  });
  assert.equal(normal.addedQuantity, 2);
  assert.equal(normal.cartQuantity, 2);
  assert.equal(normal.atStockLimit, false);
  assert.equal(normal.shouldOpenDrawer, true);
  assert.equal(normal.message, "Đã thêm Gối tựa lưng vào giỏ hàng.");

  // Zero stock (0 -> 0 while requesting +1, clamped)
  const zeroStock = resolveAddToCartOutcome({
    requestedQty: 1,
    beforeCart: makeCart("sku-1", 0),
    afterCart: makeCart("sku-1", 0),
    skuId: "sku-1",
    clampedToStock: true,
    label: "Gối tựa lưng",
  });
  assert.equal(zeroStock.addedQuantity, 0);
  assert.equal(zeroStock.cartQuantity, 0);
  assert.equal(zeroStock.atStockLimit, true);
  assert.equal(zeroStock.shouldOpenDrawer, false);
});

test("toggleWishlistEntries adds and removes cleanly with accurate added boolean", () => {
  const first = toggleWishlistEntries([], "prod-1", undefined, "2026-12-02T00:00:00.000Z");
  assert.equal(first.added, true);
  assert.equal(first.entries.length, 1);
  assert.equal(first.entries[0]?.productId, "prod-1");
  assert.equal(isProductWishlisted(first.entries, "prod-1"), true);
  assert.equal(isProductWishlisted(first.entries, "prod-2"), false);

  const second = toggleWishlistEntries(
    first.entries,
    "prod-2",
    undefined,
    "2026-12-02T00:01:00.000Z"
  );
  assert.equal(second.added, true);
  assert.deepEqual(
    second.entries.map((e) => e.productId),
    ["prod-2", "prod-1"]
  );

  const removed = toggleWishlistEntries(second.entries, "prod-1");
  assert.equal(removed.added, false);
  assert.deepEqual(
    removed.entries.map((e) => e.productId),
    ["prod-2"]
  );
  assert.equal(isProductWishlisted(removed.entries, "prod-1"), false);
});

test("viewer prefs storage key and JSON round-trip preserve wishlist without crashing on invalid data", () => {
  assert.equal(VIEWER_PREFS_STORAGE_KEY, "nexusmart_viewer_prefs_v1");

  const payload = JSON.stringify({
    wishlist: [{ productId: "prod-gom-1", addedAt: "2026-12-02T00:00:00.000Z" }],
    recentlyViewed: ["prod-gom-1", "prod-gom-2"],
  });
  const restored = parseStoredViewerPrefs(payload);
  assert.equal(restored.wishlist.length, 1);
  assert.equal(restored.wishlist[0]?.productId, "prod-gom-1");
  assert.deepEqual(restored.recentlyViewed, ["prod-gom-1", "prod-gom-2"]);

  assert.deepEqual(parseStoredViewerPrefs(null), { wishlist: [], recentlyViewed: [] });
  assert.deepEqual(parseStoredViewerPrefs("{invalid"), { wishlist: [], recentlyViewed: [] });
});
