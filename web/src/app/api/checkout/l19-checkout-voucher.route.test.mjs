// Route tests for L-19 (R5-bff-02 & R5-bff-03):
// VOUCHER_NEW_USER_ONLY across /api/vouchers/validate, /api/vouchers/preview, and /api/checkout,
// plus INVALID_PRICE on /api/checkout.
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/checkout/l19-checkout-voucher.route.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();

const { POST: postCheckout } = await import("./route.ts");
const { POST: postVoucherValidate } = await import("../vouchers/validate/route.ts");
const { POST: postVoucherPreview } = await import("../vouchers/preview/route.ts");
const { ACCESS_COOKIE } = await import("@/lib/server/config");
const { publishedSiteHostCache } = await import("@/lib/server/siteLookup");

const SITE_HOST = "shop-l19-voucher.nexusmart.localhost";
const SHOP_ID = "11111111-1111-4111-8111-111111111111";
const SITE_ID = "22222222-2222-4222-8222-222222222222";
const BUYER_ID = "33333333-3333-4333-8333-333333333333";

const EXPECTED_NEW_USER_MSG =
  "Mã giảm giá này chỉ áp dụng cho đơn hàng đầu tiên tại cửa hàng. Vui lòng chọn mã giảm giá khác.";
const EXPECTED_INVALID_PRICE_MSG = "Giá sản phẩm không hợp lệ. Vui lòng tải lại trang và thử lại.";

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeFakeJwt() {
  const h = Buffer.from(JSON.stringify({ alg: "EdDSA", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(
    JSON.stringify({
      sub: BUYER_ID,
      role: "buyer",
      shop_id: "",
      exp: Math.floor(Date.now() / 1000) + 3600,
    })
  ).toString("base64url");
  return `${h}.${p}.sig`;
}

function makePostReq(path, body) {
  mockState.cookieJar.clear();
  mockState.cookieJar.set(ACCESS_COOKIE, makeFakeJwt());
  const hdrs = new Headers({
    host: SITE_HOST,
    origin: `http://${SITE_HOST}`,
    "content-type": "application/json",
    "idempotency-key": "11111111-1111-4111-8111-111111111111",
  });
  mockState.headers = hdrs;
  return new Request(`http://${SITE_HOST}${path}`, {
    method: "POST",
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

const NEW_USER_VOUCHER = {
  id: "v-new-1",
  code: "NEWUSER10",
  scope: "SHOP",
  shop_id: SHOP_ID,
  is_active: true,
  remaining_quota: 50,
  min_order_vnd: 0,
};

const CART_PAYLOAD = {
  cart: {
    user_id: BUYER_ID,
    shop_groups: [
      {
        shop_id: SHOP_ID,
        subtotal_vnd: 200000,
        total_weight_grams: 300,
        items: [
          {
            sku_id: "sku-1",
            shop_id: SHOP_ID,
            quantity: 1,
            price_vnd: 200000,
            weight_grams: 300,
            available_stock: 10,
            selected: true,
            unavailable: false,
          },
        ],
      },
    ],
  },
};

const PROMO_WARNING =
  "VOUCHER_NEW_USER_ONLY: Mã giảm giá này chỉ áp dụng cho khách hàng lần đầu mua tại cửa hàng.";

test("R5-bff-03 (L-19): VOUCHER_NEW_USER_ONLY returns specific message on /api/vouchers/validate, /api/vouchers/preview, and /api/checkout", async () => {
  for (const checkoutGwErr of [
    { code: "VOUCHER_NEW_USER_ONLY", message: PROMO_WARNING },
    { code: "FAILED_PRECONDITION", message: PROMO_WARNING },
  ]) {
    await withFetchMock(
      (u) => {
        if (u.pathname === "/api/v1/sites/by-host") return jsonRes(SITE_PAYLOAD);
        if (u.pathname === "/api/v1/users/me") {
          return jsonRes({ user: { id: BUYER_ID, role: "buyer", status: "ACTIVE" } });
        }
        if (u.pathname === "/api/v1/vouchers") return jsonRes({ vouchers: [NEW_USER_VOUCHER] });
        if (u.pathname === "/api/v1/cart") return jsonRes(CART_PAYLOAD);
        if (u.pathname === "/api/v1/promotions/preview") {
          return jsonRes({
            breakdown: {
              shops: [{ shop_id: SHOP_ID, shop_voucher_discount_vnd: 0 }],
              warnings: [PROMO_WARNING],
            },
          });
        }
        if (u.pathname === "/api/v1/checkout") {
          return jsonRes({ error: { ...checkoutGwErr, trace_id: "t-vnew" } }, 409);
        }
        throw new Error(`unexpected fetch ${u.pathname}`);
      },
      async () => {
        const valRes = await postVoucherValidate(
          makePostReq("/api/vouchers/validate", { code: "NEWUSER10" }),
          {}
        );
        assert.equal(valRes.status, 200);
        const valBody = await valRes.json();
        assert.equal(valBody.valid, false);
        assert.equal(valBody.reason, EXPECTED_NEW_USER_MSG);

        const prevRes = await postVoucherPreview(
          makePostReq("/api/vouchers/preview", { shop_voucher_id: "v-new-1" }),
          {}
        );
        assert.equal(prevRes.status, 200);
        const prevBody = await prevRes.json();
        assert.deepEqual(prevBody.warnings_vi, [EXPECTED_NEW_USER_MSG]);
        assert.deepEqual(prevBody.breakdown.warnings, [EXPECTED_NEW_USER_MSG]);

        const chkRes = await postCheckout(
          makePostReq("/api/checkout", {
            address_id: "addr-1",
            payment_method: "COD",
            shop_voucher_id: "v-new-1",
          }),
          {}
        );
        assert.equal(chkRes.status, 409);
        const chkBody = await chkRes.json();
        assert.equal(chkBody.error.code, "VOUCHER_NEW_USER_ONLY");
        assert.equal(chkBody.error.message, EXPECTED_NEW_USER_MSG);
      }
    );
  }

  // Also verify 409 VOUCHER_NEW_USER_ONLY error propagation on /api/vouchers/validate and /api/vouchers/preview.
  await withFetchMock(
    (u) => {
      if (u.pathname === "/api/v1/sites/by-host") return jsonRes(SITE_PAYLOAD);
      if (u.pathname === "/api/v1/users/me") {
        return jsonRes({ user: { id: BUYER_ID, role: "buyer", status: "ACTIVE" } });
      }
      if (u.pathname === "/api/v1/vouchers") return jsonRes({ vouchers: [NEW_USER_VOUCHER] });
      if (u.pathname === "/api/v1/cart") return jsonRes(CART_PAYLOAD);
      if (u.pathname === "/api/v1/promotions/preview") {
        return jsonRes(
          { error: { code: "VOUCHER_NEW_USER_ONLY", message: PROMO_WARNING, trace_id: "t-vprev" } },
          409
        );
      }
      throw new Error(`unexpected fetch ${u.pathname}`);
    },
    async () => {
      const valRes = await postVoucherValidate(
        makePostReq("/api/vouchers/validate", { code: "NEWUSER10" }),
        {}
      );
      assert.equal(valRes.status, 409);
      const valBody = await valRes.json();
      assert.equal(valBody.error.code, "VOUCHER_NEW_USER_ONLY");
      assert.equal(valBody.error.message, EXPECTED_NEW_USER_MSG);

      const prevRes = await postVoucherPreview(
        makePostReq("/api/vouchers/preview", { shop_voucher_id: "v-new-1" }),
        {}
      );
      assert.equal(prevRes.status, 409);
      const prevBody = await prevRes.json();
      assert.equal(prevBody.error.code, "VOUCHER_NEW_USER_ONLY");
      assert.equal(prevBody.error.message, EXPECTED_NEW_USER_MSG);
    }
  );
});

test("R5-bff-02 (L-19): POST /api/checkout preserves 409 INVALID_PRICE and specific message (without intercepting FLASH_SALE_INVALID_PRICE)", async () => {
  for (const gwErr of [
    { code: "INVALID_PRICE", message: "INVALID_PRICE: sku sku-1 has invalid price" },
    { code: "FAILED_PRECONDITION", message: "INVALID_PRICE: sku sku-1 has invalid price" },
  ]) {
    await withFetchMock(
      (u) => {
        if (u.pathname === "/api/v1/sites/by-host") return jsonRes(SITE_PAYLOAD);
        if (u.pathname === "/api/v1/checkout") {
          return jsonRes({ error: { ...gwErr, trace_id: "t-invprice" } }, 409);
        }
        throw new Error(`unexpected fetch ${u.pathname}`);
      },
      async () => {
        const res = await postCheckout(
          makePostReq("/api/checkout", { address_id: "addr-1", payment_method: "VIETQR" }),
          {}
        );
        assert.equal(res.status, 409);
        const body = await res.json();
        assert.equal(body.error.code, "INVALID_PRICE");
        assert.equal(body.error.message, EXPECTED_INVALID_PRICE_MSG);
      }
    );
  }

  // Guard: FLASH_SALE_INVALID_PRICE stays Flash Sale error, never INVALID_PRICE.
  await withFetchMock(
    (u) => {
      if (u.pathname === "/api/v1/sites/by-host") return jsonRes(SITE_PAYLOAD);
      if (u.pathname === "/api/v1/checkout") {
        return jsonRes(
          {
            error: {
              code: "FAILED_PRECONDITION",
              message: "FLASH_SALE_INVALID_PRICE: flash price exceeds SKU price",
            },
          },
          409
        );
      }
      throw new Error(`unexpected fetch ${u.pathname}`);
    },
    async () => {
      const res = await postCheckout(
        makePostReq("/api/checkout", { address_id: "addr-1", payment_method: "VIETQR" }),
        {}
      );
      assert.equal(res.status, 409);
      const body = await res.json();
      assert.equal(body.error.code, "FLASH_SALE_INVALID_PRICE");
      assert.match(body.error.message, /Flash Sale/);
    }
  );
});

test("R5-bff-03 regression: generic FAILED_PRECONDITION voucher errors on /api/checkout still map to specific VOUCHER_* codes", async () => {
  const cases = [
    {
      detail: "voucher OLD10 has expired",
      expectedCode: "VOUCHER_EXPIRED",
      expectedPattern: /hết hạn/i,
    },
    {
      detail: "voucher MIN300 requires minimum order 300000 VND",
      expectedCode: "VOUCHER_MIN_ORDER",
      expectedPattern: /tối thiểu/i,
    },
  ];
  for (const tc of cases) {
    await withFetchMock(
      (u) => {
        if (u.pathname === "/api/v1/sites/by-host") return jsonRes(SITE_PAYLOAD);
        if (u.pathname === "/api/v1/checkout") {
          return jsonRes({ error: { code: "FAILED_PRECONDITION", message: tc.detail } }, 409);
        }
        throw new Error(`unexpected fetch ${u.pathname}`);
      },
      async () => {
        const res = await postCheckout(
          makePostReq("/api/checkout", {
            address_id: "addr-1",
            payment_method: "VIETQR",
            shop_voucher_id: "v-1",
          }),
          {}
        );
        assert.equal(res.status, 409);
        const body = await res.json();
        assert.equal(body.error.code, tc.expectedCode);
        assert.match(body.error.message, tc.expectedPattern);
      }
    );
  }
});
