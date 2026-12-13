// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/seller/payouts/route.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";
import {
  INSUFFICIENT_BALANCE_FALLBACK_MESSAGE,
  resolveInsufficientBalancePayoutError,
} from "./insufficientBalance.ts";

const mockState = setupRouteTestLoader();

const { POST } = await import("./route.ts");
const { errorFromResponse, errorResponse } = await import("../../../../lib/server/errors.ts");

const HOST = "nexusmart.localhost";
const SELLER_SHOP_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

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

function makePostReq(body, { idempotencyKey = "payout-test-key-001", host = HOST } = {}) {
  mockState.cookieJar.clear();
  mockState.cookieJar.set("nm_at", makeFakeJwt());
  const reqHeaders = new Headers({
    host,
    origin: `http://${host}`,
    "content-type": "application/json",
    "idempotency-key": idempotencyKey,
  });
  mockState.headers = reqHeaders;
  return new Request(`http://${host}/api/seller/payouts`, {
    method: "POST",
    headers: reqHeaders,
    body: JSON.stringify(body),
  });
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("resolveInsufficientBalancePayoutError formats non-negative integer available_vnd verbatim", () => {
  const res = resolveInsufficientBalancePayoutError(1250000);
  assert.deepEqual(res, {
    message:
      "Số dư khả dụng không đủ. Cửa hàng rút được tối đa 1.250.000₫ sau khi trừ các khoản phí còn nợ (nếu có). Vui lòng nhập số tiền không vượt quá mức này.",
    availableVnd: 1250000,
  });
  assert.equal(res.message.includes("bạn"), false);
  assert.equal(res.message.includes("₫₫"), false);

  const zero = resolveInsufficientBalancePayoutError(0);
  assert.deepEqual(zero, {
    message:
      "Số dư khả dụng không đủ. Cửa hàng rút được tối đa 0₫ sau khi trừ các khoản phí còn nợ (nếu có). Vui lòng nhập số tiền không vượt quá mức này.",
    availableVnd: 0,
  });

  const negZero = resolveInsufficientBalancePayoutError(-0);
  assert.equal(Object.is(negZero.availableVnd, 0), true);
  assert.equal(
    negZero.message,
    "Số dư khả dụng không đủ. Cửa hàng rút được tối đa 0₫ sau khi trừ các khoản phí còn nợ (nếu có). Vui lòng nhập số tiền không vượt quá mức này."
  );
});

test("resolveInsufficientBalancePayoutError falls back to generic message when available_vnd is missing", () => {
  for (const missing of [undefined, null]) {
    const res = resolveInsufficientBalancePayoutError(missing);
    assert.deepEqual(res, { message: INSUFFICIENT_BALANCE_FALLBACK_MESSAGE });
    assert.equal(res.availableVnd, undefined);
  }
});

test("resolveInsufficientBalancePayoutError falls back to generic message for negative, float, string, or non-safe values", () => {
  for (const invalid of [
    -1,
    -1250000,
    1250000.5,
    0.1,
    -0.5,
    "1250000",
    "0",
    "",
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    Number.MAX_SAFE_INTEGER + 1,
    true,
    false,
    {},
    [],
  ]) {
    const res = resolveInsufficientBalancePayoutError(invalid);
    assert.deepEqual(res, { message: INSUFFICIENT_BALANCE_FALLBACK_MESSAGE });
    assert.equal(res.availableVnd, undefined);
  }
});

test("errorFromResponse preserves top-level envelope sibling fields in details without leaking via errorResponse", async () => {
  const res409 = jsonResponse(
    {
      error: {
        code: "INSUFFICIENT_BALANCE",
        message: "INSUFFICIENT_BALANCE: available_vnd=1250000 requested_vnd=2000000",
        trace_id: "trace-409",
      },
      available_vnd: 1250000,
    },
    409
  );
  const err409 = await errorFromResponse(res409);
  assert.equal(err409.status, 409);
  assert.equal(err409.code, "INSUFFICIENT_BALANCE");
  assert.deepEqual(err409.details, { available_vnd: 1250000 });

  // Generic errorResponse must not forward raw `details` to the browser.
  const genericClientBody = await errorResponse(err409).json();
  assert.equal("available_vnd" in genericClientBody, false);

  // Envelope without sibling fields leaves `details` undefined.
  const plain409 = await errorFromResponse(
    jsonResponse({ error: { code: "INSUFFICIENT_BALANCE", message: "insufficient" } }, 409)
  );
  assert.equal(plain409.details, undefined);

  // 5xx responses never attach `details`.
  const err500 = await errorFromResponse(
    jsonResponse(
      { error: { code: "INTERNAL", message: "db error" }, available_vnd: 999, secret: "x" },
      500
    )
  );
  assert.equal(err500.status, 503);
  assert.equal(err500.details, undefined);
});

test("POST /api/seller/payouts returns 409 with formatted max amount and available_vnd when gateway sends valid available_vnd", async () => {
  const origFetch = globalThis.fetch;

  try {
    for (const tc of [
      {
        availableVnd: 1250000,
        expectedMessage:
          "Số dư khả dụng không đủ. Cửa hàng rút được tối đa 1.250.000₫ sau khi trừ các khoản phí còn nợ (nếu có). Vui lòng nhập số tiền không vượt quá mức này.",
      },
      {
        availableVnd: 0,
        expectedMessage:
          "Số dư khả dụng không đủ. Cửa hàng rút được tối đa 0₫ sau khi trừ các khoản phí còn nợ (nếu có). Vui lòng nhập số tiền không vượt quá mức này.",
      },
    ]) {
      globalThis.fetch = async (input) => {
        const url = new URL(
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url
        );
        if (url.pathname === "/api/v1/users/me") {
          return jsonResponse({
            user: { id: "seller-1", role: "seller", shop_id: SELLER_SHOP_ID },
          });
        }
        if (url.pathname === "/api/v1/seller/payouts") {
          return jsonResponse(
            {
              error: {
                code: "INSUFFICIENT_BALANCE",
                message: `INSUFFICIENT_BALANCE: available_vnd=${tc.availableVnd} requested_vnd=2000000`,
                trace_id: "trace-secret-id",
              },
              available_vnd: tc.availableVnd,
            },
            409
          );
        }
        throw new Error(`Unexpected upstream URL: ${url.pathname}`);
      };

      const res = await POST(makePostReq({ amount_vnd: 2000000 }));
      assert.equal(res.status, 409);
      assert.equal(res.headers.get("cache-control"), "no-store");
      const body = await res.json();
      assert.deepEqual(body, {
        error: {
          code: "INSUFFICIENT_BALANCE",
          message: tc.expectedMessage,
        },
        available_vnd: tc.availableVnd,
      });
      assert.equal(JSON.stringify(body).includes("trace-secret-id"), false);
      assert.equal(JSON.stringify(body).includes("requested_vnd"), false);
    }
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("POST /api/seller/payouts returns 409 with fallback message and omits available_vnd when missing or invalid", async () => {
  const origFetch = globalThis.fetch;

  const gatewayBodies = [
    {
      label: "missing available_vnd",
      payload: {
        error: {
          code: "INSUFFICIENT_BALANCE",
          message: "INSUFFICIENT_BALANCE: balance too low",
          trace_id: "trace-missing",
        },
      },
    },
    {
      label: "negative available_vnd",
      payload: {
        error: {
          code: "INSUFFICIENT_BALANCE",
          message: "INSUFFICIENT_BALANCE: available_vnd=-5000 requested_vnd=100000",
          trace_id: "trace-neg",
        },
        available_vnd: -5000,
      },
    },
    {
      label: "float available_vnd",
      payload: {
        error: {
          code: "INSUFFICIENT_BALANCE",
          message: "INSUFFICIENT_BALANCE",
          trace_id: "trace-float",
        },
        available_vnd: 1250000.5,
      },
    },
    {
      label: "string available_vnd",
      payload: {
        error: {
          code: "INSUFFICIENT_BALANCE",
          message: "INSUFFICIENT_BALANCE",
          trace_id: "trace-str",
        },
        available_vnd: "1250000",
      },
    },
  ];

  try {
    for (const tc of gatewayBodies) {
      globalThis.fetch = async (input) => {
        const url = new URL(
          typeof input === "string" ? input : input instanceof URL ? input.href : input.url
        );
        if (url.pathname === "/api/v1/users/me") {
          return jsonResponse({
            user: { id: "seller-1", role: "seller", shop_id: SELLER_SHOP_ID },
          });
        }
        if (url.pathname === "/api/v1/seller/payouts") {
          return jsonResponse(tc.payload, 409);
        }
        throw new Error(`Unexpected upstream URL (${tc.label}): ${url.pathname}`);
      };

      const res = await POST(makePostReq({ amount_vnd: 2000000 }));
      assert.equal(res.status, 409, tc.label);
      assert.equal(res.headers.get("cache-control"), "no-store", tc.label);
      const body = await res.json();
      assert.deepEqual(
        body,
        {
          error: {
            code: "INSUFFICIENT_BALANCE",
            message: INSUFFICIENT_BALANCE_FALLBACK_MESSAGE,
          },
        },
        tc.label
      );
      assert.equal("available_vnd" in body, false, tc.label);
    }
  } finally {
    globalThis.fetch = origFetch;
  }
});
