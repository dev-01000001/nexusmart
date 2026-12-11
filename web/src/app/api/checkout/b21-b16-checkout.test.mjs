// Route tests for POST /api/checkout: UC-B21 SHOP_ON_VACATION mapping.
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/checkout/b21-b16-checkout.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();
const { POST } = await import("./route.ts");

const SITE_HOST = "shop-vac.nexusmart.localhost";
const SHOP_ID = "22222222-2222-4222-8222-222222222222";

function jsonRes(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...extraHeaders },
  });
}

function makeCheckoutReq(body) {
  mockState.cookieJar.clear();
  mockState.cookieJar.set("nm_at", "buyer-jwt");
  const headers = new Headers({
    host: SITE_HOST,
    origin: `http://${SITE_HOST}`,
    "content-type": "application/json",
    "idempotency-key": "11111111-1111-4111-8111-111111111111",
  });
  mockState.headers = headers;
  return new Request(`http://${SITE_HOST}/api/checkout`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

test("UC-B21: POST /api/checkout returns 409 SHOP_ON_VACATION with clear Vietnamese copy", async () => {
  const origFetch = globalThis.fetch;
  for (const gwErr of [
    { code: "SHOP_ON_VACATION", message: "shop is on vacation" },
    { code: "FAILED_PRECONDITION", message: "SHOP_ON_VACATION: shop is on vacation" },
  ]) {
    globalThis.fetch = async (rawUrl) => {
      const url = new URL(String(rawUrl));
      if (url.pathname === "/api/v1/sites/by-host") {
        return jsonRes({
          site: { id: "site-v", shop_id: SHOP_ID, status: "PUBLISHED", primary_host: SITE_HOST },
          shop: { id: SHOP_ID, status: "ACTIVE" },
        });
      }
      if (url.pathname === "/api/v1/checkout") {
        return jsonRes({ error: { ...gwErr, trace_id: "t-vac" } }, 409);
      }
      return jsonRes({ error: { code: "NOT_FOUND" } }, 404);
    };

    try {
      const res = await POST(
        makeCheckoutReq({
          address_id: "addr-1",
          from_cart: true,
          payment_method: "VIETQR",
        }),
        {}
      );
      assert.equal(res.status, 409);
      const data = await res.json();
      assert.equal(data.error.code, "SHOP_ON_VACATION");
      assert.equal(data.error.message, "Cửa hàng đang tạm nghỉ, hiện chưa nhận đơn hàng mới.");
    } finally {
      globalThis.fetch = origFetch;
    }
  }
});
