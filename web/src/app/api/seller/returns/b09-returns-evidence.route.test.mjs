// BFF route behavioral tests for UC-B09 (seller EXCHANGE respond + private order evidence proxy).
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/seller/returns/b09-returns-evidence.route.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();
const { POST: postRespond } = await import("./[id]/respond/route.ts");
const { GET: getSellerEvidence } = await import("../orders/[id]/evidence/[name]/route.ts");

const HOST = "nexusmart.localhost";
const SHOP_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SELLER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const RETURN_ID = "11111111-2222-4333-8444-555555555555";
const ORDER_ID = "22222222-3333-4444-8555-666666666666";
const VALID_IMG = `${"c".repeat(64)}.webp`;
const VALID_KEY = `evidence/${ORDER_ID}/${VALID_IMG}`;

function makeJwt(role = "seller", shopId = SHOP_ID) {
  const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(
    JSON.stringify({
      sub: SELLER_ID,
      role,
      ...(shopId ? { shop_id: shopId } : {}),
      exp: Math.floor(Date.now() / 1000) + 3600,
    })
  ).toString("base64url");
  return `${h}.${p}.sig`;
}

function makeReq(pathAndQuery, { method = "GET", role = "seller", shopId = SHOP_ID, body } = {}) {
  mockState.cookieJar.clear();
  mockState.cookieJar.set("nm_at", makeJwt(role, shopId));
  const reqHeaders = new Headers({
    host: HOST,
    ...(method !== "GET" ? { origin: `http://${HOST}`, "content-type": "application/json" } : {}),
  });
  mockState.headers = reqHeaders;
  const rawUrl = `http://${HOST}${pathAndQuery}`;
  const req = new Request(rawUrl, {
    method,
    headers: reqHeaders,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  Object.defineProperty(req, "nextUrl", { value: new URL(rawUrl) });
  return req;
}

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("UC-B09: POST /api/seller/returns/[id]/respond forwards EXCHANGE, exchange_sku_id, evidence_keys and maps 409 EXCHANGE_OUT_OF_STOCK", async () => {
  const origFetch = globalThis.fetch;
  let capturedBody = null;
  let simulateOos = false;

  try {
    globalThis.fetch = async (input, init) => {
      const url = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      );
      if (url.pathname === "/api/v1/users/me") {
        return jsonRes({
          user: { id: SELLER_ID, role: "seller", shop_id: SHOP_ID, status: "ACTIVE" },
        });
      }
      capturedBody = JSON.parse(String(init?.body ?? "{}"));
      if (simulateOos) {
        return jsonRes(
          { error: { code: "EXCHANGE_OUT_OF_STOCK", message: "EXCHANGE_OUT_OF_STOCK: out" } },
          409
        );
      }
      return jsonRes({
        return_request: {
          id: RETURN_ID,
          order_id: ORDER_ID,
          status: "EXCHANGED",
          return_type: "EXCHANGE",
          exchange_sku_id: "sku-new-1",
          replacement_order_id: "33333333-4444-4555-8666-777777777777",
        },
      });
    };

    const res = await postRespond(
      makeReq(`/api/seller/returns/${RETURN_ID}/respond`, {
        method: "POST",
        body: {
          decision: "EXCHANGE",
          note: "Chấp nhận đổi phân loại mới",
          exchange_sku_id: "sku-new-1",
          evidence_keys: [VALID_KEY],
        },
      }),
      { params: Promise.resolve({ id: RETURN_ID }) }
    );
    assert.equal(res.status, 200);
    assert.deepEqual(capturedBody, {
      decision: "EXCHANGE",
      note: "Chấp nhận đổi phân loại mới",
      evidence_urls: [],
      evidence_keys: [VALID_KEY],
      exchange_sku_id: "sku-new-1",
    });
    const body = await res.json();
    assert.equal(body.return_request.status, "EXCHANGED");
    assert.equal(body.return_request.replacement_order_id, "33333333-4444-4555-8666-777777777777");

    // Out-of-stock 409 maps cleanly to Vietnamese guidance
    simulateOos = true;
    const oosRes = await postRespond(
      makeReq(`/api/seller/returns/${RETURN_ID}/respond`, {
        method: "POST",
        body: { decision: "EXCHANGE", exchange_sku_id: "sku-new-1" },
      }),
      { params: Promise.resolve({ id: RETURN_ID }) }
    );
    assert.equal(oosRes.status, 409);
    const oosBody = await oosRes.json();
    assert.equal(oosBody.error.code, "EXCHANGE_OUT_OF_STOCK");
    assert.match(oosBody.error.message, /hết hàng/i);

    // Invalid evidence_keys rejected with 400 before hitting gateway
    const badRes = await postRespond(
      makeReq(`/api/seller/returns/${RETURN_ID}/respond`, {
        method: "POST",
        body: { decision: "EXCHANGE", evidence_keys: ["../secret.png"] },
      }),
      { params: Promise.resolve({ id: RETURN_ID }) }
    );
    assert.equal(badRes.status, 400);
    const badBody = await badRes.json();
    assert.equal(badBody.error.code, "INVALID_EVIDENCE_KEYS");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("UC-B09: GET /api/seller/orders/[id]/evidence/[name] enforces seller session, strict regex, and private headers", async () => {
  const origFetch = globalThis.fetch;
  let gatewayCalls = 0;
  let sessionRole = "seller";

  try {
    globalThis.fetch = async (input) => {
      const url = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      );
      if (url.pathname === "/api/v1/users/me") {
        return jsonRes({
          user: {
            id: SELLER_ID,
            role: sessionRole,
            shop_id: sessionRole === "seller" ? SHOP_ID : "",
            status: "ACTIVE",
          },
        });
      }
      if (url.pathname === "/api/v1/shops/me") {
        return jsonRes({ shop: null }, 404);
      }
      gatewayCalls += 1;
      assert.equal(url.pathname, `/api/v1/orders/${ORDER_ID}/evidence/${VALID_IMG}`);
      return new Response(new Uint8Array([0x52, 0x49, 0x46, 0x46]), {
        status: 200,
        headers: { "Content-Type": "image/webp", "Content-Length": "4" },
      });
    };

    // 1. Authorized seller streams private image inline with private, no-store headers
    const okRes = await getSellerEvidence(
      makeReq(`/api/seller/orders/${ORDER_ID}/evidence/${VALID_IMG}`),
      { params: Promise.resolve({ id: ORDER_ID, name: VALID_IMG }) }
    );
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get("content-type"), "image/webp");
    assert.equal(okRes.headers.get("cache-control"), "private, no-store");
    assert.equal(okRes.headers.get("x-content-type-options"), "nosniff");
    assert.equal(
      okRes.headers.get("content-security-policy"),
      "default-src 'none'; frame-ancestors 'none'"
    );
    assert.equal(okRes.headers.get("content-disposition"), `inline; filename="${VALID_IMG}"`);
    assert.equal(gatewayCalls, 1);

    // 2. Download mode uses attachment disposition
    const dlRes = await getSellerEvidence(
      makeReq(`/api/seller/orders/${ORDER_ID}/evidence/${VALID_IMG}?download=1`),
      { params: Promise.resolve({ id: ORDER_ID, name: VALID_IMG }) }
    );
    assert.equal(dlRes.status, 200);
    assert.equal(dlRes.headers.get("content-disposition"), `attachment; filename="${VALID_IMG}"`);
    assert.equal(gatewayCalls, 2);

    // 3. Invalid filename fails closed with 404 before calling gateway
    const badName = await getSellerEvidence(
      makeReq(`/api/seller/orders/${ORDER_ID}/evidence/not-sha256.svg`),
      { params: Promise.resolve({ id: ORDER_ID, name: "not-sha256.svg" }) }
    );
    assert.equal(badName.status, 404);
    assert.equal(gatewayCalls, 2);

    // 4. Non-seller role gets 403 before calling gateway
    sessionRole = "buyer";
    const denied = await getSellerEvidence(
      makeReq(`/api/seller/orders/${ORDER_ID}/evidence/${VALID_IMG}`, {
        role: "buyer",
        shopId: "",
      }),
      { params: Promise.resolve({ id: ORDER_ID, name: VALID_IMG }) }
    );
    assert.equal(denied.status, 403);
    assert.equal(gatewayCalls, 2);
  } finally {
    globalThis.fetch = origFetch;
  }
});
