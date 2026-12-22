// Unit & integration tests for L5 + flash-aware card price sort/filter on catalog and /api/search.
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/lib/server/catalogSearch.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../test-utils/routeLoader.mjs";

// These tests change the gateway's answers between calls, so reads must not be shared.
globalThis.__NM_SHARED_READ_CACHE__ = { read: (_key, _ttlMs, load) => load() };

setupRouteTestLoader();

const { loadShopCatalogPage } = await import("./sites.ts");
const { searchShopProductsWithFallback, shouldUseSearchForCatalogPage } =
  await import("./shopSearch.ts");

const SHOP_ID = "shop-bach-dang-uuid";
const SHOP_DTO = {
  id: SHOP_ID,
  name: "Xưởng Dệt Bạch Đằng",
  description: "Thời trang cơ bản",
  status: "ACTIVE",
};

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeFourCardShopFixture() {
  const now = Date.now();
  return {
    categories: [{ id: "cat-ao-thun", name: "Áo thun", slug: "ao-thun" }],
    // Search hits in non-price order (152k flash -> 189k shop discount -> 160k flash -> 229k regular)
    searchHits: [
      {
        id: "prod-flash-152",
        shop_id: SHOP_ID,
        category_id: "cat-ao-thun",
        category_slug: "ao-thun",
        category_name: "Áo thun",
        name: "Áo thun Flash 152k",
        slug: "ao-thun-flash-152",
        min_price_vnd: 179000,
        max_price_vnd: 179000,
        effective_price_vnd: 179000,
        default_sku_id: "sku-f152",
        sku_ids: ["sku-f152"],
        in_stock: true,
      },
      {
        id: "prod-disc-189",
        shop_id: SHOP_ID,
        category_id: "cat-ao-thun",
        category_slug: "ao-thun",
        category_name: "Áo thun",
        name: "Áo thun giảm giá 189k",
        slug: "ao-thun-disc-189",
        min_price_vnd: 229000,
        max_price_vnd: 229000,
        effective_price_vnd: 189000,
        original_price_vnd: 229000,
        default_sku_id: "",
        sku_ids: ["sku-d189"],
        in_stock: true,
      },
      {
        id: "prod-flash-160",
        shop_id: SHOP_ID,
        category_id: "cat-ao-thun",
        category_slug: "ao-thun",
        category_name: "Áo thun",
        name: "Áo thun Flash 160k",
        slug: "ao-thun-flash-160",
        min_price_vnd: 219000,
        max_price_vnd: 219000,
        effective_price_vnd: 219000,
        default_sku_id: "sku-f160",
        sku_ids: ["sku-f160"],
        in_stock: true,
      },
      {
        id: "prod-reg-229",
        shop_id: SHOP_ID,
        category_id: "cat-ao-thun",
        category_slug: "ao-thun",
        category_name: "Áo thun",
        name: "Áo thun thường 229k",
        slug: "ao-thun-reg-229",
        min_price_vnd: 229000,
        max_price_vnd: 229000,
        effective_price_vnd: 229000,
        default_sku_id: "sku-r229",
        sku_ids: ["sku-r229"],
        in_stock: true,
      },
    ],
    gwProducts: [
      {
        id: "prod-reg-229",
        shop_id: SHOP_ID,
        category_id: "cat-ao-thun",
        name: "Áo thun thường 229k",
        slug: "ao-thun-reg-229",
        images: ["/products/r229.png"],
        status: "APPROVED",
        skus: [
          {
            id: "sku-r229",
            sku_code: "R229",
            name: "M",
            price_vnd: 229000,
            available_stock: 10,
            is_active: true,
          },
        ],
      },
      {
        id: "prod-flash-160",
        shop_id: SHOP_ID,
        category_id: "cat-ao-thun",
        name: "Áo thun Flash 160k",
        slug: "ao-thun-flash-160",
        images: ["/products/f160.png"],
        status: "APPROVED",
        skus: [
          {
            id: "sku-f160",
            sku_code: "F160",
            name: "L",
            price_vnd: 219000,
            available_stock: 8,
            is_active: true,
          },
        ],
      },
      {
        id: "prod-disc-189",
        shop_id: SHOP_ID,
        category_id: "cat-ao-thun",
        name: "Áo thun giảm giá 189k",
        slug: "ao-thun-disc-189",
        images: ["/products/d189.png"],
        status: "APPROVED",
        skus: [
          {
            id: "sku-d189",
            sku_code: "D189",
            name: "M",
            price_vnd: 229000,
            available_stock: 6,
            is_active: true,
          },
        ],
      },
      {
        id: "prod-flash-152",
        shop_id: SHOP_ID,
        category_id: "cat-ao-thun",
        name: "Áo thun Flash 152k",
        slug: "ao-thun-flash-152",
        images: ["/products/f152.png"],
        status: "APPROVED",
        skus: [
          {
            id: "sku-f152",
            sku_code: "F152",
            name: "M",
            price_vnd: 179000,
            available_stock: 12,
            is_active: true,
          },
        ],
      },
    ],
    flashSales: [
      {
        id: "fs-live-1",
        name: "Flash 12h",
        starts_at: new Date(now - 60_000).toISOString(),
        ends_at: new Date(now + 3_600_000).toISOString(),
        status: "ACTIVE",
        items: [
          {
            id: "fsi-152",
            shop_id: SHOP_ID,
            sku_id: "sku-f152",
            original_price_vnd: 179000,
            flash_price_vnd: 152000,
            total_slots: 10,
            remaining_slots: 6,
            per_user_limit: 2,
            status: "APPROVED",
          },
          {
            id: "fsi-160",
            shop_id: SHOP_ID,
            sku_id: "sku-f160",
            original_price_vnd: 219000,
            flash_price_vnd: 160000,
            total_slots: 10,
            remaining_slots: 4,
            per_user_limit: 2,
            status: "APPROVED",
          },
        ],
      },
    ],
    shopDiscounts: [
      {
        program_id: "prog-1",
        program_name: "Giảm giá 17%",
        item_id: "disc-189",
        shop_id: SHOP_ID,
        product_id: "prod-disc-189",
        sku_id: "sku-d189",
        original_price_vnd: 229000,
        discounted_price_vnd: 189000,
        discount_percent: 17,
        per_user_limit: 0,
      },
    ],
  };
}

