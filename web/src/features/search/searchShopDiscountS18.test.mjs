import assert from "node:assert/strict";
import test from "node:test";
import { normalizeSearchResponse } from "./searchTypes.ts";

test("S18 normalizeSearchResponse uses effective_price_vnd and original_price_vnd for single-SKU and multi-variant shop discounts", () => {
  const raw = {
    items: [
      {
        id: "p-single",
        slug: "ao-so-mi-linen",
        shop_id: "shop-a",
        name: "Áo sơ mi linen",
        min_price_vnd: 200000,
        max_price_vnd: 200000,
        effective_price_vnd: 149000,
        original_price_vnd: 200000,
        sku_count: 1,
        in_stock: true,
      },
      {
        id: "p-multi-tier",
        slug: "quan-au-cong-so",
        shop_id: "shop-a",
        name: "Quần âu công sở",
        min_price_vnd: 200000,
        max_price_vnd: 280000,
        effective_price_vnd: 160000,
        original_price_vnd: 200000,
        sku_count: 3,
        in_stock: true,
      },
      {
        id: "p-multi-same-base",
        slug: "ao-thun-co-tron",
        shop_id: "shop-a",
        name: "Áo thun cổ tròn",
        min_price_vnd: 200000,
        max_price_vnd: 200000,
        effective_price_vnd: 150000,
        original_price_vnd: 200000,
        sku_count: 4,
        in_stock: true,
      },
      {
        id: "p-cheaper-regular",
        slug: "bo-ly-su",
        shop_id: "shop-a",
        name: "Bộ ly sứ",
        min_price_vnd: 150000,
        max_price_vnd: 280000,
        effective_price_vnd: 210000,
        original_price_vnd: 280000,
        sku_count: 2,
        in_stock: true,
      },
      {
        id: "p-no-discount",
        slug: "tat-cotton",
        shop_id: "shop-a",
        name: "Tất cotton",
        min_price_vnd: 80000,
        max_price_vnd: 120000,
        effective_price_vnd: 0,
        original_price_vnd: 0,
        sku_count: 2,
        in_stock: true,
      },
    ],
    total: 5,
    page: 1,
    page_size: 12,
  };

  const res = normalizeSearchResponse(raw, { shopId: "shop-a" });
  assert.equal(res.items.length, 5);

  const single = res.items.find((i) => i.id === "p-single");
  assert.equal(single?.priceVnd, 149000);
  assert.equal(single?.originalPriceVnd, 200000);
  assert.equal(single?.maxPriceVnd, undefined);
  assert.equal(single?.priceFrom, undefined);

  const multiTier = res.items.find((i) => i.id === "p-multi-tier");
  assert.equal(multiTier?.priceVnd, 160000);
  assert.equal(multiTier?.originalPriceVnd, 200000);
  assert.equal(multiTier?.maxPriceVnd, undefined);
  assert.equal(multiTier?.priceFrom, true);

  const multiSameBase = res.items.find((i) => i.id === "p-multi-same-base");
  assert.equal(multiSameBase?.priceVnd, 150000);
  assert.equal(multiSameBase?.originalPriceVnd, 200000);
  assert.equal(multiSameBase?.maxPriceVnd, undefined);
  assert.equal(multiSameBase?.priceFrom, true);

  // Never show "từ 210.000₫" when a cheaper 150.000₫ regular variant exists
  const cheaperRegular = res.items.find((i) => i.id === "p-cheaper-regular");
  assert.equal(cheaperRegular?.priceVnd, 150000);
  assert.equal(cheaperRegular?.maxPriceVnd, 280000);
  assert.equal(cheaperRegular?.originalPriceVnd, undefined);
  assert.equal(cheaperRegular?.priceFrom, undefined);

  // No shop discount preserves range
  const noDiscount = res.items.find((i) => i.id === "p-no-discount");
  assert.equal(noDiscount?.priceVnd, 80000);
  assert.equal(noDiscount?.maxPriceVnd, 120000);
  assert.equal(noDiscount?.originalPriceVnd, undefined);
  assert.equal(noDiscount?.priceFrom, undefined);

  // Idempotent when BFF normalized JSON is normalized again on client
  const roundTrip = normalizeSearchResponse(res, { shopId: "shop-a" });
  assert.deepEqual(roundTrip.items, res.items);
});
