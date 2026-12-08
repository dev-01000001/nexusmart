// Unit & BFF route tests for S4 (UC-B03): popular products on 0 results & Search -> Product fallback.
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/search/zeroResultsFallback.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../test-utils/routeLoader.mjs";
import {
  buildSearchResponseFromGatewayProducts,
  selectPopularSearchProducts,
  shouldFallbackBffSearchToProducts,
} from "./searchTypes.ts";

const mockState = setupRouteTestLoader();
const { GET } = await import("../../app/api/search/route.ts");

const SITE_HOST = "gom-men-lam.nexusmart.localhost";

function makeNextReq(path, { host = SITE_HOST } = {}) {
  mockState.cookieJar.clear();
  const reqHeaders = new Headers({ host, origin: `http://${host}` });
  mockState.headers = reqHeaders;
  const req = new Request(`http://${host}${path}`, { method: "GET", headers: reqHeaders });
  return Object.assign(req, { nextUrl: new URL(`http://${host}${path}`) });
}

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("S4 (UC-B03): selectPopularSearchProducts prioritizes in-stock, top-rated, bestselling products of the shop", () => {
  const catalog = [
    {
      id: "p-oos",
      slug: "het-hang",
      shopId: "shop-a",
      name: "Bình hết hàng",
      description: "",
      categorySlug: "binh",
      categoryName: "Bình",
      price: 500_000,
      originalPrice: 500_000,
      ratingAvgX100: 500,
      badges: ["ban-chay"],
      salesRank: 1,
      image: "/img/oos.jpg",
      gallery: [],
      skus: [{ skuId: "s-oos", stock: 0, price: 500_000, colorCode: "a", size: "M" }],
      colors: [],
      sizes: [],
      gsm: 0,
      fabric: "",
      isNew: false,
      isFlashSale: false,
    },
    {
      id: "p-mid",
      slug: "am-tra-co-dien",
      shopId: "shop-a",
      name: "Ấm trà cổ điển",
      description: "",
      categorySlug: "am-tra",
      categoryName: "Ấm trà",
      price: 320_000,
      originalPrice: 380_000,
      ratingAvgX100: 420,
      badges: [],
      salesRank: 15,
      image: "/img/mid.jpg",
      gallery: [],
      skus: [{ skuId: "s-mid", stock: 8, price: 320_000, colorCode: "a", size: "M" }],
      colors: [],
      sizes: [],
      gsm: 0,
      fabric: "",
      isNew: false,
      isFlashSale: false,
    },
    {
      id: "p-top",
      slug: "bo-am-tra-men-lam",
      shopId: "shop-a",
      name: "Bộ ấm trà men lam",
      description: "",
      categorySlug: "am-tra",
      categoryName: "Ấm trà",
      price: 450_000,
      originalPrice: 520_000,
      ratingAvgX100: 490,
      badges: ["ban-chay"],
      salesRank: 2,
      image: "/img/top.jpg",
      gallery: [],
      skus: [{ skuId: "s-top", stock: 12, price: 450_000, colorCode: "a", size: "M" }],
      colors: [],
      sizes: [],
      gsm: 0,
      fabric: "",
      isNew: false,
      isFlashSale: false,
    },
  ];

  const popular = selectPopularSearchProducts(catalog, 2);
  assert.equal(popular.length, 2);
  assert.equal(popular[0].slug, "bo-am-tra-men-lam");
  assert.equal(popular[1].slug, "am-tra-co-dien");
  assert.equal(popular[0].inStock, true);

  assert.deepEqual(selectPopularSearchProducts([], 4), []);
  assert.deepEqual(selectPopularSearchProducts(undefined, 4), []);
});

