// Unit tests for site homepage Flash Sale & Today's Recommendations selectors (Item 28 / UC-B20).
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/site/homeDiscovery.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { selectHomeLiveFlashSale, selectHomeTodayRecommendations } from "./homeDiscovery.ts";

function makeProduct(overrides = {}) {
  return {
    id: "p-1",
    slug: "binh-gom-1",
    name: "Bình gốm men lam",
    shortName: "Bình gốm",
    categorySlug: "ao-thun",
    categoryName: "Gốm sứ",
    shopId: "shop-1",
    gender: "unisex",
    price: 250000,
    image: "/products/a.jpg",
    gallery: [],
    colors: [],
    sizes: ["M"],
    skus: [{ skuCode: "SKU-1", colorCode: "W", size: "M", stock: 5, price: 250000 }],
    fabric: "",
    gsm: 0,
    fit: "",
    origin: "VN",
    careGuide: [],
    highlights: [],
    description: "",
    sizeChart: [],
    ...overrides,
  };
}

test("selectHomeLiveFlashSale returns live shop flash items and returns null when none are live/available", () => {
  const nowMs = Date.parse("2026-12-02T10:00:00+07:00");
  const products = [
    makeProduct({ id: "p-1", slug: "p-1", name: "SP 1", price: 300000 }),
    makeProduct({ id: "p-2", slug: "p-2", name: "SP 2", price: 400000 }),
  ];

  // Upcoming or ended slots => null (never render empty frame)
  assert.equal(
    selectHomeLiveFlashSale(
      [
        {
          id: "slot-up",
          label: "12:00 – 15:00",
          timeRange: "12:00 – 15:00",
          status: "upcoming",
          endsAt: "2026-12-02T15:00:00+07:00",
          items: [
            {
              productId: "p-1",
              flashPrice: 199000,
              originalPrice: 300000,
              remainingQuota: 5,
              totalQuota: 10,
            },
          ],
        },
        {
          id: "slot-ended",
          label: "08:00 – 09:00",
          timeRange: "08:00 – 09:00",
          status: "live",
          endsAt: "2026-12-02T09:00:00+07:00",
          items: [
            {
              productId: "p-1",
              flashPrice: 199000,
              originalPrice: 300000,
              remainingQuota: 5,
              totalQuota: 10,
            },
          ],
        },
      ],
      products,
      nowMs
    ),
    null
  );

  // Live slot with 0 remaining quota => null
  assert.equal(
    selectHomeLiveFlashSale(
      [
        {
          id: "slot-soldout",
          label: "09:00 – 12:00",
          timeRange: "09:00 – 12:00",
          status: "live",
          endsAt: "2026-12-02T12:00:00+07:00",
          items: [
            {
              productId: "p-1",
              flashPrice: 199000,
              originalPrice: 300000,
              remainingQuota: 0,
              totalQuota: 10,
            },
          ],
        },
      ],
      products,
      nowMs
    ),
    null
  );

  // Active live slot with remaining quota => returns matched items
  const live = selectHomeLiveFlashSale(
    [
      {
        id: "slot-live",
        label: "09:00 – 12:00",
        timeRange: "09:00 – 12:00",
        status: "live",
        endsAt: "2026-12-02T12:00:00+07:00",
        items: [
          {
            productId: "p-1",
            flashPrice: 199000,
            originalPrice: 300000,
            remainingQuota: 4,
            totalQuota: 10,
          },
          {
            productId: "p-foreign",
            flashPrice: 99000,
            originalPrice: 200000,
            remainingQuota: 3,
            totalQuota: 5,
          },
          {
            productId: "p-2",
            flashPrice: 299000,
            originalPrice: 400000,
            remainingQuota: 2,
            totalQuota: 8,
          },
        ],
      },
    ],
    products,
    nowMs
  );
  assert.ok(live);
  assert.equal(live.slot.id, "slot-live");
  assert.deepEqual(
    live.items.map((x) => x.product.id),
    ["p-1", "p-2"]
  );
});

test("selectHomeTodayRecommendations ranks in-stock top-rated/new products first and returns empty for empty catalog", () => {
  assert.deepEqual(selectHomeTodayRecommendations([]), []);

  const products = [
    makeProduct({
      id: "oos",
      name: "Hết hàng 5 sao",
      ratingAvgX100: 500,
      reviewCount: 20,
      skus: [{ skuCode: "S0", colorCode: "W", size: "M", stock: 0, price: 200000 }],
    }),
    makeProduct({
      id: "new-item",
      name: "Sản phẩm mới",
      isNew: true,
      createdAt: "2026-12-01T00:00:00Z",
    }),
    makeProduct({
      id: "top-rated",
      name: "Bán chạy đánh giá cao",
      ratingAvgX100: 490,
      reviewCount: 15,
      badges: ["ban-chay"],
    }),
    makeProduct({
      id: "plain",
      name: "Cơ bản",
      createdAt: "2026-10-01T00:00:00Z",
    }),
  ];

  const ranked = selectHomeTodayRecommendations(products, { limit: 4 });
  assert.deepEqual(
    ranked.map((p) => p.id),
    ["top-rated", "new-item", "plain", "oos"]
  );
});
