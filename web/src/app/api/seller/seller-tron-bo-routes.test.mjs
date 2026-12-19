import assert from "node:assert/strict";
import test from "node:test";
import { setupRouteTestLoader } from "../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();

const sellerMessagesRoute = await import("./chat/conversations/[id]/messages/route.ts");
const sellerAutoReplyRoute = await import("./chat/auto-reply/route.ts");
const blockedBuyersRoute = await import("./chat/blocked-buyers/route.ts");
const blockedBuyerByIdRoute = await import("./chat/blocked-buyers/[buyerId]/route.ts");
const responseStatsRoute = await import("./chat/response-stats/route.ts");
const shopVacationRoute = await import("./shop/vacation/route.ts");
const productImportRoute = await import("./products/import/route.ts");
const shippingSettingsRoute = await import("./shipping-settings/route.ts");

const HOST = "nexusmart.localhost";
const SHOP_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SELLER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const BUYER_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const CONV_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const VOUCHER_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

function makeJwt() {
  const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(
    JSON.stringify({
      sub: SELLER_ID,
      role: "seller",
      shop_id: SHOP_ID,
      exp: Math.floor(Date.now() / 1000) + 3600,
    })
  ).toString("base64url");
  return `${h}.${p}.sig`;
}

function makeReq(pathAndQuery, { method = "GET", body, rawBody, contentType } = {}) {
  mockState.cookieJar.clear();
  mockState.cookieJar.set("nm_at", makeJwt());
  const reqHeaders = new Headers({
    host: HOST,
    origin: `http://${HOST}`,
    ...(contentType
      ? { "content-type": contentType }
      : body !== undefined
        ? { "content-type": "application/json" }
        : {}),
  });
  mockState.headers = reqHeaders;
  const rawUrl = `http://${HOST}${pathAndQuery}`;
  const req = new Request(rawUrl, {
    method,
    headers: reqHeaders,
    body: rawBody !== undefined ? rawBody : body !== undefined ? JSON.stringify(body) : undefined,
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

function mockSellerFetch(handler) {
  return async (input, init) => {
    const url = String(input);
    if (url.endsWith("/api/v1/users/me")) {
      return jsonRes({
        user: {
          id: SELLER_ID,
          role: "seller",
          shop_id: SHOP_ID,
          email: "seller@nexusmart.vn",
          full_name: "Chủ cửa hàng",
        },
      });
    }
    return handler(url, init);
  };
}

test("S09: POST /api/seller/chat/conversations/[id]/messages allows kind=voucher", async () => {
  const origFetch = globalThis.fetch;
  let sentPayload = null;
  try {
    globalThis.fetch = mockSellerFetch((url, init) => {
      if (
        init?.method === "POST" &&
        url.includes(`/api/v1/chat/conversations/${CONV_ID}/messages`)
      ) {
        sentPayload = JSON.parse(String(init.body));
        return jsonRes(
          {
            message: {
              id: "msg-1",
              conversation_id: CONV_ID,
              sender_id: SELLER_ID,
              sender_role: "seller",
              kind: "voucher",
              body: sentPayload.body,
              ref_id: sentPayload.ref_id,
              metadata: sentPayload.metadata,
              created_at: "2026-12-11T05:00:00Z",
            },
          },
          201
        );
      }
      // ownership check GET messages?limit=1
      return jsonRes({
        conversation: { id: CONV_ID, shop_id: SHOP_ID, buyer_id: BUYER_ID },
        items: [],
      });
    });

    const res = await sellerMessagesRoute.POST(
      makeReq(`/api/seller/chat/conversations/${CONV_ID}/messages`, {
        method: "POST",
        body: {
          kind: "voucher",
          body: "SALE20",
          ref_id: VOUCHER_ID,
          metadata: {
            voucher_id: VOUCHER_ID,
            code: "SALE20",
            title: "Giảm 20.000₫",
            discount_label: "Giảm 20.000₫",
            min_order_vnd: 100000,
          },
        },
      }),
      { params: Promise.resolve({ id: CONV_ID }) }
    );
    assert.equal(res.status, 201);
    assert.equal(sentPayload.kind, "voucher");
    assert.equal(sentPayload.ref_id, VOUCHER_ID);
    const data = await res.json();
    assert.equal(data.message.kind, "voucher");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("S09: GET/PUT /api/seller/chat/auto-reply preserves auto-reply while saving quick_replies", async () => {
  const origFetch = globalThis.fetch;
  let putBody = null;
  try {
    globalThis.fetch = mockSellerFetch((url, init) => {
      if (
        url.endsWith("/api/v1/seller/chat/auto-reply") &&
        (!init?.method || init.method === "GET")
      ) {
        return jsonRes({
          config: {
            enabled: true,
            greeting_message: "Chào bạn đến cửa hàng!",
            offline_enabled: false,
            offline_message: "",
            quick_replies: [{ id: "qr-old", title: "Cũ", text: "Nội dung cũ" }],
          },
        });
      }
      if (url.endsWith("/api/v1/seller/chat/auto-reply") && init?.method === "PUT") {
        putBody = JSON.parse(String(init.body));
        return jsonRes({ config: putBody });
      }
      return jsonRes({}, 404);
    });

    const getRes = await sellerAutoReplyRoute.GET(makeReq("/api/seller/chat/auto-reply"));
    assert.equal(getRes.status, 200);
    const getData = await getRes.json();
    assert.equal(getData.quick_replies.length, 1);

    const putRes = await sellerAutoReplyRoute.PUT(
      makeReq("/api/seller/chat/auto-reply", {
        method: "PUT",
        body: {
          quick_replies: [{ id: "qr-1", title: "Cảm ơn", text: "Cảm ơn bạn đã ủng hộ cửa hàng!" }],
        },
      })
    );
    assert.equal(putRes.status, 200);
    assert.equal(putBody.enabled, true);
    assert.equal(putBody.greeting_message, "Chào bạn đến cửa hàng!");
    assert.equal(putBody.quick_replies.length, 1);
    assert.equal(putBody.quick_replies[0].title, "Cảm ơn");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("S09: blocked buyers GET/POST/DELETE and response-stats derive shop_id from session", async () => {
  const origFetch = globalThis.fetch;
  const calls = [];
  try {
    globalThis.fetch = mockSellerFetch((url, init) => {
      calls.push({ url, method: init?.method || "GET" });
      if (url.includes("/api/v1/seller/chat/blocked-buyers") && init?.method === "POST") {
        return jsonRes({
          blocked: {
            shop_id: SHOP_ID,
            buyer_id: BUYER_ID,
            reason: "Quấy rối",
            blocked_by: SELLER_ID,
            created_at: "2026-12-11T05:00:00Z",
          },
          already_blocked: false,
        });
      }
      if (
        url.includes(`/api/v1/seller/chat/blocked-buyers/${BUYER_ID}`) &&
        init?.method === "DELETE"
      ) {
        return jsonRes({ ok: true, was_blocked: true });
      }
      if (url.includes("/api/v1/seller/chat/blocked-buyers")) {
        return jsonRes({ items: [], page: 1, page_size: 20, total: 0 });
      }
      if (url.endsWith(`/api/v1/shops/${SHOP_ID}/response-stats`)) {
        return jsonRes({
          shop_id: SHOP_ID,
          response_rate_pct: 92,
          avg_first_response_seconds: 120,
          window_days: 30,
          conversations_considered: 15,
        });
      }
      return jsonRes({}, 404);
    });

    const listRes = await blockedBuyersRoute.GET(
      makeReq("/api/seller/chat/blocked-buyers?page=1&page_size=20")
    );
    assert.equal(listRes.status, 200);

    const blockRes = await blockedBuyersRoute.POST(
      makeReq("/api/seller/chat/blocked-buyers", {
        method: "POST",
        body: { buyer_id: BUYER_ID, reason: "Quấy rối" },
      })
    );
    assert.equal(blockRes.status, 200);

    const unblockRes = await blockedBuyerByIdRoute.DELETE(
      makeReq(`/api/seller/chat/blocked-buyers/${BUYER_ID}`, { method: "DELETE" }),
      { params: Promise.resolve({ buyerId: BUYER_ID }) }
    );
    assert.equal(unblockRes.status, 200);

    const statsRes = await responseStatsRoute.GET(makeReq("/api/seller/chat/response-stats"));
    assert.equal(statsRes.status, 200);
    const statsData = await statsRes.json();
    assert.equal(statsData.response_rate_pct, 92);
    assert.ok(calls.some((c) => c.url.endsWith(`/api/v1/shops/${SHOP_ID}/response-stats`)));
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("B21: PUT /api/seller/shop/vacation validates future date and proxies to gateway", async () => {
  const origFetch = globalThis.fetch;
  let sentBody = null;
  try {
    globalThis.fetch = mockSellerFetch((url, init) => {
      if (url.endsWith("/api/v1/seller/shop/vacation") && init?.method === "PUT") {
        sentBody = JSON.parse(String(init.body));
        return jsonRes({
          shop: {
            id: SHOP_ID,
            name: "Cửa hàng A",
            vacation_mode: sentBody.vacation_mode,
            vacation_message: sentBody.vacation_message,
            vacation_until: sentBody.vacation_until,
          },
        });
      }
      return jsonRes({}, 404);
    });

    const badPast = await shopVacationRoute.PUT(
      makeReq("/api/seller/shop/vacation", {
        method: "PUT",
        body: {
          vacation_mode: true,
          vacation_message: "Nghỉ",
          vacation_until: "2020-01-01T00:00:00Z",
        },
      })
    );
    assert.equal(badPast.status, 400);
    const badPastBody = await badPast.json();
    assert.equal(badPastBody.error?.code, "INVALID_VACATION_UNTIL");

    const dayMs = 24 * 60 * 60 * 1000;
    const plus89Iso = new Date(Date.now() + 89 * dayMs).toISOString();
    const plus91Iso = new Date(Date.now() + 91 * dayMs).toISOString();

    const tooFarRes = await shopVacationRoute.PUT(
      makeReq("/api/seller/shop/vacation", {
        method: "PUT",
        body: {
          vacation_mode: true,
          vacation_message: "Nghỉ dài",
          vacation_until: plus91Iso,
        },
      })
    );
    assert.equal(tooFarRes.status, 400);
    const tooFarBody = await tooFarRes.json();
    assert.equal(tooFarBody.error?.code, "VACATION_UNTIL_TOO_FAR");
    assert.match(tooFarBody.error?.message ?? "", /90 ngày/);

    const okRes = await shopVacationRoute.PUT(
      makeReq("/api/seller/shop/vacation", {
        method: "PUT",
        body: {
          vacation_mode: true,
          vacation_message: "Nghỉ lễ cuối năm",
          vacation_until: plus89Iso,
        },
      })
    );
    assert.equal(okRes.status, 200);
    assert.equal(sentBody.vacation_mode, true);
    assert.equal(sentBody.vacation_message, "Nghỉ lễ cuối năm");

    globalThis.fetch = mockSellerFetch(() =>
      jsonRes(
        {
          error: {
            code: "INVALID_ARGUMENT",
            message: "INVALID_VACATION_UNTIL: boundary mismatch",
          },
        },
        400
      )
    );
    const fallbackRes = await shopVacationRoute.PUT(
      makeReq("/api/seller/shop/vacation", {
        method: "PUT",
        body: {
          vacation_mode: true,
          vacation_message: "Nghỉ sát biên",
          vacation_until: plus89Iso,
        },
      })
    );
    assert.equal(fallbackRes.status, 400);
    const fallbackBody = await fallbackRes.json();
    assert.equal(fallbackBody.error?.code, "INVALID_VACATION_UNTIL");
    assert.match(fallbackBody.error?.message ?? "", /tương lai và không quá 90 ngày/);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("S13: POST /api/seller/products/import forwards mode=UPSERT and rejects invalid mode", async () => {
  const origFetch = globalThis.fetch;
  let seenUrl = "";
  try {
    globalThis.fetch = mockSellerFetch((url) => {
      seenUrl = url;
      return jsonRes(
        {
          job: {
            id: "job-1",
            mode: "UPSERT",
            status: "QUEUED",
            total_rows: 1,
            valid_rows: 0,
            invalid_rows: 0,
            created_rows: 0,
            updated_rows: 0,
            failed_rows: 0,
          },
        },
        202
      );
    });

    const badRes = await productImportRoute.POST(
      makeReq("/api/seller/products/import?mode=DROP", {
        method: "POST",
        contentType: "text/csv; charset=utf-8",
        rawBody: "sku_code,name\nSKU1,SP1\n",
      })
    );
    assert.equal(badRes.status, 400);
    const badBody = await badRes.json();
    assert.equal(badBody.error?.code, "INVALID_IMPORT_MODE");

    const okRes = await productImportRoute.POST(
      makeReq("/api/seller/products/import?mode=UPSERT&filename=update.csv", {
        method: "POST",
        contentType: "text/csv; charset=utf-8",
        rawBody: "sku_code,name\nSKU1,SP1\n",
      })
    );
    assert.equal(okRes.status, 202);
    assert.ok(seenUrl.includes("mode=UPSERT"), seenUrl);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("SHIP06: PUT /api/seller/shipping-settings passes warnings/disabled_carrier_codes and maps 409", async () => {
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = mockSellerFetch((_url, init) => {
      const parsed = JSON.parse(String(init.body));
      if (parsed.enabled_carrier_codes.includes("GHTK")) {
        return jsonRes(
          {
            error: {
              code: "CONFLICT",
              message: "NO_SUPPORTED_CARRIER_FOR_PICKUP: none supported",
            },
          },
          409
        );
      }
      return jsonRes({
        settings: { shop_id: SHOP_ID, ...parsed, enabled_carrier_codes: ["MOCK_EXPRESS"] },
        warnings: ["GHN không hỗ trợ lấy hàng tại địa chỉ kho."],
        disabled_carrier_codes: ["GHN"],
      });
    });

    const warnRes = await shippingSettingsRoute.PUT(
      makeReq("/api/seller/shipping-settings", {
        method: "PUT",
        body: {
          enabled_carrier_codes: ["GHN", "MOCK_EXPRESS"],
          default_weight_grams: 500,
          default_length_cm: 20,
          default_width_cm: 15,
          default_height_cm: 10,
          free_ship_enabled: false,
        },
      })
    );
    assert.equal(warnRes.status, 200);
    const warnData = await warnRes.json();
    assert.deepEqual(warnData.disabled_carrier_codes, ["GHN"]);
    assert.equal(warnData.warnings.length, 1);

    const errRes = await shippingSettingsRoute.PUT(
      makeReq("/api/seller/shipping-settings", {
        method: "PUT",
        body: {
          enabled_carrier_codes: ["GHTK"],
          default_weight_grams: 500,
          default_length_cm: 20,
          default_width_cm: 15,
          default_height_cm: 10,
          free_ship_enabled: false,
        },
      })
    );
    assert.equal(errRes.status, 409);
    const errBody = await errRes.json();
    assert.equal(errBody.error?.code, "NO_SUPPORTED_CARRIER_FOR_PICKUP");
  } finally {
    globalThis.fetch = origFetch;
  }
});
