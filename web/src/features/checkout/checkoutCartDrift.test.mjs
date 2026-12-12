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

test("L2: diffCheckoutLines handles added, removed, quantity changed, flash_sale_item_id changed, exact match, and order-insensitive match", () => {
  // Exact match
  assert.equal(
    diffCheckoutLines(
      [
        { sku_id: "sku-a", quantity: 1, flash_sale_item_id: "" },
        { sku_id: "sku-b", quantity: 2, flash_sale_item_id: "fs-1" },
      ],
      [
        { sku_id: "sku-a", quantity: 1, flash_sale_item_id: undefined },
        { sku_id: "sku-b", quantity: 2, flash_sale_item_id: "fs-1" },
      ]
    ).drifted,
    false
  );

  // Different order, same content -> matched
  assert.equal(
    diffCheckoutLines(
      [
        { sku_id: "sku-b", quantity: 2, flash_sale_item_id: "fs-1" },
        { sku_id: "sku-a", quantity: 1, flash_sale_item_id: null },
      ],
      [
        { sku_id: "sku-a", quantity: 1, flash_sale_item_id: "" },
        { sku_id: "sku-b", quantity: 2, flash_sale_item_id: "fs-1" },
      ]
    ).drifted,
    false
  );

  // Added item
  assert.equal(
    diffCheckoutLines(
      [{ sku_id: "sku-a", quantity: 1, flash_sale_item_id: "" }],
      [
        { sku_id: "sku-a", quantity: 1, flash_sale_item_id: "" },
        { sku_id: "sku-c", quantity: 1, flash_sale_item_id: "" },
      ]
    ).drifted,
    true
  );

  // Removed item
  assert.equal(
    diffCheckoutLines(
      [
        { sku_id: "sku-a", quantity: 1, flash_sale_item_id: "" },
        { sku_id: "sku-b", quantity: 2, flash_sale_item_id: "" },
      ],
      [{ sku_id: "sku-a", quantity: 1, flash_sale_item_id: "" }]
    ).drifted,
    true
  );

  // Quantity changed
  assert.equal(
    diffCheckoutLines(
      [{ sku_id: "sku-a", quantity: 1, flash_sale_item_id: "" }],
      [{ sku_id: "sku-a", quantity: 2, flash_sale_item_id: "" }]
    ).drifted,
    true
  );

  // flash_sale_item_id changed (cleared or swapped)
  assert.equal(
    diffCheckoutLines(
      [{ sku_id: "sku-a", quantity: 1, flash_sale_item_id: "fs-old" }],
      [{ sku_id: "sku-a", quantity: 1, flash_sale_item_id: "" }]
    ).drifted,
    true
  );
  assert.equal(
    diffCheckoutLines(
      [{ sku_id: "sku-a", quantity: 1, flash_sale_item_id: "fs-1" }],
      [{ sku_id: "sku-a", quantity: 1, flash_sale_item_id: "fs-2" }]
    ).drifted,
    true
  );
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

  // 1. Tab B added itemB -> blocked with exact warning copy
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

  // 2. Second click after UI updated to [itemA, itemB] (reverse order + unselected Buy-Now leftovers) -> allowed
  const matched = evaluateCheckoutCartBeforeSubmit({
    displayedLines: buildCheckoutLineSnapshots([itemA, itemB], {}),
    refreshedCart: makeCart([itemB, unselectedOther, itemA]),
    shopId: "shop-bach-dang",
    serverFlashItemIdBySku: {},
    expectedSubtotalVnd: 368_000,
  });
  assert.equal(matched.allowSubmit, true);
  assert.equal(matched.reason, "ok");

  // 3. Buy Now with Flash Sale -> matches and allows submit; flash expiry blocks as cart_changed
  const buyNowDisplayed = buildCheckoutLineSnapshots([itemA], { "sku-a": "fs-1" });
  assert.equal(
    evaluateCheckoutCartBeforeSubmit({
      displayedLines: buyNowDisplayed,
      refreshedCart: makeCart([unselectedOther, itemA]),
      shopId: "shop-bach-dang",
      serverFlashItemIdBySku: { "sku-a": "fs-1" },
    }).allowSubmit,
    true
  );
  const flashExpired = evaluateCheckoutCartBeforeSubmit({
    displayedLines: buyNowDisplayed,
    refreshedCart: makeCart([unselectedOther, itemA]),
    shopId: "shop-bach-dang",
    serverFlashItemIdBySku: {},
  });
  assert.equal(flashExpired.allowSubmit, false);
  assert.equal(flashExpired.reason, "cart_changed");

  // 4. Subtotal drift (e.g. price changed on server) caught via expectedSubtotalVnd
  const subtotalDrifted = evaluateCheckoutCartBeforeSubmit({
    displayedLines: displayed1,
    refreshedCart: makeCart([makeCartItem({ sku_id: "sku-a", quantity: 1, price_vnd: 199_000 })]),
    shopId: "shop-bach-dang",
    expectedSubtotalVnd: 189_000,
  });
  assert.equal(subtotalDrifted.allowSubmit, false);
  assert.equal(subtotalDrifted.reason, "cart_changed");

  // 5. Refresh failed, emptied, unavailable, stock issue -> all blocked
  assert.equal(
    evaluateCheckoutCartBeforeSubmit({
      displayedLines: displayed1,
      refreshedCart: null,
      shopId: "shop-bach-dang",
    }).reason,
    "refresh_failed"
  );
  assert.equal(
    evaluateCheckoutCartBeforeSubmit({
      displayedLines: displayed1,
      refreshedCart: makeCart([unselectedOther], { selected_total_items: 0 }),
      shopId: "shop-bach-dang",
    }).reason,
    "empty_selection"
  );
  assert.equal(
    evaluateCheckoutCartBeforeSubmit({
      displayedLines: displayed1,
      refreshedCart: makeCart([
        itemA,
        makeCartItem({ sku_id: "sku-dead", unavailable: true, selected: true }),
      ]),
      shopId: "shop-bach-dang",
    }).reason,
    "unavailable_items"
  );
  assert.equal(
    evaluateCheckoutCartBeforeSubmit({
      displayedLines: buildCheckoutLineSnapshots([makeCartItem({ sku_id: "sku-a", quantity: 3 })]),
      refreshedCart: makeCart([makeCartItem({ sku_id: "sku-a", quantity: 3, available_stock: 1 })]),
      shopId: "shop-bach-dang",
    }).reason,
    "stock_issue"
  );
});

