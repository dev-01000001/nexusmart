import assert from "node:assert/strict";
import test from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();

const policyListRoute = await import("./policies/route.ts");
const policySlugRoute = await import("./policies/[slug]/route.ts");
const qualityStatsRoute = await import("./quality-stats/route.ts");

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
