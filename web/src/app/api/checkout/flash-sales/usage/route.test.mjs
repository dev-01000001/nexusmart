// Route tests for GET /api/checkout/flash-sales/usage (L-27): per-buyer Flash Sale remaining limit.
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/checkout/flash-sales/usage/route.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader({ readOnlyCookies: true });

const SITE_HOST = "shop-a.nexusmart.localhost";
const ROOT_HOST = "nexusmart.localhost";
const SHOP_A_ID = "shop-a";
const SHOP_B_ID = "shop-b";

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeGetReq(path, { host = SITE_HOST, accessToken = "" } = {}) {
  mockState.cookieJar.clear();
  if (accessToken) {
    mockState.cookieJar.set("nm_at", accessToken);
  }
  const reqHeaders = new Headers({ host, origin: `http://${host}` });
  mockState.headers = reqHeaders;
  return new Request(`http://${host}${path}`, { method: "GET", headers: reqHeaders });
}

function makeSiteLookupResponse() {
  return jsonRes({
    site: {
      id: "site-a",
      shop_id: SHOP_A_ID,
      status: "PUBLISHED",
      primary_host: SITE_HOST,
    },
    shop: { id: SHOP_A_ID, status: "ACTIVE" },
  });
}

test("L-27 GET /api/checkout/flash-sales/usage returns { items: [] } when unauthenticated without calling gateway flash-sales", async (t) => {
  const { GET } = await import("./route.ts");
  const origFetch = globalThis.fetch;
  let flashSalesCalls = 0;

  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    if (url.pathname === "/api/v1/sites/by-host") {
      return makeSiteLookupResponse();
    }
    if (url.pathname === "/api/v1/flash-sales") {
      flashSalesCalls += 1;
      return jsonRes({ flash_sales: [] });
    }
    throw new Error(`Unexpected upstream call: ${url.pathname}`);
  };
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  const res = await GET(makeGetReq("/api/checkout/flash-sales/usage"), {});
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.deepEqual(await res.json(), { items: [] });
  assert.equal(flashSalesCalls, 0);
});

test("L-27 GET /api/checkout/flash-sales/usage returns 200 { items: [] } on stale/unauthenticated gateway response", async (t) => {
  const { GET } = await import("./route.ts");
  const origFetch = globalThis.fetch;

  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    if (url.pathname === "/api/v1/sites/by-host") {
      return makeSiteLookupResponse();
    }
    if (url.pathname === "/api/v1/flash-sales") {
      return jsonRes(
        { error: { code: "UNAUTHENTICATED", message: "invalid or expired access token" } },
        401
      );
    }
    throw new Error(`Unexpected upstream call: ${url.pathname}`);
  };
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  const res = await GET(
    makeGetReq("/api/checkout/flash-sales/usage", { accessToken: "expired-jwt" }),
    {}
  );
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.deepEqual(await res.json(), { items: [] });
});

