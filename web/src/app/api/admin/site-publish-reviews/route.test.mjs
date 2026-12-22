// Unit tests for POST /api/admin/site-publish-reviews/[id]/decide and PUT /api/admin/site-publish-rules.
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/admin/site-publish-reviews/route.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const { cookieJar, revalidatedTags } = setupRouteTestLoader();

const { POST } = await import("./[id]/decide/route.ts");
const { PUT } = await import("../site-publish-rules/route.ts");

const REVIEW_ID = "3f0d8c1e-6a5b-4c1d-9e2f-0a1b2c3d4e5f";
const SHOP_ID = "7b1f8c1e-6a5b-4c1d-9e2f-0a1b2c3d4e5f";
const RULE = { rule: "KEYWORD", enabled: true, required_approvals: 1, lookback_days: 90 };

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

/** Runs a route as `role`; `answer` is what the gateway replies to the decision or the rules. */
async function call(handler, method, path, body, { role = "admin", answer, site } = {}) {
  const original = globalThis.fetch;
  const calls = [];
  cookieJar.clear();
  cookieJar.set("nm_at", `token-${role}`);
  globalThis.fetch = async (rawUrl, init) => {
    const { pathname } = new URL(String(rawUrl));
    if (pathname === "/api/v1/users/me") {
      return json({ user: { id: `user-${role}`, role, status: "ACTIVE" } });
    }
    calls.push({ pathname, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (pathname === `/api/v1/admin/sites/${SHOP_ID}`) return site ?? json({}, 503);
    return answer;
  };
  try {
    const url = `http://nexusmart.localhost${path}`;
    const req = new Request(url, {
      method,
      headers: {
        host: "nexusmart.localhost",
        origin: "http://nexusmart.localhost",
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
    Object.defineProperty(req, "nextUrl", { value: new URL(url) });
    const res = await handler(req, { params: Promise.resolve({ id: REVIEW_ID }) });
    return { status: res.status, data: await res.json(), calls };
  } finally {
    globalThis.fetch = original;
  }
}

const decide = (body, opts) =>
  call(POST, "POST", `/api/admin/site-publish-reviews/${REVIEW_ID}/decide`, body, opts);
const putRules = (rules, opts) =>
  call(PUT, "PUT", "/api/admin/site-publish-rules", { rules }, opts);

test("an approval refreshes the cached storefront, a refusal leaves it alone", async () => {
  const site = () => json({ site: { id: "site-1", shop_id: SHOP_ID, subdomain: "gom-su" } });
  const decided = (status) => json({ review: { id: REVIEW_ID, status, shop_id: SHOP_ID } });

  revalidatedTags.length = 0;
  await decide({ decision: "REJECT", reason: "Sai ảnh" }, { answer: decided("REJECTED") });
  assert.deepEqual(revalidatedTags, []);

  await decide({ decision: "APPROVE" }, { answer: decided("APPROVED"), site: site() });
  assert.ok(revalidatedTags.includes("site:site-1"), String(revalidatedTags));
});

test("an approval stands even when the storefront cache lookup after it fails", async () => {
  const answer = json({ review: { id: REVIEW_ID, status: "APPROVED", shop_id: SHOP_ID } });
  const res = await decide({ decision: "APPROVE" }, { answer });
  assert.equal(res.status, 200);
  assert.equal(res.data.review.status, "APPROVED");
  assert.equal(res.calls.filter((c) => c.pathname.endsWith("/decide")).length, 1);
});

test("a decision needs sites.review, a known value and a reason to refuse", async () => {
  const denied = await decide({ decision: "APPROVE" }, { role: "ops" });
  assert.equal(denied.status, 403);
  for (const body of [
    { decision: "MAYBE" },
    { decision: "REJECT", reason: "  " },
    { decision: "REJECT", reason: "x".repeat(501) },
  ]) {
    const res = await decide(body);
    assert.equal(res.status, 400);
    assert.equal(res.calls.length, 0);
  }
});

test("a reviewer is told in Vietnamese why the decision was not taken", async () => {
  const refuse = (code, message, status) => ({
    answer: json({ error: { code, message } }, status),
  });
  const closed = await decide(
    { decision: "APPROVE" },
    refuse("SITE_REVIEW_CLOSED", "SITE_REVIEW_CLOSED: review is not pending", 409)
  );
  assert.equal(closed.status, 409);
  assert.match(closed.data.error.message, /đã được xử lý/);

  const blocked = await decide(
    { decision: "APPROVE" },
    refuse(
      "BANNED_CONTENT",
      "BANNED_CONTENT: site contains banned keywords: sections[0].props.title: hang gia",
      400
    )
  );
  assert.equal(blocked.status, 400);
  assert.match(blocked.data.error.message, /Trang chủ, khối 1 \(hang gia\)/);
});

test("rules are validated before they reach the gateway", async () => {
  const ok = await putRules([RULE], { answer: json({ rules: [RULE] }) });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.calls[0].body, { rules: [RULE] });

  assert.equal((await putRules([RULE], { role: "moderator" })).status, 403);
  for (const bad of [
    [],
    [{ ...RULE, rule: "toString" }],
    [{ ...RULE, enabled: undefined }],
    [{ ...RULE, required_approvals: 3 }],
    [{ ...RULE, lookback_days: 0 }],
    [null],
  ]) {
    const res = await putRules(bad);
    assert.equal(res.status, 400);
    assert.equal(res.calls.length, 0);
  }
});
