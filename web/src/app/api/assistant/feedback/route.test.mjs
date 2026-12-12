// Route & payload builder tests for POST /api/assistant/feedback (Item 27 / UC-AI13).
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/assistant/feedback/route.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();

const { POST } = await import("./route.ts");
const { buildBuyerAssistantFeedbackPayload } =
  await import("../../../../features/assistant/buyerChatRequest.ts");

const SITE_HOST = "gom-men-lam.nexusmart.localhost";

function makeFakeJwt() {
  const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(
    JSON.stringify({ sub: "buyer-1", role: "buyer", exp: Math.floor(Date.now() / 1000) + 3600 })
  ).toString("base64url");
  return `${h}.${p}.sig`;
}

function makeReq(body, { withSession = true } = {}) {
  mockState.cookieJar.clear();
  if (withSession) mockState.cookieJar.set("nm_at", makeFakeJwt());
  const reqHeaders = new Headers({
    host: SITE_HOST,
    origin: `http://${SITE_HOST}`,
    "content-type": "application/json",
  });
  mockState.headers = reqHeaders;
  return new Request(`http://${SITE_HOST}/api/assistant/feedback`, {
    method: "POST",
    headers: reqHeaders,
    body: JSON.stringify(body),
  });
}

function installFetchMock(onFeedbackCall) {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("/api/v1/sites/by-host")) {
      return new Response(
        JSON.stringify({
          site: { id: "site-gom", shop_id: "shop-gom", status: "PUBLISHED" },
          shop: { status: "ACTIVE" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("/api/v1/assistant/feedback")) {
      return onFeedbackCall(JSON.parse(String(init?.body ?? "{}")), init);
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };
  return () => {
    globalThis.fetch = origFetch;
  };
}

test("POST /api/assistant/feedback forwards validated payload and returns Vietnamese errors on 401/400/429", async () => {
  const calls = [];
  let nextStatus = 200;
  const restore = installFetchMock((body) => {
    calls.push(body);
    if (nextStatus === 429) {
      return new Response(
        JSON.stringify({ error: { code: "RATE_LIMITED", message: "too many requests" } }),
        { status: 429, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });

  try {
    // 1. Valid payload forwarded with trimmed IDs
    const okRes = await POST(
      makeReq({ conversation_id: " conv-1 ", message_id: " msg-1 ", helpful: true })
    );
    assert.equal(okRes.status, 200);
    assert.deepEqual(await okRes.json(), { ok: true });
    assert.deepEqual(calls[0], {
      conversation_id: "conv-1",
      message_id: "msg-1",
      helpful: true,
      comment: "",
    });

    // 2. Missing session => 401 with Vietnamese message
    const unauthRes = await POST(
      makeReq(
        { conversation_id: "conv-1", message_id: "msg-1", helpful: false },
        { withSession: false }
      )
    );
    assert.equal(unauthRes.status, 401);
    const unauthBody = await unauthRes.json();
    assert.match(unauthBody.error.message, /đăng nhập/i);

    // 3. Invalid payload => 400 with Vietnamese message, never hits gateway
    const badRes = await POST(
      makeReq({ conversation_id: "", message_id: "msg-1", helpful: "yes" })
    );
    assert.equal(badRes.status, 400);
    const badBody = await badRes.json();
    assert.equal(typeof badBody.error.message, "string");
    assert.equal(calls.length, 1);

    // 4. Upstream 429 => Vietnamese rate-limit copy
    nextStatus = 429;
    const rlRes = await POST(
      makeReq({ conversation_id: "conv-1", message_id: "msg-2", helpful: false })
    );
    assert.equal(rlRes.status, 429);
    const rlBody = await rlRes.json();
    assert.match(rlBody.error.message, /quá nhanh|thử lại/i);
  } finally {
    restore();
  }
});

test("buildBuyerAssistantFeedbackPayload builds trimmed feedback body and rejects missing/control IDs", () => {
  assert.deepEqual(
    buildBuyerAssistantFeedbackPayload({
      conversationId: "  conv-99 ",
      messageId: " msg-42 ",
      choice: "helpful",
    }),
    { conversation_id: "conv-99", message_id: "msg-42", helpful: true }
  );
  assert.deepEqual(
    buildBuyerAssistantFeedbackPayload({
      conversationId: "conv-99",
      messageId: "msg-42",
      choice: "unhelpful",
    }),
    { conversation_id: "conv-99", message_id: "msg-42", helpful: false }
  );
  assert.equal(
    buildBuyerAssistantFeedbackPayload({
      conversationId: "",
      messageId: "msg-42",
      choice: "helpful",
    }),
    null
  );
  assert.equal(
    buildBuyerAssistantFeedbackPayload({
      conversationId: "conv-99",
      messageId: "msg\n42",
      choice: "helpful",
    }),
    null
  );
});

test("POST /api/assistant/feedback preserves allowlisted 429 codes + Retry-After and normalizes unknown 429 codes", async () => {
  let next429 = { code: "BUDGET_EXCEEDED", message: "budget", retryAfter: "3600" };
  const restore = installFetchMock(() => {
    return new Response(
      JSON.stringify({ error: { code: next429.code, message: next429.message } }),
      {
        status: 429,
        headers: {
          "Content-Type": "application/json",
          ...(next429.retryAfter ? { "Retry-After": next429.retryAfter } : {}),
        },
      }
    );
  });

  try {
    for (const tc of [
      {
        upstream: { code: "BUDGET_EXCEEDED", message: "budget", retryAfter: "3600" },
        wantCode: "BUDGET_EXCEEDED",
        wantRetry: "3600",
        wantMsg: /giới hạn sử dụng/i,
      },
      {
        upstream: { code: "QUOTA_EXCEEDED", message: "quota", retryAfter: "1800" },
        wantCode: "QUOTA_EXCEEDED",
        wantRetry: "1800",
        wantMsg: /hạn mức/i,
      },
      {
        upstream: { code: "ABUSE_LOCKED", message: "abuse", retryAfter: "900" },
        wantCode: "ABUSE_LOCKED",
        wantRetry: "900",
        wantMsg: /tạm khóa/i,
      },
      {
        upstream: { code: "INTERNAL_THROTTLE", message: "slow down", retryAfter: "45" },
        wantCode: "RATE_LIMITED",
        wantRetry: "45",
        wantMsg: /phản hồi quá nhanh/i,
      },
    ]) {
      next429 = tc.upstream;
      const res = await POST(
        makeReq({ conversation_id: "conv-1", message_id: "msg-1", helpful: true })
      );
      assert.equal(res.status, 429);
      assert.equal(res.headers.get("retry-after"), tc.wantRetry);
      const body = await res.json();
      assert.equal(body.error.code, tc.wantCode);
      assert.match(body.error.message, tc.wantMsg);
    }
  } finally {
    restore();
  }
});
