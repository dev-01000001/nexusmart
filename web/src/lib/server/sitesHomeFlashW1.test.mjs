import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../test-utils/routeLoader.mjs";

setupRouteTestLoader();

const { buildShopFlashSlots, loadShopSiteRenderData } = await import("./sites.ts");
const { enrichProductsWithLiveFlashSale, selectHomeLiveFlashSale } =
  await import("../../features/site/homeDiscovery.ts");

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeTestProduct(id, skuId, shopId, price = 200000) {
  return {
    id,
    backendId: id,
    slug: id,
    name: id,
    shortName: id,
    categorySlug: "ao-thun",
    categoryName: "Áo thun",
    shopId,
    gender: "unisex",
    price,
    maxPrice: price,
    image: "/media/p.webp",
    gallery: ["/media/p.webp"],
    colors: [],
    sizes: ["M"],
    skus: [{ skuId, skuCode: skuId, colorCode: "den", size: "M", stock: 10, price }],
    fabric: "",
    gsm: 0,
    fit: "",
    origin: "",
    careGuide: [],
    highlights: [],
    description: "",
    sizeChart: [],
  };
}

function makeR6Ui02Fixture(shopId, nowMs) {
  const liveStart = new Date(nowMs - 60_000).toISOString();
  const liveEnd = new Date(nowMs + 3_600_000).toISOString();
  const upcomingStart = new Date(nowMs + 1_800_000).toISOString();
  const upcomingEnd = new Date(nowMs + 5_400_000).toISOString();

  return {
    categories: [{ id: "cat-w1", name: "Áo thun", slug: "ao-thun" }],
    products: [
      {
        id: "prod-upcoming",
        shop_id: shopId,
        category_id: "cat-w1",
        name: "Áo thun khung sắp mở",
        slug: "ao-thun-khung-sap-mo",
        status: "APPROVED",
        images: ["/media/u.webp"],
        skus: [
          {
            id: "sku-upcoming",
            sku_code: "SKU-UP",
            name: "M",
            price_vnd: 200000,
            stock: 10,
            available_stock: 10,
            is_active: true,
          },
        ],
      },
      {
        id: "prod-live-ok",
        shop_id: shopId,
        category_id: "cat-w1",
        name: "Áo thun Flash đang chạy còn suất",
        slug: "ao-thun-flash-dang-chay-con-suat",
        status: "APPROVED",
        images: ["/media/l.webp"],
        skus: [
          {
            id: "sku-live-ok",
            sku_code: "SKU-LIVE",
            name: "M",
            price_vnd: 200000,
            stock: 10,
            available_stock: 10,
            is_active: true,
          },
        ],
      },
      {
        id: "prod-soldout",
        shop_id: shopId,
        category_id: "cat-w1",
        name: "Áo thun Flash hết suất",
        slug: "ao-thun-flash-het-suat",
        status: "APPROVED",
        images: ["/media/s.webp"],
        skus: [
          {
            id: "sku-soldout",
            sku_code: "SKU-SOLD",
            name: "M",
            price_vnd: 200000,
            stock: 10,
            available_stock: 10,
            is_active: true,
          },
        ],
      },
      {
        id: "prod-invalid-price",
        shop_id: shopId,
        category_id: "cat-w1",
        name: "Áo thun Flash giá không hợp lệ",
        slug: "ao-thun-flash-gia-khong-hop-le",
        status: "APPROVED",
        images: ["/media/i.webp"],
        skus: [
          {
            id: "sku-invalid-price",
            sku_code: "SKU-INV",
            name: "M",
            price_vnd: 200000,
            stock: 10,
            available_stock: 10,
            is_active: true,
          },
        ],
      },
    ],
    flashSales: [
      {
        id: "fs-upcoming-w1",
        name: "Flash Sắp Mở",
        starts_at: upcomingStart,
        ends_at: upcomingEnd,
        status: "SCHEDULED",
        items: [
          {
            id: "fsi-up",
            shop_id: shopId,
            sku_id: "sku-upcoming",
            original_price_vnd: 200000,
            flash_price_vnd: 120000,
            total_slots: 10,
            remaining_slots: 10,
            per_user_limit: 2,
            status: "APPROVED",
          },
        ],
      },
      {
        id: "fs-live-w1",
        name: "Flash Đang Chạy",
        starts_at: liveStart,
        ends_at: liveEnd,
        status: "ACTIVE",
        items: [
          {
            id: "fsi-live-ok",
            shop_id: shopId,
            sku_id: "sku-live-ok",
            original_price_vnd: 200000,
            flash_price_vnd: 120000,
            total_slots: 10,
            remaining_slots: 5,
            per_user_limit: 2,
            status: "APPROVED",
          },
          {
            id: "fsi-soldout",
            shop_id: shopId,
            sku_id: "sku-soldout",
            original_price_vnd: 200000,
            flash_price_vnd: 120000,
            total_slots: 10,
            remaining_slots: 0,
            per_user_limit: 2,
            status: "APPROVED",
          },
          {
            id: "fsi-invalid-price",
            shop_id: shopId,
            sku_id: "sku-invalid-price",
            original_price_vnd: 200000,
            flash_price_vnd: 210000,
            total_slots: 10,
            remaining_slots: 5,
            per_user_limit: 2,
            status: "APPROVED",
          },
        ],
      },
    ],
    discounts: [
      {
        program_id: "prog-w1",
        program_name: "Giảm giá cửa hàng W1",
        item_id: "disc-up",
        shop_id: shopId,
        product_id: "prod-upcoming",
        sku_id: "sku-upcoming",
        original_price_vnd: 200000,
        discounted_price_vnd: 150000,
        discount_percent: 25,
        per_user_limit: 0,
      },
      {
        program_id: "prog-w1",
        program_name: "Giảm giá cửa hàng W1",
        item_id: "disc-live",
        shop_id: shopId,
        product_id: "prod-live-ok",
        sku_id: "sku-live-ok",
        original_price_vnd: 200000,
        discounted_price_vnd: 150000,
        discount_percent: 25,
        per_user_limit: 0,
      },
      {
        program_id: "prog-w1",
        program_name: "Giảm giá cửa hàng W1",
        item_id: "disc-soldout",
        shop_id: shopId,
        product_id: "prod-soldout",
        sku_id: "sku-soldout",
        original_price_vnd: 200000,
        discounted_price_vnd: 150000,
        discount_percent: 25,
        per_user_limit: 0,
      },
      {
        program_id: "prog-w1",
        program_name: "Giảm giá cửa hàng W1",
        item_id: "disc-inv",
        shop_id: shopId,
        product_id: "prod-invalid-price",
        sku_id: "sku-invalid-price",
        original_price_vnd: 200000,
        discounted_price_vnd: 150000,
        discount_percent: 25,
        per_user_limit: 0,
      },
    ],
  };
}

