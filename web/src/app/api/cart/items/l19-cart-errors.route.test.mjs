// Route tests for L-19 (R5-bff-02): CART_LIMIT_EXCEEDED and INVALID_PRICE on cart item BFF routes.
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/cart/items/l19-cart-errors.route.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();

const { POST: postCartItems } = await import("./route.ts");
const { PATCH: patchCartItem, PUT: putCartItem } = await import("./[skuId]/route.ts");
const { ACCESS_COOKIE } = await import("@/lib/server/config");
const { publishedSiteHostCache } = await import("@/lib/server/siteLookup");

const SITE_HOST = "shop-cart-l19.nexusmart.localhost";
const SHOP_ID = "11111111-1111-4111-8111-111111111111";
const SITE_ID = "22222222-2222-4222-8222-222222222222";
const BUYER_ID = "33333333-3333-4333-8333-333333333333";

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeReq(url, { method = "POST", body } = {}) {
  mockState.cookieJar.clear();
  mockState.cookieJar.set(ACCESS_COOKIE, "buyer-jwt");
  const hdrs = new Headers({
    host: SITE_HOST,
    origin: `http://${SITE_HOST}`,
    "content-type": "application/json",
  });
  mockState.headers = hdrs;
  return new Request(url, {
    method,
    headers: hdrs,
    body: JSON.stringify(body),
  });
}

async function withFetchMock(handler, fn) {
  const orig = globalThis.fetch;
  publishedSiteHostCache.clear();
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.url;
    return handler(new URL(url), init ?? {});
  };
  try {
    return await fn();
  } finally {
    globalThis.fetch = orig;
    publishedSiteHostCache.clear();
  }
}

const SITE_PAYLOAD = {
  site: { id: SITE_ID, shop_id: SHOP_ID, status: "PUBLISHED", primary_host: SITE_HOST },
  shop: { id: SHOP_ID, name: "Shop A", status: "ACTIVE" },
};

const CART_PAYLOAD = {
  cart: {
    user_id: BUYER_ID,
    shop_groups: [
      {
        shop_id: SHOP_ID,
        items: [{ sku_id: "sku-1", shop_id: SHOP_ID, quantity: 1, price_vnd: 100000 }],
      },
    ],
  },
};

