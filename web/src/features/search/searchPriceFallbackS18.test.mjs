import assert from "node:assert/strict";
import test from "node:test";
import {
  buildSearchResponseFromGatewayProducts,
  normalizeSearchResponse,
  normalizeSuggestResponse,
} from "./searchTypes.ts";

test("S18 buildSearchResponseFromGatewayProducts never renders 0đ when effective_price_vnd is 0 and respects new 85c45d38 contract", () => {
  const res = buildSearchResponseFromGatewayProducts(
    {
      items: [
        {
          id: "p-fallback-zero-eff",
          slug: "ao-thun-co-ban",
          shop_id: "shop-a",
          name: "Áo thun cơ bản",
          min_price_vnd: 189000,
          max_price_vnd: 219000,
          effective_price_vnd: 0,
          original_price_vnd: 0,
          status: "APPROVED",
          skus: [{ id: "s1", is_active: true, available_stock: 10 }],
        },
        {
          id: "p-new-contract-regular",
          slug: "ao-polo-regular",
          shop_id: "shop-a",
          name: "Áo polo thường",
          min_price_vnd: 179000,
          max_price_vnd: 219000,
          effective_price_vnd: 179000,
          original_price_vnd: 0,
          status: "APPROVED",
          skus: [{ id: "s2", is_active: true, available_stock: 10 }],
        },
        {
          id: "p-fallback-discounted-single",
          slug: "ao-so-mi-sale",
          shop_id: "shop-a",
          name: "Áo sơ mi giảm giá",
          min_price_vnd: 200000,
          max_price_vnd: 200000,
          effective_price_vnd: 149000,
          original_price_vnd: 200000,
          status: "APPROVED",
          skus: [{ id: "s3", is_active: true, available_stock: 5 }],
        },
        {
          id: "p-fallback-discounted-multi",
          slug: "quan-au-sale",
          shop_id: "shop-a",
          name: "Quần âu giảm giá",
          min_price_vnd: 200000,
          max_price_vnd: 260000,
          effective_price_vnd: 160000,
          original_price_vnd: 200000,
          status: "APPROVED",
          skus: [
            { id: "s4a", is_active: true, available_stock: 5 },
            { id: "s4b", is_active: true, available_stock: 5 },
          ],
        },
      ],
      total: 4,
    },
    { shopId: "shop-a", page: 1, page_size: 12 }
  );

  const zeroEff = res.items.find((i) => i.id === "p-fallback-zero-eff");
  assert.equal(zeroEff?.priceVnd, 189000, "effective_price_vnd=0 must fall back to min_price_vnd");
  assert.equal(zeroEff?.maxPriceVnd, 219000);
  assert.equal(zeroEff?.originalPriceVnd, undefined);

  const regular = res.items.find((i) => i.id === "p-new-contract-regular");
  assert.equal(regular?.priceVnd, 179000);
  assert.equal(regular?.maxPriceVnd, 219000);
  assert.equal(regular?.originalPriceVnd, undefined);

  const discSingle = res.items.find((i) => i.id === "p-fallback-discounted-single");
  assert.equal(discSingle?.priceVnd, 149000);
  assert.equal(discSingle?.originalPriceVnd, 200000);
  assert.equal(discSingle?.maxPriceVnd, undefined);

  const discMulti = res.items.find((i) => i.id === "p-fallback-discounted-multi");
  assert.equal(discMulti?.priceVnd, 160000);
  assert.equal(discMulti?.originalPriceVnd, 200000);
  assert.equal(discMulti?.maxPriceVnd, undefined);
  assert.equal(discMulti?.priceFrom, true);
});

