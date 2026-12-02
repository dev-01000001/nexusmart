// Route tests for GET & DELETE /api/search/history (Item 26 / UC-B12).
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/search/history/route.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();

const { DELETE, GET } = await import("./route.ts");

const SITE_HOST = "shop-gom.nexusmart.localhost";
const SHOP_ID = "11111111-1111-4111-8111-111111111111";
const SPOOFED_SHOP_ID = "99999999-9999-4999-8999-999999999999";

function makeFakeAccessToken() {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({ sub: "buyer-1", role: "buyer", exp: Math.floor(Date.now() / 1000) + 3600 })
  ).toString("base64url");
  return `${header}.${payload}.sig`;
}

function makeReq(method, path = "/api/search/history", { withSession = true } = {}) {
  mockState.cookieJar.clear();
  if (withSession) {
    mockState.cookieJar.set("nm_at", makeFakeAccessToken());
  }
  const reqHeaders = new Headers({
    host: SITE_HOST,
    origin: `http://${SITE_HOST}`,
  });
  mockState.headers = reqHeaders;
  const req = new Request(`http://${SITE_HOST}${path}`, {
    method,
    headers: reqHeaders,
  });
  Object.defineProperty(req, "nextUrl", { value: new URL(req.url) });
  return req;
}

function installFetchMock(onHistoryCall) {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("/api/v1/sites/by-host")) {
      return new Response(
        JSON.stringify({
          site: { id: "site-gom", shop_id: SHOP_ID, status: "PUBLISHED" },
          shop: { status: "ACTIVE" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("/api/v1/search/history")) {
      return onHistoryCall(new URL(url), init);
    }
    throw new Error(`Unexpected upstream URL: ${url}`);
  };
  return () => {
    globalThis.fetch = origFetch;
  };
}

test("GET /api/search/history returns empty list for guests without hitting gateway, and forwards JWT with Host shop_id (ignoring client shop_id)", async () => {
  const calls = [];
  const restore = installFetchMock((url, init) => {
    calls.push({
      url: url.toString(),
      searchParams: url.searchParams,
      method: init?.method,
      auth: init?.headers?.Authorization,
    });
    return new Response(
      JSON.stringify({
        items: [
          { id: "h-1", query: "  bình gốm  ", created_at: "2026-12-01T10:00:00Z" },
          { id: "h-2", query: "   ", created_at: "2026-12-01T09:00:00Z" },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  });

  try {
    const guestRes = await GET(makeReq("GET", "/api/search/history", { withSession: false }));
    assert.equal(guestRes.status, 200);
    assert.deepEqual(await guestRes.json(), { items: [] });
    assert.equal(calls.length, 0);

    const buyerRes = await GET(
      makeReq("GET", `/api/search/history?limit=6&shop_id=${SPOOFED_SHOP_ID}`, {
        withSession: true,
      })
    );
    assert.equal(buyerRes.status, 200);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].searchParams.get("limit"), "6");
    assert.equal(calls[0].searchParams.get("shop_id"), SHOP_ID);
    assert.ok(String(calls[0].auth).startsWith("Bearer "));
    assert.deepEqual(await buyerRes.json(), {
      items: [{ id: "h-1", query: "bình gốm", created_at: "2026-12-01T10:00:00Z" }],
    });
  } finally {
    restore();
  }
});

test("DELETE /api/search/history enforces session and forwards Host shop_id (ignoring client shop_id)", async () => {
  const calls = [];
  const restore = installFetchMock((url, init) => {
    calls.push({
      method: init?.method,
      pathname: url.pathname,
      shopId: url.searchParams.get("shop_id"),
    });
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });

  try {
    const unauth = await DELETE(makeReq("DELETE", "/api/search/history", { withSession: false }));
    assert.equal(unauth.status, 401);
    assert.equal(calls.length, 0);

    const okRes = await DELETE(
      makeReq("DELETE", `/api/search/history?shop_id=${SPOOFED_SHOP_ID}`, { withSession: true })
    );
    assert.equal(okRes.status, 200);
    assert.deepEqual(await okRes.json(), { ok: true });
    assert.deepEqual(calls, [
      { method: "DELETE", pathname: "/api/v1/search/history", shopId: SHOP_ID },
    ]);
  } finally {
    restore();
  }
});
