// BFF route behavioral tests for UC-A05 (return conversation, private evidence proxy, EXCHANGE resolve).
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/admin/returns/a05-routes.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();
const { GET: getConversation } = await import("./[id]/conversation/route.ts");
const { POST: postResolve } = await import("./[id]/resolve/route.ts");
const { GET: getEvidence } = await import("../orders/[id]/evidence/[name]/route.ts");

const HOST = "nexusmart.localhost";
const RETURN_ID = "11111111-2222-4333-8444-555555555555";
const ORDER_ID = "22222222-3333-4444-8555-666666666666";
const VALID_IMG = `${"b".repeat(64)}.webp`;

function makeJwt(role = "cskh") {
  const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(
    JSON.stringify({ sub: "staff-1", role, exp: Math.floor(Date.now() / 1000) + 3600 })
  ).toString("base64url");
  return `${h}.${p}.sig`;
}

function makeReq(pathAndQuery, { method = "GET", role = "cskh", body } = {}) {
  mockState.cookieJar.clear();
  mockState.cookieJar.set("nm_at", makeJwt(role));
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

test("UC-A05: GET /api/admin/returns/[id]/conversation enforces returns.read, forwards pagination, and maps CASE_NOT_OPEN", async () => {
  const origFetch = globalThis.fetch;
  const captured = [];
  let role = "cskh";
  let closedCase = false;

  try {
    globalThis.fetch = async (input) => {
      const url = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      );
      if (url.pathname === "/api/v1/users/me") {
        return jsonRes({ user: { id: "staff-1", role, status: "ACTIVE" } });
      }
      captured.push({ pathname: url.pathname, params: Object.fromEntries(url.searchParams) });
      if (closedCase) {
        return jsonRes({ error: { code: "CASE_NOT_OPEN", message: "closed" } }, 409);
      }
      return jsonRes({
        conversation: { id: "conv-1" },
        items: [
          { id: "m1", sender_id: "u1", sender_role: "buyer", kind: "text", body: "Xin chào" },
        ],
        next_page_token: "tok-2",
        has_more: true,
      });
    };

    // 1. Authorized CSKH reads conversation
    const res = await getConversation(
      makeReq(`/api/admin/returns/${RETURN_ID}/conversation?page_token=tok-1&page_size=25`, {
        role: "cskh",
      }),
      { params: Promise.resolve({ id: RETURN_ID }) }
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const body = await res.json();
    assert.equal(body.items.length, 1);
    assert.equal(body.next_page_token, "tok-2");
    assert.deepEqual(captured[0], {
      pathname: `/api/v1/admin/returns/${RETURN_ID}/conversation`,
      params: { page_token: "tok-1", page_size: "25" },
    });

    // 2. Closed case maps 409 CASE_NOT_OPEN to Vietnamese message
    closedCase = true;
    const closedRes = await getConversation(
      makeReq(`/api/admin/returns/${RETURN_ID}/conversation`, { role: "cskh" }),
      { params: Promise.resolve({ id: RETURN_ID }) }
    );
    assert.equal(closedRes.status, 409);
    const closedBody = await closedRes.json();
    assert.equal(closedBody.error.code, "CASE_NOT_OPEN");
    assert.match(closedBody.error.message, /đã đóng/);

    // 3. Moderator (no returns.read) gets 403 before gateway conversation call
    role = "moderator";
    const beforeCalls = captured.length;
    const denied = await getConversation(
      makeReq(`/api/admin/returns/${RETURN_ID}/conversation`, { role: "moderator" }),
      { params: Promise.resolve({ id: RETURN_ID }) }
    );
    assert.equal(denied.status, 403);
    assert.equal(captured.length, beforeCalls);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("UC-A05: GET /api/admin/orders/[id]/evidence/[name] validates params, enforces returns.read, and sets private headers", async () => {
  const origFetch = globalThis.fetch;
  let gatewayCalls = 0;

  try {
    globalThis.fetch = async (input) => {
      const url = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      );
      if (url.pathname === "/api/v1/users/me") {
        return jsonRes({ user: { id: "staff-1", role: "cskh", status: "ACTIVE" } });
      }
      gatewayCalls += 1;
      return new Response(new Uint8Array([0x52, 0x49, 0x46, 0x46]), {
        status: 200,
        headers: { "Content-Type": "image/webp" },
      });
    };

    const okRes = await getEvidence(
      makeReq(`/api/admin/orders/${ORDER_ID}/evidence/${VALID_IMG}`),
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

    // Invalid extension / traversal -> 404 without hitting gateway
    const badRes = await getEvidence(makeReq(`/api/admin/orders/${ORDER_ID}/evidence/evil.svg`), {
      params: Promise.resolve({ id: ORDER_ID, name: "evil.svg" }),
    });
    assert.equal(badRes.status, 404);
    assert.equal(gatewayCalls, 1);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("UC-A05: POST /api/admin/returns/[id]/resolve forwards EXCHANGE + exchange_sku_id and maps EXCHANGE_OUT_OF_STOCK", async () => {
  const origFetch = globalThis.fetch;
  let capturedBody = null;
  let failOutOfStock = false;

  try {
    globalThis.fetch = async (input, init) => {
      const url = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      );
      if (url.pathname === "/api/v1/users/me") {
        return jsonRes({ user: { id: "staff-1", role: "admin", status: "ACTIVE" } });
      }
      capturedBody = JSON.parse(String(init?.body ?? "{}"));
      if (failOutOfStock) {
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
          replacement_order_id: "33333333-4444-4555-8666-777777777777",
        },
      });
    };

    const res = await postResolve(
      makeReq(`/api/admin/returns/${RETURN_ID}/resolve`, {
        method: "POST",
        role: "admin",
        body: { decision: "EXCHANGE", exchange_sku_id: "sku-02", note: "Đổi size mới" },
      }),
      { params: Promise.resolve({ id: RETURN_ID }) }
    );
    assert.equal(res.status, 200);
    assert.deepEqual(capturedBody, {
      decision: "EXCHANGE",
      note: "Đổi size mới",
      return_fee_bearer: "",
      exchange_sku_id: "sku-02",
    });
    const data = await res.json();
    assert.equal(data.return_request.replacement_order_id, "33333333-4444-4555-8666-777777777777");

    failOutOfStock = true;
    const oosRes = await postResolve(
      makeReq(`/api/admin/returns/${RETURN_ID}/resolve`, {
        method: "POST",
        role: "admin",
        body: { decision: "EXCHANGE", exchange_sku_id: "sku-02", note: "Đổi" },
      }),
      { params: Promise.resolve({ id: RETURN_ID }) }
    );
    assert.equal(oosRes.status, 409);
    const oosBody = await oosRes.json();
    assert.equal(oosBody.error.code, "EXCHANGE_OUT_OF_STOCK");
    assert.match(oosBody.error.message, /hết hàng/i);
  } finally {
    globalThis.fetch = origFetch;
  }
});
