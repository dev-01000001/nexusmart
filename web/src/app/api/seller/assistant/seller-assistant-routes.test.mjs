// Behavioral route tests for Seller AI Assistant BFF endpoints (/api/seller/assistant/*).
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/seller/assistant/seller-assistant-routes.test.mjs
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();

const profileRoute = await import("./profile/route.ts");
const conversationsRoute = await import("./conversations/route.ts");
const conversationDetailRoute = await import("./conversations/[id]/route.ts");
const ticketRoute = await import("./tickets/[id]/route.ts");
const workHoursRoute = await import("./work-hours/route.ts");
const reportRoute = await import("./report/route.ts");

const HOST = "nexusmart.localhost";
const SELLER_SHOP_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const SPOOFED_SHOP_ID = "99999999-8888-7777-6666-555555555555";

function makeFakeJwt({ sub = "seller-1", role = "seller", shopId = SELLER_SHOP_ID } = {}) {
  const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(
    JSON.stringify({
      sub,
      role,
      shop_id: shopId,
      exp: Math.floor(Date.now() / 1000) + 3600,
    })
  ).toString("base64url");
  return `${h}.${p}.sig`;
}

function makeReq(
  path,
  {
    method = "GET",
    body,
    authed = true,
    jwt = makeFakeJwt(),
    host = HOST,
    origin = `http://${host}`,
  } = {}
) {
  mockState.cookieJar.clear();
  if (authed) {
    mockState.cookieJar.set("nm_at", jwt);
  }
  const headers = new Headers({ host });
  if (origin !== null) {
    headers.set("origin", origin);
  }
  if (body !== undefined) {
    headers.set("content-type", "application/json");
  }
  mockState.headers = headers;
  return new Request(`http://${host}${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
  });
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function stubSellerUpstream(handler) {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url
    );
    if (url.pathname === "/api/v1/users/me") {
      return jsonResponse({ user: { id: "seller-1", role: "seller", shop_id: SELLER_SHOP_ID } });
    }
    if (url.pathname === "/api/v1/shops/me") {
      return jsonResponse({ shop: { id: SELLER_SHOP_ID, status: "active" } });
    }
    return handler(url, init ?? {});
  };
  return () => {
    globalThis.fetch = origFetch;
  };
}

describe("GET & PUT /api/seller/assistant/profile", () => {
  it("GET requires seller session and returns normalized profile", async () => {
    const unauth = await profileRoute.GET(
      makeReq("/api/seller/assistant/profile", { authed: false })
    );
    assert.equal(unauth.status, 401);

    const restore = stubSellerUpstream((url, init) => {
      assert.equal(url.pathname, "/api/v1/seller/assistant/profile");
      assert.equal(init.method ?? "GET", "GET");
      return jsonResponse({
        profile: {
          shop_id: SELLER_SHOP_ID,
          enabled: true,
          display_name: "Trợ lý Bạch Đằng",
          greeting: "Xin chào quý khách.",
          tone: "friendly",
          starter_prompts: ["Bảng size"],
          handoff_preset_topics: ["returns_refunds"],
          handoff_custom_topics: ["Đặt sỉ"],
          knowledge: [
            {
              id: "k-1",
              category: "shipping",
              question: "Giao hàng bao lâu?",
              answer: "Từ 1 đến 3 ngày.",
              enabled: true,
            },
          ],
          knowledge_disabled_by_admin: false,
        },
      });
    });

    try {
      const res = await profileRoute.GET(makeReq("/api/seller/assistant/profile"));
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("cache-control"), "no-store");
      const data = await res.json();
      assert.equal(data.profile.display_name, "Trợ lý Bạch Đằng");
      assert.equal(data.profile.tone, "friendly");
      assert.equal(data.profile.knowledge.length, 1);
    } finally {
      restore();
    }
  });

  it("PUT validates tone/limits, strips read-only fields, and preserves safe 400 field errors from gateway", async () => {
    const csrfRes = await profileRoute.PUT(
      makeReq("/api/seller/assistant/profile", {
        method: "PUT",
        body: { enabled: true, tone: "formal" },
        origin: "https://evil.example",
      })
    );
    assert.equal(csrfRes.status, 403);

    let forwardedBody = null;
    let mode = "ok";
    const restore = stubSellerUpstream((url, init) => {
      assert.equal(url.pathname, "/api/v1/seller/assistant/profile");
      assert.equal(init.method, "PUT");
      forwardedBody = JSON.parse(String(init.body));
      if (mode === "field_error") {
        return jsonResponse(
          {
            error: {
              code: "INVALID_ARGUMENT",
              message:
                "knowledge[3].answer: Câu trả lời có câu ra lệnh cho trợ lý. Hãy viết thành thông tin cho khách.",
            },
          },
          400
        );
      }
      if (mode === "internal_leak") {
        return jsonResponse(
          {
            error: {
              code: "INVALID_ARGUMENT",
              message: "rpc error: code = InvalidArgument desc = sql: bad column",
            },
          },
          400
        );
      }
      return jsonResponse({ profile: { shop_id: SELLER_SHOP_ID, ...forwardedBody } });
    });

    try {
      // Invalid tone blocked at BFF
      const badTone = await profileRoute.PUT(
        makeReq("/api/seller/assistant/profile", {
          method: "PUT",
          body: {
            enabled: true,
            display_name: "Trợ lý",
            greeting: "Chào bạn",
            tone: "playful",
            starter_prompts: [],
            handoff_preset_topics: [],
            handoff_custom_topics: [],
            knowledge: [],
          },
        })
      );
      assert.equal(badTone.status, 400);
      assert.ok((await badTone.json()).error.message.startsWith("tone: "));
      assert.equal(forwardedBody, null);

      // Valid PUT strips read-only fields
      const okRes = await profileRoute.PUT(
        makeReq("/api/seller/assistant/profile", {
          method: "PUT",
          body: {
            shop_id: SPOOFED_SHOP_ID,
            knowledge_disabled_by_admin: false,
            enabled: true,
            display_name: "  Trợ lý  ",
            greeting: "  Chào bạn  ",
            tone: "formal",
            starter_prompts: ["  Đổi size  "],
            handoff_preset_topics: ["complaints"],
            handoff_custom_topics: [],
            knowledge: [],
          },
        })
      );
      assert.equal(okRes.status, 200);
      assert.equal("shop_id" in forwardedBody, false);
      assert.equal("knowledge_disabled_by_admin" in forwardedBody, false);
      assert.equal(forwardedBody.display_name, "Trợ lý");

      // Safe field error passes through verbatim for red-input highlighting
      mode = "field_error";
      const fieldErrRes = await profileRoute.PUT(
        makeReq("/api/seller/assistant/profile", {
          method: "PUT",
          body: {
            enabled: true,
            display_name: "Trợ lý",
            greeting: "",
            tone: "formal",
            starter_prompts: [],
            handoff_preset_topics: [],
            handoff_custom_topics: [],
            knowledge: [],
          },
        })
      );
      assert.equal(fieldErrRes.status, 400);
      assert.equal(
        (await fieldErrRes.json()).error.message,
        "knowledge[3].answer: Câu trả lời có câu ra lệnh cho trợ lý. Hãy viết thành thông tin cho khách."
      );

      // Internal leak is masked
      mode = "internal_leak";
      const leakRes = await profileRoute.PUT(
        makeReq("/api/seller/assistant/profile", {
          method: "PUT",
          body: {
            enabled: true,
            display_name: "Trợ lý",
            greeting: "",
            tone: "formal",
            starter_prompts: [],
            handoff_preset_topics: [],
            handoff_custom_topics: [],
            knowledge: [],
          },
        })
      );
      assert.equal(leakRes.status, 400);
      const leakMsg = (await leakRes.json()).error.message;
      assert.equal(leakMsg.includes("rpc error"), false);
      assert.equal(leakMsg.includes("sql:"), false);
    } finally {
      restore();
    }
  });

  it("PUT maps 503 MODERATION_UNAVAILABLE to the exact seller message while masking generic 503", async () => {
    let mode = "moderation_prefixed";
    const restore = stubSellerUpstream((url, init) => {
      assert.equal(url.pathname, "/api/v1/seller/assistant/profile");
      assert.equal(init.method, "PUT");
      if (mode === "moderation_prefixed") {
        return jsonResponse(
          {
            error: {
              code: "MODERATION_UNAVAILABLE",
              message: "MODERATION_UNAVAILABLE: Chưa kiểm tra được nội dung. Vui lòng thử lại sau.",
            },
          },
          503
        );
      }
      if (mode === "moderation_code_only") {
        return jsonResponse(
          {
            error: {
              code: "MODERATION_UNAVAILABLE",
              message: "Chưa kiểm tra được nội dung. Vui lòng thử lại sau.",
            },
          },
          503
        );
      }
      return jsonResponse(
        {
          error: {
            code: "UNAVAILABLE",
            message: "dial tcp 10.0.0.9:50052: connect: connection refused",
          },
        },
        503
      );
    });

    const body = {
      enabled: true,
      display_name: "Trợ lý cửa hàng",
      greeting: "Chào bạn đến cửa hàng.",
      tone: "formal",
      starter_prompts: [],
      handoff_preset_topics: [],
      handoff_custom_topics: [],
      knowledge: [],
    };

    try {
      const resPrefixed = await profileRoute.PUT(
        makeReq("/api/seller/assistant/profile", { method: "PUT", body })
      );
      assert.equal(resPrefixed.status, 503);
      assert.deepEqual(await resPrefixed.json(), {
        error: {
          code: "MODERATION_UNAVAILABLE",
          message: "Chưa kiểm tra được nội dung. Vui lòng thử lại sau.",
        },
      });

      mode = "moderation_code_only";
      const resCodeOnly = await profileRoute.PUT(
        makeReq("/api/seller/assistant/profile", { method: "PUT", body })
      );
      assert.equal(resCodeOnly.status, 503);
      assert.deepEqual(await resCodeOnly.json(), {
        error: {
          code: "MODERATION_UNAVAILABLE",
          message: "Chưa kiểm tra được nội dung. Vui lòng thử lại sau.",
        },
      });

      mode = "generic_503";
      const resGeneric = await profileRoute.PUT(
        makeReq("/api/seller/assistant/profile", { method: "PUT", body })
      );
      assert.equal(resGeneric.status, 503);
      const genericBody = await resGeneric.json();
      assert.equal(genericBody.error.code, "UNAVAILABLE");
      assert.equal(
        genericBody.error.message,
        "Không thể lưu cài đặt Trợ lý AI lúc này. Vui lòng thử lại sau."
      );
      assert.equal(JSON.stringify(genericBody).includes("10.0.0.9"), false);
    } finally {
      restore();
    }
  });
});

describe("GET & PUT /api/seller/assistant/work-hours", () => {
  it("PUT preserves existing greeting_message, keyword_rules, quick_replies, enabled, and cooldown_minutes", async () => {
    const existingAutoReply = {
      shop_id: SELLER_SHOP_ID,
      enabled: true,
      greeting_message: "Chào bạn, cảm ơn đã liên hệ cửa hàng!",
      offline_enabled: false,
      offline_message: "",
      work_start_hour: 0,
      work_end_hour: 0,
      timezone: "Asia/Ho_Chi_Minh",
      cooldown_minutes: 15,
      keyword_rules: [{ keywords: ["giá", "sale"], reply: "Giá niêm yết trên từng sản phẩm." }],
      quick_replies: [
        { id: "qr-1", title: "Xác nhận", text: "Cửa hàng đã xác nhận đơn hàng của bạn." },
      ],
    };

    let putBody = null;
    const restore = stubSellerUpstream((url, init) => {
      assert.equal(url.pathname, "/api/v1/seller/chat/auto-reply");
      if ((init.method ?? "GET") === "GET") {
        return jsonResponse({ config: existingAutoReply });
      }
      assert.equal(init.method, "PUT");
      putBody = JSON.parse(String(init.body));
      return jsonResponse({ config: { shop_id: SELLER_SHOP_ID, ...putBody } });
    });

    try {
      // GET returns only the 5 work-hours fields
      const getRes = await workHoursRoute.GET(makeReq("/api/seller/assistant/work-hours"));
      assert.equal(getRes.status, 200);
      assert.deepEqual(await getRes.json(), {
        offline_enabled: false,
        offline_message: "",
        work_start_hour: 0,
        work_end_hour: 0,
        timezone: "Asia/Ho_Chi_Minh",
      });

      // Missing offline_message when offline_enabled=true is rejected
      const emptyMsgRes = await workHoursRoute.PUT(
        makeReq("/api/seller/assistant/work-hours", {
          method: "PUT",
          body: {
            offline_enabled: true,
            offline_message: "   ",
            work_start_hour: 8,
            work_end_hour: 18,
            timezone: "Asia/Ho_Chi_Minh",
          },
        })
      );
      assert.equal(emptyMsgRes.status, 400);
      assert.equal(putBody, null);

      // Valid PUT preserves all non-work-hours fields verbatim
      const putRes = await workHoursRoute.PUT(
        makeReq("/api/seller/assistant/work-hours", {
          method: "PUT",
          body: {
            offline_enabled: true,
            offline_message: "Hiện đang ngoài giờ làm việc, cửa hàng sẽ trả lời từ 08:00.",
            work_start_hour: 8,
            work_end_hour: 18,
            timezone: "Asia/Ho_Chi_Minh",
          },
        })
      );
      assert.equal(putRes.status, 200);
      assert.equal(putBody.enabled, true);
      assert.equal(putBody.greeting_message, existingAutoReply.greeting_message);
      assert.equal(putBody.cooldown_minutes, 15);
      assert.deepEqual(putBody.keyword_rules, existingAutoReply.keyword_rules);
      assert.deepEqual(putBody.quick_replies, existingAutoReply.quick_replies);
      assert.equal(putBody.offline_enabled, true);
      assert.equal(
        putBody.offline_message,
        "Hiện đang ngoài giờ làm việc, cửa hàng sẽ trả lời từ 08:00."
      );
      assert.equal(putBody.work_start_hour, 8);
      assert.equal(putBody.work_end_hour, 18);
      assert.equal(putBody.timezone, "Asia/Ho_Chi_Minh");

      assert.deepEqual(await putRes.json(), {
        offline_enabled: true,
        offline_message: "Hiện đang ngoài giờ làm việc, cửa hàng sẽ trả lời từ 08:00.",
        work_start_hour: 8,
        work_end_hour: 18,
        timezone: "Asia/Ho_Chi_Minh",
      });
    } finally {
      restore();
    }
  });

  it("PUT aborts with 503 instead of wiping existing config when pre-read GET fails", async () => {
    let putCalled = false;
    const restore = stubSellerUpstream((url, init) => {
      assert.equal(url.pathname, "/api/v1/seller/chat/auto-reply");
      if ((init.method ?? "GET") === "GET") {
        return jsonResponse({ error: { code: "UNAVAILABLE", message: "down" } }, 503);
      }
      putCalled = true;
      return jsonResponse({ config: {} });
    });

    try {
      const res = await workHoursRoute.PUT(
        makeReq("/api/seller/assistant/work-hours", {
          method: "PUT",
          body: {
            offline_enabled: false,
            offline_message: "",
            work_start_hour: 9,
            work_end_hour: 17,
            timezone: "Asia/Ho_Chi_Minh",
          },
        })
      );
      assert.equal(res.status, 503);
      assert.equal(putCalled, false);
    } finally {
      restore();
    }
  });
});

describe("Conversations, Conversation Detail, Ticket PATCH, and Report extended fields", () => {
  it("lists conversations with validated query params and fetches conversation detail", async () => {
    const seen = [];
    const restore = stubSellerUpstream((url) => {
      seen.push(`${url.pathname}${url.search}`);
      if (url.pathname === "/api/v1/seller/assistant/conversations") {
        return jsonResponse({
          items: [
            {
              id: "conv-1",
              customer_label: "Khách #a1b2c3",
              first_question: "Áo còn size M không?",
              message_count: 4,
              handed_off: true,
              ticket_id: "tick-1",
              ticket_code: "HT-001",
              ticket_status: "connected",
              disliked: false,
              blocked: false,
              started_at: "2026-12-12T08:00:00Z",
              last_message_at: "2026-12-12T08:05:00Z",
            },
          ],
          total: 1,
          page: 1,
          page_size: 20,
          stats: {
            conversations: 10,
            handed_off: 2,
            handoff_rate_pct: 20,
            feedback_total: 5,
            helpful: 4,
            helpful_rate_pct: 80,
            blocked: 1,
          },
        });
      }
      if (url.pathname === "/api/v1/seller/assistant/conversations/conv-1") {
        return jsonResponse({
          conversation: {
            id: "conv-1",
            customer_label: "Khách #a1b2c3",
            first_question: "Áo còn size M không?",
            message_count: 2,
            handed_off: true,
            ticket_id: "tick-1",
            ticket_code: "HT-001",
            ticket_status: "connected",
            disliked: false,
            blocked: false,
            started_at: "2026-12-12T08:00:00Z",
            last_message_at: "2026-12-12T08:05:00Z",
          },
          messages: [
            {
              id: "m-1",
              role: "customer",
              content: "Áo còn size M không?",
              feedback: "",
              created_at: "2026-12-12T08:00:00Z",
            },
            {
              id: "m-2",
              role: "assistant",
              content: "Sản phẩm còn sẵn size M.",
              feedback: "up",
              created_at: "2026-12-12T08:01:00Z",
            },
          ],
        });
      }
      return jsonResponse({}, 404);
    });

    try {
      const badFilter = await conversationsRoute.GET(
        makeReq("/api/seller/assistant/conversations?filter=unknown")
      );
      assert.equal(badFilter.status, 400);

      const badDays = await conversationsRoute.GET(
        makeReq("/api/seller/assistant/conversations?days=120")
      );
      assert.equal(badDays.status, 400);

      const listRes = await conversationsRoute.GET(
        makeReq("/api/seller/assistant/conversations?filter=handed_off&days=30&page=1&page_size=20")
      );
      assert.equal(listRes.status, 200);
      const listData = await listRes.json();
      assert.equal(listData.items.length, 1);
      assert.equal(listData.stats.helpful_rate_pct, 80);

      const detailRes = await conversationDetailRoute.GET(
        makeReq("/api/seller/assistant/conversations/conv-1"),
        { params: Promise.resolve({ id: "conv-1" }) }
      );
      assert.equal(detailRes.status, 200);
      const detailData = await detailRes.json();
      assert.equal(detailData.messages.length, 2);
      assert.equal(detailData.messages[1].feedback, "up");
      assert.deepEqual(seen, [
        "/api/v1/seller/assistant/conversations?filter=handed_off&days=30&page=1&page_size=20",
        "/api/v1/seller/assistant/conversations/conv-1",
      ]);
    } finally {
      restore();
    }
  });

  it("PATCH /api/seller/assistant/tickets/[id] allows only in_progress or resolved", async () => {
    let forwarded = null;
    const restore = stubSellerUpstream((url, init) => {
      assert.equal(url.pathname, "/api/v1/seller/assistant/tickets/tick-1");
      assert.equal(init.method, "PATCH");
      forwarded = JSON.parse(String(init.body));
      return jsonResponse({
        ticket: { id: "tick-1", ticket_code: "HT-001", status: forwarded.status },
      });
    });

    try {
      const badStatus = await ticketRoute.PATCH(
        makeReq("/api/seller/assistant/tickets/tick-1", {
          method: "PATCH",
          body: { status: "closed" },
        }),
        { params: Promise.resolve({ id: "tick-1" }) }
      );
      assert.equal(badStatus.status, 400);
      assert.equal(forwarded, null);

      const okRes = await ticketRoute.PATCH(
        makeReq("/api/seller/assistant/tickets/tick-1", {
          method: "PATCH",
          body: { status: "resolved" },
        }),
        { params: Promise.resolve({ id: "tick-1" }) }
      );
      assert.equal(okRes.status, 200);
      assert.deepEqual(forwarded, { status: "resolved" });
      assert.equal((await okRes.json()).ticket.status, "resolved");
    } finally {
      restore();
    }
  });

  it("POST /api/seller/assistant/report parses intent, low_stock, and compare metrics", async () => {
    const restore = stubSellerUpstream((url, init) => {
      assert.equal(url.pathname, "/api/v1/seller/assistant/report");
      assert.equal(init.method, "POST");
      return jsonResponse({
        period: "7d",
        intent: "low_stock",
        answer: "Có 2 SKU sắp hết hàng.",
        low_stock: [
          {
            product_id: "prod-1",
            product_name: "Áo khoác gió",
            variant_label: "Đen / L",
            available: 2,
          },
        ],
        previous_period_label: "7 ngày trước",
      });
    });

    try {
      const res = await reportRoute.POST(
        makeReq("/api/seller/assistant/report", {
          method: "POST",
          body: { question: "Những SKU sắp hết hàng", period: "7d" },
        })
      );
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.intent, "low_stock");
      assert.equal(data.low_stock.length, 1);
      assert.equal(data.low_stock[0].available, 2);
      assert.equal(data.previous_period_label, "7 ngày trước");
    } finally {
      restore();
    }
  });
});
