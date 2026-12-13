// Route & receipt formatting tests for POST /api/assistant/handoff (Item 31 / UC-AI12).
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/assistant/handoff/route.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();

const { POST } = await import("./route.ts");
const { formatBuyerHandoffReceipt, formatHandoffTicketCode } =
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
  return new Request(`http://${SITE_HOST}/api/assistant/handoff`, {
    method: "POST",
    headers: reqHeaders,
    body: JSON.stringify(body),
  });
}

test("POST /api/assistant/handoff locks shop_id from Host and returns ticket + business-hours metadata", async () => {
  const origFetch = globalThis.fetch;
  let captured = null;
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
    if (url.includes("/api/v1/assistant/handoff")) {
      captured = JSON.parse(String(init?.body ?? "{}"));
      return new Response(
        JSON.stringify({
          ticket_id: "123e4567-e89b-12d3-a456-4266141740ab",
          conversation_id: "chat-conv-1",
          summary: "Khách hỏi đổi kích thước bình gốm.",
          status: "open",
          within_business_hours: true,
          estimated_response: "Trong khoảng 5–15 phút (giờ hỗ trợ 08:00–22:00)",
        }),
        { status: 201, headers: { "Content-Type": "application/json" } }
      );
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  try {
    const res = await POST(
      makeReq({
        shop_id: "evil-other-shop",
        conversation_id: "ai-conv-7",
        messages: [{ role: "user", content: "Tôi muốn đổi kích thước sản phẩm" }],
        reason: "Cần nhân viên tư vấn đổi hàng",
      })
    );
    assert.equal(res.status, 200);
    assert.equal(captured.shop_id, "shop-gom");
    assert.equal(captured.conversation_id, "ai-conv-7");

    const data = await res.json();
    assert.equal(data.ticket_id, "123e4567-e89b-12d3-a456-4266141740ab");
    assert.equal(data.within_business_hours, true);
    assert.match(data.estimated_response, /5–15 phút/);

    const unauth = await POST(makeReq({ reason: "Hỗ trợ" }, { withSession: false }));
    assert.equal(unauth.status, 401);
    const unauthBody = await unauth.json();
    assert.match(unauthBody.error.message, /đăng nhập/i);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("formatBuyerHandoffReceipt masks raw UUID ticket_id and surfaces offline-hours guidance", () => {
  const uuidTicket = "123e4567-e89b-12d3-a456-4266141740ab";
  assert.equal(formatHandoffTicketCode(uuidTicket), "#HT-141740AB");
  assert.equal(formatHandoffTicketCode("TK-9081"), "#TK-9081");
  assert.equal(formatHandoffTicketCode(""), "");

  const online = formatBuyerHandoffReceipt({
    ticket_id: uuidTicket,
    conversation_id: "chat-1",
    summary: "Cần tư vấn vận chuyển.",
    status: "open",
    within_business_hours: true,
    estimated_response: "Trong khoảng 5–15 phút (giờ hỗ trợ 08:00–22:00)",
  });
  assert.equal(online.isOfflineQueue, false);
  assert.equal(online.ticketCode, "#HT-141740AB");
  assert.equal(online.ticketCode.includes(uuidTicket), false);
  assert.match(online.title, /kết nối nhân viên/i);

  const offline = formatBuyerHandoffReceipt({
    ticket_id: uuidTicket,
    summary: "Hỏi đổi hàng buổi tối.",
    status: "queued_offline",
    within_business_hours: false,
    estimated_response:
      "Ngoài giờ làm việc (08:00–22:00). Nhân viên sẽ phản hồi từ 08:00 sáng hôm sau.",
  });
  assert.equal(offline.isOfflineQueue, true);
  assert.match(offline.title, /ngoài giờ/i);
  assert.match(offline.estimatedResponse, /08:00/);
});

test("POST /api/assistant/handoff preserves allowlisted 429 codes + Retry-After and maps gRPC RESOURCE_EXHAUSTED details", async () => {
  const origFetch = globalThis.fetch;
  let next429 = { code: "BUDGET_EXCEEDED", message: "daily budget", retryAfter: "3600" };
  globalThis.fetch = async (input) => {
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
    if (url.includes("/api/v1/assistant/handoff")) {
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
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  try {
    const cases = [
      {
        upstream: { code: "BUDGET_EXCEEDED", message: "budget cap", retryAfter: "3600" },
        wantCode: "BUDGET_EXCEEDED",
        wantRetry: "3600",
        wantMsg: /giới hạn sử dụng/i,
      },
      {
        upstream: { code: "ABUSE_LOCKED", message: "locked", retryAfter: "900" },
        wantCode: "ABUSE_LOCKED",
        wantRetry: "900",
        wantMsg: /tạm khóa/i,
      },
      {
        upstream: { code: "HANDOFF_IN_PROGRESS", message: "in flight", retryAfter: "3" },
        wantCode: "HANDOFF_IN_PROGRESS",
        wantRetry: "3",
        wantMsg: /đang được xử lý/i,
      },
      {
        upstream: {
          code: "RESOURCE_EXHAUSTED",
          message:
            "Yêu cầu kết nối nhân viên hỗ trợ đang được xử lý. Vui lòng thử lại sau giây lát.",
          retryAfter: "3",
        },
        wantCode: "HANDOFF_IN_PROGRESS",
        wantRetry: "3",
        wantMsg: /đang được xử lý/i,
      },
      {
        upstream: { code: "UNKNOWN_LIMIT", message: "rate limit", retryAfter: "60" },
        wantCode: "RATE_LIMITED",
        wantRetry: "60",
        wantMsg: /vừa gửi phiếu hỗ trợ/i,
      },
    ];

    for (const tc of cases) {
      next429 = tc.upstream;
      const res = await POST(makeReq({ reason: "Cần hỗ trợ" }));
      assert.equal(res.status, 429);
      assert.equal(res.headers.get("retry-after"), tc.wantRetry);
      const body = await res.json();
      assert.equal(body.error.code, tc.wantCode);
      assert.match(body.error.message, tc.wantMsg);
    }
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("v-10: POST /api/assistant/handoff caps reason at 500 chars, passes ticket_code, and uses glossary copy on 503", async () => {
  const origFetch = globalThis.fetch;
  let captured = null;
  let failUpstream = false;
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
    if (url.includes("/api/v1/assistant/handoff")) {
      captured = JSON.parse(String(init?.body ?? "{}"));
      if (failUpstream) {
        return new Response("upstream down", { status: 503 });
      }
      return new Response(
        JSON.stringify({
          ticket_id: "123e4567-e89b-12d3-a456-4266141740ab",
          ticket_code: "#HT-141740AB",
          conversation_id: "chat-conv-2",
          summary: "Khách hỏi đơn hàng.",
          status: "open",
        }),
        { status: 201, headers: { "Content-Type": "application/json" } }
      );
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  try {
    const longReason = "ă".repeat(650);
    const okRes = await POST(makeReq({ reason: longReason }));
    assert.equal(okRes.status, 200);
    assert.equal(Array.from(captured.reason).length, 500);
    const okBody = await okRes.json();
    assert.equal(okBody.ticket_code, "#HT-141740AB");

    failUpstream = true;
    const errRes = await POST(makeReq({ reason: "Cần gặp nhân viên" }));
    assert.equal(errRes.status, 503);
    const errBody = await errRes.json();
    assert.match(errBody.error.message, /nhân viên cửa hàng/i);
  } finally {
    globalThis.fetch = origFetch;
  }
});
