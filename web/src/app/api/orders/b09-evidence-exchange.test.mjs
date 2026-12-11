import assert from "node:assert/strict";
import test from "node:test";
import { setupRouteTestLoader } from "../../../test-utils/routeLoader.mjs";

const loaderState = setupRouteTestLoader();

const VALID_SHA = "a".repeat(64);
const VALID_NAME = `${VALID_SHA}.jpg`;
const ORDER_ID = "ord-b09-1";
const VALID_KEY = `evidence/${ORDER_ID}/${VALID_NAME}`;

function siteFetchStub(extraHandler) {
  return async (url, init = {}) => {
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
        JSON.stringify({
          user: { id: "buyer-1", email: "b@example.com", role: "buyer", full_name: "An" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (u.endsWith(`/api/v1/orders/${ORDER_ID}`)) {
      return new Response(
        JSON.stringify({
          order: {
            id: ORDER_ID,
            order_code: "NM-B09",
            buyer_id: "buyer-1",
            shop_id: "shop-1",
            storefront_shop_id: "shop-1",
            sales_channel: "STOREFRONT",
            status: "DELIVERED",
            payment_method: "COD",
            payment_status: "SUCCEEDED",
            items: [],
            timeline: [],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return extraHandler(u, init);
  };
}

test("B09 private order evidence upload/download and return exchange BFF routes", async (t) => {
  const { POST: postEvidence } = await import("./[id]/evidence/route.ts");
  const { GET: getEvidence } = await import("./[id]/evidence/[name]/route.ts");
  const { POST: postReturn } = await import("./[id]/return/route.ts");
  const { POST: postEscalate } = await import("../returns/[id]/escalate/route.ts");
  const { POST: postExtraEvidence } = await import("../returns/[id]/evidence/route.ts");
  const { ACCESS_COOKIE } = await import("@/lib/server/config");

  const origFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  const siteHeaders = {
    host: "bach-dang.nexusmart.localhost:3300",
    origin: "http://bach-dang.nexusmart.localhost:3300",
  };

  await t.test(
    "POST /api/orders/[id]/evidence uploads multipart image and rewrites download_path",
    async () => {
      loaderState.cookieJar.clear();
      loaderState.cookieJar.set(ACCESS_COOKIE, "buyer-jwt");
      loaderState.headers = new Headers(siteHeaders);

      let receivedMultipart = false;
      globalThis.fetch = siteFetchStub(async (u, init) => {
        if (u.endsWith(`/api/v1/orders/${ORDER_ID}/evidence`) && init.method === "POST") {
          receivedMultipart = init.body instanceof FormData;
          return new Response(
            JSON.stringify({
              key: VALID_KEY,
              content_type: "image/jpeg",
              bytes: 1234,
              download_path: `/api/v1/orders/${ORDER_ID}/evidence/${VALID_NAME}`,
            }),
            { status: 201, headers: { "Content-Type": "application/json" } }
          );
        }
        throw new Error(`unexpected fetch: ${u}`);
      });

      const fd = new FormData();
      fd.append(
        "file",
        new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], "proof.jpg", { type: "image/jpeg" })
      );
      const req = new Request(
        `http://bach-dang.nexusmart.localhost:3300/api/orders/${ORDER_ID}/evidence`,
        {
          method: "POST",
          headers: siteHeaders,
          body: fd,
        }
      );
      const res = await postEvidence(req, { params: Promise.resolve({ id: ORDER_ID }) });
      assert.equal(res.status, 201);
      assert.equal(receivedMultipart, true);
      const body = await res.json();
      assert.equal(body.key, VALID_KEY);
      assert.equal(body.download_path, `/api/orders/${ORDER_ID}/evidence/${VALID_NAME}`);
    }
  );

  await t.test(
    "POST /api/orders/[id]/evidence rejects unsupported MIME type with 415",
    async () => {
      loaderState.cookieJar.clear();
      loaderState.cookieJar.set(ACCESS_COOKIE, "buyer-jwt");
      loaderState.headers = new Headers(siteHeaders);
      globalThis.fetch = siteFetchStub(async (u) => {
        throw new Error(`should not upload invalid file: ${u}`);
      });

      const fd = new FormData();
      fd.append("file", new File(["<svg/>"], "bad.svg", { type: "image/svg+xml" }));
      const req = new Request(
        `http://bach-dang.nexusmart.localhost:3300/api/orders/${ORDER_ID}/evidence`,
        {
          method: "POST",
          headers: siteHeaders,
          body: fd,
        }
      );
      const res = await postEvidence(req, { params: Promise.resolve({ id: ORDER_ID }) });
      assert.equal(res.status, 415);
    }
  );

  await t.test(
    "GET /api/orders/[id]/evidence/[name] rejects invalid filename and sets security headers on valid image",
    async () => {
      loaderState.cookieJar.clear();
      loaderState.cookieJar.set(ACCESS_COOKIE, "buyer-jwt");
      loaderState.headers = new Headers({ host: siteHeaders.host });

      globalThis.fetch = siteFetchStub(async (u) => {
        if (u.endsWith(`/api/v1/orders/${ORDER_ID}/evidence/${VALID_NAME}`)) {
          return new Response(new Uint8Array([1, 2, 3]), {
            status: 200,
            headers: { "Content-Type": "image/jpeg" },
          });
        }
        throw new Error(`unexpected fetch: ${u}`);
      });

      const badReq = new Request(
        `http://bach-dang.nexusmart.localhost:3300/api/orders/${ORDER_ID}/evidence/not-a-sha.jpg`,
        { headers: { host: siteHeaders.host } }
      );
      const badRes = await getEvidence(badReq, {
        params: Promise.resolve({ id: ORDER_ID, name: "not-a-sha.jpg" }),
      });
      assert.equal(badRes.status, 404);

      const okReq = new Request(
        `http://bach-dang.nexusmart.localhost:3300/api/orders/${ORDER_ID}/evidence/${VALID_NAME}`,
        { headers: { host: siteHeaders.host } }
      );
      const okRes = await getEvidence(okReq, {
        params: Promise.resolve({ id: ORDER_ID, name: VALID_NAME }),
      });
      assert.equal(okRes.status, 200);
      assert.equal(okRes.headers.get("content-type"), "image/jpeg");
      assert.equal(okRes.headers.get("cache-control"), "private, no-store");
      assert.equal(okRes.headers.get("x-content-type-options"), "nosniff");
      assert.equal(
        okRes.headers.get("content-security-policy"),
        "default-src 'none'; frame-ancestors 'none'"
      );
    }
  );

  await t.test(
    "POST /api/orders/[id]/return forwards EXCHANGE + exchange_sku_id + evidence_keys and maps EXCHANGE_OUT_OF_STOCK",
    async () => {
      loaderState.cookieJar.clear();
      loaderState.cookieJar.set(ACCESS_COOKIE, "buyer-jwt");
      loaderState.headers = new Headers(siteHeaders);

      let sentBody = null;
      globalThis.fetch = siteFetchStub(async (u, init) => {
        if (u.endsWith(`/api/v1/orders/${ORDER_ID}/return`) && init.method === "POST") {
          sentBody = JSON.parse(String(init.body));
          return new Response(
            JSON.stringify({ error: { code: "EXCHANGE_OUT_OF_STOCK", message: "out of stock" } }),
            { status: 409, headers: { "Content-Type": "application/json" } }
          );
        }
        throw new Error(`unexpected fetch: ${u}`);
      });

      const req = new Request(
        `http://bach-dang.nexusmart.localhost:3300/api/orders/${ORDER_ID}/return`,
        {
          method: "POST",
          headers: { ...siteHeaders, "content-type": "application/json" },
          body: JSON.stringify({
            reason: "Đổi sang size L vì mặc chật",
            return_type: "EXCHANGE",
            exchange_sku_id: "sku-size-l",
            evidence_keys: [VALID_KEY],
          }),
        }
      );
      const res = await postReturn(req, { params: Promise.resolve({ id: ORDER_ID }) });
      assert.equal(res.status, 409);
      const body = await res.json();
      assert.equal(body.error.code, "EXCHANGE_OUT_OF_STOCK");
      assert.match(body.error.message, /hết hàng/i);
      assert.deepEqual(sentBody, {
        reason: "Đổi sang size L vì mặc chật",
        return_type: "EXCHANGE",
        exchange_sku_id: "sku-size-l",
        evidence_urls: [],
        evidence_keys: [VALID_KEY],
      });
    }
  );

  await t.test(
    "escalate & extra-evidence routes accept evidence_keys validated for order",
    async () => {
      loaderState.cookieJar.clear();
      loaderState.cookieJar.set(ACCESS_COOKIE, "buyer-jwt");
      loaderState.headers = new Headers(siteHeaders);

      const calls = [];
      globalThis.fetch = siteFetchStub(async (u, init) => {
        if (u.endsWith("/api/v1/returns/ret-1") && (init.method ?? "GET") === "GET") {
          return new Response(
            JSON.stringify({
              return_request: {
                id: "ret-1",
                order_id: ORDER_ID,
                shop_id: "shop-1",
                buyer_id: "buyer-1",
                status: "REJECTED",
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (
          u.endsWith("/api/v1/returns/ret-1/escalate") ||
          u.endsWith("/api/v1/returns/ret-1/evidence")
        ) {
          calls.push({ url: u, body: JSON.parse(String(init.body)) });
          return new Response(
            JSON.stringify({
              return_request: { id: "ret-1", order_id: ORDER_ID, status: "ESCALATED" },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        throw new Error(`unexpected fetch: ${u}`);
      });

      const escReq = new Request(
        "http://bach-dang.nexusmart.localhost:3300/api/returns/ret-1/escalate",
        {
          method: "POST",
          headers: { ...siteHeaders, "content-type": "application/json" },
          body: JSON.stringify({
            reason: "Sản phẩm bị lỗi đường may rõ ràng",
            evidence_keys: [VALID_KEY],
          }),
        }
      );
      const escRes = await postEscalate(escReq, { params: Promise.resolve({ id: "ret-1" }) });
      assert.equal(escRes.status, 200);

      const evReq = new Request(
        "http://bach-dang.nexusmart.localhost:3300/api/returns/ret-1/evidence",
        {
          method: "POST",
          headers: { ...siteHeaders, "content-type": "application/json" },
          body: JSON.stringify({
            note: "",
            evidence_keys: [VALID_KEY],
          }),
        }
      );
      const evRes = await postExtraEvidence(evReq, { params: Promise.resolve({ id: "ret-1" }) });
      assert.equal(evRes.status, 200);

      assert.equal(calls.length, 2);
      assert.deepEqual(calls[0].body.evidence_keys, [VALID_KEY]);
      assert.deepEqual(calls[1].body.evidence_keys, [VALID_KEY]);
    }
  );
});
