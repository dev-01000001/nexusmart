// Unit tests for GET /api/shops/me BFF route (qa-buyer-02).
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/shops/me/route.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const { cookieJar } = setupRouteTestLoader();

const { GET } = await import("./route.ts");

test("GET /api/shops/me returns 200 { shop: null } instead of 404 when buyer has no shop", async () => {
  const origFetch = globalThis.fetch;
  cookieJar.clear();
  cookieJar.set("nm_at", "test-access-token");

  globalThis.fetch = async (url) => {
    const pathname = new URL(String(url)).pathname;
    assert.equal(pathname, "/api/v1/shops/me");
    return new Response(
      JSON.stringify({ error: { code: "NOT_FOUND", message: "shop not found" } }),
      { status: 404, headers: { "content-type": "application/json" } }
    );
  };

  try {
    const res = await GET(new Request("http://localhost/api/shops/me"));
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body, { shop: null });
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("GET /api/shops/me returns 200 { shop } when onboarding buyer has a pending shop", async () => {
  const origFetch = globalThis.fetch;
  cookieJar.clear();
  cookieJar.set("nm_at", "test-access-token");

  globalThis.fetch = async () =>
    new Response(JSON.stringify({ shop: { id: "shop-pending-1", status: "PENDING_APPROVAL" } }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });

  try {
    const res = await GET(new Request("http://localhost/api/shops/me"));
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body, { shop: { id: "shop-pending-1", status: "PENDING_APPROVAL" } });
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("GET /api/shops/me returns 401 when session cookie is absent", async () => {
  cookieJar.clear();
  const res = await GET(new Request("http://localhost/api/shops/me"));
  assert.equal(res.status, 401);
});
