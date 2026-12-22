// Unit tests for site homepage Flash Sale & Today's Recommendations selectors (Item 28 / UC-B20).
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/site/homeDiscovery.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildLiveFlashPreviewMap,
  buildProductHref,
  enrichProductsWithLiveFlashSale,
  isSlotLiveAt,
  isValidLiveFlashSkuOffer,
  resolveDisplayFlashQuota,
  resolvePrimaryFlashSaleSku,
  resolveProductCardFlashDisplay,
  selectHomeLiveFlashSale,
  selectHomeGiftProducts,
  selectHomeTodayRecommendations,
  selectRelatedSiteProducts,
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

test("gift products fill their own home block from four up, otherwise they lead the recommendations", () => {
  const gift = (id, extra) => makeProduct({ id, giftLabel: "Mua 1 tặng 1", ...extra });
  const soldOut = [{ skuCode: "S0", colorCode: "W", size: "M", stock: 0, price: 200000 }];
  const topRated = makeProduct({ id: "top", ratingAvgX100: 500 });
  const three = [topRated, gift("a"), gift("b"), gift("c"), gift("gone", { skus: soldOut })];
  assert.deepEqual(selectHomeGiftProducts(three, new Set()), []);
  assert.deepEqual(
    selectHomeTodayRecommendations(three).map((p) => p.id),
    ["a", "b", "c", "top", "gone"]
  );

  const four = [...three, gift("d")];
  assert.deepEqual(
    selectHomeGiftProducts(four, new Set()).map((p) => p.id),
    ["a", "b", "c", "d"]
  );
  assert.deepEqual(selectHomeGiftProducts(four, new Set(["a"])), []);
  const many = (n) => Array.from({ length: n }, (_, i) => gift(`g${i}`));
  assert.equal(selectHomeGiftProducts(many(7), new Set()).length, 4);
  assert.equal(selectHomeGiftProducts(many(9), new Set()).length, 8);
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
  // sku-w-m stock is 12 < remainingQuota 34 -> displayed slots capped at min(34, 12) = 12
  assert.equal(preview.remainingQuota, 12);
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
  // min(20, 10) + min(20, 12) = 22
  assert.equal(fullPreview.totalRemainingQuota, 22);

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

test("run8 #1: shared isValidLiveFlashSkuOffer rejects flashPrice >= sku.price when seller lowers regular price", () => {
  const detail = {
    id: "fsi-1",
    skuId: "sku-m",
    flashPrice: 149000,
    originalPrice: 179000,
    totalQuota: 20,
    remainingQuota: 10,
    limitPerBuyer: 2,
  };
  assert.equal(isValidLiveFlashSkuOffer({ regularPriceVnd: 179000, stock: 5, detail }), true);
  assert.equal(isValidLiveFlashSkuOffer({ regularPriceVnd: 149000, stock: 5, detail }), false);
  assert.equal(isValidLiveFlashSkuOffer({ regularPriceVnd: 140000, stock: 5, detail }), false);
  assert.equal(isValidLiveFlashSkuOffer({ regularPriceVnd: 179000, stock: 0, detail }), false);
  assert.equal(
    isValidLiveFlashSkuOffer({
      regularPriceVnd: 179000,
      stock: 5,
      detail: { ...detail, remainingQuota: 0 },
    }),
    false
  );

  // Seller lowered regular price of M from 179.000đ to 140.000đ while approved flash price is 149.000đ
  const loweredProduct = makeProduct({
    id: "p-lowered",
    slug: "ao-ha-gia",
    price: 140000,
    isFlashSale: true,
    skus: [{ skuId: "sku-m", skuCode: "M", colorCode: "W", size: "M", stock: 8, price: 140000 }],
  });
  const flashItem = {
    id: "fsi-1",
    productId: "p-lowered",
    flashPrice: 149000,
    originalPrice: 179000,
    totalQuota: 20,
    remainingQuota: 10,
    limitPerBuyer: 2,
    skuDetailsBySku: { "sku-m": detail },
  };
  assert.equal(resolvePrimaryFlashSaleSku(loweredProduct, flashItem), null);

  const nowMs = Date.parse("2026-12-02T10:00:00+07:00");
  const slots = [
    {
      id: "slot-live",
      label: "07:00",
      startTime: "07:00",
      endTime: "20:00",
      startsAt: "2026-12-02T07:00:00+07:00",
      endsAt: "2026-12-02T20:00:00+07:00",
      status: "live",
      statusLabel: "Đang diễn ra",
      items: [flashItem],
    },
  ];
  const enriched = enrichProductsWithLiveFlashSale([loweredProduct], slots, nowMs);
  assert.equal(enriched[0].isFlashSale, false);
  assert.equal(enriched[0].flashSalePreview, undefined);
  assert.equal(selectHomeLiveFlashSale(slots, [loweredProduct], nowMs), null);
});

test("run8 #1b: never renders 'từ 149.000₫' when another sellable SKU is cheaper (120.000₫); ties strikethrough to exact SKU", () => {
  const mixedProduct = makeProduct({
    id: "p-mixed",
    slug: "ao-nhieu-gia",
    price: 120000,
    skus: [
      { skuId: "sku-s", skuCode: "S", colorCode: "W", size: "S", stock: 10, price: 120000 },
      { skuId: "sku-m", skuCode: "M", colorCode: "W", size: "M", stock: 10, price: 179000 },
    ],
  });
  const flashItem = {
    id: "fsi-m",
    productId: "p-mixed",
    flashPrice: 149000,
    originalPrice: 179000,
    totalQuota: 10,
    remainingQuota: 5,
    limitPerBuyer: 2,
    skuDetailsBySku: {
      "sku-m": {
        id: "fsi-m",
        skuId: "sku-m",
        flashPrice: 149000,
        originalPrice: 179000,
        totalQuota: 10,
        remainingQuota: 5,
        limitPerBuyer: 2,
      },
    },
  };

  const preview = resolvePrimaryFlashSaleSku(mixedProduct, flashItem);
  assert.ok(preview);
  assert.equal(preview.skuId, "sku-m");
  assert.equal(preview.flashPrice, 149000);
  assert.equal(preview.originalPrice, 179000);
  assert.equal(preview.minCatalogPrice, 120000);
  assert.equal(preview.hasCheaperNonFlashSku, true);

  const display = resolveProductCardFlashDisplay(preview);
  assert.deepEqual(display, {
    primaryPriceVnd: 120000,
    primaryPrefix: "từ ",
    flashNote: {
      kind: "flash-variant-price",
      label: "M",
      flashPriceVnd: 149000,
      compareAtVnd: 179000,
    },
  });

  // When all SKUs share the same flash price (149k) but different regular prices (169k vs 179k),
  // omit ambiguous strikethrough on the product-wide line.
  const allFlashDifferentOrig = makeProduct({
    id: "p-all-diff-orig",
    slug: "ao-diff-orig",
    price: 169000,
    skus: [
      { skuId: "sku-1", skuCode: "S1", colorCode: "W", size: "S", stock: 5, price: 169000 },
      { skuId: "sku-2", skuCode: "S2", colorCode: "W", size: "M", stock: 5, price: 179000 },
    ],
  });
  const allFlashItem = {
    id: "fsi-1",
    productId: "p-all-diff-orig",
    flashPrice: 149000,
    originalPrice: 169000,
    totalQuota: 20,
    remainingQuota: 10,
    limitPerBuyer: 2,
    skuDetailsBySku: {
      "sku-1": {
        id: "fsi-1",
        skuId: "sku-1",
        flashPrice: 149000,
        originalPrice: 169000,
        totalQuota: 10,
        remainingQuota: 5,
        limitPerBuyer: 2,
      },
      "sku-2": {
        id: "fsi-2",
        skuId: "sku-2",
        flashPrice: 149000,
        originalPrice: 179000,
        totalQuota: 10,
        remainingQuota: 5,
        limitPerBuyer: 2,
      },
    },
  };
  const allDiffPreview = resolvePrimaryFlashSaleSku(allFlashDifferentOrig, allFlashItem);
  assert.ok(allDiffPreview);
  assert.equal(allDiffPreview.isPartial, false);
  assert.equal(allDiffPreview.compareAtAppliesToAll, false);
  assert.deepEqual(resolveProductCardFlashDisplay(allDiffPreview), {
    primaryPriceVnd: 149000,
    primaryPrefix: "",
    primaryCompareAtVnd: undefined,
  });
});

test("run8 #3: home flash card reports primary SKU remainingQuota (not multi-SKU sum) and isSlotLiveAt checks startsAt", () => {
  const nowMs = Date.parse("2026-12-02T10:00:00+07:00");
  const multiFlashProduct = makeProduct({
    id: "p-multi-fs",
    slug: "ao-multi-fs",
    price: 179000,
    skus: [
      { skuId: "sku-m", skuCode: "M", colorCode: "W", size: "M", stock: 10, price: 179000 },
      { skuId: "sku-l", skuCode: "L", colorCode: "W", size: "L", stock: 10, price: 179000 },
    ],
  });

  // Future startsAt with status="live" must NOT be treated as live
  assert.equal(
    isSlotLiveAt(
      {
        id: "slot-future",
        label: "12:00",
        startTime: "12:00",
        endTime: "15:00",
        startsAt: "2026-12-02T12:00:00+07:00",
        endsAt: "2026-12-02T15:00:00+07:00",
        status: "live",
        statusLabel: "Đang diễn ra",
        items: [],
      },
      nowMs
    ),
    false
  );

  const liveSlot = {
    id: "slot-now",
    label: "09:00",
    startTime: "09:00",
    endTime: "12:00",
    startsAt: "2026-12-02T09:00:00+07:00",
    endsAt: "2026-12-02T12:00:00+07:00",
    status: "live",
    statusLabel: "Đang diễn ra",
    items: [
      {
        id: "fsi-m",
        productId: "p-multi-fs",
        flashPrice: 149000,
        originalPrice: 179000,
        totalQuota: 20,
        remainingQuota: 10,
        limitPerBuyer: 2,
        skuDetailsBySku: {
          "sku-m": {
            id: "fsi-m",
            skuId: "sku-m",
            flashPrice: 149000,
            originalPrice: 179000,
            totalQuota: 10,
            remainingQuota: 3,
            limitPerBuyer: 2,
          },
          "sku-l": {
            id: "fsi-l",
            skuId: "sku-l",
            flashPrice: 159000,
            originalPrice: 179000,
            totalQuota: 10,
            remainingQuota: 7,
            limitPerBuyer: 2,
          },
        },
      },
    ],
  };

  assert.equal(isSlotLiveAt(liveSlot, nowMs), true);
  const home = selectHomeLiveFlashSale([liveSlot], [multiFlashProduct], nowMs, 4);
  assert.ok(home);
  assert.equal(home.items[0].primarySkuId, "sku-m");
  assert.equal(home.items[0].variantLabel, "M");
  assert.equal(home.items[0].flashPrice, 149000);
  // Must report M's exact quota (3), NOT the multi-SKU sum (3 + 7 = 10)
  assert.equal(home.items[0].remainingQuota, 3);
});

test("round3 #2: resolveDisplayFlashQuota caps displayed slots by available SKU stock and hides incoherent denominator", () => {
  // Real bach-dang scenario: 34/34 flash quota but SKU only has 25 in stock -> 25 slots, hide "/34"
  assert.deepEqual(resolveDisplayFlashQuota({ remainingQuota: 34, totalQuota: 34, skuStock: 25 }), {
    remainingSlots: 25,
    totalSlots: 34,
    cappedByStock: true,
    showDenominator: false,
  });

  // Stock >= remainingQuota -> uncapped, denominator stays coherent ("10/34")
  assert.deepEqual(resolveDisplayFlashQuota({ remainingQuota: 10, totalQuota: 34, skuStock: 25 }), {
    remainingSlots: 10,
    totalSlots: 34,
    cappedByStock: false,
    showDenominator: true,
  });

  // Boundary: stock === remainingQuota -> not capped, denominator stays coherent ("25/34")
  assert.deepEqual(resolveDisplayFlashQuota({ remainingQuota: 25, totalQuota: 34, skuStock: 25 }), {
    remainingSlots: 25,
    totalSlots: 34,
    cappedByStock: false,
    showDenominator: true,
  });

  // Out of stock SKU -> 0 displayable slots, flagged as cappedByStock
  assert.deepEqual(resolveDisplayFlashQuota({ remainingQuota: 10, totalQuota: 20, skuStock: 0 }), {
    remainingSlots: 0,
    totalSlots: 20,
    cappedByStock: true,
    showDenominator: false,
  });

  // Sold-out flash quota (0/20) with stock > 0 -> 0 slots, denominator still valid ("0/20")
  assert.deepEqual(resolveDisplayFlashQuota({ remainingQuota: 0, totalQuota: 20, skuStock: 15 }), {
    remainingSlots: 0,
    totalSlots: 20,
    cappedByStock: false,
    showDenominator: true,
  });

  // Incoherent totalQuota < remainingQuota -> omits denominator instead of printing "40/30"
  assert.deepEqual(resolveDisplayFlashQuota({ remainingQuota: 40, totalQuota: 30, skuStock: 50 }), {
    remainingSlots: 40,
    totalSlots: 30,
    cappedByStock: false,
    showDenominator: false,
  });

  // Missing skuStock -> uses raw remainingQuota without capping
  assert.deepEqual(resolveDisplayFlashQuota({ remainingQuota: 12, totalQuota: 20 }), {
    remainingSlots: 12,
    totalSlots: 20,
    cappedByStock: false,
    showDenominator: true,
  });

  // Homepage Flash Sale card caps displayed remainingQuota at min(34, 25) = 25
  const nowMs = Date.parse("2026-12-02T10:00:00+07:00");
  const bachDangTee = makeProduct({
    id: "p-bd-tee",
    slug: "ao-thun-cotton-compact-trang",
    price: 179000,
    skus: [
      {
        skuId: "sku-bd-m",
        skuCode: "BD-M",
        colorCode: "trang",
        size: "M",
        stock: 25,
        price: 179000,
      },
    ],
  });
  const home = selectHomeLiveFlashSale(
    [
      {
        id: "slot-bd",
        label: "07:00",
        startTime: "07:00",
        endTime: "20:00",
        startsAt: "2026-12-02T07:00:00+07:00",
        endsAt: "2026-12-02T20:00:00+07:00",
        status: "live",
        statusLabel: "Đang diễn ra",
        items: [
          {
            id: "fsi-bd",
            productId: "p-bd-tee",
            flashPrice: 149000,
            originalPrice: 179000,
            totalQuota: 34,
            remainingQuota: 34,
            limitPerBuyer: 2,
            skuDetailsBySku: {
              "sku-bd-m": {
                id: "fsi-bd",
                skuId: "sku-bd-m",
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
    ],
    [bachDangTee],
    nowMs,
    4
  );
  assert.ok(home);
  assert.equal(home.items[0].remainingQuota, 25);
});

test("qa-ops4-02: selectRelatedSiteProducts excludes current product by slug, id, or backendId on both discontinued and active PDPs", () => {
  const candidates = [
    makeProduct({ id: "p-1", backendId: "uuid-1", slug: "tra-o-long-co-thu" }),
    makeProduct({ id: "p-2", backendId: "uuid-2", slug: "tra-hoa-cuc-vang" }),
    makeProduct({ id: "p-3", backendId: "uuid-3", slug: "ca-phe-robusta" }),
    makeProduct({ id: "p-4", backendId: "uuid-4", slug: "bot-tra-xanh" }),
    makeProduct({ id: "p-5", backendId: "uuid-5", slug: "ca-phe-arabica" }),
  ];

  // Discontinued PDP visited by slug (case-insensitive) excludes the just-hidden product at index 0
  const discontinuedBySlug = selectRelatedSiteProducts(candidates, {
    slugOrId: "  TRA-O-LONG-CO-THU ",
  });
  assert.deepEqual(
    discontinuedBySlug.map((p) => p.id),
    ["p-2", "p-3", "p-4", "p-5"]
  );

  // Discontinued PDP visited by backend UUID or local id
  assert.deepEqual(
    selectRelatedSiteProducts(candidates, { slugOrId: "UUID-2" }).map((p) => p.id),
    ["p-1", "p-3", "p-4", "p-5"]
  );
  assert.deepEqual(
    selectRelatedSiteProducts(candidates, { slugOrId: "p-3" }).map((p) => p.id),
    ["p-1", "p-2", "p-4", "p-5"]
  );

  // Active PDP excludes by product's id/slug/backendId as well as route slugOrId
  const activeRelated = selectRelatedSiteProducts(candidates, {
    slugOrId: "other-alias",
    product: { id: "alt-id", backendId: "uuid-1", slug: "tra-o-long-co-thu" },
  });
  assert.deepEqual(
    activeRelated.map((p) => p.id),
    ["p-2", "p-3", "p-4", "p-5"]
  );

  // When the only cached product is the discontinued product itself, returns []
  assert.deepEqual(
    selectRelatedSiteProducts([candidates[0]], { slugOrId: "tra-o-long-co-thu" }),
    []
  );
});

test("selectHomeLiveFlashSale matches off-top-500 products from extraProducts while preferring products on duplicates", () => {
  const nowMs = Date.parse("2026-12-02T10:00:00+07:00");
  const extraOnlyProduct = makeProduct({
    id: "p-501",
    backendId: "be-501",
    slug: "noi-ap-suat-501",
    name: "Nồi áp suất ngoài 500",
    price: 890000,
    skus: [
      { skuId: "sku-501", skuCode: "S-501", colorCode: "W", size: "M", stock: 9, price: 890000 },
    ],
  });
  const otherTopProduct = makeProduct({
    id: "p-top-1",
    backendId: "be-top-1",
    slug: "ao-top-1",
    name: "Áo trong 500",
    price: 250000,
    skus: [
      { skuId: "sku-top-1", skuCode: "T-1", colorCode: "W", size: "M", stock: 5, price: 250000 },
    ],
  });
  const offTopSlot = [
    {
      id: "slot-off-500",
      label: "09:00",
      startTime: "09:00",
      endTime: "12:00",
      startsAt: "2026-12-02T09:00:00+07:00",
      endsAt: "2026-12-02T12:00:00+07:00",
      status: "live",
      statusLabel: "Đang diễn ra",
      items: [
        {
          id: "fsi-501",
          productId: "p-501",
          flashPrice: 690000,
          originalPrice: 890000,
          totalQuota: 20,
          remainingQuota: 7,
          limitPerBuyer: 2,
          skuDetailsBySku: {
            "sku-501": {
              id: "fsi-501",
              skuId: "sku-501",
              flashPrice: 690000,
              originalPrice: 890000,
              totalQuota: 20,
              remainingQuota: 7,
              limitPerBuyer: 2,
            },
          },
        },
      ],
    },
  ];

  // Without extraProducts: returns null as before
  assert.equal(selectHomeLiveFlashSale(offTopSlot, [otherTopProduct], nowMs, 4), null);

  // With extraProducts: returns the off-top-500 product card (both when products is non-empty and empty)
  const withExtra = selectHomeLiveFlashSale(offTopSlot, [otherTopProduct], nowMs, 4, [
    extraOnlyProduct,
  ]);
  assert.ok(withExtra);
  assert.equal(withExtra.items.length, 1);
  assert.equal(withExtra.items[0].product.id, "p-501");
  assert.equal(withExtra.items[0].flashPrice, 690000);

  const withEmptyBase = selectHomeLiveFlashSale(offTopSlot, [], nowMs, 4, [extraOnlyProduct]);
  assert.ok(withEmptyBase);
  assert.equal(withEmptyBase.items.length, 1);
  assert.equal(withEmptyBase.items[0].product.id, "p-501");

  // Duplicate in both products (with shop discount) and extraProducts: only 1 card, keeps version from products
  const discountedInProducts = makeProduct({
    id: "p-dup",
    backendId: "be-dup",
    slug: "ao-dup",
    name: "Áo đã giảm shop",
    price: 220000,
    shopDiscountPreview: {
      discountedPrice: 220000,
      originalPrice: 300000,
      isPartial: false,
      minEffectivePrice: 220000,
    },
    skus: [
      { skuId: "sku-dup", skuCode: "DUP", colorCode: "W", size: "M", stock: 8, price: 220000 },
    ],
  });
  const rawInExtra = makeProduct({
    id: "p-dup",
    backendId: "be-dup",
    slug: "ao-dup",
    name: "Áo bản thô",
    price: 300000,
    skus: [
      { skuId: "sku-dup", skuCode: "DUP", colorCode: "W", size: "M", stock: 8, price: 300000 },
    ],
  });
  const aliasInExtra = makeProduct({
    id: "p-dup-alias",
    backendId: "be-dup",
    slug: "ao-dup",
    name: "Áo trùng backendId",
    price: 300000,
    skus: [
      { skuId: "sku-dup", skuCode: "DUP", colorCode: "W", size: "M", stock: 8, price: 300000 },
    ],
  });
  const dupSlot = [
    {
      ...offTopSlot[0],
      id: "slot-dup",
      items: [
        {
          id: "fsi-dup-1",
          productId: "p-dup",
          flashPrice: 149000,
          originalPrice: 300000,
          totalQuota: 10,
          remainingQuota: 4,
          limitPerBuyer: 2,
          skuDetailsBySku: {
            "sku-dup": {
              id: "fsi-dup-1",
              skuId: "sku-dup",
              flashPrice: 149000,
              originalPrice: 300000,
              totalQuota: 10,
              remainingQuota: 4,
              limitPerBuyer: 2,
            },
          },
        },
        {
          id: "fsi-dup-2",
          productId: "p-dup-alias",
          flashPrice: 149000,
          originalPrice: 300000,
          totalQuota: 10,
          remainingQuota: 4,
          limitPerBuyer: 2,
          skuDetailsBySku: {
            "sku-dup": {
              id: "fsi-dup-2",
              skuId: "sku-dup",
              flashPrice: 149000,
              originalPrice: 300000,
              totalQuota: 10,
              remainingQuota: 4,
              limitPerBuyer: 2,
            },
          },
        },
      ],
    },
  ];
  const deduped = selectHomeLiveFlashSale(dupSlot, [discountedInProducts], nowMs, 4, [
    rawInExtra,
    aliasInExtra,
  ]);
  assert.ok(deduped);
  assert.equal(deduped.items.length, 1);
  assert.equal(deduped.items[0].product, discountedInProducts);
  assert.equal(deduped.items[0].originalPrice, 220000);
});