test("shouldUseSearchForCatalogPage routes price filters and price sorts to search and keeps other queries on products", () => {
  assert.equal(shouldUseSearchForCatalogPage({ minPrice: 150000, sort: "newest" }), true);
  assert.equal(shouldUseSearchForCatalogPage({ maxPrice: 185000, sort: "newest" }), true);
  assert.equal(
    shouldUseSearchForCatalogPage({ minPrice: 150000, maxPrice: 185000, sort: "newest" }),
    true
  );
  assert.equal(
    shouldUseSearchForCatalogPage({ minPrice: 150000, maxPrice: 185000, sort: "rating_desc" }),
    true
  );
  assert.equal(shouldUseSearchForCatalogPage({ sort: "price_asc" }), true);
  assert.equal(shouldUseSearchForCatalogPage({ sort: "price_desc" }), true);

  assert.equal(shouldUseSearchForCatalogPage({ sort: "newest" }), false);
  assert.equal(shouldUseSearchForCatalogPage({ sort: "rating_desc" }), false);
  assert.equal(shouldUseSearchForCatalogPage({ minPrice: 0, maxPrice: 0, sort: "newest" }), false);
  assert.equal(shouldUseSearchForCatalogPage({}), false);
});

test("flash-price sort & filter on loadShopCatalogPage and /api/search orders 152k -> 160k -> 189k -> 229k and filters 150k-165k to both flash cards", async (t) => {
  const origFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  const fixture = makeFourCardShopFixture();
  const searchCalls = [];
  const productCalls = [];

  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    const params = Object.fromEntries(url.searchParams.entries());
    if (url.pathname === "/api/v1/categories") {
      return jsonRes({ categories: fixture.categories });
    }
    if (url.pathname === "/api/v1/flash-sales") {
      return jsonRes({ flash_sales: fixture.flashSales });
    }
    if (url.pathname === "/api/v1/shop-discounts/active") {
      return jsonRes({ discounts: fixture.shopDiscounts });
    }
    if (url.pathname === "/api/v1/search") {
      searchCalls.push(params);
      if (params.page_size === "1") {
        // Unfiltered facet probe
        return jsonRes({
          items: [],
          total: 4,
          page: 1,
          page_size: 1,
          category_facets: [{ id: "cat-ao-thun", name: "Áo thun", slug: "ao-thun", count: 4 }],
        });
      }
      return jsonRes({
        items: fixture.searchHits,
        total: fixture.searchHits.length,
        page: Number(params.page || 1),
        page_size: Number(params.page_size || 100),
      });
    }
    if (url.pathname === "/api/v1/products") {
      productCalls.push(params);
      return jsonRes({ items: fixture.gwProducts, total: fixture.gwProducts.length });
    }
    return jsonRes({ error: { code: "NOT_FOUND" } }, 404);
  };

  // 1. Catalog ?sort=price_asc: search called WITHOUT price sort/filter (page=1, page_size=100),
  //    then hydrated via sku_ids, enriched with live flash & shop discounts, sorted 152k->160k->189k->229k
  const ascRes = await loadShopCatalogPage(SHOP_DTO, {
    cat: "ao-thun",
    q: "ao thun",
    minRatingX100: 400,
    sort: "price_asc",
    page: 1,
    pageSize: 8,
    includeMeta: true,
  });

  const mainSearchCall = searchCalls.find((c) => c.page_size === "100");
  assert.deepEqual(mainSearchCall, {
    q: "ao thun",
    shop_id: SHOP_ID,
    category_slug: "ao-thun",
    min_rating_x100: "400",
    page: "1",
    page_size: "100",
  });
  assert.equal("min_price_vnd" in mainSearchCall, false);
  assert.equal("max_price_vnd" in mainSearchCall, false);
  assert.equal("sort_by" in mainSearchCall, false);

  assert.equal(productCalls.length, 1);
  assert.deepEqual(productCalls[0], {
    shop_id: SHOP_ID,
    sku_ids: "sku-f152,sku-d189,sku-f160,sku-r229",
    page: "1",
    page_size: "4",
  });

  assert.deepEqual(
    ascRes.items.map((p) => p.slug),
    ["ao-thun-flash-152", "ao-thun-flash-160", "ao-thun-disc-189", "ao-thun-reg-229"]
  );
  assert.equal(ascRes.total, 4);
  assert.equal(ascRes.categoryCounts["ao-thun"], 4);

  // 2. Catalog ?min_price=150000&max_price=165000 -> only the 2 flash cards (152k & 160k)
  const rangeRes = await loadShopCatalogPage(SHOP_DTO, {
    minPrice: 150000,
    maxPrice: 165000,
    sort: "newest",
    page: 1,
    pageSize: 8,
  });
  assert.deepEqual(
    rangeRes.items.map((p) => p.slug),
    ["ao-thun-flash-152", "ao-thun-flash-160"]
  );
  assert.equal(rangeRes.total, 2);

  // 3. Catalog pagination: pageSize 2, page 2, sort=price_asc -> last 2 cards, total 4
  const page2Res = await loadShopCatalogPage(SHOP_DTO, {
    sort: "price_asc",
    page: 2,
    pageSize: 2,
  });
  assert.deepEqual(
    page2Res.items.map((p) => p.slug),
    ["ao-thun-disc-189", "ao-thun-reg-229"]
  );
  assert.equal(page2Res.total, 4);
  assert.equal(page2Res.hasMore, false);

  // 4. /api/search helper (`searchShopProductsWithFallback`) also sorts & filters by cardPrimaryPriceVnd
  const searchAsc = await searchShopProductsWithFallback({
    shopId: SHOP_ID,
    sort: "price_asc",
    page: 1,
    pageSize: 12,
    authMode: "none",
  });
  assert.deepEqual(
    searchAsc.items.map((it) => ({
      slug: it.slug,
      priceVnd: it.priceVnd,
      isFlashSale: Boolean(it.isFlashSale),
    })),
    [
      { slug: "ao-thun-flash-152", priceVnd: 152000, isFlashSale: true },
      { slug: "ao-thun-flash-160", priceVnd: 160000, isFlashSale: true },
      { slug: "ao-thun-disc-189", priceVnd: 189000, isFlashSale: false },
      { slug: "ao-thun-reg-229", priceVnd: 229000, isFlashSale: false },
    ]
  );
  assert.equal(searchAsc.total, 4);

  const searchRange = await searchShopProductsWithFallback({
    shopId: SHOP_ID,
    minPriceVnd: 150000,
    maxPriceVnd: 165000,
    sort: "relevance",
    page: 1,
    pageSize: 12,
    authMode: "none",
  });
  assert.deepEqual(
    searchRange.items.map((it) => it.slug),
    ["ao-thun-flash-152", "ao-thun-flash-160"]
  );
  assert.equal(searchRange.total, 2);
});

