// Route tests for GET /api/products (S5 / UC-B20): server-side paging, price/rating/sort, and shop isolation.
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/products/products-route.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();
const { GET } = await import("./route.ts");

const SITE_HOST = "gom-men-lam.nexusmart.localhost";
const ROOT_HOST = "nexusmart.localhost";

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

test("S5 (UC-B20): GET /api/products requests only the requested page from gateway, locks shop_id, and supports price/sort filters", async () => {
  const origFetch = globalThis.fetch;
  const productCalls = [];

  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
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
    if (url.pathname === "/api/v1/categories") {
      return jsonRes({
        categories: [{ id: "cat-1", slug: "am-tra", name: "Ấm trà", parent_id: "" }],
      });
    }
    if (url.pathname === "/api/v1/flash-sales") {
      return jsonRes({ flash_sales: [] });
    }
    if (url.pathname === "/api/v1/products") {
      productCalls.push(Object.fromEntries(url.searchParams.entries()));
      return jsonRes({
        items: [
          {
            id: "prod-2",
            shop_id: "shop-a",
            category_id: "cat-1",
            name: "Ấm trà men lam #2",
            slug: "am-tra-men-lam-2",
            description: "Thủ công",
            images: ["/media/am-2.jpg"],
            status: "APPROVED",
            min_price_vnd: 250_000,
            max_price_vnd: 250_000,
            rating_avg_x100: 480,
            review_count: 5,
            skus: [
              { id: "sku-2", sku_code: "AM-2", price_vnd: 250_000, stock: 5, is_active: true },
            ],
          },
          {
            // Foreign shop product must never leak
            id: "prod-evil",
            shop_id: "shop-other",
            category_id: "cat-1",
            name: "Sản phẩm lạ",
            slug: "san-pham-la",
            description: "",
            images: [],
            status: "APPROVED",
            min_price_vnd: 200_000,
            max_price_vnd: 200_000,
            skus: [
              { id: "sku-e", sku_code: "EVIL", price_vnd: 200_000, stock: 5, is_active: true },
            ],
          },
        ],
        total: 16,
        page: 2,
        page_size: 8,
      });
    }
    throw new Error(`Unexpected upstream call: ${url.pathname}`);
  };

  try {
    const res = await GET(
      makeNextReq(
        "/api/products?cat=am-tra&q=men+lam&min_price=150000&max_price=500000&sort=price_asc&page=2&page_size=8&shop_id=evil-shop"
      )
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const data = await res.json();

    // Exactly 1 gateway /api/v1/products call (not 5-page 500-product dump!)
    assert.equal(productCalls.length, 1);
    assert.deepEqual(productCalls[0], {
      shop_id: "shop-a",
      category_slug: "am-tra",
      keyword: "men lam",
      min_price_vnd: "150000",
      max_price_vnd: "500000",
      sort_by: "price_asc",
      page: "2",
      page_size: "8",
    });

    assert.equal(data.items.length, 1);
    assert.equal(data.items[0].slug, "am-tra-men-lam-2");
    assert.equal(data.page, 2);
    assert.equal(data.page_size, 8);
    assert.equal(data.has_more, false); // page 2 * 8 = 16 >= 15 (after 1 foreign dropped)

    // Validation errors -> 400
    const badRating = await GET(makeNextReq("/api/products?min_rating_x100=999"));
    assert.equal(badRating.status, 400);

    const badPrice = await GET(makeNextReq("/api/products?min_price=500000&max_price=100000"));
    assert.equal(badPrice.status, 400);

    // Root host -> 404
    const rootRes = await GET(makeNextReq("/api/products", { host: ROOT_HOST }));
    assert.equal(rootRes.status, 404);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("S5 (UC-B20): GET /api/products filters by min_rating_x100 and sorts by rating_desc on BFF", async () => {
  const origFetch = globalThis.fetch;

  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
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
    if (url.pathname === "/api/v1/categories") {
      return jsonRes({ categories: [{ id: "cat-1", slug: "am-tra", name: "Ấm trà" }] });
    }
    if (url.pathname === "/api/v1/flash-sales") {
      return jsonRes({ flash_sales: [] });
    }
    if (url.pathname === "/api/v1/products") {
      return jsonRes({
        items: [
          {
            id: "p-low",
            shop_id: "shop-a",
            category_id: "cat-1",
            name: "Chén thấp sao",
            slug: "chen-thap-sao",
            description: "",
            images: [],
            status: "APPROVED",
            min_price_vnd: 100_000,
            max_price_vnd: 100_000,
            rating_avg_x100: 320,
            review_count: 3,
            skus: [{ id: "s1", sku_code: "S1", price_vnd: 100_000, stock: 5, is_active: true }],
          },
          {
            id: "p-mid",
            shop_id: "shop-a",
            category_id: "cat-1",
            name: "Chén 4.5 sao",
            slug: "chen-45-sao",
            description: "",
            images: [],
            status: "APPROVED",
            min_price_vnd: 150_000,
            max_price_vnd: 150_000,
            rating_avg_x100: 450,
            review_count: 8,
            skus: [{ id: "s2", sku_code: "S2", price_vnd: 150_000, stock: 5, is_active: true }],
          },
          {
            id: "p-top",
            shop_id: "shop-a",
            category_id: "cat-1",
            name: "Chén 5 sao",
            slug: "chen-5-sao",
            description: "",
            images: [],
            status: "APPROVED",
            min_price_vnd: 200_000,
            max_price_vnd: 200_000,
            rating_avg_x100: 500,
            review_count: 14,
            skus: [{ id: "s3", sku_code: "S3", price_vnd: 200_000, stock: 5, is_active: true }],
          },
        ],
        total: 3,
        page: 1,
        page_size: 100,
      });
    }
    throw new Error(`Unexpected upstream call: ${url.pathname}`);
  };

  try {
    const res = await GET(
      makeNextReq("/api/products?min_rating_x100=400&sort=rating_desc&page=1&page_size=1")
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.total, 2);
    assert.equal(data.has_more, true);
    assert.equal(data.items.length, 1);
    assert.equal(data.items[0].slug, "chen-5-sao");
  } finally {
    globalThis.fetch = origFetch;
  }
});
