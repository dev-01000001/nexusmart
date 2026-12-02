// Route handler behavioral tests for PATCH /api/seller/shop/pickup-address (Review5 #3 / UC-SHIP06).
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/seller/shop/pickup-address/route.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();

const { PATCH } = await import("./route.ts");
const { SELLER_PICKUP_ADDRESS_ERROR_MESSAGES } =
  await import("../../../../../features/seller/sellerPickupAddress.ts");

const HOST = "nexusmart.localhost";
const VALID_ADDRESS_ID = "11111111-2222-3333-4444-555555555555";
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

function makeReq(body, { authed = true, jwt = makeFakeJwt(), host = HOST } = {}) {
  mockState.cookieJar.clear();
  if (authed) {
    mockState.cookieJar.set("nm_at", jwt);
  }
  const reqHeaders = new Headers({
    host,
    origin: `http://${host}`,
    "content-type": "application/json",
  });
  mockState.headers = reqHeaders;
  return new Request(`http://${host}/api/seller/shop/pickup-address`, {
    method: "PATCH",
    headers: reqHeaders,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("Review5 #3: PATCH /api/seller/shop/pickup-address blocks 401 unauthenticated and 403 non-seller/no-shop before reading body or calling gateway PATCH", async () => {
  const origFetch = globalThis.fetch;
  let patchCalls = 0;

  try {
    // 1. Unauthenticated -> 401 with zero gateway calls (even on malformed JSON body)
    let anyGatewayCalls = 0;
    globalThis.fetch = async () => {
      anyGatewayCalls += 1;
      throw new Error("should not call gateway when unauthenticated");
    };
    const unauthRes = await PATCH(makeReq("{not-valid-json", { authed: false }));
    assert.equal(unauthRes.status, 401);
    assert.equal(unauthRes.headers.get("cache-control"), "no-store");
    assert.equal(anyGatewayCalls, 0);

    // 2. Non-seller roles (buyer, admin) and seller without shop_id -> 403 BEFORE body parse
    const forbiddenCases = [
      {
        label: "buyer",
        user: { id: "u-buyer", role: "buyer", shop_id: "" },
        expectedCode: "FORBIDDEN",
        expectedMsg: SELLER_PICKUP_ADDRESS_ERROR_MESSAGES.FORBIDDEN,
      },
      {
        label: "admin",
        user: { id: "u-admin", role: "admin", shop_id: "" },
        expectedCode: "FORBIDDEN",
        expectedMsg: SELLER_PICKUP_ADDRESS_ERROR_MESSAGES.FORBIDDEN,
      },
      {
        label: "seller without shop_id",
        user: { id: "u-seller-no-shop", role: "seller", shop_id: "" },
        expectedCode: "NO_SELLER_SHOP",
        expectedMsg: SELLER_PICKUP_ADDRESS_ERROR_MESSAGES.NO_SELLER_SHOP,
      },
    ];

    for (const tc of forbiddenCases) {
      patchCalls = 0;
      globalThis.fetch = async (input) => {
        const url = new URL(
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url
        );
        if (url.pathname === "/api/v1/users/me") {
          return jsonResponse({ user: tc.user }, 200);
        }
        if (url.pathname === "/api/v1/shops/me") {
          return jsonResponse({ error: { code: "NOT_FOUND", message: "shop not found" } }, 404);
        }
        if (url.pathname === "/api/v1/seller/shop/pickup-address") {
          patchCalls += 1;
          throw new Error("should not call pickup-address PATCH for forbidden caller");
        }
        throw new Error(`Unexpected upstream URL (${tc.label}): ${url.pathname}`);
      };

      const res = await PATCH(
        makeReq("{malformed-json-body", {
          jwt: makeFakeJwt({ sub: tc.user.id, role: tc.user.role, shopId: tc.user.shop_id }),
        })
      );
      assert.equal(res.status, 403, `${tc.label} must receive 403 before JSON parse`);
      assert.equal(res.headers.get("cache-control"), "no-store");
      const data = await res.json();
      assert.equal(data.error.code, tc.expectedCode);
      assert.equal(data.error.message, tc.expectedMsg);
      assert.equal(patchCalls, 0, `${tc.label} must trigger 0 gateway PATCH calls`);
    }
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("Review5 #3: PATCH /api/seller/shop/pickup-address rejects invalid address_id UUID with 400 INVALID_ADDRESS_ID and 0 gateway PATCH calls", async () => {
  const origFetch = globalThis.fetch;
  let patchCalls = 0;

  globalThis.fetch = async (input) => {
    const url = new URL(
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url
    );
    if (url.pathname === "/api/v1/users/me") {
      return jsonResponse({
        user: { id: "seller-1", role: "seller", shop_id: SELLER_SHOP_ID },
      });
    }
    if (url.pathname === "/api/v1/seller/shop/pickup-address") {
      patchCalls += 1;
      throw new Error("should not call gateway PATCH on invalid UUID");
    }
    throw new Error(`Unexpected upstream URL: ${url.pathname}`);
  };

  try {
    for (const badBody of [
      { address_id: "not-a-uuid" },
      { address_id: "" },
      {},
      ["11111111-2222-3333-4444-555555555555"],
    ]) {
      const res = await PATCH(makeReq(badBody));
      assert.equal(res.status, 400);
      assert.equal(res.headers.get("cache-control"), "no-store");
      const data = await res.json();
      assert.equal(data.error.code, "INVALID_ADDRESS_ID");
      assert.equal(data.error.message, SELLER_PICKUP_ADDRESS_ERROR_MESSAGES.INVALID_ADDRESS_ID);
    }
    assert.equal(patchCalls, 0);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("Review5 #3: PATCH /api/seller/shop/pickup-address strips client shop_id, trims address_id, and returns 200 { shop }", async () => {
  const origFetch = globalThis.fetch;
  const captured = [];
  const updatedShop = {
    id: SELLER_SHOP_ID,
    name: "Xưởng Gốm Lam",
    status: "ACTIVE",
    pickup_address_id: VALID_ADDRESS_ID,
    pickup_province_code: "79",
    pickup_ward_code: "26734",
  };

  globalThis.fetch = async (input, init) => {
    const url = new URL(
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url
    );
    if (url.pathname === "/api/v1/users/me") {
      return jsonResponse({
        user: { id: "seller-1", role: "seller", shop_id: SELLER_SHOP_ID },
      });
    }
    if (url.pathname === "/api/v1/seller/shop/pickup-address") {
      captured.push({
        method: init?.method,
        body: JSON.parse(String(init?.body ?? "{}")),
      });
      return jsonResponse({ shop: updatedShop }, 200);
    }
    throw new Error(`Unexpected upstream URL: ${url.pathname}`);
  };

  try {
    const res = await PATCH(
      makeReq({
        address_id: `  ${VALID_ADDRESS_ID}  `,
        shop_id: SPOOFED_SHOP_ID,
        owner_id: "attacker-user",
      })
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const data = await res.json();
    assert.deepEqual(data, { shop: updatedShop });

    assert.equal(captured.length, 1);
    assert.equal(captured[0].method, "PATCH");
    assert.deepEqual(captured[0].body, { address_id: VALID_ADDRESS_ID });
    assert.equal("shop_id" in captured[0].body, false);
    assert.equal("owner_id" in captured[0].body, false);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("Review5 #3: PATCH /api/seller/shop/pickup-address maps gateway 400/403/404/409 errors to safe Vietnamese messages", async () => {
  const origFetch = globalThis.fetch;

  const cases = [
    {
      status: 400,
      gwCode: "INVALID_ARGUMENT",
      gwMessage: "pickup address must have province_code and ward_code",
      expectedMessage: SELLER_PICKUP_ADDRESS_ERROR_MESSAGES.INVALID_ARGUMENT,
    },
    {
      status: 403,
      gwCode: "PERMISSION_DENIED",
      gwMessage: "pickup address does not belong to shop owner",
      expectedMessage: SELLER_PICKUP_ADDRESS_ERROR_MESSAGES.PERMISSION_DENIED,
    },
    {
      status: 404,
      gwCode: "NOT_FOUND",
      gwMessage: "pickup address not found",
      expectedMessage: SELLER_PICKUP_ADDRESS_ERROR_MESSAGES.NOT_FOUND,
    },
    {
      status: 409,
      gwCode: "FAILED_PRECONDITION",
      gwMessage: "only ACTIVE shops can update pickup address",
      expectedMessage: SELLER_PICKUP_ADDRESS_ERROR_MESSAGES.FAILED_PRECONDITION,
    },
  ];

  try {
    for (const tc of cases) {
      globalThis.fetch = async (input) => {
        const url = new URL(
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url
        );
        if (url.pathname === "/api/v1/users/me") {
          return jsonResponse({
            user: { id: "seller-1", role: "seller", shop_id: SELLER_SHOP_ID },
          });
        }
        if (url.pathname === "/api/v1/seller/shop/pickup-address") {
          return jsonResponse(
            { error: { code: tc.gwCode, message: tc.gwMessage, trace_id: `t-${tc.status}` } },
            tc.status
          );
        }
        throw new Error(`Unexpected upstream URL: ${url.pathname}`);
      };

      const res = await PATCH(makeReq({ address_id: VALID_ADDRESS_ID }));
      assert.equal(res.status, tc.status);
      assert.equal(res.headers.get("cache-control"), "no-store");
      const data = await res.json();
      assert.equal(data.error.code, tc.gwCode);
      assert.equal(data.error.message, tc.expectedMessage);
      assert.equal(data.error.message.includes(tc.gwMessage), false);
    }
  } finally {
    globalThis.fetch = origFetch;
  }
});
