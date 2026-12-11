import assert from "node:assert/strict";
import test from "node:test";
import { setupRouteTestLoader } from "../../../test-utils/routeLoader.mjs";

const loaderState = setupRouteTestLoader();

test("B22 POST /api/vouchers/[id]/save returns 409 VOUCHER_NEW_USER_ONLY clearly", async (t) => {
  const { POST } = await import("./[id]/save/route.ts");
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
    if (u.includes("/api/v1/vouchers?")) {
      return new Response(
        JSON.stringify({
          vouchers: [
            {
              id: "v-new-1",
              code: "WELCOME50",
              scope: "SHOP",
              shop_id: "shop-1",
              new_user_only: true,
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (u.endsWith("/api/v1/vouchers/v-new-1/save") && init.method === "POST") {
      return new Response(
        JSON.stringify({
          error: {
            code: "FAILED_PRECONDITION",
            message: "VOUCHER_NEW_USER_ONLY: buyer already has prior order",
          },
        }),
        { status: 409, headers: { "Content-Type": "application/json" } }
      );
    }
    throw new Error(`unexpected fetch: ${u}`);
  };

  const req = new Request("http://bach-dang.nexusmart.localhost:3300/api/vouchers/v-new-1/save", {
    method: "POST",
    headers,
    body: JSON.stringify({ code: "WELCOME50" }),
  });
  const res = await POST(req, { params: Promise.resolve({ id: "v-new-1" }) });
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.equal(body.error.code, "VOUCHER_NEW_USER_ONLY");
  assert.equal(
    body.error.message,
    "Mã giảm giá này chỉ áp dụng cho khách hàng lần đầu mua tại cửa hàng."
  );
});
