// Unit & integration tests for L5 (search effective-price routing + GwProduct hydration via sku_ids).
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/lib/server/catalogSearch.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../test-utils/routeLoader.mjs";

setupRouteTestLoader();

const { loadShopCatalogPage } = await import("./sites.ts");
const { shouldUseSearchForCatalogPage } = await import("./shopSearch.ts");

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

test("L5 (iv): shouldUseSearchForCatalogPage routes price filters and price sorts to search and keeps other queries on products", () => {
  // Price filters (> 0) -> search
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

  // Price sorts -> search
  assert.equal(shouldUseSearchForCatalogPage({ sort: "price_asc" }), true);
  assert.equal(shouldUseSearchForCatalogPage({ sort: "price_desc" }), true);

  // Non-price queries -> stay on /api/v1/products
  assert.equal(shouldUseSearchForCatalogPage({ sort: "newest" }), false);
  assert.equal(shouldUseSearchForCatalogPage({ sort: "rating_desc" }), false);
  assert.equal(shouldUseSearchForCatalogPage({ minPrice: 0, maxPrice: 0, sort: "newest" }), false);
  assert.equal(shouldUseSearchForCatalogPage({}), false);
});

test("L5 (i): price filter 150k-185k queries /api/v1/search then hydrates real GwProducts via /api/v1/products?sku_ids preserving search order and total", async (t) => {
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
      return jsonRes({
        categories: [
          { id: "cat-ao-thun", name: "Áo thun", slug: "ao-thun" },
          { id: "cat-quan-short", name: "Quần short", slug: "quan-short" },
        ],
      });
    }
    if (url.pathname === "/api/v1/flash-sales") return jsonRes({ flash_sales: [] });
    if (url.pathname === "/api/v1/shop-discounts/active") {
      return jsonRes({
        discounts: [
          {
            program_id: "prog-12",
            program_name: "Giảm 12%",
            item_id: "disc-1",
            shop_id: SHOP_ID,
            product_id: "prod-xam-da-uuid",
            sku_id: "sku-xd-1",
            original_price_vnd: 189000,
            discounted_price_vnd: 166320,
            discount_percent: 12,
            per_user_limit: 0,
          },
        ],
      });
    }
    if (url.pathname === "/api/v1/search") {
      searchCalls.push(params);
      if (params.min_price_vnd === "150000") {
        return jsonRes({
          items: [
            {
              // Hit #1: uses default_sku_id
              id: "prod-xam-da-uuid",
              shop_id: SHOP_ID,
              name: "Áo thun Cotton Compact 220gsm Xám đá",
              slug: "ao-thun-cotton-compact-xam-da",
              min_price_vnd: 189000,
              max_price_vnd: 189000,
              effective_price_vnd: 166320,
              original_price_vnd: 189000,
              default_sku_id: "sku-xd-1",
              sku_ids: ["sku-xd-1", "sku-xd-2"],
              in_stock: true,
            },
            {
              // Hit without any SKU id must be skipped cleanly
              id: "prod-no-sku",
              shop_id: SHOP_ID,
              name: "Sản phẩm không có SKU",
              slug: "sp-khong-sku",
              min_price_vnd: 160000,
              effective_price_vnd: 160000,
              default_sku_id: "",
              sku_ids: [],
              in_stock: false,
            },
            {
              // Hit #2: empty default_sku_id -> falls back to first element of sku_ids
              id: "prod-second-uuid",
              shop_id: SHOP_ID,
              name: "Áo thun cơ bản Trắng",
              slug: "ao-thun-co-ban-trang",
              min_price_vnd: 175000,
              max_price_vnd: 175000,
              effective_price_vnd: 175000,
              default_sku_id: "",
              sku_ids: ["sku-sec-1", "sku-sec-2"],
              in_stock: true,
            },
          ],
          total: 14,
          page: 1,
          page_size: 8,
        });
      }
      // Unfiltered facet probe (includeMeta)
      return jsonRes({
        items: [],
        total: 20,
        page: 1,
        page_size: 1,
        category_facets: [
          { id: "cat-ao-thun", name: "Áo thun", slug: "ao-thun", count: 14 },
          { id: "cat-quan-short", name: "Quần short", slug: "quan-short", count: 6 },
        ],
      });
    }
    if (url.pathname === "/api/v1/products") {
      productCalls.push(params);
      // Intentionally return in REVERSE order + include an extra product not in hits + foreign shop product
      return jsonRes({
        items: [
          {
            id: "prod-second-uuid",
            shop_id: SHOP_ID,
            category_id: "cat-ao-thun",
            name: "Áo thun cơ bản Trắng",
            slug: "ao-thun-co-ban-trang",
            images: ["/products/trang.png"],
            status: "APPROVED",
            min_price_vnd: 175000,
            max_price_vnd: 175000,
            skus: [
              {
                id: "sku-sec-1",
                sku_code: "TR-S",
                name: "S",
                price_vnd: 175000,
                available_stock: 4,
                is_active: true,
              },
            ],
          },
          {
            id: "prod-extra-not-in-hits",
            shop_id: SHOP_ID,
            category_id: "cat-ao-thun",
            name: "Sản phẩm dư không có trong hit",
            slug: "sp-du",
            images: ["/products/du.png"],
            status: "APPROVED",
            skus: [
              {
                id: "sku-du-1",
                sku_code: "DU-1",
                price_vnd: 165000,
                available_stock: 9,
                is_active: true,
              },
            ],
          },
          {
            id: "prod-xam-da-uuid",
            shop_id: SHOP_ID,
            category_id: "cat-ao-thun",
            name: "Áo thun Cotton Compact 220gsm Xám đá",
            slug: "ao-thun-cotton-compact-xam-da",
            images: ["/products/ao-thun-cotton-xam-da.png"],
            status: "APPROVED",
            min_price_vnd: 189000,
            max_price_vnd: 189000,
            skus: [
              {
                id: "sku-xd-1",
                sku_code: "XD-M",
                name: "Xám đá / M",
                attributes: { color: "Xám đá", color_hex: "#9aa5ac", size: "M" },
                price_vnd: 189000,
                available_stock: 12,
                is_active: true,
              },
              {
                id: "sku-xd-2",
                sku_code: "XD-L",
                name: "Xám đá / L",
                attributes: { color: "Xám đá", color_hex: "#9aa5ac", size: "L" },
                price_vnd: 189000,
                available_stock: 8,
                is_active: true,
              },
            ],
          },
        ],
        total: 3,
      });
    }
    return jsonRes({ error: { code: "NOT_FOUND" } }, 404);
  };

  const result = await loadShopCatalogPage(SHOP_DTO, {
    cat: "ao-thun",
    q: "ao thun",
    minPrice: 150000,
    maxPrice: 185000,
    minRatingX100: 400,
    sort: "price_asc",
    page: 1,
    pageSize: 8,
    includeMeta: true,
  });

  // 1. Search was called with shop_id, min/max price, keyword, category, rating, sort
  const filteredSearch = searchCalls.find((c) => c.min_price_vnd === "150000");
  assert.deepEqual(filteredSearch, {
    q: "ao thun",
    shop_id: SHOP_ID,
    category_slug: "ao-thun",
    min_price_vnd: "150000",
    max_price_vnd: "185000",
    min_rating_x100: "400",
    sort_by: "price_asc",
    page: "1",
    page_size: "8",
  });

  // 2. /api/v1/products hydrated by sku_ids ONLY (no min/max price, sort, keyword, category, rating)
  assert.equal(productCalls.length, 1);
  assert.deepEqual(productCalls[0], {
    shop_id: SHOP_ID,
    sku_ids: "sku-xd-1,sku-sec-1",
    page: "1",
    page_size: "2",
  });
  assert.equal("min_price_vnd" in productCalls[0], false);
  assert.equal("max_price_vnd" in productCalls[0], false);
  assert.equal("sort_by" in productCalls[0], false);
  assert.equal("keyword" in productCalls[0], false);
  assert.equal("category_slug" in productCalls[0], false);
  assert.equal("min_rating_x100" in productCalls[0], false);

  // 3. Preserves search hit order, drops products outside hits, keeps search total & real SKU/discount data
  assert.deepEqual(
    result.items.map((p) => p.slug),
    ["ao-thun-cotton-compact-xam-da", "ao-thun-co-ban-trang"]
  );
  assert.equal(result.total, 14);
  assert.equal(result.page, 1);
  assert.equal(result.hasMore, true);
  assert.equal(result.totalShopProducts, 20);
  assert.equal(result.categoryCounts["ao-thun"], 14);
  assert.equal(result.categoryCounts["quan-short"], 6);

  // Real GwProduct + applyActiveShopDiscountsToProducts produced exact card pricing & real stock
  const xamDa = result.items[0];
  assert.equal(xamDa.price, 166320);
  assert.equal(xamDa.originalPrice, 189000);
  assert.equal(xamDa.shopDiscountPreview?.discountedPrice, 166320);
  assert.equal(xamDa.shopDiscountPreview?.isRange, true);
  assert.equal(
    xamDa.skus.reduce((sum, s) => sum + s.stock, 0),
    20
  );
  // Real stock of second product (4) is preserved verbatim (never fabricated as 10)
  assert.equal(
    result.items[1].skus.reduce((sum, s) => sum + s.stock, 0),
    4
  );
});

test("L5 (ii): falls back to /api/v1/products with min/max price when search fails or sku_ids hydration fails", async (t) => {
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

  // Case B: /api/v1/search succeeds, but /api/v1/products?sku_ids=... fails (503) -> fallback to /api/v1/products with min/max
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

test("L5 (iii): non-price catalog queries stay strictly on /api/v1/products and never call /api/v1/search", async (t) => {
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