test("S18 normalizeSearchResponse & normalizeSuggestResponse avoid 0-price ?? traps and match 85c45d38 contract", () => {
  // normalizeSearchResponse with 0 in primary snake_case field + positive fallback, plus 85c45d38 undiscounted
  const searchRes = normalizeSearchResponse(
    {
      items: [
        {
          id: "p-zero-snake",
          slug: "sp-zero-snake",
          shop_id: "shop-a",
          name: "Sản phẩm fallback camelCase",
          min_price_vnd: 0,
          priceVnd: 179000,
          max_price_vnd: 0,
          maxPriceVnd: 219000,
          original_price_vnd: 0,
          originalPriceVnd: 259000,
          in_stock: true,
        },
        {
          id: "p-eff-only",
          slug: "sp-eff-only",
          shop_id: "shop-a",
          name: "Sản phẩm chỉ có effective",
          min_price_vnd: 0,
          effective_price_vnd: 179000,
          original_price_vnd: 0,
          in_stock: true,
        },
        {
          id: "p-85c45d38-undiscounted",
          slug: "sp-regular",
          shop_id: "shop-a",
          name: "Sản phẩm không giảm (85c45d38)",
          min_price_vnd: 179000,
          max_price_vnd: 219000,
          effective_price_vnd: 179000,
          original_price_vnd: 0,
          in_stock: true,
        },
      ],
      total: 3,
    },
    { shopId: "shop-a" }
  );

  assert.equal(searchRes.items[0]?.priceVnd, 179000);
  assert.equal(searchRes.items[0]?.maxPriceVnd, 219000);
  assert.equal(searchRes.items[0]?.originalPriceVnd, 259000);

  assert.equal(searchRes.items[1]?.priceVnd, 179000);
  assert.equal(searchRes.items[1]?.originalPriceVnd, undefined);

  assert.equal(searchRes.items[2]?.priceVnd, 179000);
  assert.equal(searchRes.items[2]?.maxPriceVnd, 219000);
  assert.equal(searchRes.items[2]?.originalPriceVnd, undefined);
  assert.equal(searchRes.items[2]?.priceFrom, undefined);

  // normalizeSuggestResponse: effective_price_vnd=0 fallback, active discount, and 0 maxPriceVnd fallback
  const suggestRes = normalizeSuggestResponse(
    {
      products: [
        {
          id: "sug-zero-eff",
          shop_id: "shop-a",
          name: "Áo khoác fallback",
          slug: "ao-khoac-fallback",
          min_price_vnd: 299000,
          max_price_vnd: 349000,
          effective_price_vnd: 0,
        },
        {
          id: "sug-discounted",
          shop_id: "shop-a",
          name: "Áo sơ mi giảm giá",
          slug: "ao-so-mi-giam-gia",
          min_price_vnd: 200000,
          max_price_vnd: 200000,
          effective_price_vnd: 149000,
          original_price_vnd: 200000,
        },
        {
          id: "sug-85c45d38",
          shop_id: "shop-a",
          name: "Quần jean thường",
          slug: "quan-jean-thuong",
          min_price_vnd: 350000,
          max_price_vnd: 0,
          maxPriceVnd: 420000,
          effective_price_vnd: 350000,
        },
      ],
    },
    { shopId: "shop-a" }
  );

  assert.equal(suggestRes.suggestions[0]?.minPriceVnd, 299000);
  assert.equal(suggestRes.suggestions[0]?.maxPriceVnd, 349000);

  assert.equal(suggestRes.suggestions[1]?.minPriceVnd, 149000);
  assert.equal(suggestRes.suggestions[1]?.maxPriceVnd, undefined);

  assert.equal(suggestRes.suggestions[2]?.minPriceVnd, 350000);
  assert.equal(suggestRes.suggestions[2]?.maxPriceVnd, 420000);

  // BFF camelCase suggest with maxPriceVnd: 0 falls back to max_price_vnd > 0
  const bffSuggest = normalizeSuggestResponse({
    suggestions: [
      {
        kind: "product",
        text: "Gối tựa",
        productId: "p-1",
        slug: "goi-tua",
        minPriceVnd: 200000,
        maxPriceVnd: 0,
        max_price_vnd: 260000,
      },
    ],
    trending: [],
  });
  assert.equal(bffSuggest.suggestions[0]?.minPriceVnd, 200000);
  assert.equal(bffSuggest.suggestions[0]?.maxPriceVnd, 260000);
});