async function runR6Ui02Scenario(t, shopId) {
  const nowMs = Date.now();
  const fixture = makeR6Ui02Fixture(shopId, nowMs);
  const origFetch = globalThis.fetch;

  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    if (url.pathname === "/api/v1/categories") return jsonRes({ categories: fixture.categories });
    if (url.pathname === "/api/v1/products") {
      return jsonRes({ items: fixture.products, total: fixture.products.length });
    }
    if (url.pathname === "/api/v1/vouchers") return jsonRes({ vouchers: [] });
    if (url.pathname === "/api/v1/flash-sales") return jsonRes({ flash_sales: fixture.flashSales });
    if (url.pathname === "/api/v1/shop-discounts/active") {
      return jsonRes({ discounts: fixture.discounts });
    }
    return jsonRes({ error: { code: "NOT_FOUND" } }, 404);
  };
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  const renderData = await loadShopSiteRenderData(
    { id: shopId, name: "Shop W1", description: "", status: "ACTIVE" },
    { uncached: true }
  );

  // Mirror SiteRenderer's live flash pass on homepage products.
  return enrichProductsWithLiveFlashSale(renderData.products, renderData.flashSlots, nowMs);
}

test("R6-ui-02: product in upcoming Flash Sale + shop discount keeps shop discount on homepage", async (t) => {
  const homeProducts = await runR6Ui02Scenario(t, "shop-r6-ui-02-upcoming");
  const upcoming = homeProducts.find((p) => p.slug === "ao-thun-khung-sap-mo");
  assert.equal(Boolean(upcoming?.isFlashSale), false);
  assert.equal(upcoming?.flashSalePreview, undefined);
  assert.equal(upcoming?.price, 150000);
  assert.equal(upcoming?.originalPrice, 200000);
  assert.equal(upcoming?.shopDiscountPreview?.discountedPrice, 150000);
  assert.equal(upcoming?.shopDiscountPreview?.originalPrice, 200000);
});

