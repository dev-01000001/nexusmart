// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/giftProgram.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { readGiftProgramBody } from "./giftProgramBody.ts";
import {
  describeGiftRule,
  giftLimitSummary,
  giftProgramPayload,
  giftProgramToForm,
  newGiftProgramForm,
} from "./giftProgramForm.ts";

const SKU = "0b0e6c52-3f0f-4a55-9d0c-0f3c1c1f0a01";
const program = {
  id: "gp-1",
  shop_id: "shop-1",
  name: "Mua 2 tặng 1",
  status: "ACTIVE",
  starts_at: "2026-12-20T01:02:33.456Z",
  ends_at: "2026-12-30T01:02:33.456Z",
  skus: [{ sku_id: SKU, product_id: "p-1" }],
  buy_quantity: 2,
  gift_quantity: 1,
  gift: null,
  min_order_vnd: 200000,
  max_gifts_per_order: 0,
  per_user_limit: 5,
  total_limit: 0,
  gifted_count: 3,
};

test("saving an unchanged program sends back exactly what is stored", () => {
  const body = readGiftProgramBody(giftProgramPayload(giftProgramToForm(program), program));
  assert.deepEqual(body, {
    name: "Mua 2 tặng 1",
    starts_at: program.starts_at,
    ends_at: program.ends_at,
    sku_ids: [SKU],
    buy_quantity: 2,
    gift_quantity: 1,
    gift_sku_id: "",
    min_order_vnd: 200000,
    max_gifts_per_order: 0,
    per_user_limit: 5,
    total_limit: 0,
  });
});

test("a new program runs from now for seven days in Vietnam time", () => {
  const form = newGiftProgramForm(Date.parse("2026-12-22T17:30:00Z"));
  assert.equal(form.startsAt, "2026-12-23T00:30");
  assert.equal(giftProgramPayload(form, null).ends_at, "2026-12-29T17:30:00.000Z");
});

test("bad numbers and IDs are refused, never turned into 'no limit'", () => {
  const ok = { sku_ids: [SKU], buy_quantity: "1", gift_quantity: "1" };
  assert.equal(readGiftProgramBody({ ...ok, total_limit: "-5" }).total_limit, -5);
  for (const bad of [{ total_limit: "abc" }, { total_limit: "1.5" }, { sku_ids: ["../x"] }]) {
    assert.throws(() => readGiftProgramBody({ ...ok, ...bad }));
  }
});

test("the seller sees what the rule costs", () => {
  assert.equal(
    describeGiftRule({ buyQuantity: "2", giftQuantity: "1" }, null),
    "Mua 2 sản phẩm cùng phân loại, nhận 3 và trả tiền 2. Tương đương giảm 33% mỗi sản phẩm."
  );
  assert.equal(
    describeGiftRule(
      { buyQuantity: "1", giftQuantity: "2" },
      { product_name: "Tất", sku_name: "Trắng", unit_price_vnd: 29000 }
    ),
    "Mua 1 sản phẩm bất kỳ trong danh sách, tặng 2 Tất (Trắng) (trị giá 58.000₫)."
  );
  assert.equal(describeGiftRule({ buyQuantity: "", giftQuantity: "1" }, null), "");
  assert.equal(giftLimitSummary(program), "Đơn từ 200.000₫ · 5 quà mỗi khách hàng");
});
