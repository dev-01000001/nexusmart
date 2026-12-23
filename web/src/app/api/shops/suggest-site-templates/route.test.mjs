// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/shops/suggest-site-templates/route.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();
const { POST } = await import("./route.ts");
const { ACCESS_COOKIE } = await import("@/lib/server/config");

const HOST = "nexusmart.localhost";
const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const suggestion = {
  template_id: "editorial",
  reason: "Bố cục ảnh lớn hợp với đồ gốm.",
  tagline: "Gốm mộc làm tay",
  hero_title: "Gốm cho bàn ăn mỗi ngày",
  hero_subtitle: "Ấm chén, bát đĩa men lam.",
  accent_color: "#1F5E4B",
};

/** Asks as a buyer without a shop; the gateway answers the AI call with `answer`. */
async function call(body, answer = { status: 200, json: { suggestions: [] } }, role = "buyer") {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  mockState.cookieJar.clear();
  mockState.cookieJar.set(
    ACCESS_COOKIE,
    `${encode({ alg: "EdDSA" })}.${encode({ sub: "u1", role, exp })}.sig`
  );
  mockState.headers = new Headers({
    host: HOST,
    origin: `http://${HOST}`,
    "content-type": "application/json",
  });
  const realFetch = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (url, init) => {
    const { pathname } = new URL(url);
    if (pathname === "/api/v1/users/me") return Response.json({ user: { id: "u1", role } });
    if (pathname === "/api/v1/shops/me") return Response.json({ shop: null });
    // An empty answer makes the page fall back to the built-in templates.
    if (pathname === "/api/v1/site-templates") return Response.json({ templates: [] });
    assert.equal(pathname, "/api/v1/assistant/suggest-site-templates");
    sent.push(JSON.parse(init.body));
    return Response.json(answer.json, { status: answer.status });
  };
  try {
    const res = await POST(
      new Request(`http://${HOST}/api/shops/suggest-site-templates`, {
        method: "POST",
        headers: mockState.headers,
        body: JSON.stringify(body),
      })
    );
    return { status: res.status, headers: res.headers, body: await res.json(), sent };
  } finally {
    globalThis.fetch = realFetch;
  }
}

test("a buyer without a shop gets designs that carry the shop name", async () => {
  const res = await call(
    {
      shop_name: " Gốm Nhà Mây ",
      style: "mộc mạc",
      seen_template_ids: ["minimal-fashion"],
      user_id: "u9",
    },
    {
      status: 200,
      json: { suggestions: [suggestion], ai_generated: true, usage: { cost_vnd: 90 } },
    }
  );
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.deepEqual(res.sent, [
    {
      shop_name: "Gốm Nhà Mây",
      description: "",
      style: "mộc mạc",
      seen_template_ids: ["minimal-fashion"],
    },
  ]);
  assert.deepEqual(Object.keys(res.body), ["suggestions"]);
  const [site] = res.body.suggestions;
  assert.equal(site.template_id, "editorial");
  assert.equal(site.config.theme.brand_name, "Gốm Nhà Mây");
});

test("a missing shop name and staff roles are refused before the AI is asked", async () => {
  const noName = await call({ style: "mộc mạc" });
  assert.equal(noName.status, 400);
  assert.equal(noName.body.error.code, "INVALID_SITE_SUGGEST_INPUT");
  assert.match(noName.body.error.message, /tên cửa hàng từ 2 đến 120 ký tự/);

  const staff = await call({ shop_name: "Gốm Nhà Mây" }, undefined, "moderator");
  assert.equal(staff.status, 403);
  assert.deepEqual([...noName.sent, ...staff.sent], []);
});

test("every AI error says what to do next, and a banned word is named", async () => {
  for (const [status, code, message, expected] of [
    [400, "GUARDRAIL_BLOCKED", "GUARDRAIL_BLOCKED: Mô tả chứa nội dung không hợp lệ.", /sửa lại/],
    [
      400,
      "BANNED_CONTENT",
      "BANNED_CONTENT: style contains banned keywords: hàng nhái",
      /hàng nhái/,
    ],
    [
      429,
      "ABUSE_LOCKED",
      "ABUSE_LOCKED: Tài khoản tạm thời bị khóa tính năng Trợ lý AI.",
      /tạm khóa/,
    ],
    [429, "RESOURCE_EXHAUSTED", "quota exceeded", /hết lượt gợi ý hôm nay/],
    [503, "UNAVAILABLE", "assistant service unavailable", /AI đang tạm gián đoạn/],
    // The limit of the gateway is per minute, not per day.
    [429, "RATE_LIMITED", "rate limit exceeded, please retry later", /thử lại sau ít phút/],
  ]) {
    const res = await call(
      { shop_name: "Gốm Nhà Mây" },
      { status, json: { error: { code, message } } }
    );
    assert.equal(res.status, status, code);
    assert.match(res.body.error.message, expected);
    if (code !== "BANNED_CONTENT" && code !== "RATE_LIMITED") {
      assert.match(res.body.error.message, /Vẫn có thể gửi đăng ký mở cửa hàng/, code);
    }
  }
});
