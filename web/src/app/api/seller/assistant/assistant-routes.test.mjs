// Behavioral route tests for Seller AI Suggest-Reply BFF endpoints (UC-AI10).
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/seller/assistant/assistant-routes.test.mjs
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();

const settingsRoute = await import("./settings/route.ts");
const suggestReplyRoute = await import("./suggest-reply/route.ts");
const feedbackRoute = await import("./suggest-reply/feedback/route.ts");
const statsRoute = await import("./suggest-reply/stats/route.ts");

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

describe("GET & PUT /api/seller/assistant/settings", () => {
  it("blocks 401 unauthenticated and 403 non-seller callers", async () => {
    const origFetch = globalThis.fetch;
    try {
      let called = 0;
      globalThis.fetch = async () => {
        called += 1;
        throw new Error("should not call upstream");
      };
      const unauth = await settingsRoute.GET(
        makeReq("/api/seller/assistant/settings", { authed: false })
      );
      assert.equal(unauth.status, 401);
      assert.equal(called, 0);

      globalThis.fetch = async (input) => {
        const url = new URL(typeof input === "string" ? input : input.url);
        if (url.pathname === "/api/v1/users/me") {
          return jsonResponse({ user: { id: "buyer-1", role: "buyer", shop_id: "" } });
        }
        throw new Error(`unexpected call ${url.pathname}`);
      };
      const forbidden = await settingsRoute.GET(
        makeReq("/api/seller/assistant/settings", {
          jwt: makeFakeJwt({ sub: "buyer-1", role: "buyer", shopId: "" }),
        })
      );
      assert.equal(forbidden.status, 403);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("GET forwards to gateway and defaults suggest_reply_enabled to true", async () => {
    const restore = stubSellerUpstream((url, init) => {
      assert.equal(url.pathname, "/api/v1/seller/assistant/settings");
      assert.equal(init.method ?? "GET", "GET");
      return jsonResponse({ shop_id: SELLER_SHOP_ID });
    });
    try {
      const res = await settingsRoute.GET(makeReq("/api/seller/assistant/settings"));
      assert.equal(res.status, 200);
      assert.equal(res.headers.get("cache-control"), "no-store");
      assert.deepEqual(await res.json(), {
        shop_id: SELLER_SHOP_ID,
        suggest_reply_enabled: true,
      });
    } finally {
      restore();
    }
  });

  it("PUT enforces CSRF origin, validates boolean body, strips client shop_id, and forwards", async () => {
    const csrfRes = await settingsRoute.PUT(
      makeReq("/api/seller/assistant/settings", {
        method: "PUT",
        body: { suggest_reply_enabled: false },
        origin: "https://evil.example",
      })
    );
    assert.equal(csrfRes.status, 403);
    assert.equal((await csrfRes.json()).error.code, "BAD_ORIGIN");

    let forwardedBody = null;
    const restore = stubSellerUpstream((url, init) => {
      assert.equal(url.pathname, "/api/v1/seller/assistant/settings");
      assert.equal(init.method, "PUT");
      forwardedBody = JSON.parse(String(init.body));
      return jsonResponse({
        shop_id: SELLER_SHOP_ID,
        suggest_reply_enabled: false,
        updated_at: "2026-12-09T03:00:00Z",
      });
    });

    try {
      const badRes = await settingsRoute.PUT(
        makeReq("/api/seller/assistant/settings", {
          method: "PUT",
          body: { suggest_reply_enabled: "false" },
        })
      );
      assert.equal(badRes.status, 400);
      assert.equal((await badRes.json()).error.code, "INVALID_SUGGEST_REPLY_SETTINGS");
      assert.equal(forwardedBody, null);

      const okRes = await settingsRoute.PUT(
        makeReq("/api/seller/assistant/settings", {
          method: "PUT",
          body: { suggest_reply_enabled: false, shop_id: SPOOFED_SHOP_ID },
        })
      );
      assert.equal(okRes.status, 200);
      assert.equal(okRes.headers.get("cache-control"), "no-store");
      assert.deepEqual(forwardedBody, { suggest_reply_enabled: false });
      assert.deepEqual(await okRes.json(), {
        shop_id: SELLER_SHOP_ID,
        suggest_reply_enabled: false,
        updated_at: "2026-12-09T03:00:00Z",
      });
    } finally {
      restore();
    }
  });
});

describe("POST /api/seller/assistant/suggest-reply", () => {
  it("preserves suggestion_id and option ids from upstream", async () => {
    const restore = stubSellerUpstream((url, init) => {
      assert.equal(url.pathname, "/api/v1/seller/assistant/suggest-reply");
      assert.equal(init.method, "POST");
      return jsonResponse({
        suggestion_id: "550e8400-e29b-41d4-a716-446655440000",
        suggestions: [
          { id: "opt-1", text: "Sản phẩm còn sẵn màu đen size M ạ.", tone: "friendly" },
          { id: "opt-2", text: "Cửa hàng sẽ gửi trong hôm nay.", tone: "concise" },
        ],
        needs_more_info: false,
        injection_detected: false,
        ai_generated: true,
      });
    });

    try {
      const res = await suggestReplyRoute.POST(
        makeReq("/api/seller/assistant/suggest-reply", {
          method: "POST",
          body: {
            conversation_id: "conv-1",
            messages: [{ role: "buyer", content: "Áo này còn size M không?" }],
          },
        })
      );
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), {
        suggestion_id: "550e8400-e29b-41d4-a716-446655440000",
        suggestions: [
          { id: "opt-1", text: "Sản phẩm còn sẵn màu đen size M ạ.", tone: "friendly" },
          { id: "opt-2", text: "Cửa hàng sẽ gửi trong hôm nay.", tone: "concise" },
        ],
        needs_more_info: false,
        injection_detected: false,
        ai_generated: true,
      });
    } finally {
      restore();
    }
  });

  it("maps upstream 409 FAILED_PRECONDITION cleanly when disabled in shop settings", async () => {
    const restore = stubSellerUpstream(() =>
      jsonResponse(
        {
          error: {
            code: "FAILED_PRECONDITION",
            message: "suggest_reply is disabled for this shop",
          },
        },
        409
      )
    );

    try {
      const res = await suggestReplyRoute.POST(
        makeReq("/api/seller/assistant/suggest-reply", {
          method: "POST",
          body: {
            conversation_id: "conv-1",
            messages: [{ role: "buyer", content: "Còn hàng không?" }],
          },
        })
      );
      assert.equal(res.status, 409);
      const data = await res.json();
      assert.equal(data.error.code, "FAILED_PRECONDITION");
      assert.ok(data.error.message.includes("Gợi ý trả lời AI"));
      assert.ok(!data.error.message.includes("suggest_reply"));
    } finally {
      restore();
    }
  });
});

describe("POST /api/seller/assistant/suggest-reply/feedback", () => {
  it("enforces CSRF, auth, and input validation, and forwards idempotent feedback without client shop_id", async () => {
    const csrfRes = await feedbackRoute.POST(
      makeReq("/api/seller/assistant/suggest-reply/feedback", {
        method: "POST",
        body: { suggestion_id: "sugg-1", outcome: "accepted" },
        origin: "https://other.localhost",
      })
    );
    assert.equal(csrfRes.status, 403);

    const unauthRes = await feedbackRoute.POST(
      makeReq("/api/seller/assistant/suggest-reply/feedback", {
        method: "POST",
        authed: false,
        body: { suggestion_id: "sugg-1", outcome: "accepted" },
      })
    );
    assert.equal(unauthRes.status, 401);

    let forwardedBody = null;
    const restore = stubSellerUpstream((url, init) => {
      assert.equal(url.pathname, "/api/v1/seller/assistant/suggest-reply/feedback");
      assert.equal(init.method, "POST");
      forwardedBody = JSON.parse(String(init.body));
      return jsonResponse({
        ok: true,
        suggestion_id: "sugg-1",
        outcome: "edited",
        already_recorded: true,
      });
    });

    try {
      const badOutcome = await feedbackRoute.POST(
        makeReq("/api/seller/assistant/suggest-reply/feedback", {
          method: "POST",
          body: { suggestion_id: "sugg-1", outcome: "clicked" },
        })
      );
      assert.equal(badOutcome.status, 400);
      assert.equal((await badOutcome.json()).error.code, "INVALID_FEEDBACK_OUTCOME");
      assert.equal(forwardedBody, null);

      const okRes = await feedbackRoute.POST(
        makeReq("/api/seller/assistant/suggest-reply/feedback", {
          method: "POST",
          body: {
            suggestion_id: "sugg-1",
            outcome: "edited",
            selected_option_id: "opt-2",
            shop_id: SPOOFED_SHOP_ID,
          },
        })
      );
      assert.equal(okRes.status, 200);
      assert.equal(okRes.headers.get("cache-control"), "no-store");
      assert.deepEqual(forwardedBody, {
        suggestion_id: "sugg-1",
        outcome: "edited",
        selected_option_id: "opt-2",
      });
      assert.deepEqual(await okRes.json(), {
        ok: true,
        suggestion_id: "sugg-1",
        outcome: "edited",
        already_recorded: true,
      });
    } finally {
      restore();
    }
  });
});

describe("GET /api/seller/assistant/suggest-reply/stats", () => {
  it("validates days param (0..365), enforces seller session, and forwards stats", async () => {
    const unauth = await statsRoute.GET(
      makeReq("/api/seller/assistant/suggest-reply/stats?days=30", { authed: false })
    );
    assert.equal(unauth.status, 401);

    const seenPaths = [];
    const restore = stubSellerUpstream((url, init) => {
      assert.equal(init.method ?? "GET", "GET");
      seenPaths.push(`${url.pathname}${url.search}`);
      return jsonResponse({
        shop_id: SELLER_SHOP_ID,
        total_suggestions: 20,
        accepted_count: 9,
        edited_count: 6,
        dismissed_count: 5,
        adoption_rate_pct: 75,
      });
    });

    try {
      const badDays = await statsRoute.GET(
        makeReq("/api/seller/assistant/suggest-reply/stats?days=400")
      );
      assert.equal(badDays.status, 400);
      assert.equal((await badDays.json()).error.code, "INVALID_STATS_DAYS");

      const negDays = await statsRoute.GET(
        makeReq("/api/seller/assistant/suggest-reply/stats?days=-5")
      );
      assert.equal(negDays.status, 400);

      const res30 = await statsRoute.GET(
        makeReq("/api/seller/assistant/suggest-reply/stats?days=30")
      );
      assert.equal(res30.status, 200);
      assert.equal(res30.headers.get("cache-control"), "no-store");
      assert.deepEqual(await res30.json(), {
        shop_id: SELLER_SHOP_ID,
        total_suggestions: 20,
        accepted_count: 9,
        edited_count: 6,
        dismissed_count: 5,
        adoption_rate_pct: 75,
      });

      const resAll = await statsRoute.GET(
        makeReq("/api/seller/assistant/suggest-reply/stats?days=0")
      );
      assert.equal(resAll.status, 200);

      const resDefault = await statsRoute.GET(makeReq("/api/seller/assistant/suggest-reply/stats"));
      assert.equal(resDefault.status, 200);

      assert.deepEqual(seenPaths, [
        "/api/v1/seller/assistant/suggest-reply/stats?days=30",
        "/api/v1/seller/assistant/suggest-reply/stats?days=0",
        "/api/v1/seller/assistant/suggest-reply/stats",
      ]);
    } finally {
      restore();
    }
  });
});
