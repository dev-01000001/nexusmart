import assert from "node:assert/strict";
import test from "node:test";
import { setupRouteTestLoader } from "../../../test-utils/routeLoader.mjs";

const loaderState = setupRouteTestLoader();

test("B16 Flash Sale queue BFF (POST/GET) and checkout admission_token handling", async (t) => {
  const { POST: postQueue, GET: getQueue } = await import("./flash-sales/[id]/queue/route.ts");
  const { POST: postCheckout } = await import("./route.ts");
  const { ACCESS_COOKIE } = await import("@/lib/server/config");

  const origFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  const headers = {
    host: "bach-dang.nexusmart.localhost:3300",
    origin: "http://bach-dang.nexusmart.localhost:3300",
    "content-type": "application/json",
  };

  const siteResponse = () =>
    new Response(
      JSON.stringify({
        site: { id: "site-1", shop_id: "shop-1", status: "PUBLISHED" },
        shop: { status: "ACTIVE" },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );

  await t.test(
    "POST & GET queue proxy waiting and admitted states and preserve 429 Retry-After",
    async () => {
      loaderState.cookieJar.clear();
      loaderState.cookieJar.set(ACCESS_COOKIE, "buyer-jwt");
      loaderState.headers = new Headers(headers);

      let step = 0;
      globalThis.fetch = async (url, init = {}) => {
        const u = String(url);
        if (u.includes("/api/v1/sites/by-host")) return siteResponse();
        if (u.endsWith("/api/v1/flash-sales/fs-1/queue") && init.method === "POST") {
          step += 1;
          if (step === 1) {
            return new Response(
              JSON.stringify({
                flash_sale_id: "fs-1",
                status: "WAITING",
                position: 3,
                total_waiting: 15,
                admission_token: "",
                admission_expires_at: null,
                retry_after_ms: 2000,
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            );
          }
          return new Response(
            JSON.stringify({ error: { code: "RATE_LIMITED", message: "too fast" } }),
            { status: 429, headers: { "Content-Type": "application/json", "Retry-After": "8" } }
          );
        }
        if (u.endsWith("/api/v1/flash-sales/fs-1/queue") && (init.method ?? "GET") === "GET") {
          return new Response(
            JSON.stringify({
              flash_sale_id: "fs-1",
              status: "ADMITTED",
              position: 0,
              total_waiting: 12,
              admission_token: "adm-token-99",
              admission_expires_at: "2026-12-11T10:02:00Z",
              retry_after_ms: 2000,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        throw new Error(`unexpected fetch: ${u}`);
      };

      const joinRes = await postQueue(
        new Request(
          "http://bach-dang.nexusmart.localhost:3300/api/checkout/flash-sales/fs-1/queue",
          {
            method: "POST",
            headers,
          }
        ),
        { params: Promise.resolve({ id: "fs-1" }) }
      );
      assert.equal(joinRes.status, 200);
      const joinBody = await joinRes.json();
      assert.equal(joinBody.status, "WAITING");
      assert.equal(joinBody.position, 3);

      const statusRes = await getQueue(
        new Request(
          "http://bach-dang.nexusmart.localhost:3300/api/checkout/flash-sales/fs-1/queue",
          {
            headers: { host: headers.host },
          }
        ),
        { params: Promise.resolve({ id: "fs-1" }) }
      );
      assert.equal(statusRes.status, 200);
      const statusBody = await statusRes.json();
      assert.equal(statusBody.status, "ADMITTED");
      assert.equal(statusBody.admission_token, "adm-token-99");

      const rateRes = await postQueue(
        new Request(
          "http://bach-dang.nexusmart.localhost:3300/api/checkout/flash-sales/fs-1/queue",
          {
            method: "POST",
            headers,
          }
        ),
        { params: Promise.resolve({ id: "fs-1" }) }
      );
      assert.equal(rateRes.status, 429);
      assert.equal(rateRes.headers.get("retry-after"), "8");
      const rateBody = await rateRes.json();
      assert.equal(rateBody.error.code, "RATE_LIMITED");
      assert.match(rateBody.error.message, /8 giây/);
    }
  );

  await t.test(
    "POST /api/checkout forwards admission_token and maps FLASH_SALE_ADMISSION_REQUIRED",
    async () => {
      loaderState.cookieJar.clear();
      loaderState.cookieJar.set(ACCESS_COOKIE, "buyer-jwt");
      loaderState.headers = new Headers(headers);

      let capturedBody = null;
      globalThis.fetch = async (url, init = {}) => {
        const u = String(url);
        if (u.includes("/api/v1/sites/by-host")) return siteResponse();
        if (u.endsWith("/api/v1/checkout") && init.method === "POST") {
          capturedBody = JSON.parse(String(init.body));
          return new Response(
            JSON.stringify({
              error: {
                code: "FAILED_PRECONDITION",
                message: "FLASH_SALE_ADMISSION_REQUIRED: join queue first",
              },
            }),
            { status: 409, headers: { "Content-Type": "application/json" } }
          );
        }
        throw new Error(`unexpected fetch: ${u}`);
      };

      const req = new Request("http://bach-dang.nexusmart.localhost:3300/api/checkout", {
        method: "POST",
        headers,
        body: JSON.stringify({
          address_id: "addr-1",
          from_cart: true,
          payment_method: "VIETQR",
          admission_token: "adm-token-99",
        }),
      });
      const res = await postCheckout(req, {});
      assert.equal(capturedBody.admission_token, "adm-token-99");
      assert.equal(res.status, 409);
      const body = await res.json();
      assert.equal(body.error.code, "FLASH_SALE_ADMISSION_REQUIRED");
      assert.match(body.error.message, /xếp hàng/i);
    }
  );
});
