// Unit tests for site homepage Flash Sale & Today's Recommendations selectors (Item 28 / UC-B20).
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/site/homeDiscovery.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildLiveFlashPreviewMap,
  buildProductHref,
  enrichProductsWithLiveFlashSale,
  resolvePrimaryFlashSaleSku,
  selectHomeLiveFlashSale,
  selectHomeTodayRecommendations,
} from "./homeDiscovery.ts";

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

test("buildProductHref appends encoded ?sku= only when skuId is non-empty", () => {
  assert.equal(buildProductHref("ao-thun-trang"), "/products/ao-thun-trang");
  assert.equal(buildProductHref("ao-thun-trang", "   "), "/products/ao-thun-trang");
  assert.equal(
    buildProductHref("ao-thun-trang", "sku-m-123"),
    "/products/ao-thun-trang?sku=sku-m-123"
  );
  assert.equal(buildProductHref("ao thun/1", "sku+1/2"), "/products/ao%20thun%2F1?sku=sku%2B1%2F2");
});

test("resolvePrimaryFlashSaleSku selects lowest purchasable flash SKU and marks partial vs full", () => {
  const multiVariantProduct = makeProduct({
    id: "p-tee",
    slug: "ao-thun-trang",
    price: 179000,
    colors: [
      { code: "trang", name: "Trắng tinh", hex: "#fff", image: "/a.jpg" },
      { code: "xam", name: "Xám đá", hex: "#888", image: "/b.jpg" },
    ],
    skus: [
      { skuId: "sku-w-s", skuCode: "W-S", colorCode: "trang", size: "S", stock: 10, price: 179000 },
      { skuId: "sku-w-m", skuCode: "W-M", colorCode: "trang", size: "M", stock: 12, price: 179000 },
      { skuId: "sku-g-m", skuCode: "G-M", colorCode: "xam", size: "M", stock: 0, price: 179000 },
    ],
  });

  // Only Trắng M is purchasable in Flash Sale (Xám M is out of stock, Trắng S is regular)
  const partialItem = {
    id: "fsi-1",
    productId: "p-tee",
    flashPrice: 129000,
    originalPrice: 179000,
    totalQuota: 40,
    remainingQuota: 34,
    limitPerBuyer: 2,
    skuDetailsBySku: {
      "sku-g-m": {
        id: "fsi-oos",
        skuId: "sku-g-m",
        flashPrice: 129000,
        originalPrice: 179000,
        totalQuota: 10,
        remainingQuota: 5,
        limitPerBuyer: 2,
      },
      "sku-w-m": {
        id: "fsi-wm",
        skuId: "sku-w-m",
        flashPrice: 149000,
        originalPrice: 179000,
        totalQuota: 34,
        remainingQuota: 34,
        limitPerBuyer: 2,
      },
    },
  };

  const preview = resolvePrimaryFlashSaleSku(multiVariantProduct, partialItem);
  assert.ok(preview);
  assert.equal(preview.skuId, "sku-w-m");
  assert.equal(preview.flashPrice, 149000);
  assert.equal(preview.originalPrice, 179000);
  assert.equal(preview.isPartial, true);
  assert.equal(preview.remainingQuota, 34);
  assert.equal(preview.variantLabel, "Trắng tinh · M");

  // When ALL in-stock SKUs share the same flash price -> isPartial is false
  const fullItem = {
    id: "fsi-all",
    productId: "p-tee",
    flashPrice: 149000,
    originalPrice: 179000,
    totalQuota: 60,
    remainingQuota: 40,
    limitPerBuyer: 2,
    skuDetailsBySku: {
      "sku-w-s": {
        id: "fsi-ws",
        skuId: "sku-w-s",
        flashPrice: 149000,
        originalPrice: 179000,
        totalQuota: 30,
        remainingQuota: 20,
        limitPerBuyer: 2,
      },
      "sku-w-m": {
        id: "fsi-wm",
        skuId: "sku-w-m",
        flashPrice: 149000,
        originalPrice: 179000,
        totalQuota: 30,
        remainingQuota: 20,
        limitPerBuyer: 2,
      },
    },
  };
  const fullPreview = resolvePrimaryFlashSaleSku(multiVariantProduct, fullItem);
  assert.ok(fullPreview);
  assert.equal(fullPreview.isPartial, false);
  assert.equal(fullPreview.flashPrice, 149000);
  assert.equal(fullPreview.totalRemainingQuota, 40);

  // When all flash SKUs have 0 quota -> null (never fabricate price)
  const soldOutItem = {
    ...partialItem,
    remainingQuota: 0,
    skuDetailsBySku: {
      "sku-w-m": { ...partialItem.skuDetailsBySku["sku-w-m"], remainingQuota: 0 },
    },
  };
  assert.equal(resolvePrimaryFlashSaleSku(multiVariantProduct, soldOutItem), null);
});