test("L-27 GET /api/checkout/flash-sales/usage ignores client shop_id, drops foreign-shop/ended/unapproved/unlimited items, and returns usage", async (t) => {
  const { GET } = await import("./route.ts");
  const origFetch = globalThis.fetch;
  const flashSaleRequests = [];

  globalThis.fetch = async (rawUrl, init) => {
    const url = new URL(String(rawUrl));
    if (url.pathname === "/api/v1/sites/by-host") {
      return makeSiteLookupResponse();
    }
    if (url.pathname === "/api/v1/flash-sales") {
      flashSaleRequests.push({
        params: Object.fromEntries(url.searchParams.entries()),
        authorization:
          init?.headers instanceof Headers
            ? init.headers.get("authorization")
            : (init?.headers?.Authorization ?? init?.headers?.authorization ?? null),
      });
      return jsonRes({
        flash_sales: [
          {
            id: "fs-live",
            name: "Flash Sale đang diễn ra",
            status: "ACTIVE",
            items: [
              {
                id: "fsi-a-exhausted",
                flash_sale_id: "fs-live",
                shop_id: SHOP_A_ID,
                sku_id: "sku-a-1",
                flash_price_vnd: 149000,
                original_price_vnd: 199000,
                total_slots: 20,
                remaining_slots: 12,
                per_user_limit: 1,
                user_used_count: 1,
                user_remaining: 0,
                status: "APPROVED",
              },
              {
                id: "fsi-a-remaining",
                flash_sale_id: "fs-live",
                shop_id: SHOP_A_ID,
                sku_id: "sku-a-2",
                flash_price_vnd: 249000,
                original_price_vnd: 299000,
                total_slots: 20,
                remaining_slots: 10,
                per_user_limit: 3,
                user_used_count: 1,
                user_remaining: 2,
                status: "APPROVED",
              },
              {
                id: "fsi-a-unlimited",
                flash_sale_id: "fs-live",
                shop_id: SHOP_A_ID,
                sku_id: "sku-a-3",
                flash_price_vnd: 99000,
                original_price_vnd: 149000,
                total_slots: 20,
                remaining_slots: 10,
                per_user_limit: 0,
                user_used_count: 2,
                status: "APPROVED",
              },
              {
                id: "fsi-a-pending",
                flash_sale_id: "fs-live",
                shop_id: SHOP_A_ID,
                sku_id: "sku-a-4",
                flash_price_vnd: 99000,
                original_price_vnd: 149000,
                total_slots: 20,
                remaining_slots: 10,
                per_user_limit: 1,
                user_used_count: 1,
                user_remaining: 0,
                status: "PENDING",
              },
              {
                id: "fsi-b-foreign",
                flash_sale_id: "fs-live",
                shop_id: SHOP_B_ID,
                sku_id: "sku-b-1",
                flash_price_vnd: 89000,
                original_price_vnd: 129000,
                total_slots: 10,
                remaining_slots: 5,
                per_user_limit: 1,
                user_used_count: 1,
                user_remaining: 0,
                status: "APPROVED",
              },
            ],
          },
          {
            id: "fs-ended",
            name: "Flash Sale đã kết thúc",
            status: "ENDED",
            items: [
              {
                id: "fsi-a-ended",
                flash_sale_id: "fs-ended",
                shop_id: SHOP_A_ID,
                sku_id: "sku-a-ended",
                flash_price_vnd: 119000,
                original_price_vnd: 179000,
                total_slots: 10,
                remaining_slots: 2,
                per_user_limit: 1,
                user_used_count: 1,
                user_remaining: 0,
                status: "APPROVED",
              },
            ],
          },
        ],
      });
    }
    throw new Error(`Unexpected upstream call: ${url.pathname}`);
  };
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  const res = await GET(
    makeGetReq(`/api/checkout/flash-sales/usage?shop_id=${SHOP_B_ID}`, {
      accessToken: "buyer-valid-jwt",
    }),
    {}
  );
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.deepEqual(await res.json(), {
    items: [
      { id: "fsi-a-exhausted", user_used_count: 1, user_remaining: 0 },
      { id: "fsi-a-remaining", user_used_count: 1, user_remaining: 2 },
    ],
  });

  assert.equal(flashSaleRequests.length, 1);
  assert.equal(flashSaleRequests[0].params.shop_id, SHOP_A_ID);
  assert.equal(flashSaleRequests[0].params.include_upcoming, "false");
  assert.equal(flashSaleRequests[0].authorization, "Bearer buyer-valid-jwt");
});

test("L-27 /api/checkout/flash-sales/usage is allowed on site hosts and blocked on root host", async () => {
  const { GET } = await import("./route.ts");
  const { isBlockedSitePath, isBuyerApiPath, isSiteApiPath } =
    await import("../../../../../lib/site/host.ts");

  assert.equal(isSiteApiPath("/api/checkout/flash-sales/usage"), true);
  assert.equal(isBlockedSitePath("/api/checkout/flash-sales/usage"), false);
  assert.equal(isBuyerApiPath("/api/checkout/flash-sales/usage"), true);

  const rootRes = await GET(
    makeGetReq("/api/checkout/flash-sales/usage", {
      host: ROOT_HOST,
      accessToken: "buyer-valid-jwt",
    }),
    {}
  );
  assert.equal(rootRes.status, 404);
});