test("R6-ui-02: product in live in-quota Flash Sale + shop discount lets Flash Sale win", async (t) => {
  const homeProducts = await runR6Ui02Scenario(t, "shop-r6-ui-02-live");
  const liveOk = homeProducts.find((p) => p.slug === "ao-thun-flash-dang-chay-con-suat");
  assert.equal(liveOk?.isFlashSale, true);
  assert.equal(liveOk?.flashSalePreview?.flashPrice, 120000);
  assert.equal(liveOk?.flashSalePreview?.originalPrice, 200000);
  assert.equal(liveOk?.shopDiscountPreview, undefined);
  assert.equal(liveOk?.price, 200000);
});

test("R6-ui-02: product in live sold-out Flash Sale + shop discount keeps shop discount on homepage", async (t) => {
  const homeProducts = await runR6Ui02Scenario(t, "shop-r6-ui-02-soldout");
  const soldOut = homeProducts.find((p) => p.slug === "ao-thun-flash-het-suat");
  assert.equal(Boolean(soldOut?.isFlashSale), false);
  assert.equal(soldOut?.flashSalePreview, undefined);
  assert.equal(soldOut?.price, 150000);
  assert.equal(soldOut?.originalPrice, 200000);
  assert.equal(soldOut?.shopDiscountPreview?.discountedPrice, 150000);
});

test("R6-ui-02: product in live invalid-price Flash Sale + shop discount keeps shop discount on homepage", async (t) => {
  const homeProducts = await runR6Ui02Scenario(t, "shop-r6-ui-02-invalid");
  const invalidPrice = homeProducts.find((p) => p.slug === "ao-thun-flash-gia-khong-hop-le");
  assert.equal(Boolean(invalidPrice?.isFlashSale), false);
  assert.equal(invalidPrice?.flashSalePreview, undefined);
  assert.equal(invalidPrice?.price, 150000);
  assert.equal(invalidPrice?.shopDiscountPreview?.discountedPrice, 150000);
});

test("R5-bff-05: loadShopSiteRenderData returns off-top-500 flashProducts separately without mixing them into bundle.products", async (t) => {
  const shopId = "shop-r5-bff-05";
  const nowMs = Date.now();
  const startIso = new Date(nowMs - 60_000).toISOString();
  const endIso = new Date(nowMs + 3_600_000).toISOString();
  const origFetch = globalThis.fetch;

  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    if (url.pathname === "/api/v1/categories") {
      return jsonRes({ categories: [{ id: "cat-1", name: "Áo", slug: "ao" }] });
    }
    if (url.pathname === "/api/v1/vouchers") return jsonRes({ vouchers: [] });
    if (url.pathname === "/api/v1/shop-discounts/active") return jsonRes({ discounts: [] });
    if (url.pathname === "/api/v1/flash-sales") {
      return jsonRes({
        flash_sales: [
          {
            id: "fs-off500-w1",
            name: "Flash Ngoài 500",
            starts_at: startIso,
            ends_at: endIso,
            status: "ACTIVE",
            items: [
              {
                id: "fsi-550",
                shop_id: shopId,
                sku_id: "sku-550",
                original_price_vnd: 250000,
                flash_price_vnd: 120000,
                total_slots: 10,
                remaining_slots: 8,
                per_user_limit: 2,
                status: "APPROVED",
              },
            ],
          },
        ],
      });
    }
    if (url.pathname === "/api/v1/products" && url.searchParams.get("sku_ids") === "sku-550") {
      return jsonRes({
        items: [
          {
            id: "prod-550",
            shop_id: shopId,
            category_id: "cat-1",
            name: "Sản phẩm 550",
            slug: "san-pham-550",
            status: "APPROVED",
            images: ["/media/p550.png"],
            skus: [
              {
                id: "sku-550",
                sku_code: "SKU-550",
                name: "M",
                price_vnd: 250000,
                available_stock: 8,
                is_active: true,
              },
            ],
          },
        ],
        total: 1,
      });
    }
    if (url.pathname === "/api/v1/products") {
      return jsonRes({
        items: [
          {
            id: "prod-1",
            shop_id: shopId,
            category_id: "cat-1",
            name: "Sản phẩm 1",
            slug: "san-pham-1",
            status: "APPROVED",
            images: ["/media/p1.png"],
            skus: [
              {
                id: "sku-1",
                sku_code: "SKU-1",
                name: "M",
                price_vnd: 200000,
                available_stock: 10,
                is_active: true,
              },
            ],
          },
        ],
        total: 600,
      });
    }
    return jsonRes({ error: { code: "NOT_FOUND" } }, 404);
  };
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  const renderData = await loadShopSiteRenderData(
    { id: shopId, name: "Shop Lớn", description: "", status: "ACTIVE" },
    { uncached: true }
  );

  assert.equal(
    renderData.products.some((p) => p.backendId === "prod-550"),
    false
  );
  assert.deepEqual(
    renderData.products.map((p) => p.id),
    ["prod-1"]
  );
  assert.ok(Array.isArray(renderData.flashProducts), "renderData.flashProducts must be an array");
  assert.deepEqual(
    renderData.flashProducts.map((p) => p.id),
    ["prod-550"]
  );

  const homeFlash = selectHomeLiveFlashSale(
    renderData.flashSlots,
    renderData.products,
    nowMs,
    4,
    renderData.flashProducts
  );
  assert.ok(homeFlash, "homepage fallback must keep off-top-500 Flash Sale section visible");
  assert.equal(homeFlash.items.length, 1);
  assert.equal(homeFlash.items[0].product.id, "prod-550");
  assert.equal(homeFlash.items[0].flashPrice, 120000);
});

