import assert from "node:assert/strict";
import test from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();

const policyListRoute = await import("./policies/route.ts");
const policySlugRoute = await import("./policies/[slug]/route.ts");
const qualityStatsRoute = await import("./quality-stats/route.ts");
const shopUsageRoute = await import("./shop-usage/route.ts");
const shopControlsRoute = await import("./shops/[shopId]/controls/route.ts");

const HOST = "nexusmart.localhost";

function makeJwt(role = "admin", sub = "staff-1") {
  const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(
    JSON.stringify({ sub, role, exp: Math.floor(Date.now() / 1000) + 3600 })
  ).toString("base64url");
  return `${h}.${p}.sig`;
}

function makeReq(pathAndQuery, { method = "GET", role = "admin", sub = "staff-1", body } = {}) {
  mockState.cookieJar.clear();
  mockState.cookieJar.set("nm_at", makeJwt(role, sub));
  const reqHeaders = new Headers({
    host: HOST,
    origin: `http://${HOST}`,
    ...(body !== undefined ? { "content-type": "application/json" } : {}),
  });
  mockState.headers = reqHeaders;
  const rawUrl = `http://${HOST}${pathAndQuery}`;
  const req = new Request(rawUrl, {
    method,
    headers: reqHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  Object.defineProperty(req, "nextUrl", { value: new URL(rawUrl) });
  return req;
}

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function mockFetchWithAuth(role, sub, handler) {
  return async (input, init) => {
    const url = String(input);
    if (url.endsWith("/api/v1/users/me")) {
      return jsonRes({
        user: { id: sub, role, email: `${sub}@nexusmart.vn`, full_name: "Staff" },
      });
    }
    return handler(url, init);
  };
}

test("AI11: GET /api/admin/assistant/policies allows cskh (assistant_policies.read) and proxies docs", async () => {
  const origFetch = globalThis.fetch;
  let seenUrl = "";
  try {
    globalThis.fetch = mockFetchWithAuth("cskh", "staff-cskh", (url) => {
      seenUrl = url;
      return jsonRes({
        docs: [
          {
            slug: "doi-tra",
            title: "Chính sách đổi trả",
            body_markdown: "# Đổi trả\nTrong 7 ngày",
            updated_by: "staff-admin",
            updated_at: "2026-12-11T04:00:00Z",
          },
        ],
        rag_reloaded_at: "2026-12-11T04:00:01Z",
      });
    });

    const req = makeReq("/api/admin/assistant/policies", { role: "cskh", sub: "staff-cskh" });
    const res = await policyListRoute.GET(req);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(seenUrl.endsWith("/api/v1/admin/assistant/policies"), seenUrl);
    assert.equal(body.docs.length, 1);
    assert.equal(body.rag_reloaded_at, "2026-12-11T04:00:01Z");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("AI11: PUT /api/admin/assistant/policies/[slug] forbids cskh, rejects bad slug, and upserts valid doc", async () => {
  const origFetch = globalThis.fetch;
  let seenUrl = "";
  let seenMethod = "";
  let seenBody = null;
  try {
    globalThis.fetch = mockFetchWithAuth("cskh", "staff-cskh", () => jsonRes({}));
    const forbiddenRes = await policySlugRoute.PUT(
      makeReq("/api/admin/assistant/policies/doi-tra", {
        method: "PUT",
        role: "cskh",
        sub: "staff-cskh",
        body: { title: "Chính sách", body_markdown: "Nội dung" },
      }),
      { params: Promise.resolve({ slug: "doi-tra" }) }
    );
    assert.equal(forbiddenRes.status, 403);

    globalThis.fetch = mockFetchWithAuth("moderator", "staff-mod", (url, init) => {
      seenUrl = url;
      seenMethod = init?.method || "";
      seenBody = init?.body ? JSON.parse(String(init.body)) : null;
      return jsonRes(
        {
          doc: {
            slug: "van-chuyen",
            title: seenBody.title,
            body_markdown: seenBody.body_markdown,
          },
          created: true,
          rag_reloaded: true,
        },
        201
      );
    });

    const badSlugRes = await policySlugRoute.PUT(
      makeReq("/api/admin/assistant/policies/BAD_SLUG", {
        method: "PUT",
        role: "moderator",
        sub: "staff-mod",
        body: { title: "Chính sách", body_markdown: "Nội dung" },
      }),
      { params: Promise.resolve({ slug: "BAD_SLUG" }) }
    );
    assert.equal(badSlugRes.status, 400);
    const badSlugBody = await badSlugRes.json();
    assert.equal(badSlugBody.error?.code, "INVALID_POLICY_SLUG");

    const okRes = await policySlugRoute.PUT(
      makeReq("/api/admin/assistant/policies/van-chuyen", {
        method: "PUT",
        role: "moderator",
        sub: "staff-mod",
        body: {
          title: "Chính sách vận chuyển",
          body_markdown: "## Giao hàng\nHỗ trợ nhiều đơn vị vận chuyển.",
        },
      }),
      { params: Promise.resolve({ slug: "van-chuyen" }) }
    );
    assert.equal(okRes.status, 201);
    const okBody = await okRes.json();
    assert.equal(seenMethod, "PUT");
    assert.ok(seenUrl.endsWith("/api/v1/admin/assistant/policies/van-chuyen"), seenUrl);
    assert.equal(seenBody.title, "Chính sách vận chuyển");
    assert.equal(okBody.rag_reloaded, true);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("AI11: DELETE /api/admin/assistant/policies/[slug] proxies delete and maps 404 POLICY_DOC_NOT_FOUND", async () => {
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = mockFetchWithAuth("admin", "staff-admin", (url) => {
      if (url.endsWith("/api/v1/admin/assistant/policies/missing-doc")) {
        return jsonRes(
          { error: { code: "NOT_FOUND", message: "POLICY_DOC_NOT_FOUND: not found" } },
          404
        );
      }
      return jsonRes({ ok: true, rag_reloaded: true }, 200);
    });

    const notFound = await policySlugRoute.DELETE(
      makeReq("/api/admin/assistant/policies/missing-doc", { method: "DELETE", role: "admin" }),
      { params: Promise.resolve({ slug: "missing-doc" }) }
    );
    assert.equal(notFound.status, 404);
    const nfBody = await notFound.json();
    assert.equal(nfBody.error?.code, "POLICY_DOC_NOT_FOUND");

    const ok = await policySlugRoute.DELETE(
      makeReq("/api/admin/assistant/policies/old-doc", { method: "DELETE", role: "admin" }),
      { params: Promise.resolve({ slug: "old-doc" }) }
    );
    assert.equal(ok.status, 200);
    const okBody = await ok.json();
    assert.equal(okBody.rag_reloaded, true);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("AI13: GET /api/admin/assistant/quality-stats validates range and proxies to gateway", async () => {
  const origFetch = globalThis.fetch;
  let seenUrl = "";
  try {
    globalThis.fetch = mockFetchWithAuth("cskh", "staff-cskh", (url) => {
      seenUrl = url;
      return jsonRes({
        from_time: "2026-11-11T00:00:00Z",
        to_time: "2026-12-11T00:00:00Z",
        total_feedback: 50,
        helpful_count: 45,
        overall_helpful_rate_pct: 90,
        buckets: [
          {
            prompt_version: "v2.1",
            model: "claude-sonnet",
            total_feedback: 50,
            helpful_count: 45,
            unhelpful_count: 5,
            helpful_rate_pct: 90,
            has_eval: true,
            latest_eval_pass_rate: 0.96,
          },
        ],
      });
    });

    const badRange = await qualityStatsRoute.GET(
      makeReq("/api/admin/assistant/quality-stats?from=2026-12-10&to=2026-12-01", { role: "cskh" })
    );
    assert.equal(badRange.status, 400);
    const badBody = await badRange.json();
    assert.equal(badBody.error?.code, "INVALID_DATE_RANGE");

    const ok = await qualityStatsRoute.GET(
      makeReq("/api/admin/assistant/quality-stats?from=2026-11-11&to=2026-12-11", { role: "cskh" })
    );
    assert.equal(ok.status, 200);
    assert.ok(
      seenUrl.endsWith("/api/v1/admin/assistant/quality-stats?from=2026-11-11&to=2026-12-11"),
      seenUrl
    );
    const okBody = await ok.json();
    assert.equal(okBody.total_feedback, 50);
    assert.equal(okBody.buckets[0].prompt_version, "v2.1");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("R2 Swarm C: GET /api/admin/assistant/policies preserves source and quality-stats forwards runtime fields", async () => {
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = mockFetchWithAuth("admin", "staff-admin", (url) => {
      if (url.includes("/api/v1/admin/assistant/policies")) {
        return jsonRes({
          docs: [
            { slug: "returns", title: "Đổi trả", body_markdown: "# Gốc", source: "builtin" },
            {
              slug: "shipping",
              title: "Vận chuyển",
              body_markdown: "# Đã sửa",
              source: "builtin_overridden",
            },
            { slug: "faq", title: "Riêng", body_markdown: "# Riêng", source: "custom" },
          ],
        });
      }
      return jsonRes({
        total_feedback: 10,
        helpful_count: 9,
        overall_helpful_rate_pct: 90,
        prompt_version: "v2.5",
        model: "gemini-2.5-flash",
        effort: "low",
        fallback_model: "gemini-2.5-flash-lite",
        buckets: [],
      });
    });

    const polRes = await policyListRoute.GET(
      makeReq("/api/admin/assistant/policies", { role: "admin" })
    );
    assert.equal(polRes.status, 200);
    const polBody = await polRes.json();
    assert.deepEqual(
      polBody.docs.map((d) => d.source),
      ["builtin", "builtin_overridden", "custom"]
    );

    const qsRes = await qualityStatsRoute.GET(
      makeReq("/api/admin/assistant/quality-stats", { role: "admin" })
    );
    assert.equal(qsRes.status, 200);
    const qsBody = await qsRes.json();
    assert.equal(qsBody.prompt_version, "v2.5");
    assert.equal(qsBody.model, "gemini-2.5-flash");
    assert.equal(qsBody.effort, "low");
    assert.equal(qsBody.fallback_model, "gemini-2.5-flash-lite");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("R2 Swarm C: GET /api/admin/assistant/shop-usage enforces RBAC, validates query, and normalizes missing fields", async () => {
  const origFetch = globalThis.fetch;
  let seenUrl = "";
  try {
    // accountant lacks assistant_policies.read -> 403
    globalThis.fetch = mockFetchWithAuth("accountant", "staff-acc", () => jsonRes({}));
    const forbidden = await shopUsageRoute.GET(
      makeReq("/api/admin/assistant/shop-usage?days=7", { role: "accountant", sub: "staff-acc" })
    );
    assert.equal(forbidden.status, 403);

    // cskh has assistant_policies.read -> allowed
    globalThis.fetch = mockFetchWithAuth("cskh", "staff-cskh", (url) => {
      seenUrl = url;
      return jsonRes({
        items: [{ shop_id: "shop-1", shop_name: "Xưởng Gốm", cost_vnd: 12000 }],
      });
    });

    const badDays = await shopUsageRoute.GET(
      makeReq("/api/admin/assistant/shop-usage?days=99", { role: "cskh", sub: "staff-cskh" })
    );
    assert.equal(badDays.status, 400);

    const ok = await shopUsageRoute.GET(
      makeReq("/api/admin/assistant/shop-usage?days=30&page=2&page_size=10", {
        role: "cskh",
        sub: "staff-cskh",
      })
    );
    assert.equal(ok.status, 200);
    assert.ok(seenUrl.includes("/api/v1/admin/assistant/shop-usage?days=30&page=2&page_size=10"));
    const body = await ok.json();
    assert.equal(body.default_daily_cost_limit_vnd, 50000);
    assert.equal(body.items.length, 1);
    assert.equal(body.items[0].conversations, 0);
    assert.equal(body.items[0].knowledge_disabled, false);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("R2 Swarm C: PATCH /api/admin/assistant/shops/[shopId]/controls enforces write capability, validates integer VND, and proxies PATCH", async () => {
  const origFetch = globalThis.fetch;
  let seenUrl = "";
  let seenMethod = "";
  let seenBody = null;
  try {
    // cskh lacks assistant_policies.write -> 403
    globalThis.fetch = mockFetchWithAuth("cskh", "staff-cskh", () => jsonRes({}));
    const forbidden = await shopControlsRoute.PATCH(
      makeReq("/api/admin/assistant/shops/shop-1/controls", {
        method: "PATCH",
        role: "cskh",
        sub: "staff-cskh",
        body: { daily_cost_limit_vnd: 100000, knowledge_disabled: false },
      }),
      { params: Promise.resolve({ shopId: "shop-1" }) }
    );
    assert.equal(forbidden.status, 403);

    globalThis.fetch = mockFetchWithAuth("admin", "staff-admin", (url, init) => {
      seenUrl = url;
      seenMethod = init?.method || "";
      seenBody = init?.body ? JSON.parse(String(init.body)) : null;
      return jsonRes({
        shop_id: "shop-1",
        daily_cost_limit_vnd: seenBody.daily_cost_limit_vnd,
        knowledge_disabled: seenBody.knowledge_disabled,
      });
    });

    // Reject float VND
    const badFloat = await shopControlsRoute.PATCH(
      makeReq("/api/admin/assistant/shops/shop-1/controls", {
        method: "PATCH",
        role: "admin",
        body: { daily_cost_limit_vnd: 50000.5, knowledge_disabled: false },
      }),
      { params: Promise.resolve({ shopId: "shop-1" }) }
    );
    assert.equal(badFloat.status, 400);

    // Reject invalid shopId
    const badShop = await shopControlsRoute.PATCH(
      makeReq("/api/admin/assistant/shops/bad..id/controls", {
        method: "PATCH",
        role: "admin",
        body: { daily_cost_limit_vnd: 0, knowledge_disabled: true },
      }),
      { params: Promise.resolve({ shopId: "bad..id" }) }
    );
    assert.equal(badShop.status, 400);

    // Accept valid integer VND (0 = default) & toggle knowledge_disabled
    const ok = await shopControlsRoute.PATCH(
      makeReq("/api/admin/assistant/shops/shop-1/controls", {
        method: "PATCH",
        role: "admin",
        body: { daily_cost_limit_vnd: 0, knowledge_disabled: true },
      }),
      { params: Promise.resolve({ shopId: "shop-1" }) }
    );
    assert.equal(ok.status, 200);
    assert.equal(seenMethod, "PATCH");
    assert.ok(seenUrl.endsWith("/api/v1/admin/assistant/shops/shop-1/controls"), seenUrl);
    assert.deepEqual(seenBody, { daily_cost_limit_vnd: 0, knowledge_disabled: true });
    assert.deepEqual(await ok.json(), {
      shop_id: "shop-1",
      daily_cost_limit_vnd: 0,
      knowledge_disabled: true,
    });
  } finally {
    globalThis.fetch = origFetch;
  }
});
