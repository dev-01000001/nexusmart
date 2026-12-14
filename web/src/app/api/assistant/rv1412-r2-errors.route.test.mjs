// Route tests for round-2 R4-ai-09 on Buyer AI Assistant BFF routes:
// 429 SHOP_BUDGET_EXCEEDED (canonical & prefixed) and 400 GUARDRAIL_BLOCKED reach buyer callers
// with specific code and Vietnamese copy across chat, handoff, feedback, and profile routes.
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/assistant/rv1412-r2-errors.route.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();

const chatRoute = await import("./chat/route.ts");
const handoffRoute = await import("./handoff/route.ts");
const feedbackRoute = await import("./feedback/route.ts");
const profileRoute = await import("./profile/route.ts");
const { ACCESS_COOKIE } = await import("@/lib/server/config");
const { publishedSiteHostCache } = await import("@/lib/server/siteLookup");

const SITE_HOST = "shop-ai-r2.nexusmart.localhost";
const SHOP_ID = "11111111-1111-4111-8111-111111111111";
const SITE_ID = "22222222-2222-4222-8222-222222222222";

const EXPECTED_BUYER_SHOP_BUDGET_MSG =
  "Trợ lý AI của cửa hàng tạm ngừng trong hôm nay. Bạn có thể nhắn tin cho cửa hàng.";
const EXPECTED_GUARDRAIL_MSG = "Nội dung có từ ngữ không được phép. Vui lòng sửa lại rồi thử lại.";

function makeFakeJwt() {
  const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(
    JSON.stringify({ sub: "buyer-1", role: "buyer", exp: Math.floor(Date.now() / 1000) + 3600 })
  ).toString("base64url");
  return `${h}.${p}.sig`;
}

function jsonResponse(payload, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json", ...extraHeaders },
  });
}

function makePostReq(path, body) {
  mockState.cookieJar.clear();
  mockState.cookieJar.set(ACCESS_COOKIE, makeFakeJwt());
  const headers = new Headers({
    host: SITE_HOST,
    origin: `http://${SITE_HOST}`,
    "content-type": "application/json",
  });
  mockState.headers = headers;
  return new Request(`http://${SITE_HOST}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

function makeProfileGetReq() {
  mockState.cookieJar.clear();
  const headers = new Headers({ host: SITE_HOST });
  mockState.headers = headers;
  const rawUrl = `http://${SITE_HOST}/api/assistant/profile?shop_id=${SHOP_ID}`;
  const req = new Request(rawUrl, { method: "GET", headers });
  Object.defineProperty(req, "nextUrl", { value: new URL(rawUrl) });
  return req;
}

async function withBuyerUpstream(handler, fn) {
  const origFetch = globalThis.fetch;
  publishedSiteHostCache.clear();
  globalThis.fetch = async (input, init) => {
    const url = new URL(
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url
    );
    if (url.pathname === "/api/v1/sites/by-host") {
      return jsonResponse({
        site: { id: SITE_ID, shop_id: SHOP_ID, status: "PUBLISHED", primary_host: SITE_HOST },
        shop: { id: SHOP_ID, status: "ACTIVE" },
      });
    }
    return handler(url, init ?? {});
  };
  try {
    return await fn();
  } finally {
    globalThis.fetch = origFetch;
    publishedSiteHostCache.clear();
  }
}

test("R4-ai-09 (round 2): buyer assistant routes preserve 429 SHOP_BUDGET_EXCEEDED + Retry-After and 400 GUARDRAIL_BLOCKED", async () => {
  const routes = [
    {
      name: "POST /api/assistant/chat",
      call: () =>
        chatRoute.POST(
          makePostReq("/api/assistant/chat", {
            messages: [{ role: "user", content: "Áo này còn hàng không?" }],
          })
        ),
    },
    {
      name: "POST /api/assistant/handoff",
      call: () =>
        handoffRoute.POST(
          makePostReq("/api/assistant/handoff", {
            reason: "Cần gặp nhân viên",
            messages: [{ role: "user", content: "Hỗ trợ đơn hàng" }],
          })
        ),
    },
    {
      name: "POST /api/assistant/feedback",
      call: () =>
        feedbackRoute.POST(
          makePostReq("/api/assistant/feedback", {
            conversation_id: "conv-1",
            message_id: "msg-1",
            helpful: true,
          })
        ),
    },
    {
      name: "GET /api/assistant/profile",
      call: () => profileRoute.GET(makeProfileGetReq()),
    },
  ];

  // 1. 429 SHOP_BUDGET_EXCEEDED (canonical & RESOURCE_EXHAUSTED prefixed)
  for (const gwErr of [
    {
      code: "SHOP_BUDGET_EXCEEDED",
      message: "SHOP_BUDGET_EXCEEDED: Trợ lý AI của cửa hàng tạm ngừng trong hôm nay.",
    },
    {
      code: "RESOURCE_EXHAUSTED",
      message: "SHOP_BUDGET_EXCEEDED: Trợ lý AI của cửa hàng tạm ngừng trong hôm nay.",
    },
  ]) {
    await withBuyerUpstream(
      () => jsonResponse({ error: gwErr }, 429, { "Retry-After": "1200" }),
      async () => {
        for (const r of routes) {
          const res = await r.call();
          assert.equal(res.status, 429, `${r.name} (${gwErr.code})`);
          assert.equal(res.headers.get("retry-after"), "1200", `${r.name} (${gwErr.code})`);
          const body = await res.json();
          assert.equal(body.error.code, "SHOP_BUDGET_EXCEEDED", `${r.name} (${gwErr.code})`);
          assert.equal(
            body.error.message,
            EXPECTED_BUYER_SHOP_BUDGET_MSG,
            `${r.name} (${gwErr.code})`
          );
        }
      }
    );
  }

  // 2. 400 GUARDRAIL_BLOCKED (canonical & INVALID_ARGUMENT prefixed)
  for (const gwErr of [
    { code: "GUARDRAIL_BLOCKED", message: "GUARDRAIL_BLOCKED: Nội dung không hợp lệ." },
    { code: "INVALID_ARGUMENT", message: "GUARDRAIL_BLOCKED: Nội dung không hợp lệ." },
  ]) {
    await withBuyerUpstream(
      () => jsonResponse({ error: gwErr }, 400),
      async () => {
        for (const r of routes) {
          const res = await r.call();
          assert.equal(res.status, 400, `${r.name} (${gwErr.code})`);
          const body = await res.json();
          assert.equal(body.error.code, "GUARDRAIL_BLOCKED", `${r.name} (${gwErr.code})`);
          assert.equal(body.error.message, EXPECTED_GUARDRAIL_MSG, `${r.name} (${gwErr.code})`);
        }
      }
    );
  }
});
