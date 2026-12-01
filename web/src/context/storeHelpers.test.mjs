import test from "node:test";
import assert from "node:assert/strict";
import {
  VIEWER_PREFS_STORAGE_KEY,
  isProductWishlisted,
  parseStoredViewerPrefs,
  serializeViewerPrefs,
  shouldShowAddToCartSuccessToast,
  toggleWishlistEntries,
} from "./storeHelpers.ts";

test("shouldShowAddToCartSuccessToast suppresses global toast when CartConfirmSheet is shown", () => {
  assert.equal(shouldShowAddToCartSuccessToast({}), true);
  assert.equal(shouldShowAddToCartSuccessToast({ silentSuccessToast: false }), true);
  assert.equal(shouldShowAddToCartSuccessToast({ silentSuccessToast: true }), false);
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

  const payload = serializeViewerPrefs({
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
