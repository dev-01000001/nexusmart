// Route tests for round-2 R4-ai-09 on Seller AI Assistant BFF routes:
// 429 SHOP_BUDGET_EXCEEDED and 400 GUARDRAIL_BLOCKED must reach seller callers with specific code
// and Vietnamese copy (never collapsed into generic rate_limited and never using pronoun "bạn").
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/seller/assistant/rv1412-r2-errors.route.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();

const reportRoute = await import("./report/route.ts");
const describeRoute = await import("./describe-product/route.ts");
const suggestReplyRoute = await import("./suggest-reply/route.ts");
const profileRoute = await import("./profile/route.ts");
const { ACCESS_COOKIE } = await import("@/lib/server/config");

const HOST = "nexusmart.localhost";
const SELLER_SHOP_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

const EXPECTED_SHOP_BUDGET_MSG =
  "Trợ lý AI của cửa hàng đã đạt hạn mức chi phí trong ngày. Vui lòng thử lại vào ngày mai.";

function makeFakeJwt() {
  const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(
    JSON.stringify({
      sub: "seller-1",
      role: "seller",
      shop_id: SELLER_SHOP_ID,
      exp: Math.floor(Date.now() / 1000) + 3600,
    })
  ).toString("base64url");
  return `${h}.${p}.sig`;
}

function makeReq(path, { method = "POST", body } = {}) {
  mockState.cookieJar.clear();
  mockState.cookieJar.set(ACCESS_COOKIE, makeFakeJwt());
  const headers = new Headers({
    host: HOST,
    origin: `http://${HOST}`,
    "content-type": "application/json",
  });
  mockState.headers = headers;
  return new Request(`http://${HOST}${path}`, {
    method,
    headers,
    body: JSON.stringify(body),
  });
}

function jsonResponse(payload, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json", ...extraHeaders },
  });
}

async function withSellerUpstream(handler, fn) {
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
  try {
    return await fn();
  } finally {
    globalThis.fetch = origFetch;
  }
}

const VALID_REPORT_BODY = { question: "Doanh thu 7 ngày qua như thế nào?", period: "7d" };
const VALID_DESCRIBE_BODY = {
  name: "Áo thun cotton",
  category_name: "Thời trang",
  attributes: { màu: "Trắng" },
  price_vnd: 199000,
};
const VALID_SUGGEST_BODY = {
  conversation_id: "conv-1",
  messages: [{ role: "buyer", content: "Áo này còn size M không?" }],
};
const VALID_PROFILE_BODY = {
  enabled: true,
  display_name: "Trợ lý cửa hàng",
  greeting: "Chào khách hàng.",
  tone: "formal",
  starter_prompts: [],
  handoff_preset_topics: [],
  handoff_custom_topics: [],
  knowledge: [],
};

test("R4-ai-09 (round 2): seller assistant routes preserve 429 SHOP_BUDGET_EXCEEDED + Retry-After with seller-safe copy (no 'bạn')", async () => {
  const upstreamVariants = [
    {
      label: "canonical SHOP_BUDGET_EXCEEDED",
      code: "SHOP_BUDGET_EXCEEDED",
      message:
        "SHOP_BUDGET_EXCEEDED: Trợ lý AI của cửa hàng tạm ngừng trong hôm nay. Bạn có thể nhắn tin cho cửa hàng.",
    },
    {
      label: "RESOURCE_EXHAUSTED with SHOP_BUDGET_EXCEEDED prefix",
      code: "RESOURCE_EXHAUSTED",
      message:
        "SHOP_BUDGET_EXCEEDED: Trợ lý AI của cửa hàng tạm ngừng trong hôm nay. Bạn có thể nhắn tin cho cửa hàng.",
    },
  ];

  const routes = [
    {
      name: "POST /api/seller/assistant/report",
      call: () =>
        reportRoute.POST(makeReq("/api/seller/assistant/report", { body: VALID_REPORT_BODY })),
    },
    {
      name: "POST /api/seller/assistant/describe-product",
      call: () =>
        describeRoute.POST(
          makeReq("/api/seller/assistant/describe-product", { body: VALID_DESCRIBE_BODY })
        ),
    },
    {
      name: "POST /api/seller/assistant/suggest-reply",
      call: () =>
        suggestReplyRoute.POST(
          makeReq("/api/seller/assistant/suggest-reply", { body: VALID_SUGGEST_BODY })
        ),
    },
    {
      name: "PUT /api/seller/assistant/profile",
      call: () =>
        profileRoute.PUT(
          makeReq("/api/seller/assistant/profile", { method: "PUT", body: VALID_PROFILE_BODY })
        ),
    },
  ];

  for (const variant of upstreamVariants) {
    await withSellerUpstream(
      () =>
        jsonResponse(
          { error: { code: variant.code, message: variant.message, trace_id: "t-shop-budget" } },
          429,
          { "Retry-After": "3600" }
        ),
      async () => {
        for (const r of routes) {
          const res = await r.call();
          assert.equal(res.status, 429, `${r.name} (${variant.label})`);
          assert.equal(res.headers.get("retry-after"), "3600", `${r.name} (${variant.label})`);
          const body = await res.json();
          assert.equal(body.error.code, "SHOP_BUDGET_EXCEEDED", `${r.name} (${variant.label})`);
          assert.equal(
            body.error.message,
            EXPECTED_SHOP_BUDGET_MSG,
            `${r.name} (${variant.label})`
          );
          assert.doesNotMatch(body.error.message, /quá nhanh/i, `${r.name} (${variant.label})`);
          assert.doesNotMatch(body.error.message, /\bbạn\b/i, `${r.name} (${variant.label})`);
        }
      }
    );
  }
});