test("shop > 200 hits falls back to existing search-side price sort/filter on both catalog and /api/search", async (t) => {
  const origFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  const searchCalls = [];
  const productCalls = [];

  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    const params = Object.fromEntries(url.searchParams.entries());
    if (url.pathname === "/api/v1/categories") {
      return jsonRes({ categories: [{ id: "cat-ao-thun", name: "Áo thun", slug: "ao-thun" }] });
    }
    if (url.pathname === "/api/v1/flash-sales") return jsonRes({ flash_sales: [] });
    if (url.pathname === "/api/v1/shop-discounts/active") return jsonRes({ discounts: [] });
    if (url.pathname === "/api/v1/search") {
      searchCalls.push(params);
      if (params.page_size === "100") {
        // Page 1 probe reveals > 200 hits -> must NOT fetch page 2, must fall back to search-side sort/filter
        return jsonRes({
          items: [
            {
              id: "prod-probe",
              shop_id: SHOP_ID,
              name: "Probe",
              slug: "probe",
              min_price_vnd: 150000,
              default_sku_id: "sku-probe",
              in_stock: true,
            },
          ],
          total: 250,
          page: 1,
          page_size: 100,
        });
      }
      // Existing search-side price query
      return jsonRes({
        items: [
          {
            id: "prod-big-1",
            shop_id: SHOP_ID,
            name: "Sản phẩm shop lớn #1",
            slug: "sp-shop-lon-1",
            min_price_vnd: 165000,
            effective_price_vnd: 165000,
            default_sku_id: "sku-big-1",
            in_stock: true,
          },
        ],
        total: 250,
        page: 2,
        page_size: 8,
      });
    }
    if (url.pathname === "/api/v1/products") {
      productCalls.push(params);
      return jsonRes({
        items: [
          {
            id: "prod-big-1",
            shop_id: SHOP_ID,
            category_id: "cat-ao-thun",
            name: "Sản phẩm shop lớn #1",
            slug: "sp-shop-lon-1",
            images: ["/products/big1.png"],
            status: "APPROVED",
            skus: [
              {
                id: "sku-big-1",
                sku_code: "BIG-1",
                price_vnd: 165000,
                available_stock: 10,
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

  // 1. Catalog (> 200 hits)
  const catalogRes = await loadShopCatalogPage(SHOP_DTO, {
    minPrice: 150000,
    maxPrice: 185000,
    sort: "price_asc",
    page: 2,
    pageSize: 8,
  });

  // Never requested page 2 of page_size=100; fell back to search with min/max/sort and page=2, page_size=8
  assert.equal(
    searchCalls.some((c) => c.page === "2" && c.page_size === "100"),
    false
  );
  assert.deepEqual(searchCalls[1], {
    shop_id: SHOP_ID,
    min_price_vnd: "150000",
    max_price_vnd: "185000",
    sort_by: "price_asc",
    page: "2",
    page_size: "8",
  });
  assert.deepEqual(productCalls[0], {
    shop_id: SHOP_ID,
    sku_ids: "sku-big-1",
    page: "1",
    page_size: "1",
  });
  assert.equal(catalogRes.total, 250);
  assert.equal(catalogRes.page, 2);
  assert.deepEqual(
    catalogRes.items.map((p) => p.slug),
    ["sp-shop-lon-1"]
  );

  // 2. /api/search (> 200 hits)
  searchCalls.length = 0;
  const searchRes = await searchShopProductsWithFallback({
    shopId: SHOP_ID,
    minPriceVnd: 150000,
    maxPriceVnd: 185000,
    sort: "price_asc",
    page: 2,
    pageSize: 8,
    authMode: "none",
  });
  assert.equal(searchCalls.length, 2);
  assert.deepEqual(searchCalls[1], {
    shop_id: SHOP_ID,
    min_price_vnd: "150000",
    max_price_vnd: "185000",
    sort_by: "price_asc",
    page: "2",
    page_size: "8",
  });
  assert.equal(searchRes.total, 250);
  assert.equal(searchRes.items[0]?.slug, "sp-shop-lon-1");
});

test("shop with 101..200 hits fetches 2 search pages (2x100) and chunks sku_ids hydration by 100", async (t) => {
  const origFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  const makeHit = (i) => ({
    id: `prod-${i}`,
    shop_id: SHOP_ID,
    name: `Sản phẩm ${i}`,
    slug: `sp-${i}`,
    min_price_vnd: 200000 + i * 1000,
    effective_price_vnd: 200000 + i * 1000,
    default_sku_id: `sku-${i}`,
    in_stock: true,
  });
  const makeGwProd = (i) => ({
    id: `prod-${i}`,
    shop_id: SHOP_ID,
    category_id: "cat-ao-thun",
    name: `Sản phẩm ${i}`,
    slug: `sp-${i}`,
    images: ["/products/p.png"],
    status: "APPROVED",
    skus: [
      {
        id: `sku-${i}`,
        sku_code: `SKU-${i}`,
        price_vnd: 200000 + i * 1000,
        available_stock: 10,
        is_active: true,
      },
    ],
  });

  const page1Hits = Array.from({ length: 100 }, (_, i) => makeHit(i + 1));
  const page2Hits = Array.from({ length: 20 }, (_, i) => makeHit(101 + i));
  const now = Date.now();
  const searchPagesSeen = [];
  const hydrateChunkSizes = [];

  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    const params = Object.fromEntries(url.searchParams.entries());
    if (url.pathname === "/api/v1/categories") {
      return jsonRes({ categories: [{ id: "cat-ao-thun", name: "Áo thun", slug: "ao-thun" }] });
    }
    if (url.pathname === "/api/v1/flash-sales") {
      // Product #120 (on page 2!) has the cheapest Flash Sale price (140k) -> must sort FIRST!
      return jsonRes({
        flash_sales: [
          {
            id: "fs-page2",
            name: "Flash P2",
            starts_at: new Date(now - 60_000).toISOString(),
            ends_at: new Date(now + 3_600_000).toISOString(),
            status: "ACTIVE",
            items: [
              {
                id: "fsi-120",
                shop_id: SHOP_ID,
                sku_id: "sku-120",
                original_price_vnd: 320000,
                flash_price_vnd: 140000,
                total_slots: 10,
                remaining_slots: 5,
                per_user_limit: 2,
                status: "APPROVED",
              },
            ],
          },
        ],
      });
    }
    if (url.pathname === "/api/v1/shop-discounts/active") return jsonRes({ discounts: [] });
    if (url.pathname === "/api/v1/search") {
      searchPagesSeen.push({ page: params.page, page_size: params.page_size });
      return jsonRes({
        items: params.page === "2" ? page2Hits : page1Hits,
        total: 120,
        page: Number(params.page),
        page_size: 100,
      });
    }
    if (url.pathname === "/api/v1/products") {
      const ids = (params.sku_ids || "").split(",").filter(Boolean);
      hydrateChunkSizes.push(ids.length);
      return jsonRes({
        items: ids.map((sid) => makeGwProd(Number(sid.replace("sku-", "")))),
        total: ids.length,
      });
    }
    return jsonRes({ error: { code: "NOT_FOUND" } }, 404);
  };

  const res = await loadShopCatalogPage(SHOP_DTO, {
    sort: "price_asc",
    page: 1,
    pageSize: 8,
  });

  assert.deepEqual(searchPagesSeen, [
    { page: "1", page_size: "100" },
    { page: "2", page_size: "100" },
  ]);
  assert.deepEqual(
    [...hydrateChunkSizes].sort((a, b) => b - a),
    [100, 20]
  );
  assert.equal(res.total, 120);
  assert.equal(res.items.length, 8);
  assert.equal(res.items[0].slug, "sp-120"); // Page-2 Flash Sale 140k sorted #1!
});

test("falls back to /api/v1/products with min/max price when search fails or sku_ids hydration fails", async (t) => {
  const origFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  // Case A: /api/v1/search returns 503 -> fallback to /api/v1/products with min/max/sort
  const fallbackCallsA = [];
  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    const params = Object.fromEntries(url.searchParams.entries());
    if (url.pathname === "/api/v1/categories") {
      return jsonRes({ categories: [{ id: "cat-ao-thun", name: "Áo thun", slug: "ao-thun" }] });
    }
    if (url.pathname === "/api/v1/flash-sales") return jsonRes({ flash_sales: [] });
    if (url.pathname === "/api/v1/shop-discounts/active") return jsonRes({ discounts: [] });
    if (url.pathname === "/api/v1/search") {
      return jsonRes({ error: { code: "UNAVAILABLE", message: "search down" } }, 503);
    }
    if (url.pathname === "/api/v1/products") {
      fallbackCallsA.push(params);
      return jsonRes({
        items: [
          {
            id: "prod-fb-1",
            shop_id: SHOP_ID,
            category_id: "cat-ao-thun",
            name: "Áo thun dự phòng",
            slug: "ao-thun-du-phong",
            images: ["/products/fb.png"],
            status: "APPROVED",
            min_price_vnd: 170000,
            max_price_vnd: 170000,
            skus: [
              {
                id: "sku-fb-1",
                sku_code: "FB-1",
                price_vnd: 170000,
                available_stock: 10,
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

  const resA = await loadShopCatalogPage(SHOP_DTO, {
    minPrice: 150000,
    maxPrice: 185000,
    sort: "price_asc",
    page: 1,
    pageSize: 8,
  });
  assert.equal(fallbackCallsA.length, 1);
  assert.deepEqual(fallbackCallsA[0], {
    shop_id: SHOP_ID,
    min_price_vnd: "150000",
    max_price_vnd: "185000",
    sort_by: "price_asc",
    page: "1",
    page_size: "8",
  });
  assert.equal(resA.items.length, 1);
  assert.equal(resA.items[0].slug, "ao-thun-du-phong");

  // Case B: /api/v1/search succeeds, but /api/v1/products?sku_ids=... fails (503) -> fallback to /api/v1/products
  const fallbackCallsB = [];
  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    const params = Object.fromEntries(url.searchParams.entries());
    if (url.pathname === "/api/v1/categories") {
      return jsonRes({ categories: [{ id: "cat-ao-thun", name: "Áo thun", slug: "ao-thun" }] });
    }
    if (url.pathname === "/api/v1/flash-sales") return jsonRes({ flash_sales: [] });
    if (url.pathname === "/api/v1/shop-discounts/active") return jsonRes({ discounts: [] });
    if (url.pathname === "/api/v1/search") {
      return jsonRes({
        items: [
          {
            id: "prod-xam-da-uuid",
            shop_id: SHOP_ID,
            name: "Xám đá",
            slug: "ao-thun-cotton-compact-xam-da",
            default_sku_id: "sku-xd-1",
            sku_ids: ["sku-xd-1"],
            in_stock: true,
          },
        ],
        total: 1,
      });
    }
    if (url.pathname === "/api/v1/products") {
      fallbackCallsB.push(params);
      if (params.sku_ids) {
        return jsonRes({ error: { code: "UNAVAILABLE", message: "sku lookup failed" } }, 503);
      }
      return jsonRes({
        items: [
          {
            id: "prod-fb-2",
            shop_id: SHOP_ID,
            category_id: "cat-ao-thun",
            name: "Áo thun dự phòng 2",
            slug: "ao-thun-du-phong-2",
            images: ["/products/fb2.png"],
            status: "APPROVED",
            skus: [
              {
                id: "sku-fb-2",
                sku_code: "FB-2",
                price_vnd: 175000,
                available_stock: 6,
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

  const resB = await loadShopCatalogPage(SHOP_DTO, {
    minPrice: 150000,
    maxPrice: 185000,
    sort: "newest",
    page: 1,
    pageSize: 8,
  });
  assert.ok(fallbackCallsB.some((c) => c.sku_ids === "sku-xd-1"));
  assert.ok(
    fallbackCallsB.some((c) => c.min_price_vnd === "150000" && c.max_price_vnd === "185000")
  );
  assert.equal(resB.items.length, 1);
  assert.equal(resB.items[0].slug, "ao-thun-du-phong-2");
});

test("non-price catalog queries stay strictly on /api/v1/products and never call /api/v1/search", async (t) => {
  const origFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  let searchCalls = 0;
  let productCalls = 0;
  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    if (url.pathname === "/api/v1/categories") {
      return jsonRes({ categories: [{ id: "cat-ao-thun", name: "Áo thun", slug: "ao-thun" }] });
    }
    if (url.pathname === "/api/v1/flash-sales") return jsonRes({ flash_sales: [] });
    if (url.pathname === "/api/v1/shop-discounts/active") return jsonRes({ discounts: [] });
    if (url.pathname === "/api/v1/search") {
      searchCalls += 1;
      throw new Error("/api/v1/search must NOT be called for non-price catalog queries");
    }
    if (url.pathname === "/api/v1/products") {
      productCalls += 1;
      return jsonRes({ items: [], total: 0 });
    }
    return jsonRes({ error: { code: "NOT_FOUND" } }, 404);
  };

  const resNewest = await loadShopCatalogPage(SHOP_DTO, {
    sort: "newest",
    page: 1,
    pageSize: 8,
  });
  const resRating = await loadShopCatalogPage(SHOP_DTO, {
    minRatingX100: 400,
    sort: "rating_desc",
    page: 1,
    pageSize: 8,
  });

  assert.equal(searchCalls, 0);
  assert.equal(productCalls, 2);
  assert.equal(resNewest.total, 0);
  assert.equal(resRating.total, 0);
});
