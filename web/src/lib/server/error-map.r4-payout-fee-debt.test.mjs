// Tests for round-4 R1-pay-01: 409 PAYOUT_BLOCKED_BY_FEE_DEBT through error-map.ts
// and POST /api/admin/payouts/[id]/decision BFF route.
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/lib/server/error-map.r4-payout-fee-debt.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();

const { sanitizeGatewayError } = await import("./error-map.ts");
const { errorFromResponse, errorResponse } = await import("./errors.ts");
const { ACCESS_COOKIE } = await import("./config.ts");
const { POST: postPayoutDecision } =
  await import("../../app/api/admin/payouts/[id]/decision/route.ts");

const EXPECTED_MSG =
  "Không thể duyệt chi trả do cửa hàng còn công nợ phí trả hàng lớn hơn số dư khả dụng. Vui lòng từ chối yêu cầu rút tiền này để người bán gửi lại yêu cầu sau khi trừ công nợ.";
const ROOT_HOST = "nexusmart.localhost";
const ADMIN_ID = "44444444-4444-4444-8444-444444444444";
const PAYOUT_ID = "55555555-5555-4555-8555-555555555555";

function makeFakeJwt({ sub = ADMIN_ID, role = "admin" } = {}) {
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

function makeDecisionReq(body, jwt) {
  mockState.cookieJar.clear();
  mockState.cookieJar.set(ACCESS_COOKIE, jwt);
  const headers = new Headers({
    host: ROOT_HOST,
    origin: `http://${ROOT_HOST}`,
    "content-type": "application/json",
  });
  mockState.headers = headers;
  return new Request(`http://${ROOT_HOST}/api/admin/payouts/${PAYOUT_ID}/decision`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

async function withFetchMock(handler, fn) {
  const orig = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.url;
    return handler(new URL(url), init ?? {});
  };
  try {
    return await fn();
  } finally {
    globalThis.fetch = orig;
  }
}

test("R1-pay-01 (round 4): error-map.ts maps 409 PAYOUT_BLOCKED_BY_FEE_DEBT (direct or prefixed) to admin-safe Vietnamese copy without pronoun 'bạn'", async () => {
  const rawPaymentMsg =
    "PAYOUT_BLOCKED_BY_FEE_DEBT: available_vnd=15000 fee_receivable_vnd=45000; reject payout so seller can re-request net of outstanding fee debt";

  for (const upstream of [
    { code: "PAYOUT_BLOCKED_BY_FEE_DEBT", message: rawPaymentMsg },
    { code: "PAYOUT_BLOCKED_BY_FEE_DEBT", message: "" },
    { code: "FAILED_PRECONDITION", message: rawPaymentMsg },
  ]) {
    const sanitized = sanitizeGatewayError(409, { error: upstream });
    assert.equal(sanitized.status, 409);
    assert.equal(sanitized.code, "PAYOUT_BLOCKED_BY_FEE_DEBT");
    assert.equal(sanitized.specific, true);
    assert.equal(sanitized.message, EXPECTED_MSG);
    assert.doesNotMatch(sanitized.message, /\bbạn\b/i);
    assert.doesNotMatch(sanitized.message, /available_vnd|fee_receivable_vnd|PAYOUT_BLOCKED/);

    const gwErr = await errorFromResponse(jsonRes({ error: upstream }, 409));
    assert.equal(gwErr.status, 409);
    assert.equal(gwErr.code, "PAYOUT_BLOCKED_BY_FEE_DEBT");
    assert.equal(gwErr.safeMessageSpecific, true);
    assert.equal(gwErr.safeMessage, EXPECTED_MSG);

    const bffRes = errorResponse(gwErr, {
      FAILED_PRECONDITION: "Yêu cầu rút tiền này không còn ở trạng thái chờ duyệt.",
    });
    assert.equal(bffRes.status, 409);
    assert.deepEqual(await bffRes.json(), {
      error: { code: "PAYOUT_BLOCKED_BY_FEE_DEBT", message: EXPECTED_MSG },
    });
  }
});

test("R1-pay-01 (round 4): POST /api/admin/payouts/[id]/decision preserves 409 PAYOUT_BLOCKED_BY_FEE_DEBT without collapsing into generic FAILED_PRECONDITION", async () => {
  const adminJwt = makeFakeJwt({ sub: ADMIN_ID, role: "admin" });
  const rawPaymentMsg =
    "PAYOUT_BLOCKED_BY_FEE_DEBT: available_vnd=0 fee_receivable_vnd=30000; reject payout so seller can re-request net of outstanding fee debt";

  let decisionUpstream = () =>
    jsonRes({ error: { code: "PAYOUT_BLOCKED_BY_FEE_DEBT", message: rawPaymentMsg } }, 409);

  await withFetchMock(
    (u, init) => {
      if (u.pathname === "/api/v1/users/me") {
        return jsonRes({ user: { id: ADMIN_ID, role: "admin", status: "ACTIVE" } });
      }
      if (u.pathname === `/api/v1/admin/payouts/${PAYOUT_ID}/decision` && init.method === "POST") {
        return decisionUpstream();
      }
      throw new Error(`unexpected fetch ${init.method ?? "GET"} ${u.pathname}`);
    },
    async () => {
      // 1. Direct 409 PAYOUT_BLOCKED_BY_FEE_DEBT from gateway
      const resDirect = await postPayoutDecision(
        makeDecisionReq({ decision: "APPROVE", reason: "" }, adminJwt),
        { params: Promise.resolve({ id: PAYOUT_ID }) }
      );
      assert.equal(resDirect.status, 409);
      assert.deepEqual(await resDirect.json(), {
        error: { code: "PAYOUT_BLOCKED_BY_FEE_DEBT", message: EXPECTED_MSG },
      });

      // 2. Fallback 409 FAILED_PRECONDITION with PAYOUT_BLOCKED_BY_FEE_DEBT prefix
      decisionUpstream = () =>
        jsonRes({ error: { code: "FAILED_PRECONDITION", message: rawPaymentMsg } }, 409);
      const resPrefixed = await postPayoutDecision(
        makeDecisionReq({ decision: "APPROVE", reason: "" }, adminJwt),
        { params: Promise.resolve({ id: PAYOUT_ID }) }
      );
      assert.equal(resPrefixed.status, 409);
      assert.deepEqual(await resPrefixed.json(), {
        error: { code: "PAYOUT_BLOCKED_BY_FEE_DEBT", message: EXPECTED_MSG },
      });

      // 3. Regression: genuine 409 FAILED_PRECONDITION (already decided) keeps route-specific copy
      decisionUpstream = () =>
        jsonRes({ error: { code: "FAILED_PRECONDITION", message: "payout is not pending" } }, 409);
      const resGeneric = await postPayoutDecision(
        makeDecisionReq({ decision: "APPROVE", reason: "" }, adminJwt),
        { params: Promise.resolve({ id: PAYOUT_ID }) }
      );
      assert.equal(resGeneric.status, 409);
      assert.deepEqual(await resGeneric.json(), {
        error: {
          code: "FAILED_PRECONDITION",
          message: "Yêu cầu rút tiền này không còn ở trạng thái chờ duyệt.",
        },
      });
    }
  );
});
