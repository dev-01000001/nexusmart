// Unit tests for L2: checkout cart drift detection & pre-submit guard.
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/checkout/checkoutCartDrift.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  CART_DRIFT_WARNING_MESSAGE,
  buildCheckoutLineSnapshots,
  computePreviewableSubtotalVnd,
  diffCheckoutLines,
  evaluateCheckoutCartBeforeSubmit,
  extractSelectedCartItems,
  hasPreviewSubtotalDrift,
} from "./checkoutCartDrift.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const CHECKOUT_CLIENT_PATH = resolve(
  __dirname,
  "../../app/(site)/s/[host]/checkout/CheckoutClient.tsx"
);

function makeCart(items, opts = {}) {
  const shopId = opts.shopId ?? "shop-bach-dang";
  return {
    user_id: "buyer-1",
    shop_groups:
      items === null
        ? []
        : [
            {
              shop_id: shopId,
              shop_name: "Xưởng Dệt Bạch Đằng",
              subtotal_vnd: items.reduce(
                (s, it) => s + (it.price_vnd ?? 0) * (it.quantity ?? 0),
                0
              ),
              total_weight_grams: 300,
              items,
            },
          ],
    total_items: (items ?? []).reduce((s, it) => s + (it.unavailable ? 0 : (it.quantity ?? 0)), 0),
    total_vnd: (items ?? []).reduce(
      (s, it) => s + (it.unavailable ? 0 : (it.price_vnd ?? 0) * (it.quantity ?? 0)),
      0
    ),
    ...(opts.selected_total_items !== undefined
      ? { selected_total_items: opts.selected_total_items }
      : {}),
  };
}

function makeCartItem(overrides = {}) {
  return {
    sku_id: "sku-1",
    product_id: "prod-1",
    shop_id: "shop-bach-dang",
    product_name: "Áo thun cotton",
    sku_name: "Trắng / M",
    image_url: "",
    price_vnd: 189_000,
    added_price_vnd: 189_000,
    price_changed: false,
    quantity: 1,
    available_stock: 10,
    weight_grams: 200,
    selected: true,
    unavailable: false,
    ...overrides,
  };
}

