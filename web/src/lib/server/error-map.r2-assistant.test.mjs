// Unit tests for round-2 assistant domain errors in error-map.ts (429 SHOP_BUDGET_EXCEEDED, 400 GUARDRAIL_BLOCKED).
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/lib/server/error-map.r2-assistant.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { sanitizeGatewayError, toSafeVietnameseMessage } from "./error-map.ts";
import { errorFromResponse, errorResponse } from "./errors.ts";

const EXPECTED_SHOP_BUDGET_MSG =
  "Trợ lý AI của cửa hàng đã đạt hạn mức chi phí trong ngày. Vui lòng thử lại vào ngày mai.";

test("R4-ai-09 (round 2): SHOP_BUDGET_EXCEEDED maps to specific non-pronoun Vietnamese copy and wins over generic rate_limited", async () => {
  const cases = [
    {
      label: "canonical 429 SHOP_BUDGET_EXCEEDED",
      code: "SHOP_BUDGET_EXCEEDED",
      message:
        "SHOP_BUDGET_EXCEEDED: Trợ lý AI của cửa hàng tạm ngừng trong hôm nay. Bạn có thể nhắn tin cho cửa hàng.",
    },
    {
      label: "429 RESOURCE_EXHAUSTED with SHOP_BUDGET_EXCEEDED prefix",
      code: "RESOURCE_EXHAUSTED",
      message:
        "SHOP_BUDGET_EXCEEDED: Trợ lý AI của cửa hàng tạm ngừng trong hôm nay. Bạn có thể nhắn tin cho cửa hàng.",
    },
    {
      label: "canonical 429 SHOP_BUDGET_EXCEEDED without prefix in message",
      code: "SHOP_BUDGET_EXCEEDED",
      message: "shop daily budget exceeded",
    },
  ];

  for (const tc of cases) {
    const sanitized = sanitizeGatewayError(429, {
      error: { code: tc.code, message: tc.message },
    });
    assert.equal(sanitized.status, 429, tc.label);
    assert.equal(sanitized.code, "SHOP_BUDGET_EXCEEDED", tc.label);
    assert.equal(sanitized.specific, true, tc.label);
    assert.equal(sanitized.message, EXPECTED_SHOP_BUDGET_MSG, tc.label);
    assert.doesNotMatch(sanitized.message, /\bbạn\b/i, `must not use "bạn" (${tc.label})`);

    const gwRes = new Response(JSON.stringify({ error: { code: tc.code, message: tc.message } }), {
      status: 429,
      headers: { "Content-Type": "application/json", "Retry-After": "1800" },
    });
    const gwErr = await errorFromResponse(gwRes);
    const bffRes = errorResponse(gwErr, {
      rate_limited: "Yêu cầu gợi ý trả lời quá nhanh. Vui lòng thử lại sau ít phút.",
    });
    assert.equal(bffRes.status, 429, tc.label);
    assert.equal(bffRes.headers.get("retry-after"), "1800", tc.label);
    const bffBody = await bffRes.json();
    assert.equal(bffBody.error.code, "SHOP_BUDGET_EXCEEDED", tc.label);
    assert.equal(bffBody.error.message, EXPECTED_SHOP_BUDGET_MSG, tc.label);
  }

  assert.equal(
    toSafeVietnameseMessage(429, "RESOURCE_EXHAUSTED", "SHOP_BUDGET_EXCEEDED: daily cap hit"),
    EXPECTED_SHOP_BUDGET_MSG
  );

  // Guards: generic 429 rate-limit and platform BUDGET_EXCEEDED must not falsely trigger SHOP_BUDGET_EXCEEDED.
  const genericRl = sanitizeGatewayError(429, {
    error: { code: "RATE_LIMITED", message: "too many requests" },
  });
  assert.equal(genericRl.code, "RATE_LIMITED");
  assert.equal(genericRl.specific, false);

  const platformBudget = sanitizeGatewayError(429, {
    error: { code: "BUDGET_EXCEEDED", message: "BUDGET_EXCEEDED: daily cost budget exceeded" },
  });
  assert.equal(platformBudget.code, "BUDGET_EXCEEDED");
  assert.equal(platformBudget.specific, false);
});

test("R4-ai-09 (round 2): canonical 400 GUARDRAIL_BLOCKED keeps code and seller-safe Vietnamese copy without pronoun 'bạn'", () => {
  const reportBlock = sanitizeGatewayError(400, {
    error: {
      code: "GUARDRAIL_BLOCKED",
      message:
        "GUARDRAIL_BLOCKED: Yêu cầu không hợp lệ hoặc vượt ngoài phạm vi báo cáo của cửa hàng.",
    },
  });
  assert.equal(reportBlock.status, 400);
  assert.equal(reportBlock.code, "GUARDRAIL_BLOCKED");
  assert.equal(reportBlock.specific, true);
  assert.equal(
    reportBlock.message,
    "Câu hỏi nằm ngoài phạm vi báo cáo của cửa hàng. Vui lòng hỏi về doanh thu, đơn hàng hoặc sản phẩm của cửa hàng."
  );
  assert.doesNotMatch(reportBlock.message, /\bbạn\b/i);

  const genericBlock = sanitizeGatewayError(400, {
    error: {
      code: "GUARDRAIL_BLOCKED",
      message: "Nội dung không hợp lệ.",
    },
  });
  assert.equal(genericBlock.status, 400);
  assert.equal(genericBlock.code, "GUARDRAIL_BLOCKED");
  assert.equal(genericBlock.specific, true);
  assert.equal(
    genericBlock.message,
    "Nội dung có từ ngữ không được phép. Vui lòng sửa lại rồi thử lại."
  );
  assert.doesNotMatch(genericBlock.message, /\bbạn\b/i);
});