test("enrichProductsWithLiveFlashSale attaches live flash prices and clears stale isFlashSale flags", () => {
  const nowMs = Date.parse("2026-12-02T10:00:00+07:00");
  const pFlash = makeProduct({
    id: "p-fs",
    slug: "ao-fs",
    price: 179000,
    isFlashSale: true,
    skus: [
      { skuId: "sku-s", skuCode: "S", colorCode: "W", size: "S", stock: 10, price: 179000 },
      { skuId: "sku-m", skuCode: "M", colorCode: "W", size: "M", stock: 10, price: 179000 },
    ],
  });
  const pStale = makeProduct({
    id: "p-stale",
    slug: "ao-stale",
    price: 200000,
    isFlashSale: true,
    skus: [{ skuId: "sku-st", skuCode: "ST", colorCode: "W", size: "M", stock: 5, price: 200000 }],
  });

  const liveSlots = [
    {
      id: "slot-1",
      label: "07:00",
      startTime: "07:00",
      endTime: "20:00",
      endsAt: "2026-12-02T20:00:00+07:00",
      status: "live",
      statusLabel: "Đang diễn ra",
      items: [
        {
          id: "fsi-m",
          productId: "p-fs",
          flashPrice: 149000,
          originalPrice: 179000,
          totalQuota: 34,
          remainingQuota: 34,
          limitPerBuyer: 2,
          skuDetailsBySku: {
            "sku-m": {
              id: "fsi-m",
              skuId: "sku-m",
              flashPrice: 149000,
              originalPrice: 179000,
              totalQuota: 34,
              remainingQuota: 34,
              limitPerBuyer: 2,
            },
          },
        },
      ],
    },
  ];

  const previewMap = buildLiveFlashPreviewMap(liveSlots, [pFlash, pStale], nowMs);
  assert.equal(previewMap.get("p-fs")?.skuId, "sku-m");
  assert.equal(previewMap.get("p-stale"), undefined);

  const enriched = enrichProductsWithLiveFlashSale([pFlash, pStale], liveSlots, nowMs);
  assert.equal(enriched[0].isFlashSale, true);
  assert.equal(enriched[0].flashSalePreview?.flashPrice, 149000);
  assert.equal(enriched[0].flashSalePreview?.skuId, "sku-m");
  assert.equal(enriched[0].flashSalePreview?.isPartial, true);
  // Stale product no longer carries misleading isFlashSale badge
  assert.equal(enriched[1].isFlashSale, false);
  assert.equal(enriched[1].flashSalePreview, undefined);

  // selectHomeLiveFlashSale also carries primarySkuId for direct PDP linking
  const homeFlash = selectHomeLiveFlashSale(liveSlots, enriched, nowMs, 4);
  assert.ok(homeFlash);
  assert.equal(homeFlash.items[0].primarySkuId, "sku-m");
  assert.equal(homeFlash.items[0].flashPrice, 149000);
  assert.equal(homeFlash.items[0].variantLabel, "M");
});
