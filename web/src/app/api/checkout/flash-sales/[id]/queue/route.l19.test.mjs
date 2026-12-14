// Route tests for L-19 (R5-bff-01): FLASH_SALE_QUEUE_FULL on POST/GET /api/checkout/flash-sales/[id]/queue.
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test "src/app/api/checkout/flash-sales/[id]/queue/route.l19.test.mjs"
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();

const { POST: postQueue, GET: getQueue } = await import("./route.ts");
const { ACCESS_COOKIE } = await import("@/lib/server/config");
const { publishedSiteHostCache } = await import("@/lib/server/siteLookup");

const SITE_HOST = "shop-qfull.nexusmart.localhost";
const SHOP_ID = "11111111-1111-4111-8111-111111111111";
const SITE_ID = "22222222-2222-4222-8222-222222222222";
const EXPECTED_QUEUE_FULL_MSG = "Hàng chờ Flash Sale đã đầy. Vui lòng thử lại sau ít phút.";

function jsonRes(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...extraHeaders },
  });
}

function makeQueueReq(method) {
  mockState.cookieJar.clear();
  mockState.cookieJar.set(ACCESS_COOKIE, "buyer-jwt");
  const hdrs = new Headers({
    host: SITE_HOST,
    ...(method !== "GET" ? { origin: `http://${SITE_HOST}` } : {}),
  });
  mockState.headers = hdrs;
  return new Request(`http://${SITE_HOST}/api/checkout/flash-sales/fs-1/queue`, {
    method,
    headers: hdrs,
  });
}

async function withFetchMock(handler, fn) {
  const orig = globalThis.fetch;
  publishedSiteHostCache.clear();
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.url;
    return handler(new URL(url), init ?? {});
  };
  try {
    return await fn();
  } finally {
    globalThis.fetch = orig;
    publishedSiteHostCache.clear();
  }
}

const SITE_PAYLOAD = {
  site: { id: SITE_ID, shop_id: SHOP_ID, status: "PUBLISHED", primary_host: SITE_HOST },
  shop: { id: SHOP_ID, name: "Shop A", status: "ACTIVE" },
};

test("R5-bff-01 (L-19): POST and GET /api/checkout/flash-sales/[id]/queue preserve 429 FLASH_SALE_QUEUE_FULL and specific copy", async () => {
  const cases = [
    {
      label: "canonical FLASH_SALE_QUEUE_FULL",
      code: "FLASH_SALE_QUEUE_FULL",
      message: "FLASH_SALE_QUEUE_FULL: Hàng đợi Flash Sale hiện đã đầy. Vui lòng thử lại sau.",
      headers: { "Retry-After": "12" },
    },
    {
      label: "RESOURCE_EXHAUSTED with FLASH_SALE_QUEUE_FULL prefix",
      code: "RESOURCE_EXHAUSTED",
      message: "FLASH_SALE_QUEUE_FULL: Hàng đợi Flash Sale hiện đã đầy. Vui lòng thử lại sau.",
      headers: {},
    },
  ];

  for (const tc of cases) {
    await withFetchMock(
      (u) => {
        if (u.pathname === "/api/v1/sites/by-host") return jsonRes(SITE_PAYLOAD);
        if (u.pathname === "/api/v1/flash-sales/fs-1/queue") {
          return jsonRes(
            { error: { code: tc.code, message: tc.message, trace_id: "trace-qfull" } },
            429,
            tc.headers
          );
        }
        throw new Error(`unexpected fetch ${u.pathname}`);
      },
      async () => {
        const postRes = await postQueue(makeQueueReq("POST"), {
          params: Promise.resolve({ id: "fs-1" }),
        });
        assert.equal(postRes.status, 429, `POST (${tc.label}) must keep HTTP 429`);
        if (tc.headers["Retry-After"]) {
          assert.equal(postRes.headers.get("retry-after"), tc.headers["Retry-After"]);
        }
        const postBody = await postRes.json();
        assert.equal(
          postBody.error.code,
          "FLASH_SALE_QUEUE_FULL",
          `POST (${tc.label}) must preserve FLASH_SALE_QUEUE_FULL code`
        );
        assert.equal(postBody.error.message, EXPECTED_QUEUE_FULL_MSG);
        assert.doesNotMatch(postBody.error.message, /quá nhanh/i);

        const getRes = await getQueue(makeQueueReq("GET"), {
          params: Promise.resolve({ id: "fs-1" }),
        });
        assert.equal(getRes.status, 429, `GET (${tc.label}) must keep HTTP 429`);
        const getBody = await getRes.json();
        assert.equal(
          getBody.error.code,
          "FLASH_SALE_QUEUE_FULL",
          `GET (${tc.label}) must preserve FLASH_SALE_QUEUE_FULL code`
        );
        assert.equal(getBody.error.message, EXPECTED_QUEUE_FULL_MSG);
        assert.doesNotMatch(getBody.error.message, /quá nhanh/i);
      }
    );
  }
});

test("R5-bff-01 regression: generic 429 RATE_LIMITED / RATE_LIMIT_EXCEEDED and 409 FLASH_SALE_NOT_ACTIVE keep existing behavior", async () => {
  for (const gwCode of ["RATE_LIMITED", "RATE_LIMIT_EXCEEDED"]) {
    await withFetchMock(
      (u) => {
        if (u.pathname === "/api/v1/sites/by-host") return jsonRes(SITE_PAYLOAD);
        if (u.pathname === "/api/v1/flash-sales/fs-1/queue") {
          return jsonRes(
            { error: { code: gwCode, message: "too many requests", trace_id: "trace-rl" } },
            429,
            { "Retry-After": "9" }
          );
        }
        throw new Error(`unexpected fetch ${u.pathname}`);
      },
      async () => {
        const res = await postQueue(makeQueueReq("POST"), {
          params: Promise.resolve({ id: "fs-1" }),
        });
        assert.equal(res.status, 429);
        assert.equal(res.headers.get("retry-after"), "9");
        const body = await res.json();
        assert.equal(body.error.code, "RATE_LIMITED");
        assert.match(body.error.message, /9 giây/);
      }
    );
  }

  await withFetchMock(
    (u) => {
      if (u.pathname === "/api/v1/sites/by-host") return jsonRes(SITE_PAYLOAD);
      if (u.pathname === "/api/v1/flash-sales/fs-1/queue") {
        return jsonRes(
          {
            error: {
              code: "FLASH_SALE_NOT_ACTIVE",
              message: "FLASH_SALE_NOT_ACTIVE: flash sale is not active",
            },
          },
          409
        );
      }
      throw new Error(`unexpected fetch ${u.pathname}`);
    },
    async () => {
      const res = await postQueue(makeQueueReq("POST"), {
        params: Promise.resolve({ id: "fs-1" }),
      });
      assert.equal(res.status, 409);
      const body = await res.json();
      assert.equal(body.error.code, "FLASH_SALE_NOT_ACTIVE");
      assert.equal(body.error.message, "Chương trình Flash Sale chưa bắt đầu hoặc đã kết thúc.");
    }
  );
});
