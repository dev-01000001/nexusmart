// BFF route behavioral tests for UC-A14 REQUEST_TOPUP resolve & awaiting_topup queue filter.
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/admin/reconciliation/a14-topup.route.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();
const { POST: postResolveQueue } = await import("./queue/[id]/resolve/route.ts");
const { GET: getQueue } = await import("./queue/route.ts");

const HOST = "nexusmart.localhost";
const ITEM_ID = "11111111-2222-4333-8444-555555555555";
const PAY_ID = "22222222-3333-4444-8555-666666666666";
const TOPUP_PAY_ID = "33333333-4444-4555-8666-777777777777";

function makeJwt(role = "accountant") {
  const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(
    JSON.stringify({ sub: "acc-1", role, exp: Math.floor(Date.now() / 1000) + 3600 })
  ).toString("base64url");
  return `${h}.${p}.sig`;
}

function makeReq(pathAndQuery, { method = "GET", role = "accountant", body, idemKey } = {}) {
  mockState.cookieJar.clear();
  mockState.cookieJar.set("nm_at", makeJwt(role));
  const reqHeaders = new Headers({
    host: HOST,
    ...(method !== "GET" ? { origin: `http://${HOST}`, "content-type": "application/json" } : {}),
    ...(idemKey ? { "idempotency-key": idemKey } : {}),
  });
  mockState.headers = reqHeaders;
  const rawUrl = `http://${HOST}${pathAndQuery}`;
  const req = new Request(rawUrl, {
    method,
    headers: reqHeaders,
    body: body === undefined ? undefined : JSON.stringify(body),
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

test("UC-A14: POST /api/admin/reconciliation/queue/[id]/resolve forwards REQUEST_TOPUP and maps 409 RECONCILIATION_TOPUP_NOT_APPLICABLE", async () => {
  const origFetch = globalThis.fetch;
  let capturedBody = null;
  let capturedIdem = null;
  let failMode = "none";

  try {
    globalThis.fetch = async (input, init) => {
      const url = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      );
      if (url.pathname === "/api/v1/users/me") {
        return jsonRes({ user: { id: "acc-1", role: "accountant", status: "ACTIVE" } });
      }
      capturedBody = JSON.parse(String(init?.body ?? "{}"));
      capturedIdem = new Headers(init?.headers).get("idempotency-key");
      if (failMode === "exact_code") {
        return jsonRes(
          {
            error: {
              code: "RECONCILIATION_TOPUP_NOT_APPLICABLE",
              message: "payment is not pending",
            },
          },
          409
        );
      }
      if (failMode === "prefixed_detail") {
        return jsonRes(
          {
            error: {
              code: "FAILED_PRECONDITION",
              message: "RECONCILIATION_TOPUP_NOT_APPLICABLE: actual >= expected",
            },
          },
          409
        );
      }
      return jsonRes({
        item: {
          id: ITEM_ID,
          expected_payment_id: PAY_ID,
          expected_amount_vnd: 250000,
          actual_amount_vnd: 200000,
          status: "awaiting_topup",
          resolution_status: "awaiting_topup",
          shortfall_vnd: 50000,
          topup_payment_id: TOPUP_PAY_ID,
        },
        refund: null,
        topup_payment: {
          payment_id: TOPUP_PAY_ID,
          amount_vnd: 50000,
          method: "VIETQR",
          qr_url: "https://qr.example.com/topup.png",
          qr_code: "00020101...",
          pay_url: "/checkout/pending/" + TOPUP_PAY_ID,
          expires_at: "2026-12-12T10:00:00Z",
        },
        already_resolved: false,
      });
    };

    const okRes = await postResolveQueue(
      makeReq(`/api/admin/reconciliation/queue/${ITEM_ID}/resolve`, {
        method: "POST",
        idemKey: "recon-q-topup-001",
        body: {
          action: "REQUEST_TOPUP",
          payment_id: PAY_ID,
          note: "Chuyển thiếu 50k",
        },
      }),
      { params: Promise.resolve({ id: ITEM_ID }) }
    );
    assert.equal(okRes.status, 200);
    assert.equal(capturedIdem, "recon-q-topup-001");
    assert.deepEqual(capturedBody, {
      action: "REQUEST_TOPUP",
      payment_id: PAY_ID,
      note: "Chuyển thiếu 50k",
    });
    const okData = await okRes.json();
    assert.equal(okData.item.status, "awaiting_topup");
    assert.equal(okData.item.shortfall_vnd, 50000);
    assert.equal(okData.item.topup_payment_id, TOPUP_PAY_ID);
    assert.equal(okData.topup_payment.amount_vnd, 50000);

    // 409 exact code -> mapped Vietnamese message
    failMode = "exact_code";
    const err1 = await postResolveQueue(
      makeReq(`/api/admin/reconciliation/queue/${ITEM_ID}/resolve`, {
        method: "POST",
        idemKey: "recon-q-topup-002",
        body: { action: "REQUEST_TOPUP", payment_id: PAY_ID, note: "" },
      }),
      { params: Promise.resolve({ id: ITEM_ID }) }
    );
    assert.equal(err1.status, 409);
    const err1Body = await err1.json();
    assert.equal(err1Body.error.code, "RECONCILIATION_TOPUP_NOT_APPLICABLE");
    assert.match(err1Body.error.message, /chuyển bù/i);

    // 409 prefixed gRPC FailedPrecondition detail -> mapped to RECONCILIATION_TOPUP_NOT_APPLICABLE
    failMode = "prefixed_detail";
    const err2 = await postResolveQueue(
      makeReq(`/api/admin/reconciliation/queue/${ITEM_ID}/resolve`, {
        method: "POST",
        idemKey: "recon-q-topup-003",
        body: { action: "REQUEST_TOPUP", payment_id: PAY_ID, note: "" },
      }),
      { params: Promise.resolve({ id: ITEM_ID }) }
    );
    assert.equal(err2.status, 409);
    const err2Body = await err2.json();
    assert.equal(err2Body.error.code, "RECONCILIATION_TOPUP_NOT_APPLICABLE");
    assert.match(err2Body.error.message, /chuyển bù/i);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("UC-A14: GET /api/admin/reconciliation/queue accepts status=awaiting_topup", async () => {
  const origFetch = globalThis.fetch;
  let capturedStatus = null;

  try {
    globalThis.fetch = async (input) => {
      const url = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      );
      if (url.pathname === "/api/v1/users/me") {
        return jsonRes({ user: { id: "acc-1", role: "accountant", status: "ACTIVE" } });
      }
      capturedStatus = url.searchParams.get("status");
      return jsonRes({ items: [], page: 1, page_size: 20, total: 0 });
    };

    const res = await getQueue(makeReq("/api/admin/reconciliation/queue?status=awaiting_topup"));
    assert.equal(res.status, 200);
    assert.equal(capturedStatus, "awaiting_topup");
  } finally {
    globalThis.fetch = origFetch;
  }
});