test("S4 (UC-B03): BFF GET /api/search falls back to Product service when Search service returns 503/500", async () => {
  const origFetch = globalThis.fetch;
  const calls = [];

  globalThis.fetch = async (rawUrl, init) => {
    const url = new URL(String(rawUrl));
    calls.push({ pathname: url.pathname, search: url.search, method: init?.method ?? "GET" });

    if (url.pathname === "/api/v1/sites/by-host") {
      return jsonRes({
        site: {
          id: "site-a",
          shop_id: "shop-a",
          status: "PUBLISHED",
          subdomain: "gom-men-lam",
          custom_domain: "",
        },
        shop: { id: "shop-a", name: "Gốm Men Lam", status: "ACTIVE" },
        config: { version: 2, theme: { brand_name: "Gốm Men Lam" }, sections: [] },
      });
    }
    if (url.pathname === "/api/v1/search") {
      return jsonRes(
        { error: { code: "UNAVAILABLE", message: "search service down", trace_id: "t-srch" } },
        503
      );
    }
    if (url.pathname === "/api/v1/products") {
      assert.equal(url.searchParams.get("shop_id"), "shop-a");
      assert.equal(url.searchParams.get("keyword"), "am tra");
      assert.equal(url.searchParams.get("min_price_vnd"), "100000");
      assert.equal(url.searchParams.get("sort_by"), "price_asc");
      return jsonRes({
        items: [
          {
            id: "prod-1",
            shop_id: "shop-a",
            category_id: "cat-1",
            name: "Bộ ấm trà men lam",
            slug: "bo-am-tra-men-lam",
            description: "Thủ công Bát Tràng",
            images: ["/media/am-tra.jpg"],
            status: "APPROVED",
            rejection_reason: "",
            min_price_vnd: 450_000,
            max_price_vnd: 450_000,
            rating_avg_x100: 490,
            review_count: 12,
            skus: [
              { id: "sku-1", is_active: true, stock: 10, reserved_stock: 2, available_stock: 8 },
            ],
          },
          {
            // Foreign shop item must be filtered out fail-closed
            id: "prod-foreign",
            shop_id: "shop-evil",
            category_id: "cat-1",
            name: "Sản phẩm cửa hàng khác",
            slug: "foreign-item",
            description: "",
            images: [],
            status: "APPROVED",
            rejection_reason: "",
            min_price_vnd: 200_000,
            max_price_vnd: 200_000,
            rating_avg_x100: 500,
            skus: [
              { id: "sku-f", is_active: true, stock: 5, reserved_stock: 0, available_stock: 5 },
            ],
          },
        ],
        total: 1,
        page: 1,
        page_size: 20,
      });
    }
    throw new Error(`Unexpected upstream URL: ${url.pathname}`);
  };

  try {
    const res = await GET(
      makeNextReq("/api/search?q=am+tra&min_price=100000&sort=price_asc&min_rating_x100=400")
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.degradedMode, "product_fallback");
    assert.equal(data.items.length, 1);
    assert.equal(data.items[0].id, "prod-1");
    assert.equal(data.items[0].shopId, "shop-a");
    assert.equal(data.items[0].priceVnd, 450_000);
    assert.equal(data.items[0].inStock, true);
    assert.equal(data.items[0].totalStock, 8);
    assert.ok(calls.some((c) => c.pathname === "/api/v1/products"));
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("S4 (UC-B03): shouldFallbackBffSearchToProducts and buildSearchResponseFromGatewayProducts handle error kinds and rating filters", () => {
  assert.equal(shouldFallbackBffSearchToProducts({ kind: "unavailable" }), true);
  assert.equal(shouldFallbackBffSearchToProducts({ kind: "internal" }), true);
  assert.equal(shouldFallbackBffSearchToProducts({ kind: "invalid" }), false);
  assert.equal(shouldFallbackBffSearchToProducts({ kind: "rate_limited" }), false);

  const filtered = buildSearchResponseFromGatewayProducts(
    {
      items: [
        {
          id: "p1",
          shop_id: "shop-a",
          name: "Cao sao",
          slug: "cao-sao",
          images: [],
          min_price_vnd: 100_000,
          max_price_vnd: 100_000,
          rating_avg_x100: 480,
          skus: [{ id: "s1", is_active: true, stock: 3, reserved_stock: 0, available_stock: 3 }],
        },
        {
          id: "p2",
          shop_id: "shop-a",
          name: "Thấp sao",
          slug: "thap-sao",
          images: [],
          min_price_vnd: 100_000,
          max_price_vnd: 100_000,
          rating_avg_x100: 320,
          skus: [{ id: "s2", is_active: true, stock: 3, reserved_stock: 0, available_stock: 3 }],
        },
      ],
      total: 2,
      page: 1,
      page_size: 20,
    },
    { shopId: "shop-a", page: 1, page_size: 20, min_rating_x100: 400, sort: "rating_desc" }
  );
  assert.equal(filtered.degradedMode, "product_fallback");
  assert.equal(filtered.items.length, 1);
  assert.equal(filtered.items[0].id, "p1");
});
