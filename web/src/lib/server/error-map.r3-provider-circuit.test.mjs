// Tests for round-3 R1-pay-04: 503 PROVIDER_CIRCUIT_OPEN through error-map.ts, errors.ts,
// and real payment/checkout/refund BFF routes.
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/lib/server/error-map.r3-provider-circuit.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();

const { sanitizeGatewayError } = await import("./error-map.ts");
const { errorFromResponse, errorResponse } = await import("./errors.ts");
const { ACCESS_COOKIE } = await import("./config.ts");
const { publishedSiteHostCache } = await import("./siteLookup.ts");
const { POST: postCheckout } = await import("../../app/api/checkout/route.ts");
const { POST: postPaymentRetry } = await import("../../app/api/payments/[id]/retry/route.ts");
const { POST: postAdminRefund } = await import("../../app/api/admin/refunds/route.ts");

const EXPECTED_MSG = "Cổng thanh toán đang tạm gián đoạn. Vui lòng thử lại sau ít phút.";
const SITE_HOST = "shop-pay-r3.nexusmart.localhost";
const ROOT_HOST = "nexusmart.localhost";
const SHOP_ID = "11111111-1111-4111-8111-111111111111";
const SITE_ID = "22222222-2222-4222-8222-222222222222";
const BUYER_ID = "33333333-3333-4333-8333-333333333333";
const ADMIN_ID = "44444444-4444-4444-8444-444444444444";

function makeFakeJwt({ sub = BUYER_ID, role = "buyer" } = {}) {
  const h = Buffer.from(JSON.stringify({ alg: "EdDSA", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(
    JSON.stringify({ sub, role, shop_id: "", exp: Math.floor(Date.now() / 1000) + 3600 })
  ).toString("base64url");
  return `${h}.${p}.sig`;
}

function jsonRes(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...extraHeaders },
  });
}