test("L2: preview subtotal drift reproduces audit jump (736.000 -> 915.000) and avoids OOS false positives", () => {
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

  const withOos = [
    makeCartItem({ sku_id: "sku-1", price_vnd: 189_000, quantity: 1, available_stock: 5 }),
    makeCartItem({ sku_id: "sku-oos", price_vnd: 179_000, quantity: 1, available_stock: 0 }),
    makeCartItem({ sku_id: "sku-off", price_vnd: 200_000, quantity: 1, selected: false }),
  ];
  assert.equal(computePreviewableSubtotalVnd(withOos), 189_000);
  assert.equal(hasPreviewSubtotalDrift(computePreviewableSubtotalVnd(withOos), 189_000), false);
  assert.deepEqual(
    extractSelectedCartItems(makeCart(withOos), "shop-bach-dang").map((it) => it.sku_id),
    ["sku-1", "sku-oos"]
  );
  assert.deepEqual(
    extractSelectedCartItems(makeCart(withOos, { selected_total_items: 0 }), "shop-bach-dang"),
    []
  );
});

test("L2: CheckoutClient funnels preview drift, voucher validate drift, and pre-submit check through one sync helper", () => {
  const src = readFileSync(CHECKOUT_CLIENT_PATH, "utf8");

  assert.match(src, /from\s+["']@\/features\/checkout\/checkoutCartDrift["']/);

  // One shared sync helper performs refreshCart + evaluateCheckoutCartBeforeSubmit
  const helperStart = src.indexOf("const syncCartAfterDrift = useCallback(");
  assert.ok(helperStart >= 0, "Expected shared syncCartAfterDrift helper in CheckoutClient.tsx");
  const helperEnd = src.indexOf("const selectedAddressKey =", helperStart);
  assert.ok(helperEnd > helperStart);
  const helperBody = src.slice(helperStart, helperEnd);
  assert.ok(helperBody.includes("await refreshCart()"));
  assert.ok(helperBody.includes("evaluateCheckoutCartBeforeSubmit("));

  // handlePlaceOrder calls syncCartAfterDrift before submit_start and POST /api/checkout
  const placeOrderStart = src.indexOf("const handlePlaceOrder = async () =>");
  const placeOrderEnd = src.indexOf("const renderHeader = () =>", placeOrderStart);
  const placeOrderBody = src.slice(placeOrderStart, placeOrderEnd);
  const syncIdx = placeOrderBody.indexOf("await syncCartAfterDrift(");
  const submitStartIdx = placeOrderBody.indexOf('type: "submit_start"');
  const postCheckoutIdx = placeOrderBody.indexOf('"/api/checkout"');
  assert.ok(syncIdx >= 0 && syncIdx < submitStartIdx && submitStartIdx < postCheckoutIdx);
  assert.match(placeOrderBody, /from_cart:\s*true/);
  assert.match(placeOrderBody, /items:\s*flashItems/);

  // Preview drift check wired and warning rendered above Place Order button
  assert.match(src, /hasPreviewSubtotalDrift\s*\(/);
  const footerStart = src.indexOf("const renderPlaceOrderFooter = () =>");
  const footerEnd = src.indexOf("return (\n    <SitePageFrame>", footerStart);
  const footerBody = src.slice(footerStart, footerEnd);
  const driftWarnIdx = footerBody.indexOf("cartDriftWarning");
  const submitBtnIdx = footerBody.indexOf("handlePlaceOrder()");
  assert.ok(driftWarnIdx >= 0 && driftWarnIdx < submitBtnIdx);
});