test("L2: diffCheckoutLines detects added, removed, quantity changed, flash_sale_item_id changed, exact match, and order-insensitive match", () => {
  // 1. Exact match
  const exact = diffCheckoutLines(
    [
      { sku_id: "sku-a", quantity: 1, flash_sale_item_id: "" },
      { sku_id: "sku-b", quantity: 2, flash_sale_item_id: "fs-1" },
    ],
    [
      { sku_id: "sku-a", quantity: 1, flash_sale_item_id: undefined },
      { sku_id: "sku-b", quantity: 2, flash_sale_item_id: "fs-1" },
    ]
  );
  assert.equal(exact.drifted, false);
  assert.deepEqual(exact.added, []);
  assert.deepEqual(exact.removed, []);
  assert.deepEqual(exact.quantityChanged, []);
  assert.deepEqual(exact.flashSaleChanged, []);
  assert.deepEqual(exact.priceChanged, []);

  // 2. Different order, identical content -> matched (not drifted)
  const reordered = diffCheckoutLines(
    [
      { sku_id: "sku-b", quantity: 2, flash_sale_item_id: "fs-1" },
      { sku_id: "sku-a", quantity: 1, flash_sale_item_id: null },
    ],
    [
      { sku_id: "sku-a", quantity: 1, flash_sale_item_id: "" },
      { sku_id: "sku-b", quantity: 2, flash_sale_item_id: "fs-1" },
    ]
  );
  assert.equal(reordered.drifted, false);

  // 3. Item added on server (e.g. from another tab)
  const added = diffCheckoutLines(
    [{ sku_id: "sku-a", quantity: 1, flash_sale_item_id: "" }],
    [
      { sku_id: "sku-a", quantity: 1, flash_sale_item_id: "" },
      { sku_id: "sku-c", quantity: 1, flash_sale_item_id: "" },
    ]
  );
  assert.equal(added.drifted, true);
  assert.deepEqual(added.added, [{ sku_id: "sku-c", quantity: 1, flash_sale_item_id: "" }]);
  assert.deepEqual(added.removed, []);

  // 4. Item removed on server
  const removed = diffCheckoutLines(
    [
      { sku_id: "sku-a", quantity: 1, flash_sale_item_id: "" },
      { sku_id: "sku-b", quantity: 2, flash_sale_item_id: "" },
    ],
    [{ sku_id: "sku-a", quantity: 1, flash_sale_item_id: "" }]
  );
  assert.equal(removed.drifted, true);
  assert.deepEqual(removed.removed, [{ sku_id: "sku-b", quantity: 2, flash_sale_item_id: "" }]);
  assert.deepEqual(removed.added, []);

  // 5. Quantity changed on server (audit case: displayed x1, server x2)
  const qtyChanged = diffCheckoutLines(
    [{ sku_id: "sku-a", quantity: 1, flash_sale_item_id: "" }],
    [{ sku_id: "sku-a", quantity: 2, flash_sale_item_id: "" }]
  );
  assert.equal(qtyChanged.drifted, true);
  assert.deepEqual(qtyChanged.quantityChanged, [{ sku_id: "sku-a", before: 1, after: 2 }]);

  // 6. flash_sale_item_id changed (added, expired/cleared, or swapped)
  const flashExpired = diffCheckoutLines(
    [{ sku_id: "sku-a", quantity: 1, flash_sale_item_id: "fs-old" }],
    [{ sku_id: "sku-a", quantity: 1, flash_sale_item_id: "" }]
  );
  assert.equal(flashExpired.drifted, true);
  assert.deepEqual(flashExpired.flashSaleChanged, [
    { sku_id: "sku-a", before: "fs-old", after: "" },
  ]);

  const flashSwapped = diffCheckoutLines(
    [{ sku_id: "sku-a", quantity: 1, flash_sale_item_id: "fs-1" }],
    [{ sku_id: "sku-a", quantity: 1, flash_sale_item_id: "fs-2" }]
  );
  assert.equal(flashSwapped.drifted, true);
  assert.deepEqual(flashSwapped.flashSaleChanged, [
    { sku_id: "sku-a", before: "fs-1", after: "fs-2" },
  ]);

  // 7. Unit price changed on server (when both snapshots include price_vnd)
  const priceChanged = diffCheckoutLines(
    [{ sku_id: "sku-a", quantity: 1, flash_sale_item_id: "", price_vnd: 189_000 }],
    [{ sku_id: "sku-a", quantity: 1, flash_sale_item_id: "", price_vnd: 199_000 }]
  );
  assert.equal(priceChanged.drifted, true);
  assert.deepEqual(priceChanged.priceChanged, [
    { sku_id: "sku-a", before: 189_000, after: 199_000 },
  ]);
});

