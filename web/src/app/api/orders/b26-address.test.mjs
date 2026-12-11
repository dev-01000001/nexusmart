import assert from "node:assert/strict";
import test from "node:test";
import { setupRouteTestLoader } from "../../../test-utils/routeLoader.mjs";

const loaderState = setupRouteTestLoader();

test("B26 PATCH /api/orders/[id]/address passes PENDING & prepaid surcharge payment fields cleanly", async (t) => {
  const { PATCH } = await import("./[id]/address/route.ts");
  const { ACCESS_COOKIE } = await import("@/lib/server/config");

  const origFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  loaderState.cookieJar.clear();
  loaderState.cookieJar.set(ACCESS_COOKIE, "buyer-jwt");
  const headers = {
    host: "bach-dang.nexusmart.localhost:3300",
    origin: "http://bach-dang.nexusmart.localhost:3300",
    "content-type": "application/json",
  };
  loaderState.headers = new Headers(headers);

  let sentBody = null;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes("/api/v1/sites/by-host")) {
      return new Response(
        JSON.stringify({
          site: { id: "site-1", shop_id: "shop-1", status: "PUBLISHED" },
          shop: { status: "ACTIVE" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (u.endsWith("/api/v1/users/me")) {
      return new Response(
        JSON.stringify({ user: { id: "buyer-1", role: "buyer", email: "b@example.com" } }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (u.endsWith("/api/v1/orders/ord-b26")) {
      return new Response(
        JSON.stringify({
          order: {
            id: "ord-b26",
            buyer_id: "buyer-1",
            shop_id: "shop-1",
            storefront_shop_id: "shop-1",
            sales_channel: "STOREFRONT",
            status: "CONFIRMED",
            payment_method: "VIETQR",
            payment_status: "SUCCEEDED",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (u.endsWith("/api/v1/orders/ord-b26/address") && init.method === "PATCH") {
      sentBody = JSON.parse(String(init.body));
      return new Response(
        JSON.stringify({
          old_shipping_fee_vnd: 20000,
          new_shipping_fee_vnd: 35000,
          fee_delta_vnd: 15000,
          old_total_payable_vnd: 220000,
          new_total_payable_vnd: 235000,
          preview_only: false,
          fee_adjusted: false,
          requires_fee_confirmation: false,
          blocked_prepaid_increase: false,
          address_change_payment_id: "pay-sur-b26",
          surcharge_amount_vnd: 15000,
          surcharge_qr_url: "https://img.vietqr.io/qr/pay-sur-b26.png",
          surcharge_qr_code: "SURB26",
          surcharge_pay_url: "",
          surcharge_expires_at: "2026-12-11T15:00:00Z",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    throw new Error(`unexpected fetch: ${u}`);
  };

  const req = new Request("http://bach-dang.nexusmart.localhost:3300/api/orders/ord-b26/address", {
    method: "PATCH",
    headers,
    body: JSON.stringify({
      address_id: "addr-new",
      preview_only: false,
      accept_fee_increase: true,
      expected_new_shipping_fee_vnd: 35000,
    }),
  });
  const res = await PATCH(req, { params: Promise.resolve({ id: "ord-b26" }) });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(sentBody.accept_fee_increase, true);
  assert.equal(sentBody.expected_new_shipping_fee_vnd, 35000);
  assert.equal(body.address_change_payment_id, "pay-sur-b26");
  assert.equal(body.surcharge_amount_vnd, 15000);
  assert.equal(body.surcharge_qr_url, "https://img.vietqr.io/qr/pay-sur-b26.png");
});