function makePostReq(url, { host = SITE_HOST, body, extraHeaders = {}, jwt = makeFakeJwt() } = {}) {
  mockState.cookieJar.clear();
  mockState.cookieJar.set(ACCESS_COOKIE, jwt);
  const headers = new Headers({
    host,
    origin: `http://${host}`,
    "content-type": "application/json",
    ...extraHeaders,
  });
  mockState.headers = headers;
  return new Request(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

async function withFetchMock(handler, fn) {
  const orig = globalThis.fetch;
  publishedSiteHostCache.clear();
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.url;
    return handler(new URL(url), init ?? {});
  };
  try {
    return await fn();
  } finally {
    globalThis.fetch = orig;
    publishedSiteHostCache.clear();
  }
}

test("R1-pay-04 (round 3): error-map.ts and errors.ts preserve 503 PROVIDER_CIRCUIT_OPEN + specific copy while keeping other 5xx opaque", async () => {
  for (const upstreamMsg of [
    EXPECTED_MSG,
    "PROVIDER_CIRCUIT_OPEN: payment provider circuit open",
  ]) {
    const sanitized = sanitizeGatewayError(503, {
      error: { code: "PROVIDER_CIRCUIT_OPEN", message: upstreamMsg },
    });
    assert.equal(sanitized.status, 503);
    assert.equal(sanitized.code, "PROVIDER_CIRCUIT_OPEN");
    assert.equal(sanitized.specific, true);
    assert.equal(sanitized.message, EXPECTED_MSG);

    const gwErr = await errorFromResponse(
      jsonRes(
        { error: { code: "PROVIDER_CIRCUIT_OPEN", message: upstreamMsg, trace_id: "t-cb" } },
        503,
        { "Retry-After": "30" }
      )
    );
    assert.equal(gwErr.kind, "unavailable");
    assert.equal(gwErr.status, 503);
    assert.equal(gwErr.code, "PROVIDER_CIRCUIT_OPEN");
    assert.equal(gwErr.safeMessageSpecific, true);
    assert.equal(gwErr.safeMessage, EXPECTED_MSG);

    const bffRes = errorResponse(gwErr, {
      unavailable: "Thông điệp unavailable chung của route.",
    });
    assert.equal(bffRes.status, 503);
    assert.equal(bffRes.headers.get("retry-after"), "30");
    assert.deepEqual(await bffRes.json(), {
      error: { code: "PROVIDER_CIRCUIT_OPEN", message: EXPECTED_MSG },
    });
  }

  // Security guards: non-whitelisted 5xx codes (including extended prefix and generic 503 UNAVAILABLE) stay opaque.
  for (const tc of [
    { status: 503, code: "UNAVAILABLE", message: "PROVIDER_CIRCUIT_OPEN: open" },
    { status: 503, code: "PROVIDER_CIRCUIT_OPEN_EXTRA", message: "raw internal detail" },
    { status: 500, code: "PROVIDER_CIRCUIT_OPEN", message: "unexpected 500" },
  ]) {
    const sanitized = sanitizeGatewayError(tc.status, {
      error: { code: tc.code, message: tc.message },
    });
    assert.equal(sanitized.code, "UNAVAILABLE", `${tc.status} ${tc.code}`);
    assert.equal(sanitized.specific, false, `${tc.status} ${tc.code}`);

    const gwErr = await errorFromResponse(
      jsonRes({ error: { code: tc.code, message: tc.message } }, tc.status)
    );
    assert.equal(gwErr.code, "UNAVAILABLE", `${tc.status} ${tc.code}`);
    assert.equal(gwErr.safeMessageSpecific, false, `${tc.status} ${tc.code}`);
  }
});

test("R1-pay-04 (round 3): checkout, payment retry, and admin refund BFF routes preserve 503 PROVIDER_CIRCUIT_OPEN", async () => {
  const sitePayload = {
    site: { id: SITE_ID, shop_id: SHOP_ID, status: "PUBLISHED", primary_host: SITE_HOST },
    shop: { id: SHOP_ID, name: "Shop A", status: "ACTIVE" },
  };
  const cbResponse = () =>
    jsonRes(
      { error: { code: "PROVIDER_CIRCUIT_OPEN", message: EXPECTED_MSG, trace_id: "t-cb-route" } },
      503,
      { "Retry-After": "45" }
    );

  const adminJwt = makeFakeJwt({ sub: ADMIN_ID, role: "admin" });
  const buyerJwt = makeFakeJwt({ sub: BUYER_ID, role: "buyer" });

  await withFetchMock(
    (u, init) => {
      if (u.pathname === "/api/v1/sites/by-host") return jsonRes(sitePayload);
      if (u.pathname === "/api/v1/users/me") {
        const auth =
          init.headers instanceof Headers
            ? (init.headers.get("authorization") ?? "")
            : String(init.headers?.Authorization ?? init.headers?.authorization ?? "");
        const isAdmin = auth.includes(adminJwt);
        return jsonRes({
          user: isAdmin
            ? { id: ADMIN_ID, role: "admin", status: "ACTIVE" }
            : { id: BUYER_ID, role: "buyer", status: "ACTIVE" },
        });
      }
      if (u.pathname === "/api/v1/checkout" && init.method === "POST") {
        return cbResponse();
      }
      if (u.pathname === "/api/v1/payments/pay-1" && (!init.method || init.method === "GET")) {
        return jsonRes({
          payment: {
            payment_id: "pay-1",
            order_id: "ord-1",
            order_group_id: "grp-1",
            user_id: BUYER_ID,
            method: "ZALOPAY",
            status: "FAILED",
            amount_vnd: 250000,
            sales_channel: "STOREFRONT",
            storefront_shop_id: SHOP_ID,
          },
        });
      }
      if (u.pathname === "/api/v1/payments/pay-1/retry" && init.method === "POST") {
        return cbResponse();
      }
      if (u.pathname === "/api/v1/admin/payments/pay-1/refund" && init.method === "POST") {
        return cbResponse();
      }
      throw new Error(`unexpected fetch ${init.method ?? "GET"} ${u.pathname}`);
    },
    async () => {
      // 1. POST /api/checkout
      const chkRes = await postCheckout(
        makePostReq(`http://${SITE_HOST}/api/checkout`, {
          jwt: buyerJwt,
          body: { address_id: "addr-1", from_cart: true, payment_method: "ZALOPAY" },
          extraHeaders: { "idempotency-key": "11111111-1111-4111-8111-111111111111" },
        }),
        {}
      );
      assert.equal(chkRes.status, 503);
      assert.equal(chkRes.headers.get("retry-after"), "45");
      assert.deepEqual(await chkRes.json(), {
        error: { code: "PROVIDER_CIRCUIT_OPEN", message: EXPECTED_MSG },
      });

      // 2. POST /api/payments/[id]/retry
      const retryRes = await postPaymentRetry(
        makePostReq(`http://${SITE_HOST}/api/payments/pay-1/retry`, {
          jwt: buyerJwt,
          body: { method: "ZALOPAY" },
        }),
        { params: Promise.resolve({ id: "pay-1" }) }
      );
      assert.equal(retryRes.status, 503);
      assert.equal(retryRes.headers.get("retry-after"), "45");
      assert.deepEqual(await retryRes.json(), {
        error: { code: "PROVIDER_CIRCUIT_OPEN", message: EXPECTED_MSG },
      });

      // 3. POST /api/admin/refunds
      const refRes = await postAdminRefund(
        makePostReq(`http://${ROOT_HOST}/api/admin/refunds`, {
          host: ROOT_HOST,
          jwt: adminJwt,
          extraHeaders: { "idempotency-key": "idem-refund-cb-001" },
          body: {
            payment_id: "pay-1",
            order_id: "ord-1",
            amount_vnd: 100000,
            reason: "Hoàn tiền thử nghiệm",
          },
        }),
        {}
      );
      assert.equal(refRes.status, 503);
      assert.equal(refRes.headers.get("retry-after"), "45");
      assert.deepEqual(await refRes.json(), {
        error: { code: "PROVIDER_CIRCUIT_OPEN", message: EXPECTED_MSG },
      });
    }
  );
});