test("L2: evaluateCheckoutCartBeforeSubmit blocks submit on drift/failure/unavailable/stock and allows submit when matched", () => {
  const itemA = makeCartItem({ sku_id: "sku-a", quantity: 1, price_vnd: 189_000 });
  const itemB = makeCartItem({ sku_id: "sku-b", quantity: 1, price_vnd: 179_000 });
  const unselectedOther = makeCartItem({
    sku_id: "sku-unselected",
    quantity: 3,
    price_vnd: 250_000,
    selected: false,
  });

  // 1. Tab B added itemB -> must NOT allow submit, must return exact warning copy
  const displayed1 = buildCheckoutLineSnapshots([itemA], {});
  const drifted = evaluateCheckoutCartBeforeSubmit({
    displayedLines: displayed1,
    refreshedCart: makeCart([itemA, itemB]),
    shopId: "shop-bach-dang",
    serverFlashItemIdBySku: {},
  });
  assert.equal(drifted.allowSubmit, false);
  assert.equal(drifted.reason, "cart_changed");
  assert.equal(drifted.warningMessage, CART_DRIFT_WARNING_MESSAGE);
  assert.equal(
    drifted.warningMessage,
    "Giỏ hàng vừa thay đổi. Bạn kiểm tra lại sản phẩm rồi bấm Đặt hàng lần nữa."
  );

  // 2. Second click after UI updated to [itemA, itemB] (even in reverse order, with unselected Buy-Now leftovers) -> allowed
  const displayed2 = buildCheckoutLineSnapshots([itemA, itemB], {});
  const matched = evaluateCheckoutCartBeforeSubmit({
    displayedLines: displayed2,
    refreshedCart: makeCart([itemB, unselectedOther, itemA]),
    shopId: "shop-bach-dang",
    serverFlashItemIdBySku: {},
  });
  assert.equal(matched.allowSubmit, true);
  assert.equal(matched.reason, "ok");

  // 3. Buy Now: only 1 selected SKU in cart alongside unselected SKUs -> matches and allows submit
  const buyNowDisplayed = buildCheckoutLineSnapshots([itemA], { "sku-a": "fs-1" });
  const buyNowDecision = evaluateCheckoutCartBeforeSubmit({
    displayedLines: buyNowDisplayed,
    refreshedCart: makeCart([unselectedOther, itemA]),
    shopId: "shop-bach-dang",
    serverFlashItemIdBySku: { "sku-a": "fs-1" },
  });
  assert.equal(buyNowDecision.allowSubmit, true);

  // 4. Flash sale expired between render and submit -> blocked as cart_changed
  const flashExpiredDecision = evaluateCheckoutCartBeforeSubmit({
    displayedLines: buyNowDisplayed,
    refreshedCart: makeCart([unselectedOther, itemA]),
    shopId: "shop-bach-dang",
    serverFlashItemIdBySku: {},
  });
  assert.equal(flashExpiredDecision.allowSubmit, false);
  assert.equal(flashExpiredDecision.reason, "cart_changed");

  // 5. Refresh failed (null cart) -> blocked, never places order blindly
  const failed = evaluateCheckoutCartBeforeSubmit({
    displayedLines: displayed1,
    refreshedCart: null,
    shopId: "shop-bach-dang",
  });
  assert.equal(failed.allowSubmit, false);
  assert.equal(failed.reason, "refresh_failed");
  assert.ok(failed.errorMessage && failed.errorMessage.length > 0);

  // 6. Server cart emptied or all deselected -> blocked as empty_selection
  const emptied = evaluateCheckoutCartBeforeSubmit({
    displayedLines: displayed1,
    refreshedCart: makeCart([unselectedOther], { selected_total_items: 0 }),
    shopId: "shop-bach-dang",
  });
  assert.equal(emptied.allowSubmit, false);
  assert.equal(emptied.reason, "empty_selection");

  // 7. New selected unavailable item appeared on server -> blocked as unavailable_items
  const withUnavailable = evaluateCheckoutCartBeforeSubmit({
    displayedLines: displayed1,
    refreshedCart: makeCart([
      itemA,
      makeCartItem({ sku_id: "sku-dead", unavailable: true, selected: true }),
    ]),
    shopId: "shop-bach-dang",
  });
  assert.equal(withUnavailable.allowSubmit, false);
  assert.equal(withUnavailable.reason, "unavailable_items");

  // 8. Stock dropped below selected quantity on server -> blocked as stock_issue
  const stockDropped = evaluateCheckoutCartBeforeSubmit({
    displayedLines: buildCheckoutLineSnapshots([makeCartItem({ sku_id: "sku-a", quantity: 3 })]),
    refreshedCart: makeCart([makeCartItem({ sku_id: "sku-a", quantity: 3, available_stock: 1 })]),
    shopId: "shop-bach-dang",
  });
  assert.equal(stockDropped.allowSubmit, false);
  assert.equal(stockDropped.reason, "stock_issue");
});