test("R4-ai-09 (round 2): seller assistant routes preserve 400 GUARDRAIL_BLOCKED and specific seller-safe copy (no 'bạn')", async () => {
  const cases = [
    {
      name: "POST /api/seller/assistant/report (canonical GUARDRAIL_BLOCKED)",
      gwCode: "GUARDRAIL_BLOCKED",
      gwMessage:
        "GUARDRAIL_BLOCKED: Yêu cầu không hợp lệ hoặc vượt ngoài phạm vi báo cáo của cửa hàng.",
      call: () =>
        reportRoute.POST(makeReq("/api/seller/assistant/report", { body: VALID_REPORT_BODY })),
      expectedMessage:
        "Câu hỏi nằm ngoài phạm vi báo cáo của cửa hàng. Vui lòng hỏi về doanh thu, đơn hàng hoặc sản phẩm của cửa hàng.",
    },
    {
      name: "POST /api/seller/assistant/describe-product (canonical GUARDRAIL_BLOCKED on product name)",
      gwCode: "GUARDRAIL_BLOCKED",
      gwMessage: "GUARDRAIL_BLOCKED: Tên sản phẩm chứa nội dung không hợp lệ.",
      call: () =>
        describeRoute.POST(
          makeReq("/api/seller/assistant/describe-product", { body: VALID_DESCRIBE_BODY })
        ),
      expectedMessage: "Tên sản phẩm có nội dung không được phép. Vui lòng sửa tên rồi thử lại.",
    },
    {
      name: "POST /api/seller/assistant/describe-product (INVALID_ARGUMENT prefixed GUARDRAIL_BLOCKED on attribute value)",
      gwCode: "INVALID_ARGUMENT",
      gwMessage: "GUARDRAIL_BLOCKED: Giá trị thuộc tính sản phẩm chứa nội dung không hợp lệ.",
      call: () =>
        describeRoute.POST(
          makeReq("/api/seller/assistant/describe-product", { body: VALID_DESCRIBE_BODY })
        ),
      expectedMessage:
        "Giá trị thuộc tính có nội dung không được phép. Vui lòng sửa lại rồi thử lại.",
    },
    {
      name: "POST /api/seller/assistant/suggest-reply (canonical GUARDRAIL_BLOCKED)",
      gwCode: "GUARDRAIL_BLOCKED",
      gwMessage: "GUARDRAIL_BLOCKED: Nội dung không hợp lệ.",
      call: () =>
        suggestReplyRoute.POST(
          makeReq("/api/seller/assistant/suggest-reply", { body: VALID_SUGGEST_BODY })
        ),
      expectedMessage: "Nội dung có từ ngữ không được phép. Vui lòng sửa lại rồi thử lại.",
    },
    {
      name: "PUT /api/seller/assistant/profile (canonical GUARDRAIL_BLOCKED bypasses field extractor)",
      gwCode: "GUARDRAIL_BLOCKED",
      gwMessage: "GUARDRAIL_BLOCKED: Nội dung không hợp lệ.",
      call: () =>
        profileRoute.PUT(
          makeReq("/api/seller/assistant/profile", { method: "PUT", body: VALID_PROFILE_BODY })
        ),
      expectedMessage: "Nội dung có từ ngữ không được phép. Vui lòng sửa lại rồi thử lại.",
    },
  ];

  for (const tc of cases) {
    await withSellerUpstream(
      () => jsonResponse({ error: { code: tc.gwCode, message: tc.gwMessage } }, 400),
      async () => {
        const res = await tc.call();
        assert.equal(res.status, 400, tc.name);
        const body = await res.json();
        assert.equal(body.error.code, "GUARDRAIL_BLOCKED", tc.name);
        assert.equal(body.error.message, tc.expectedMessage, tc.name);
        assert.doesNotMatch(body.error.message, /\bbạn\b/i, tc.name);
      }
    );
  }
});

test("R4-ai-09 (round 2) regression: generic 429 RATE_LIMITED still uses each seller route's own rate_limited message", async () => {
  await withSellerUpstream(
    () =>
      jsonResponse({ error: { code: "RATE_LIMITED", message: "too many requests" } }, 429, {
        "Retry-After": "30",
      }),
    async () => {
      const reportRes = await reportRoute.POST(
        makeReq("/api/seller/assistant/report", { body: VALID_REPORT_BODY })
      );
      assert.equal(reportRes.status, 429);
      const reportBody = await reportRes.json();
      assert.equal(reportBody.error.code, "RATE_LIMITED");
      assert.equal(
        reportBody.error.message,
        "Cửa hàng đã dùng hết lượt phân tích báo cáo AI trong ngày. Vui lòng thử lại sau."
      );

      const describeRes = await describeRoute.POST(
        makeReq("/api/seller/assistant/describe-product", { body: VALID_DESCRIBE_BODY })
      );
      assert.equal(describeRes.status, 429);
      const describeBody = await describeRes.json();
      assert.equal(describeBody.error.code, "RATE_LIMITED");
      assert.equal(
        describeBody.error.message,
        "Cửa hàng đã dùng hết lượt tạo mô tả AI trong ngày. Vui lòng thử lại vào ngày mai."
      );

      const suggestRes = await suggestReplyRoute.POST(
        makeReq("/api/seller/assistant/suggest-reply", { body: VALID_SUGGEST_BODY })
      );
      assert.equal(suggestRes.status, 429);
      const suggestBody = await suggestRes.json();
      assert.equal(suggestBody.error.code, "RATE_LIMITED");
      assert.equal(
        suggestBody.error.message,
        "Yêu cầu gợi ý trả lời quá nhanh. Vui lòng thử lại sau ít phút."
      );
    }
  );
});
