// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/seller/assistant/suggest-seo/route.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();
const { POST } = await import("./route.ts");
const { ACCESS_COOKIE } = await import("@/lib/server/config");

const HOST = "nexusmart.localhost";
const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");

function makeReq(body, role = "seller") {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  mockState.cookieJar.clear();
  mockState.cookieJar.set(
    ACCESS_COOKIE,
    `${encode({ alg: "EdDSA" })}.${encode({ sub: "u1", role, shop_id: "shop-1", exp })}.sig`
  );
  mockState.headers = new Headers({
    host: HOST,
    origin: `http://${HOST}`,
    "content-type": "application/json",
  });
  return new Request(`http://${HOST}/api/seller/assistant/suggest-seo`, {
    method: "POST",
    headers: mockState.headers,
    body: JSON.stringify(body),
  });
}

/** Runs the route against a gateway that answers `suggest-seo` with `answer`; returns what it sent. */
async function call(body, answer = { status: 200, json: { suggestions: [] } }, role = "seller") {
  const realFetch = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (url, init) => {
    const { pathname } = new URL(url);
    if (pathname === "/api/v1/users/me") {
      return Response.json({ user: { id: "u1", role, shop_id: "shop-1" } });
    }
    assert.equal(pathname, "/api/v1/seller/assistant/suggest-seo");
    sent.push(JSON.parse(init.body));
    return Response.json(answer.json, { status: answer.status });
  };
  try {
    const res = await POST(makeReq(body, role));
    return { status: res.status, body: await res.json(), sent };
  } finally {
    globalThis.fetch = realFetch;
  }
}

test("suggest-seo sends clean input and returns only the suggestions", async () => {
  const suggestion = { title: "Áo thun | Xưởng Dệt", description: "Áo thun may tại xưởng." };
  const res = await call(
    { shop_name: " Xưởng Dệt ", summary: "Áo thun", keywords: ["áo cotton", 7], shop_id: "shop-9" },
    { status: 200, json: { suggestions: [suggestion], usage: { cost_vnd: 90 } } }
  );
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { suggestions: [suggestion] });
  assert.deepEqual(res.sent, [
    {
      shop_name: "Xưởng Dệt",
      page_title: "",
      summary: "Áo thun",
      product_names: [],
      keywords: ["áo cotton"],
      seen_titles: [],
    },
  ]);
});

test("suggest-seo refuses bad input before calling the gateway, and buyers altogether", async () => {
  const empty = await call({ shop_name: "Xưởng Dệt" });
  assert.equal(empty.status, 400);
  assert.equal(empty.body.error.code, "INVALID_SEO_INPUT");
  assert.equal(empty.sent.length, 0);

  const buyer = await call({ shop_name: "A", summary: "b" }, undefined, "buyer");
  assert.equal(buyer.status, 403);
  assert.equal(buyer.sent.length, 0);
});

test("suggest-seo tells the seller which keyword is not allowed", async () => {
  const refuse = (code, message, status = 400) =>
    call({ shop_name: "A", keywords: ["x"] }, { status, json: { error: { code, message } } });

  const banned = await refuse("BANNED_CONTENT", "search terms contain banned keywords: hàng nhái");
  assert.match(banned.body.error.message, /hàng nhái/);
  const blocked = await refuse("GUARDRAIL_BLOCKED", "Từ khóa chứa nội dung không hợp lệ.");
  assert.match(blocked.body.error.message, /^Từ khóa có nội dung không được phép/);
  const budget = await refuse("SHOP_BUDGET_EXCEEDED", "SHOP_BUDGET_EXCEEDED: x", 429);
  assert.match(budget.body.error.message, /hạn mức chi phí trong ngày/);
});
