// Route tests for GET/POST/DELETE /api/auth/shop-follow (UC-B21).
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/auth/shop-follow/route.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();
const { GET, POST, DELETE } = await import("./route.ts");

const SITE_HOST = "gom-men-lam.nexusmart.localhost";
const ROOT_HOST = "nexusmart.localhost";
const SHOP_ID = "11111111-1111-4111-8111-111111111111";

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeReq(method, { host = SITE_HOST, origin = `http://${host}`, authed = false } = {}) {
  mockState.cookieJar.clear();
  if (authed) {
    mockState.cookieJar.set("nm_at", "buyer-jwt");
  }
  const headers = new Headers({ host });
  if (method !== "GET" && origin) headers.set("origin", origin);
  mockState.headers = headers;
  return new Request(`http://${host}/api/auth/shop-follow`, { method, headers });
}

function installGatewayMock(handler) {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (rawUrl, init) => {
    const url = new URL(String(rawUrl));
    if (url.pathname === "/api/v1/sites/by-host") {
      const host = url.searchParams.get("host");
      if (host === SITE_HOST) {
        return jsonRes({
          site: { id: "site-1", shop_id: SHOP_ID, status: "PUBLISHED", primary_host: SITE_HOST },
          shop: { id: SHOP_ID, status: "ACTIVE" },
        });
      }
      return jsonRes({ error: { code: "NOT_FOUND" } }, 404);
    }
    return handler(url, init);
  };
  return () => {
    globalThis.fetch = origFetch;
  };
}

test("UC-B21: /api/auth/shop-follow returns 404 on root host and enforces session/CSRF on write", async () => {
  const restore = installGatewayMock(() => {
    throw new Error("should not hit follow upstream");
  });
  try {
    // Root host -> 404
    const rootRes = await GET(makeReq("GET", { host: ROOT_HOST }));
    assert.equal(rootRes.status, 404);

    // Unauthenticated POST -> 401
    const unauthPost = await POST(makeReq("POST", { authed: false }));
    assert.equal(unauthPost.status, 401);

    // Cross-origin CSRF -> 403
    const csrfPost = await POST(
      makeReq("POST", { authed: true, origin: "https://evil.example.com" })
    );
    assert.equal(csrfPost.status, 403);
  } finally {
    restore();
  }
});

test("UC-B21: /api/auth/shop-follow GET/POST/DELETE proxy strictly to Host-derived shopId", async () => {
  const calls = [];
  const restore = installGatewayMock((url, init) => {
    calls.push({
      method: (init?.method ?? "GET").toUpperCase(),
      path: url.pathname,
      auth: init?.headers?.Authorization ?? "",
    });
    if (url.pathname === `/api/v1/shops/${SHOP_ID}/follow`) {
      const m = (init?.method ?? "GET").toUpperCase();
      if (m === "GET") {
        return jsonRes({ following: false, follower_count: 42 });
      }
      if (m === "POST") {
        return jsonRes({ following: true, follower_count: 43 });
      }
      if (m === "DELETE") {
        return jsonRes({ following: false, follower_count: 42 });
      }
    }
    return jsonRes({ error: { code: "NOT_FOUND" } }, 404);
  });

  try {
    const getRes = await GET(makeReq("GET", { authed: false }));
    assert.equal(getRes.status, 200);
    assert.deepEqual(await getRes.json(), { following: false, follower_count: 42 });

    const postRes = await POST(makeReq("POST", { authed: true }));
    assert.equal(postRes.status, 200);
    assert.deepEqual(await postRes.json(), { following: true, follower_count: 43 });

    const delRes = await DELETE(makeReq("DELETE", { authed: true }));
    assert.equal(delRes.status, 200);
    assert.deepEqual(await delRes.json(), { following: false, follower_count: 42 });

    assert.equal(calls.length, 3);
    assert.equal(calls[0].path, `/api/v1/shops/${SHOP_ID}/follow`);
    assert.equal(calls[1].auth, "Bearer buyer-jwt");
    assert.equal(calls[2].method, "DELETE");
  } finally {
    restore();
  }
});
