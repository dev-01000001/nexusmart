// Unit & route tests for Item 1 (UC-B03/B20): native gateway min_rating_x100 + sort_by=rating_desc
// with true server pagination and zero BFF post-filtering.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildGatewayCatalogProductsQuery } from "./catalogHelpers.ts";
import { setupRouteTestLoader } from "../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();
const { GET } = await import("../../../app/api/products/route.ts");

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

test("UC-B03/B20: buildGatewayCatalogProductsQuery forwards min_rating_x100 and sort_by=rating_desc cleanly", () => {
  assert.deepEqual(
    buildGatewayCatalogProductsQuery("shop-a", {
      cat: " am-tra ",
      q: " men lam ",
      minPrice: 100_000,
      maxPrice: 500_000,
      minRatingX100: 400,
      sort: "rating_desc",
    }),
    {
      shop_id: "shop-a",
      category_slug: "am-tra",
      keyword: "men lam",
      min_price_vnd: 100_000,
      max_price_vnd: 500_000,
      min_rating_x100: 400,
      sort_by: "rating_desc",
    }
  );

  // 0 or undefined means unset (never sent as min_rating_x100=0)
  const zero = buildGatewayCatalogProductsQuery("shop-a", { minRatingX100: 0, sort: "newest" });
  assert.equal(zero.min_rating_x100, undefined);
  assert.equal(zero.sort_by, "newest");

  // Out-of-range values are never forwarded
  assert.equal(
    buildGatewayCatalogProductsQuery("shop-a", { minRatingX100: 501 }).min_rating_x100,
    undefined
  );
  assert.equal(
    buildGatewayCatalogProductsQuery("shop-a", { minRatingX100: -10 }).min_rating_x100,
    undefined
  );
});

test("UC-B03/B20: GET /api/products sends min_rating_x100 & sort_by=rating_desc to gateway with server paging and zero BFF post-filter", async () => {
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
      return jsonRes({ categories: [{ id: "cat-1", slug: "am-tra", name: "Ấm trà" }] });
    }
    if (url.pathname === "/api/v1/flash-sales") {
      return jsonRes({ flash_sales: [] });
    }
    if (url.pathname === "/api/v1/products") {
      productCalls.push(Object.fromEntries(url.searchParams.entries()));
      // Return a server-paged slice intentionally containing an unrated item & specific server order:
      // if BFF were still post-filtering/re-sorting, this item would be dropped or reordered and total overwritten!
      return jsonRes({
        items: [
          {
            id: "p-server-first",
            shop_id: "shop-a",
            category_id: "cat-1",
            name: "Sản phẩm đầu trang 2",
            slug: "sp-dau-trang-2",
            description: "",
            images: [],
            status: "APPROVED",
            min_price_vnd: 120_000,
            max_price_vnd: 120_000,
            rating_avg_x100: 420,
            review_count: 10,
            skus: [{ id: "s1", sku_code: "S1", price_vnd: 120_000, stock: 5, is_active: true }],
          },
          {
            id: "p-server-second",
            shop_id: "shop-a",
            category_id: "cat-1",
            name: "Sản phẩm thứ hai trang 2",
            slug: "sp-thu-hai-trang-2",
            description: "",
            images: [],
            status: "APPROVED",
            min_price_vnd: 180_000,
            max_price_vnd: 180_000,
            rating_avg_x100: 490,
            review_count: 2,
            skus: [{ id: "s2", sku_code: "S2", price_vnd: 180_000, stock: 5, is_active: true }],
          },
        ],
        total: 25,
        page: 2,
        page_size: 6,
      });
    }
    throw new Error(`Unexpected upstream call: ${url.pathname}`);
  };

  try {
    const res = await GET(
      makeNextReq("/api/products?min_rating_x100=400&sort=rating_desc&page=2&page_size=6")
    );
    assert.equal(res.status, 200);
    const data = await res.json();

    // Must make exactly 1 server-paged call with native gateway params (never page_size=100 dump)
    assert.equal(productCalls.length, 1);
    assert.deepEqual(productCalls[0], {
      shop_id: "shop-a",
      min_rating_x100: "400",
      sort_by: "rating_desc",
      page: "2",
      page_size: "6",
    });

    // Server pagination & order preserved verbatim (no BFF post-filter or re-sort)
    assert.equal(data.total, 25);
    assert.equal(data.page, 2);
    assert.equal(data.page_size, 6);
    assert.equal(data.has_more, true);
    assert.equal(data.rating_filter_unavailable, undefined);
    assert.deepEqual(
      data.items.map((p) => p.slug),
      ["sp-dau-trang-2", "sp-thu-hai-trang-2"]
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});