test("R5-bff-04: buildShopFlashSlots keys cache by missing SKUs and skips cache/gateway when 0 SKUs are missing", async (t) => {
  const shopId = "shop-r5-bff-04-key";
  const nowMs = Date.parse("2026-12-14T10:00:00Z");
  const sales = [
    {
      id: "fs-r5-04",
      name: "Flash Trưa",
      starts_at: "2026-12-14T09:00:00Z",
      ends_at: "2026-12-14T12:00:00Z",
      status: "ACTIVE",
      items: [
        {
          id: "fsi-500",
          sku_id: "sku-500",
          shop_id: shopId,
          flash_price_vnd: 99000,
          original_price_vnd: 199000,
          total_slots: 10,
          remaining_slots: 5,
          per_user_limit: 1,
          status: "APPROVED",
        },
      ],
    },
  ];
  const product500 = makeTestProduct("prod-500", "sku-500", shopId, 199000);
  const mergeCtx = { content: [], shopIdByBackend: new Map([[shopId, shopId]]) };
  let skuLookupCalls = 0;
  const origFetch = globalThis.fetch;

  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    if (url.pathname === "/api/v1/categories") return jsonRes({ categories: [] });
    if (url.pathname === "/api/v1/products" && url.searchParams.get("sku_ids")) {
      skuLookupCalls += 1;
      assert.equal(url.searchParams.get("sku_ids"), "sku-500");
      return jsonRes({
        items: [
          {
            id: "prod-500",
            shop_id: shopId,
            category_id: "cat-1",
            name: "Áo 500",
            slug: "ao-500",
            status: "APPROVED",
            images: ["/media/p500.png"],
            skus: [
              {
                id: "sku-500",
                sku_code: "SKU-500",
                name: "M",
                price_vnd: 199000,
                available_stock: 5,
                is_active: true,
              },
            ],
          },
        ],
        total: 1,
      });
    }
    return jsonRes({ error: { code: "NOT_FOUND" } }, 404);
  };
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  // 1) All flash SKUs already present in products -> 0 missing, must NOT touch cache or gateway
  const first = await buildShopFlashSlots({
    sales,
    products: [product500],
    shopId,
    mergeCtx,
    gwCats: [],
    nowMs,
  });
  assert.equal(skuLookupCalls, 0);
  assert.equal(first.slots.length, 1);
  assert.equal(first.slots[0].items.length, 1);
  assert.deepEqual(first.extraProducts, []);

  // 2) Within 15s TTL, prod-500 drops out of products -> sku-500 is now missing, must fetch gateway
  const second = await buildShopFlashSlots({
    sales,
    products: [],
    shopId,
    mergeCtx,
    gwCats: [],
    nowMs: nowMs + 1_000,
  });
  assert.equal(skuLookupCalls, 1, "must query gateway when missing SKU set becomes non-empty");
  assert.equal(second.extraProducts.length, 1);
  assert.equal(second.extraProducts[0].id, "prod-500");
  assert.equal(second.slots.length, 1);
  assert.equal(second.slots[0].items[0].productId, "prod-500");

  // 3) Within 15s TTL, products contains prod-500 again -> 0 missing, must NOT evict cache or call gateway
  const third = await buildShopFlashSlots({
    sales,
    products: [product500],
    shopId,
    mergeCtx,
    gwCats: [],
    nowMs: nowMs + 2_000,
  });
  assert.equal(skuLookupCalls, 1);
  assert.deepEqual(third.extraProducts, []);
  assert.equal(third.slots[0].items[0].productId, "prod-500");

  // 4) Within 15s TTL, products empty again -> reuses cached entry for missing key "sku-500"
  const fourth = await buildShopFlashSlots({
    sales,
    products: [],
    shopId,
    mergeCtx,
    gwCats: [],
    nowMs: nowMs + 3_000,
  });
  assert.equal(skuLookupCalls, 1, "cache entry for missing key sku-500 must still be warm");
  assert.equal(fourth.extraProducts.length, 1);
  assert.equal(fourth.slots[0].items[0].productId, "prod-500");
});

