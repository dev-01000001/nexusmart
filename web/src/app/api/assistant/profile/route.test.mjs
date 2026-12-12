// Route tests for GET /api/assistant/profile (public assistant profile BFF).
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/assistant/profile/route.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();

const { GET } = await import("./route.ts");

function makeReq(queryString, host = "gom-men-lam.nexusmart.localhost") {
  mockState.cookieJar.clear();
  const reqHeaders = new Headers({ host });
  mockState.headers = reqHeaders;
  const rawUrl = `http://${host}/api/assistant/profile${queryString}`;
  const req = new Request(rawUrl, { method: "GET", headers: reqHeaders });
  Object.defineProperty(req, "nextUrl", { value: new URL(rawUrl) });
  return req;
}

test("GET /api/assistant/profile validates shop_id, sets no-store, and whitelists only 4 public fields", async () => {
  const origFetch = globalThis.fetch;
  let seenUrl = "";
  let seenAuthHeader = null;

  globalThis.fetch = async (url, init) => {
    seenUrl = String(url);
    seenAuthHeader = init?.headers?.Authorization ?? init?.headers?.authorization ?? null;
    return new Response(
      JSON.stringify({
        enabled: true,
        display_name: "Trợ lý Gốm Xinh",
        greeting: "Xin chào, cửa hàng sẵn sàng hỗ trợ bạn.",
        starter_prompts: ["Bộ ấm trà nào bán chạy?", "Chính sách đổi trả"],
        // Sensitive fields that MUST NOT leak through public BFF:
        knowledge: [{ id: "k1", question: "bí mật", answer: "nội bộ" }],
        handoff_custom_topics: ["VIP"],
        daily_cost_limit_vnd: 50000,
        knowledge_disabled_by_admin: true,
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  };

  try {
    // Missing or unsafe shop_id -> 400
    for (const badQs of ["", "?shop_id=", "?shop_id=../etc", "?shop_id=bad%20shop"]) {
      const badRes = await GET(makeReq(badQs));
      assert.equal(badRes.status, 400, `expected 400 for ${badQs}`);
      const badBody = await badRes.json();
      assert.equal(badBody.error?.code, "INVALID_SHOP_ID");
    }

    // Valid shop_id -> 200 with Cache-Control: no-store and strictly 4 public fields
    const okRes = await GET(makeReq("?shop_id=shop-gom-1"));
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get("cache-control"), "no-store");
    assert.ok(seenUrl.endsWith("/api/v1/assistant/shops/shop-gom-1/profile"), seenUrl);
    assert.equal(seenAuthHeader, null);

    const body = await okRes.json();
    assert.deepEqual(body, {
      enabled: true,
      display_name: "Trợ lý Gốm Xinh",
      greeting: "Xin chào, cửa hàng sẵn sàng hỗ trợ bạn.",
      starter_prompts: ["Bộ ấm trà nào bán chạy?", "Chính sách đổi trả"],
    });
    assert.equal("knowledge" in body, false);
    assert.equal("handoff_custom_topics" in body, false);
    assert.equal("daily_cost_limit_vnd" in body, false);
    assert.equal("knowledge_disabled_by_admin" in body, false);
  } finally {
    globalThis.fetch = origFetch;
  }
});
