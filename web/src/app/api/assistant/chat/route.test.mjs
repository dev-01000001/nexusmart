// Route & payload unit tests for POST /api/assistant/chat (Item 22).
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/assistant/chat/route.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();
const { cookieJar } = mockState;

const { POST } = await import("./route.ts");
const { buildBuyerAssistantChatPayload, isAffirmativeCartConfirmation, parseAssistantChatRequest } =
  await import("../../../../features/assistant/buyerChatRequest.ts");

function makeSiteChatReq(body, host = "gom-men-lam.nexusmart.localhost") {
  const origin = `http://${host}`;
  mockState.headers = new Headers({
    host,
    origin,
    "x-site-host": host,
    "x-site-id": "site-gom-1",
    "x-site-shop-id": "shop-gom-1",
  });
  return new Request(`${origin}/api/assistant/chat`, {
    method: "POST",
    headers: {
      host,
      origin,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

test("POST /api/assistant/chat forwards confirmed & conversation_id and enforces Host shop_id", async () => {
  const origFetch = globalThis.fetch;
  cookieJar.clear();
  cookieJar.set("nm_at", "buyer-jwt");

  let capturedBody = null;
  globalThis.fetch = async (url, init) => {
    const pathname = new URL(String(url)).pathname;
    if (pathname === "/api/v1/sites/by-host") {
      return new Response(
        JSON.stringify({
          site: { id: "site-gom-1", shop_id: "shop-gom-1", status: "PUBLISHED" },
          shop: { status: "ACTIVE" },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    if (pathname === "/api/v1/assistant/chat") {
      capturedBody = JSON.parse(String(init?.body ?? "{}"));
      return new Response('event: done\ndata: {"conversation_id":"conv-123"}\n\n', {
        status: 200,
        headers: { "content-type": "text/event-stream; charset=utf-8" },
      });
    }
    throw new Error(`Unexpected upstream URL: ${url}`);
  };

  try {
    const res = await POST(
      makeSiteChatReq({
        messages: [{ role: "user", content: "Đồng ý thêm vào giỏ" }],
        confirmed: true,
        conversation_id: "  conv-123  ",
        shop_id: "evil-foreign-shop",
      })
    );
    assert.equal(res.status, 200);
    assert.deepEqual(capturedBody, {
      messages: [{ role: "user", content: "Đồng ý thêm vào giỏ" }],
      shop_id: "shop-gom-1",
      confirmed: true,
      conversation_id: "conv-123",
    });
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("POST /api/assistant/chat rejects invalid confirmed type and overlong/invalid conversation_id", async () => {
  const origFetch = globalThis.fetch;
  let chatCalled = false;
  globalThis.fetch = async (url) => {
    const pathname = new URL(String(url)).pathname;
    if (pathname === "/api/v1/sites/by-host") {
      return new Response(
        JSON.stringify({
          site: { id: "site-gom-1", shop_id: "shop-gom-1", status: "PUBLISHED" },
          shop: { status: "ACTIVE" },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    chatCalled = true;
    return new Response("", { status: 200 });
  };

  try {
    const badConfirmed = await POST(
      makeSiteChatReq({
        messages: [{ role: "user", content: "Xin chào" }],
        confirmed: "true",
      })
    );
    assert.equal(badConfirmed.status, 400);

    const badConvLen = await POST(
      makeSiteChatReq({
        messages: [{ role: "user", content: "Xin chào" }],
        conversation_id: "a".repeat(121),
      })
    );
    assert.equal(badConvLen.status, 400);

    const badConvType = await POST(
      makeSiteChatReq({
        messages: [{ role: "user", content: "Xin chào" }],
        conversation_id: 12345,
      })
    );
    assert.equal(badConvType.status, 400);

    const badConvCtrl = await POST(
      makeSiteChatReq({
        messages: [{ role: "user", content: "Xin chào" }],
        conversation_id: "conv\ninjection",
      })
    );
    assert.equal(badConvCtrl.status, 400);

    assert.equal(chatCalled, false);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("buildBuyerAssistantChatPayload sends conversation_id across turns and sets confirmed on affirmative pending-cart reply", () => {
  const pendingMsg = [
    {
      role: "assistant",
      pendingCartActions: [
        { id: "a1", skuId: "sku-1", productName: "Ấm", quantity: 1, status: "pending" },
      ],
    },
  ];

  // Affirmative Vietnamese text reply with pending cart card -> confirmed: true + conversation_id
  assert.deepEqual(
    buildBuyerAssistantChatPayload({
      messages: [{ role: "user", content: "Đồng ý" }],
      conversationId: "conv-99",
      latestUserText: "Đồng ý",
      existingMessages: pendingMsg,
    }),
    {
      messages: [{ role: "user", content: "Đồng ý" }],
      conversation_id: "conv-99",
      confirmed: true,
    }
  );

  // Negation must NOT confirm
  assert.deepEqual(
    buildBuyerAssistantChatPayload({
      messages: [{ role: "user", content: "Không đồng ý, đổi màu khác" }],
      conversationId: "conv-99",
      latestUserText: "Không đồng ý, đổi màu khác",
      existingMessages: pendingMsg,
    }),
    {
      messages: [{ role: "user", content: "Không đồng ý, đổi màu khác" }],
      conversation_id: "conv-99",
    }
  );

  // Affirmative reply without pending cart card must NOT set confirmed
  assert.deepEqual(
    buildBuyerAssistantChatPayload({
      messages: [{ role: "user", content: "Ok cảm ơn" }],
      conversationId: "conv-99",
      latestUserText: "Ok cảm ơn",
      existingMessages: [{ role: "assistant" }],
    }),
    {
      messages: [{ role: "user", content: "Ok cảm ơn" }],
      conversation_id: "conv-99",
    }
  );

  // Explicit confirmed flag always sets confirmed: true
  assert.equal(
    parseAssistantChatRequest({
      messages: [{ role: "user", content: "ok" }],
      conversation_id: "conv-ok",
      confirmed: false,
    }).ok,
    true
  );

  // Item 35 (review run2 #5) + Run7 #2.2: long sentences, questions, and new product requests
  // starting with Có / Dạ / Vâng / Được / Thêm giúp MUST NOT auto-confirm a pending cart action.
  const mustNotConfirm = [
    "Dạ shop ơi thêm giúp mình 2 bình hoa gốm xanh vào giỏ",
    "Có sản phẩm nào rẻ hơn tầm 150k hả shop?",
    "Vâng, nhưng mình muốn hỏi màu khác còn không?",
    "Được rồi, cho mình xem thêm áo khoác",
    "Thêm giúp mình bình gốm màu trắng nhé",
    "Có màu đỏ không?",
    "Có màu đỏ không",
    "Có màu đỏ",
    "Đồng ý thêm 2 áo màu đỏ vào giỏ",
    "Không đồng ý thêm vào giỏ",
    "Thôi đừng thêm vào giỏ",
    "Xác nhận thêm vào giỏ?",
    "Đồng ý?",
    "OK?",
    "Ok xem thêm áo polo đi",
  ];
  for (const text of mustNotConfirm) {
    assert.equal(isAffirmativeCartConfirmation(text), false, `expected NOT to confirm: "${text}"`);
    const payload = buildBuyerAssistantChatPayload({
      messages: [{ role: "user", content: text }],
      conversationId: "conv-99",
      latestUserText: text,
      existingMessages: pendingMsg,
    });
    assert.equal(
      payload.confirmed,
      undefined,
      `expected payload.confirmed undefined for "${text}"`
    );
  }

  // Short closed confirmations (including lead + cart action, Run7 #2.2) MUST confirm cleanly
  for (const text of [
    "Có",
    "Đồng ý!",
    "OK",
    "Oke",
    "Xác nhận",
    "Thêm đi",
    "Thêm luôn",
    "Thêm vào giỏ",
    "Vâng.",
    "Dạ",
    "Dạ đồng ý",
    "Được",
    "Chốt",
    "Yes",
    "Confirm",
    "Đồng ý thêm vào giỏ",
    "Đồng ý thêm vào giỏ hàng",
    "Xác nhận thêm vào giỏ",
    "Xác nhận thêm vào giỏ hàng nhé",
    "ok thêm đi",
    "có, thêm vào giỏ",
    "Dạ đồng ý thêm vào giỏ hàng ạ",
    "Vâng, xác nhận thêm vào giỏ hàng nhé",
    "Được, cho vào giỏ nhé",
    "Chốt, mua luôn",
  ]) {
    assert.equal(
      isAffirmativeCartConfirmation(text),
      true,
      `expected short confirmation to match: "${text}"`
    );
    const payload = buildBuyerAssistantChatPayload({
      messages: [{ role: "user", content: text }],
      conversationId: "conv-99",
      latestUserText: text,
      existingMessages: pendingMsg,
    });
    assert.equal(payload.confirmed, true, `expected payload.confirmed === true for "${text}"`);
  }
});

test("POST /api/assistant/chat validates and forwards H1 page context, downgrades unknown kind to other, and strips invalid product_slug", async () => {
  const origFetch = globalThis.fetch;
  cookieJar.clear();
  cookieJar.set("nm_at", "buyer-jwt");

  const capturedBodies = [];
  globalThis.fetch = async (url, init) => {
    const pathname = new URL(String(url)).pathname;
    if (pathname === "/api/v1/sites/by-host") {
      return new Response(
        JSON.stringify({
          site: { id: "site-gom-1", shop_id: "shop-gom-1", status: "PUBLISHED" },
          shop: { status: "ACTIVE" },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    if (pathname === "/api/v1/assistant/chat") {
      capturedBodies.push(JSON.parse(String(init?.body ?? "{}")));
      return new Response('event: done\ndata: {"conversation_id":"conv-page"}\n\n', {
        status: 200,
        headers: { "content-type": "text/event-stream; charset=utf-8" },
      });
    }
    throw new Error(`Unexpected upstream URL: ${url}`);
  };

  try {
    // 1. Valid product page + valid slug -> forwarded intact
    const res1 = await POST(
      makeSiteChatReq({
        messages: [{ role: "user", content: "Sản phẩm này còn hàng không?" }],
        page: { kind: "product", product_slug: "bo-but-chi-mau-go-24-sac" },
      })
    );
    assert.equal(res1.status, 200);
    assert.deepEqual(capturedBodies[0].page, {
      kind: "product",
      product_slug: "bo-but-chi-mau-go-24-sac",
    });

    // 2. Cart page with spurious product_slug -> product_slug stripped, kind kept
    const res2 = await POST(
      makeSiteChatReq({
        messages: [{ role: "user", content: "Có mã giảm giá nào không?" }],
        page: { kind: "cart", product_slug: "bo-but-chi-mau-go-24-sac" },
      })
    );
    assert.equal(res2.status, 200);
    assert.deepEqual(capturedBodies[1].page, { kind: "cart" });

    // 3. Unknown kind -> downgraded to other, slug dropped
    const res3 = await POST(
      makeSiteChatReq({
        messages: [{ role: "user", content: "Xin chào" }],
        page: { kind: "admin_secret", product_slug: "bo-but-chi-mau-go-24-sac" },
      })
    );
    assert.equal(res3.status, 200);
    assert.deepEqual(capturedBodies[2].page, { kind: "other" });

    // 4. Product page with invalid slug (uppercase / traversal / >120 chars) -> slug dropped, kind kept
    const res4 = await POST(
      makeSiteChatReq({
        messages: [{ role: "user", content: "Tư vấn sản phẩm này" }],
        page: { kind: "product", product_slug: "../BAD_SLUG" },
      })
    );
    assert.equal(res4.status, 200);
    assert.deepEqual(capturedBodies[3].page, { kind: "product" });

    const res5 = await POST(
      makeSiteChatReq({
        messages: [{ role: "user", content: "Tư vấn sản phẩm này" }],
        page: { kind: "product", product_slug: "a".repeat(121) },
      })
    );
    assert.equal(res5.status, 200);
    assert.deepEqual(capturedBodies[4].page, { kind: "product" });

    // 5. Missing page -> omitted from upstream body (backward compatible)
    const res6 = await POST(
      makeSiteChatReq({
        messages: [{ role: "user", content: "Chính sách đổi trả" }],
      })
    );
    assert.equal(res6.status, 200);
    assert.equal("page" in capturedBodies[5], false);

    // 6. Non-object page -> downgraded to other
    const res7 = await POST(
      makeSiteChatReq({
        messages: [{ role: "user", content: "Xin chào" }],
        page: "cart",
      })
    );
    assert.equal(res7.status, 200);
    assert.deepEqual(capturedBodies[6].page, { kind: "other" });
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("buildBuyerAssistantChatPayload attaches sanitized H1 page context and omits when absent", () => {
  assert.deepEqual(
    buildBuyerAssistantChatPayload({
      messages: [{ role: "user", content: "Mã giảm giá" }],
      page: { kind: "cart" },
    }),
    {
      messages: [{ role: "user", content: "Mã giảm giá" }],
      page: { kind: "cart" },
    }
  );
  assert.deepEqual(
    buildBuyerAssistantChatPayload({
      messages: [{ role: "user", content: "Tư vấn" }],
      page: { kind: "product", product_slug: "ao-thun-cotton-220gsm" },
    }),
    {
      messages: [{ role: "user", content: "Tư vấn" }],
      page: { kind: "product", product_slug: "ao-thun-cotton-220gsm" },
    }
  );
  assert.deepEqual(
    buildBuyerAssistantChatPayload({
      messages: [{ role: "user", content: "Hỏi" }],
      page: { kind: "unknown_kind", product_slug: "bad slug" },
    }),
    {
      messages: [{ role: "user", content: "Hỏi" }],
      page: { kind: "other" },
    }
  );
  assert.equal(
    "page" in
      buildBuyerAssistantChatPayload({
        messages: [{ role: "user", content: "Hỏi" }],
      }),
    false
  );
});

test("POST /api/assistant/chat preserves allowlisted 429 codes + Retry-After and normalizes unknown 429 codes to RATE_LIMITED", async () => {
  const origFetch = globalThis.fetch;
  cookieJar.clear();
  cookieJar.set("nm_at", "buyer-jwt");

  let next429 = { code: "BUDGET_EXCEEDED", message: "daily budget", retryAfter: "3600" };
  globalThis.fetch = async (url) => {
    const pathname = new URL(String(url)).pathname;
    if (pathname === "/api/v1/sites/by-host") {
      return new Response(
        JSON.stringify({
          site: { id: "site-gom-1", shop_id: "shop-gom-1", status: "PUBLISHED" },
          shop: { status: "ACTIVE" },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    if (pathname === "/api/v1/assistant/chat") {
      const headers = { "content-type": "application/json" };
      if (next429.retryAfter) headers["retry-after"] = next429.retryAfter;
      return new Response(
        JSON.stringify({ error: { code: next429.code, message: next429.message } }),
        { status: 429, headers }
      );
    }
    throw new Error(`Unexpected upstream URL: ${url}`);
  };

  try {
    const cases = [
      {
        upstream: { code: "BUDGET_EXCEEDED", message: "daily cost budget exceeded", retryAfter: "3600" },
        wantCode: "BUDGET_EXCEEDED",
        wantRetry: "3600",
        wantMsg: /ngân sách/i,
      },
      {
        upstream: { code: "QUOTA_EXCEEDED", message: "user quota exceeded", retryAfter: "7200" },
        wantCode: "QUOTA_EXCEEDED",
        wantRetry: "7200",
        wantMsg: /hạn mức/i,
      },
      {
        upstream: { code: "USER_QUOTA_EXCEEDED", message: "token quota", retryAfter: "1800" },
        wantCode: "USER_QUOTA_EXCEEDED",
        wantRetry: "1800",
        wantMsg: /hạn mức/i,
      },
      {
        upstream: { code: "ABUSE_LOCKED", message: "policy violation lock", retryAfter: "900" },
        wantCode: "ABUSE_LOCKED",
        wantRetry: "900",
        wantMsg: /tạm khóa/i,
      },
      {
        upstream: {
          code: "RATE_LIMITED",
          message: "Bạn đã đạt hạn mức sử dụng Trợ lý AI trong ngày. Vui lòng thử lại sau.",
          retryAfter: "43200",
        },
        wantCode: "QUOTA_EXCEEDED",
        wantRetry: "43200",
        wantMsg: /hạn mức/i,
      },
      {
        upstream: { code: "RATE_LIMITED", message: "too many requests", retryAfter: "60" },
        wantCode: "RATE_LIMITED",
        wantRetry: "60",
        wantMsg: /quá nhanh/i,
      },
      {
        upstream: { code: "SECRET_INTERNAL_LIMIT", message: "redis bucket", retryAfter: "30" },
        wantCode: "RATE_LIMITED",
        wantRetry: "30",
        wantMsg: /quá nhanh/i,
      },
    ];

    for (const tc of cases) {
      next429 = tc.upstream;
      const res = await POST(
        makeSiteChatReq({ messages: [{ role: "user", content: "Xin chào" }] })
      );
      assert.equal(res.status, 429);
      assert.equal(res.headers.get("retry-after"), tc.wantRetry);
      const body = await res.json();
      assert.equal(body.error.code, tc.wantCode, `upstream=${tc.upstream.code}`);
      assert.match(body.error.message, tc.wantMsg, `upstream=${tc.upstream.code}`);
    }
  } finally {
    globalThis.fetch = origFetch;
  }
});

function makeRootChatReq(body, { token = null, host = "nexusmart.localhost" } = {}) {
  cookieJar.clear();
  if (token) cookieJar.set("nm_at", token);
  const origin = `http://${host}`;
  mockState.headers = new Headers({ host, origin });
  return new Request(`${origin}/api/assistant/chat`, {
    method: "POST",
    headers: {
      host,
      origin,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

function makeFakeSellerJwt(role = "seller", shopId = "shop-seller-real") {
  const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(
    JSON.stringify({
      sub: "user-seller-1",
      role,
      shop_id: shopId,
      exp: Math.floor(Date.now() / 1000) + 3600,
    })
  ).toString("base64url");
  return `${h}.${p}.sig`;
}

test("POST /api/assistant/chat preview mode uses verified seller session shop_id (ignores spoofed body shop_id) and returns 403 without seller session", async () => {
  const origFetch = globalThis.fetch;
  let capturedBody = null;
  let capturedAuth = "";
  let siteLookupCalled = false;
  let mockUser = { id: "user-seller-1", role: "seller", shop_id: "shop-seller-real" };

  globalThis.fetch = async (url, init) => {
    const pathname = new URL(String(url)).pathname;
    if (pathname === "/api/v1/sites/by-host") {
      siteLookupCalled = true;
      return new Response(JSON.stringify({ error: { code: "NOT_FOUND" } }), { status: 404 });
    }
    if (pathname === "/api/v1/users/me") {
      return new Response(JSON.stringify({ user: mockUser }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (pathname === "/api/v1/assistant/chat") {
      capturedBody = JSON.parse(String(init?.body ?? "{}"));
      capturedAuth = init?.headers?.Authorization ?? "";
      return new Response('event: done\ndata: {"conversation_id":"conv-preview"}\n\n', {
        status: 200,
        headers: { "content-type": "text/event-stream; charset=utf-8" },
      });
    }
    throw new Error(`Unexpected upstream URL: ${url}`);
  };

  try {
    // 1. No session at all on preview -> 403 (never 401 or 404)
    const noSessionRes = await POST(
      makeRootChatReq({
        messages: [{ role: "user", content: "Chạy thử" }],
        preview: true,
        shop_id: "spoofed-shop",
      })
    );
    assert.equal(noSessionRes.status, 403);
    assert.equal(siteLookupCalled, false);

    // 2. Logged-in buyer trying preview -> 403
    mockUser = { id: "user-buyer-1", role: "buyer", shop_id: "" };
    const buyerRes = await POST(
      makeRootChatReq(
        {
          messages: [{ role: "user", content: "Chạy thử" }],
          preview: true,
          shop_id: "spoofed-shop",
        },
        { token: makeFakeSellerJwt("buyer", "") }
      )
    );
    assert.equal(buyerRes.status, 403);
    assert.equal(siteLookupCalled, false);

    // 3. Verified seller on root host with spoofed shop_id in body -> uses seller session shop_id + forwards preview: true + JWT
    const sellerJwt = makeFakeSellerJwt("seller", "shop-seller-real");
    mockUser = { id: "user-seller-1", role: "seller", shop_id: "shop-seller-real" };
    const okRes = await POST(
      makeRootChatReq(
        {
          messages: [{ role: "user", content: "Chính sách giao hàng thế nào?" }],
          preview: true,
          shop_id: "evil-other-shop",
        },
        { token: sellerJwt }
      )
    );
    assert.equal(okRes.status, 200);
    assert.equal(siteLookupCalled, false);
    assert.equal(capturedAuth, `Bearer ${sellerJwt}`);
    assert.deepEqual(capturedBody, {
      messages: [{ role: "user", content: "Chính sách giao hàng thế nào?" }],
      shop_id: "shop-seller-real",
      preview: true,
    });
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("buildBuyerAssistantChatPayload sets preview only when mode is preview and POST /api/assistant/chat maps ASSISTANT_DISABLED, SHOP_BUDGET_EXCEEDED, and CONVERSATION_LIMIT", async () => {
  // Payload preview flag only in preview mode
  const sitePayload = buildBuyerAssistantChatPayload({
    messages: [{ role: "user", content: "Xin chào" }],
    mode: "site",
  });
  assert.equal("preview" in sitePayload, false);

  const defaultPayload = buildBuyerAssistantChatPayload({
    messages: [{ role: "user", content: "Xin chào" }],
  });
  assert.equal("preview" in defaultPayload, false);

  const previewPayload = buildBuyerAssistantChatPayload({
    messages: [{ role: "user", content: "Xin chào" }],
    mode: "preview",
  });
  assert.equal(previewPayload.preview, true);

  assert.equal(
    parseAssistantChatRequest({
      messages: [{ role: "user", content: "Xin chào" }],
      preview: "true",
    }).ok,
    false
  );

  // Upstream 403 ASSISTANT_DISABLED & 429 SHOP_BUDGET_EXCEEDED / CONVERSATION_LIMIT
  const origFetch = globalThis.fetch;
  cookieJar.clear();
  cookieJar.set("nm_at", "buyer-jwt");
  let nextErr = { status: 403, code: "ASSISTANT_DISABLED", message: "disabled" };

  globalThis.fetch = async (url) => {
    const pathname = new URL(String(url)).pathname;
    if (pathname === "/api/v1/sites/by-host") {
      return new Response(
        JSON.stringify({
          site: { id: "site-gom-1", shop_id: "shop-gom-1", status: "PUBLISHED" },
          shop: { status: "ACTIVE" },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    if (pathname === "/api/v1/assistant/chat") {
      return new Response(
        JSON.stringify({ error: { code: nextErr.code, message: nextErr.message } }),
        { status: nextErr.status, headers: { "content-type": "application/json" } }
      );
    }
    throw new Error(`Unexpected upstream URL: ${url}`);
  };

  try {
    const errorCases = [
      {
        upstream: { status: 403, code: "ASSISTANT_DISABLED", message: "shop assistant disabled" },
        wantStatus: 403,
        wantCode: "ASSISTANT_DISABLED",
        wantMsg: "Cửa hàng chưa bật Trợ lý AI. Bạn có thể nhắn tin cho cửa hàng.",
      },
      {
        upstream: { status: 429, code: "SHOP_BUDGET_EXCEEDED", message: "shop daily budget" },
        wantStatus: 429,
        wantCode: "SHOP_BUDGET_EXCEEDED",
        wantMsg: "Trợ lý AI của cửa hàng tạm ngưng trong hôm nay. Bạn có thể nhắn tin cho cửa hàng.",
      },
      {
        upstream: { status: 429, code: "CONVERSATION_LIMIT", message: "guest limit 50" },
        wantStatus: 429,
        wantCode: "CONVERSATION_LIMIT",
        wantMsg: "Cuộc trò chuyện đã dài. Hãy đăng nhập hoặc bắt đầu cuộc trò chuyện mới.",
      },
    ];
    for (const tc of errorCases) {
      nextErr = tc.upstream;
      const res = await POST(makeSiteChatReq({ messages: [{ role: "user", content: "Hỏi" }] }));
      assert.equal(res.status, tc.wantStatus);
      const body = await res.json();
      assert.equal(body.error?.code, tc.wantCode);
      assert.equal(body.error?.message, tc.wantMsg);
    }
  } finally {
    globalThis.fetch = origFetch;
  }
});