test("R5-bff-04: buildShopFlashSlots refetches when missing SKU subset expands within 15s TTL", async (t) => {
  const shopId = "shop-r5-bff-04-subset";
  const nowMs = Date.parse("2026-12-14T10:00:00Z");
  const sales = [
    {
      id: "fs-r5-04-multi",
      name: "Flash Nhiều SKU",
      starts_at: "2026-12-14T09:00:00Z",
      ends_at: "2026-12-14T12:00:00Z",
      status: "ACTIVE",
      items: [
        {
          id: "fsi-500",
          sku_id: "sku-500",
          shop_id: shopId,
          flash_price_vnd: 99000,
          original_price_vnd: 199000,
          total_slots: 10,
          remaining_slots: 5,
          per_user_limit: 1,
          status: "APPROVED",
        },
        {
          id: "fsi-501",
          sku_id: "sku-501",
          shop_id: shopId,
          flash_price_vnd: 149000,
          original_price_vnd: 249000,
          total_slots: 10,
          remaining_slots: 4,
          per_user_limit: 1,
          status: "APPROVED",
        },
      ],
    },
  ];
  const product500 = makeTestProduct("prod-500", "sku-500", shopId, 199000);
  const mergeCtx = { content: [], shopIdByBackend: new Map([[shopId, shopId]]) };
  const requestedSkuBatches = [];
  const origFetch = globalThis.fetch;

  const rawBySku = {
    "sku-500": {
      id: "prod-500",
      shop_id: shopId,
      category_id: "cat-1",
      name: "Áo 500",
      slug: "ao-500",
      status: "APPROVED",
      images: ["/media/p500.png"],
      skus: [
        {
          id: "sku-500",
          sku_code: "SKU-500",
          name: "M",
          price_vnd: 199000,
          available_stock: 5,
          is_active: true,
        },
      ],
    },
    "sku-501": {
      id: "prod-501",
      shop_id: shopId,
      category_id: "cat-1",
      name: "Áo 501",
      slug: "ao-501",
      status: "APPROVED",
      images: ["/media/p501.png"],
      skus: [
        {
          id: "sku-501",
          sku_code: "SKU-501",
          name: "L",
          price_vnd: 249000,
          available_stock: 4,
          is_active: true,
        },
      ],
    },
  };

  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    if (url.pathname === "/api/v1/categories") return jsonRes({ categories: [] });
    if (url.pathname === "/api/v1/products" && url.searchParams.get("sku_ids")) {
      const skuParam = url.searchParams.get("sku_ids");
      requestedSkuBatches.push(skuParam);
      const ids = skuParam.split(",").filter(Boolean);
      return jsonRes({
        items: ids.map((id) => rawBySku[id]).filter(Boolean),
        total: ids.length,
      });
    }
    return jsonRes({ error: { code: "NOT_FOUND" } }, 404);
  };
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  // 1) Only sku-501 is missing
  const first = await buildShopFlashSlots({
    sales,
    products: [product500],
    shopId,
    mergeCtx,
    gwCats: [],
    nowMs,
  });
  assert.deepEqual(requestedSkuBatches, ["sku-501"]);
  assert.deepEqual(
    first.extraProducts.map((p) => p.id),
    ["prod-501"]
  );
  assert.equal(first.slots[0].items.length, 2);

  // 2) Within 15s TTL, both sku-500 and sku-501 are missing -> different missing key must refetch
  const second = await buildShopFlashSlots({
    sales,
    products: [],
    shopId,
    mergeCtx,
    gwCats: [],
    nowMs: nowMs + 1_000,
  });
  assert.deepEqual(requestedSkuBatches, ["sku-501", "sku-500,sku-501"]);
  assert.deepEqual(second.extraProducts.map((p) => p.id).sort(), ["prod-500", "prod-501"]);
  assert.equal(second.slots[0].items.length, 2);
});