test("L2: preview subtotal drift detection reproduces audit jump (736.000 -> 915.000) and avoids OOS false positives", () => {
  // Audit reproduction: displayed lines total 736.000, server preview returns 915.000
  const displayedItems = [
    makeCartItem({ sku_id: "sku-1", price_vnd: 189_000, quantity: 2 }),
    makeCartItem({ sku_id: "sku-2", price_vnd: 179_000, quantity: 2 }),
  ];
  const expected = computePreviewableSubtotalVnd(displayedItems);
  assert.equal(expected, 736_000);
  assert.equal(hasPreviewSubtotalDrift(expected, 915_000), true);
  assert.equal(hasPreviewSubtotalDrift(expected, 736_000), false);
  assert.equal(hasPreviewSubtotalDrift(expected, 0), true);
  assert.equal(hasPreviewSubtotalDrift(expected, undefined), false);

  // Out-of-stock selected line is excluded by server preview; computePreviewableSubtotalVnd matches server
  const withOos = [
    makeCartItem({ sku_id: "sku-1", price_vnd: 189_000, quantity: 1, available_stock: 5 }),
    makeCartItem({ sku_id: "sku-oos", price_vnd: 179_000, quantity: 1, available_stock: 0 }),
    makeCartItem({ sku_id: "sku-off", price_vnd: 200_000, quantity: 1, selected: false }),
  ];
  assert.equal(computePreviewableSubtotalVnd(withOos), 189_000);
  assert.equal(hasPreviewSubtotalDrift(computePreviewableSubtotalVnd(withOos), 189_000), false);

  // extractSelectedCartItems ignores unselected, unavailable, and zero-selected_total_items carts
  assert.deepEqual(
    extractSelectedCartItems(makeCart(withOos), "shop-bach-dang").map((it) => it.sku_id),
    ["sku-1", "sku-oos"]
  );
  assert.deepEqual(
    extractSelectedCartItems(makeCart(withOos, { selected_total_items: 0 }), "shop-bach-dang"),
    []
  );
});

test("L2: CheckoutClient refreshes and checks cart drift before POST /api/checkout and on preview subtotal mismatch", () => {
  const src = readFileSync(CHECKOUT_CLIENT_PATH, "utf8");

  // 1. Must import drift helpers
  assert.match(
    src,
    /from\s+["']@\/features\/checkout\/checkoutCartDrift["']/,
    "CheckoutClient.tsx must import helpers from @/features/checkout/checkoutCartDrift"
  );

  // 2. handlePlaceOrder must refresh server cart and gate submission BEFORE POST /api/checkout
  const placeOrderStart = src.indexOf("const handlePlaceOrder = async () =>");
  assert.ok(placeOrderStart >= 0, "Expected handlePlaceOrder in CheckoutClient.tsx");
  const placeOrderEnd = src.indexOf("const renderHeader = () =>", placeOrderStart);
  assert.ok(placeOrderEnd > placeOrderStart, "Expected renderHeader after handlePlaceOrder");
  const placeOrderBody = src.slice(placeOrderStart, placeOrderEnd);
  const refreshIdx = placeOrderBody.indexOf("await refreshCart()");
  const evalIdx = placeOrderBody.indexOf("evaluateCheckoutCartBeforeSubmit(");
  const submitStartIdx = placeOrderBody.indexOf('type: "submit_start"');
  const postCheckoutIdx = placeOrderBody.indexOf('"/api/checkout"');

  assert.ok(refreshIdx >= 0, "handlePlaceOrder must await refreshCart() before submitting");
  assert.ok(
    evalIdx > refreshIdx,
    "handlePlaceOrder must evaluate cart drift via evaluateCheckoutCartBeforeSubmit after refreshCart()"
  );
  assert.ok(
    evalIdx < submitStartIdx && submitStartIdx < postCheckoutIdx,
    "Cart drift check must run before submit_start and POST /api/checkout"
  );

  // 3. Preview handler must check hasPreviewSubtotalDrift before accepting mismatched breakdown
  assert.match(
    src,
    /hasPreviewSubtotalDrift\s*\(/,
    "CheckoutClient.tsx must check hasPreviewSubtotalDrift on preview responses"
  );

  // 4. Warning must render in renderPlaceOrderFooter right above the Place Order button
  const footerStart = src.indexOf("const renderPlaceOrderFooter = () =>");
  assert.ok(footerStart >= 0, "Expected renderPlaceOrderFooter in CheckoutClient.tsx");
  const footerEnd = src.indexOf("return (\n    <SitePageFrame>", footerStart);
  assert.ok(footerEnd > footerStart, "Expected SitePageFrame return after renderPlaceOrderFooter");
  const footerBody = src.slice(footerStart, footerEnd);
  const driftWarnIdx = footerBody.indexOf("cartDriftWarning");
  const submitBtnIdx = footerBody.indexOf("handlePlaceOrder()");
  assert.ok(
    driftWarnIdx >= 0 && driftWarnIdx < submitBtnIdx,
    "cartDriftWarning alert must be rendered immediately above the Place Order button"
  );

  // 5. Preserves from_cart: true and flashItems payload contract
  assert.match(placeOrderBody, /from_cart:\s*true/);
  assert.match(placeOrderBody, /items:\s*flashItems/);
});