test("R5-bff-02 (L-19): CART_LIMIT_EXCEEDED and INVALID_PRICE preserve specific error code and message on POST /api/cart/items and PATCH/PUT /api/cart/items/[skuId]", async () => {
  const cases = [
    {
      label: "canonical CART_LIMIT_EXCEEDED",
      gwCode: "CART_LIMIT_EXCEEDED",
      gwMessage: "CART_LIMIT_EXCEEDED: cart cannot contain more than 50 distinct items",
      expectedCode: "CART_LIMIT_EXCEEDED",
      expectedMessage:
        "Giỏ hàng đã đạt giới hạn tối đa 50 mặt hàng. Vui lòng xóa bớt sản phẩm trước khi thêm mới.",
    },
    {
      label: "FAILED_PRECONDITION with CART_LIMIT_EXCEEDED prefix",
      gwCode: "FAILED_PRECONDITION",
      gwMessage: "CART_LIMIT_EXCEEDED: cart cannot contain more than 50 distinct items",
      expectedCode: "CART_LIMIT_EXCEEDED",
      expectedMessage:
        "Giỏ hàng đã đạt giới hạn tối đa 50 mặt hàng. Vui lòng xóa bớt sản phẩm trước khi thêm mới.",
    },
    {
      label: "canonical INVALID_PRICE",
      gwCode: "INVALID_PRICE",
      gwMessage: "INVALID_PRICE: sku sku-1 has invalid price",
      expectedCode: "INVALID_PRICE",
      expectedMessage: "Giá sản phẩm không hợp lệ. Vui lòng tải lại trang và thử lại.",
    },
    {
      label: "FAILED_PRECONDITION with INVALID_PRICE prefix",
      gwCode: "FAILED_PRECONDITION",
      gwMessage: "INVALID_PRICE: sku sku-1 has invalid price",
      expectedCode: "INVALID_PRICE",
      expectedMessage: "Giá sản phẩm không hợp lệ. Vui lòng tải lại trang và thử lại.",
    },
  ];

  for (const tc of cases) {
    await withFetchMock(
      (u, init) => {
        if (u.pathname === "/api/v1/sites/by-host") return jsonRes(SITE_PAYLOAD);
        if (u.pathname === "/api/v1/cart" && (!init.method || init.method === "GET")) {
          return jsonRes(CART_PAYLOAD);
        }
        if (u.pathname === "/api/v1/cart/items" || u.pathname === "/api/v1/cart/items/sku-1") {
          return jsonRes(
            { error: { code: tc.gwCode, message: tc.gwMessage, trace_id: "trace-cart" } },
            409
          );
        }
        throw new Error(`unexpected fetch ${u.pathname}`);
      },
      async () => {
        const postRes = await postCartItems(
          makeReq(`http://${SITE_HOST}/api/cart/items`, {
            method: "POST",
            body: { sku_id: "sku-51", quantity: 1 },
          }),
          {}
        );
        assert.equal(postRes.status, 409, `POST (${tc.label})`);
        const postBody = await postRes.json();
        assert.equal(postBody.error.code, tc.expectedCode, `POST code (${tc.label})`);
        assert.equal(postBody.error.message, tc.expectedMessage, `POST message (${tc.label})`);

        const patchRes = await patchCartItem(
          makeReq(`http://${SITE_HOST}/api/cart/items/sku-1`, {
            method: "PATCH",
            body: { quantity: 2 },
          }),
          { params: Promise.resolve({ skuId: "sku-1" }) }
        );
        assert.equal(patchRes.status, 409, `PATCH (${tc.label})`);
        const patchBody = await patchRes.json();
        assert.equal(patchBody.error.code, tc.expectedCode, `PATCH code (${tc.label})`);
        assert.equal(patchBody.error.message, tc.expectedMessage, `PATCH message (${tc.label})`);

        const putRes = await putCartItem(
          makeReq(`http://${SITE_HOST}/api/cart/items/sku-1`, {
            method: "PUT",
            body: { quantity: 2 },
          }),
          { params: Promise.resolve({ skuId: "sku-1" }) }
        );
        assert.equal(putRes.status, 409, `PUT (${tc.label})`);
        const putBody = await putRes.json();
        assert.equal(putBody.error.code, tc.expectedCode, `PUT code (${tc.label})`);
        assert.equal(putBody.error.message, tc.expectedMessage, `PUT message (${tc.label})`);
      }
    );
  }
});

test("R5-bff-02 regression: non-specific 404 NOT_FOUND and unknown 409 still fall back to mapCartError", async () => {
  await withFetchMock(
    (u) => {
      if (u.pathname === "/api/v1/sites/by-host") return jsonRes(SITE_PAYLOAD);
      if (u.pathname === "/api/v1/cart/items") {
        return jsonRes({ error: { code: "NOT_FOUND", message: "sku sku-missing not found" } }, 404);
      }
      throw new Error(`unexpected fetch ${u.pathname}`);
    },
    async () => {
      const res = await postCartItems(
        makeReq(`http://${SITE_HOST}/api/cart/items`, {
          method: "POST",
          body: { sku_id: "sku-missing", quantity: 1 },
        }),
        {}
      );
      assert.equal(res.status, 404);
      const body = await res.json();
      assert.equal(body.error.code, "NOT_FOUND");
      assert.equal(body.error.message, "Không tìm thấy sản phẩm trong kho.");
    }
  );

  await withFetchMock(
    (u) => {
      if (u.pathname === "/api/v1/sites/by-host") return jsonRes(SITE_PAYLOAD);
      if (u.pathname === "/api/v1/cart/items") {
        return jsonRes(
          { error: { code: "FAILED_PRECONDITION", message: "unexpected cart conflict" } },
          409
        );
      }
      throw new Error(`unexpected fetch ${u.pathname}`);
    },
    async () => {
      const res = await postCartItems(
        makeReq(`http://${SITE_HOST}/api/cart/items`, {
          method: "POST",
          body: { sku_id: "sku-1", quantity: 1 },
        }),
        {}
      );
      assert.equal(res.status, 409);
      const body = await res.json();
      assert.equal(body.error.code, "FAILED_PRECONDITION");
      assert.equal(
        body.error.message,
        "Không thể cập nhật giỏ hàng lúc này. Vui lòng thử lại sau."
      );
    }
  );
});
