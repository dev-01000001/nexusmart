// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/commerce/gifts.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cartLineGiftOffer,
  giftNotice,
  giftRuleLabel,
  giftOfferStatus,
  giftsForQuantity,
  toExpectedGifts,
  withGiftLabels,
} from "./gifts.ts";

const gift = (over = {}) => ({
  gift_program_id: "gp-1",
  program_name: "Quà cuối năm",
  sku_id: "sku-1",
  product_id: "prod-1",
  product_name: "Áo thun",
  sku_name: "Trắng / M",
  image_url: "",
  unit_price_vnd: 199000,
  buy_quantity: 2,
  gift_quantity: 1,
  quantity: 0,
  entitled_quantity: 0,
  shortage_reason: "",
  missing_quantity: 0,
  missing_order_vnd: 0,
  same_sku: true,
  ...over,
});

test("rule label names the gift only when it is another product", () => {
  const program = { buy_quantity: 2, gift_quantity: 1, gift: null };
  assert.equal(giftRuleLabel(program), "Mua 2 tặng 1");
  assert.equal(
    giftRuleLabel({ ...program, gift: { product_name: "Túi vải", sku_name: "Mặc định" } }),
    "Mua 2 tặng 1 Túi vải"
  );
});

test("hints say exactly which units count towards the gift", () => {
  assert.equal(
    giftNotice(gift({ missing_quantity: 1 })),
    "Mua thêm 1 Áo thun (Trắng / M) để được tặng thêm 1."
  );
  assert.equal(
    giftNotice(
      gift({ missing_quantity: 1, same_sku: false, product_name: "Túi vải", sku_name: "" })
    ),
    "Mua thêm 1 sản phẩm trong chương trình “Quà cuối năm” để được tặng 1 Túi vải."
  );
  assert.equal(
    giftNotice(gift({ missing_order_vnd: 50000 })),
    "Mua thêm 50.000₫ tiền hàng để được tặng 1 Áo thun (Trắng / M)."
  );
  assert.equal(
    giftNotice(gift({ missing_quantity: 1, missing_order_vnd: 50000 })),
    "Còn thiếu 1 Áo thun (Trắng / M) và 50.000₫ tiền hàng để được tặng thêm 1."
  );
});

test("a short gift explains itself, a full one stays quiet", () => {
  assert.equal(giftNotice(gift({ quantity: 2, entitled_quantity: 2 })), null);
  assert.equal(
    giftNotice(gift({ quantity: 1, entitled_quantity: 3, shortage_reason: "OUT_OF_GIFTS" })),
    "Quà sắp hết nên đơn này được tặng 1/3 quà."
  );
  assert.match(
    giftNotice(gift({ entitled_quantity: 1, shortage_reason: "OUT_OF_GIFTS" })),
    /đã hết/
  );
  assert.match(
    giftNotice(gift({ quantity: 1, entitled_quantity: 2, shortage_reason: "USER_LIMIT" })),
    /1\/2 quà vì bạn đã đạt giới hạn/
  );
  assert.match(
    giftNotice(gift({ entitled_quantity: 1, shortage_reason: "USER_LIMIT" })),
    /nhận đủ/
  );
});

test("only gifts really given are expected at checkout", () => {
  assert.deepEqual(
    toExpectedGifts([gift({ quantity: 1, entitled_quantity: 2 }), gift({ missing_quantity: 1 })]),
    [{ gift_program_id: "gp-1", sku_id: "sku-1", quantity: 1 }]
  );
  assert.deepEqual(toExpectedGifts(undefined), []);
});

test("product page estimate respects the order cap and what stock is left to give", () => {
  const program = { buy_quantity: 2, gift_quantity: 1, max_gifts_per_order: 2, gift: null };
  assert.equal(giftsForQuantity(program, 1, 10), 0);
  assert.equal(giftsForQuantity(program, 5, 10), 2);
  assert.equal(giftsForQuantity(program, 9, 100), 2, "capped per order");
  assert.equal(giftsForQuantity(program, 4, 5), 1, "only one unit left after the paid ones");
  assert.equal(giftsForQuantity({ ...program, gift: { sku_id: "g" } }, 4, 4), 2);
});

test("the product page only promises gifts that stock allows", () => {
  const program = { buy_quantity: 2, gift_quantity: 1, max_gifts_per_order: 0, gift: null };
  const status = (quantity, stock, over = {}, isFlashPrice = false) =>
    giftOfferStatus({ ...program, ...over }, { quantity, stock, isFlashPrice });
  assert.equal(status(1, 3), "Chọn thêm 1 sản phẩm để được tặng 1.");
  assert.equal(status(1, 2), "Phân loại này không còn đủ hàng để tặng.", "2 to buy, none to give");
  assert.equal(status(2, 3), "Mua 2, bạn được tặng 1.");
  assert.equal(status(2, 2), "Phân loại này không còn đủ hàng để tặng.");
  assert.equal(status(1, 2, { gift: { sku_id: "g" } }), "Chọn thêm 1 sản phẩm để được tặng 1.");
  assert.match(status(2, 9, {}, true), /Flash Sale/);
});

test("card labels follow the backend product id", () => {
  const programs = [
    { buy_quantity: 1, gift_quantity: 1, gift: null, skus: [{ sku_id: "s1", product_id: "b1" }] },
    { buy_quantity: 2, gift_quantity: 1, gift: {}, skus: [{ sku_id: "s2", product_id: "b2" }] },
  ];
  assert.deepEqual(
    withGiftLabels([{ id: "x", backendId: "b1" }, { id: "b2" }, { id: "b3" }], programs).map(
      (p) => p.giftLabel
    ),
    ["Mua 1 tặng 1", "Mua 2 tặng quà", undefined]
  );
});

test("the add-to-cart drawer counts what is already in the cart, only for SKUs in a program", () => {
  const programs = [{ skus: [{ sku_id: "sku-1", product_id: "prod-1" }] }];
  const cart = {
    shop_groups: [
      { items: [{ sku_id: "sku-1", quantity: 3, available_stock: 9 }] },
      { items: [{ sku_id: "sku-2", quantity: 1, available_stock: 4 }] },
    ],
  };
  assert.deepEqual(cartLineGiftOffer(programs, cart, "sku-1"), {
    skuId: "sku-1",
    quantity: 3,
    stock: 9,
  });
  assert.equal(cartLineGiftOffer(programs, cart, "sku-2"), null);
  assert.equal(cartLineGiftOffer(programs, null, "sku-1"), null);
});
