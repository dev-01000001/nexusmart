// BFF route behavioral tests for UC-A14 (admin orders lookup filters) & UC-PAY03/PAY07 (run items & run types).
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/admin/reconciliation/a14-pay03-routes.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();
const { GET: getAdminOrders } = await import("../orders/route.ts");
const { GET: getRuns } = await import("./runs/route.ts");
const { GET: getRunItems } = await import("./runs/[id]/items/route.ts");

const HOST = "nexusmart.localhost";
const RUN_ID = "11111111-2222-4333-8444-555555555555";

function makeJwt(role = "accountant") {
  const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(
    JSON.stringify({ sub: "acc-1", role, exp: Math.floor(Date.now() / 1000) + 3600 })
  ).toString("base64url");
  return `${h}.${p}.sig`;
}

function makeReq(pathAndQuery, role = "accountant") {
  mockState.cookieJar.clear();
  mockState.cookieJar.set("nm_at", makeJwt(role));
  const reqHeaders = new Headers({ host: HOST });
  mockState.headers = reqHeaders;
  const rawUrl = `http://${HOST}${pathAndQuery}`;
  const req = new Request(rawUrl, { method: "GET", headers: reqHeaders });
  Object.defineProperty(req, "nextUrl", { value: new URL(rawUrl) });
  return req;
}

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("UC-A14: GET /api/admin/orders forwards amount_vnd, buyer_phone_suffix, order_code_prefix and rejects invalid suffix", async () => {
  const origFetch = globalThis.fetch;
  const calls = [];

  try {
    globalThis.fetch = async (input) => {
      const url = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      );
      if (url.pathname === "/api/v1/users/me") {
        return jsonRes({ user: { id: "acc-1", role: "accountant", status: "ACTIVE" } });
      }
      calls.push({ pathname: url.pathname, params: Object.fromEntries(url.searchParams) });
      return jsonRes({
        items: [
          {
            id: "ord-1",
            order_code: "NM-20261210-ABCD",
            shop_id: "shop-1",
            buyer_id: "buyer-1",
            status: "PENDING",
            payment_id: "pay-1234",
            payment_method: "VIETQR",
            payment_status: "PENDING",
            subtotal_vnd: 250000,
            commission_vnd: 0,
            total_payable_vnd: 250000,
          },
        ],
        page: 1,
        page_size: 10,
        total: 1,
      });
    };

    const res = await getAdminOrders(
      makeReq(
        "/api/admin/orders?amount_vnd=250000&buyer_phone_suffix=6789&order_code_prefix=NM-202612&page=1&page_size=10"
      )
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.items[0].payment_id, "pay-1234");
    assert.deepEqual(calls[0], {
      pathname: "/api/v1/admin/orders",
      params: {
        amount_vnd: "250000",
        buyer_phone_suffix: "6789",
        order_code_prefix: "NM-202612",
        page: "1",
        page_size: "10",
      },
    });

    // Invalid suffix (< 4 digits) rejected with 400 before calling gateway
    const badRes = await getAdminOrders(makeReq("/api/admin/orders?buyer_phone_suffix=89"));
    assert.equal(badRes.status, 400);
    assert.equal(calls.length, 1);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("UC-PAY03/PAY07: GET /api/admin/reconciliation/runs accepts zalopay/payos and runs/[id]/items streams paginated items", async () => {
  const origFetch = globalThis.fetch;
  const calls = [];
  let missingRun = false;

  try {
    globalThis.fetch = async (input) => {
      const url = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      );
      if (url.pathname === "/api/v1/users/me") {
        return jsonRes({ user: { id: "acc-1", role: "accountant", status: "ACTIVE" } });
      }
      calls.push({ pathname: url.pathname, params: Object.fromEntries(url.searchParams) });
      if (missingRun) {
        return jsonRes(
          { error: { code: "RECONCILIATION_RUN_NOT_FOUND", message: "not found" } },
          404
        );
      }
      if (url.pathname.endsWith("/items")) {
        return jsonRes({
          run: { run_id: RUN_ID, run_type: "cod_file", provider: "ghn", run_date: "2026-12-10" },
          items: [
            {
              payment_id: "pay-1",
              tracking_code: "GHN001",
              local_amount_vnd: 200000,
              provider_amount_vnd: 200000,
              status: "MATCHED",
              line_number: 1,
            },
          ],
          page: 1,
          page_size: 100,
          total: 1,
        });
      }
      return jsonRes({ items: [], page: 1, page_size: 20, total: 0 });
    };

    const zpRuns = await getRuns(makeReq("/api/admin/reconciliation/runs?run_type=zalopay"));
    assert.equal(zpRuns.status, 200);
    const payosRuns = await getRuns(makeReq("/api/admin/reconciliation/runs?run_type=payos"));
    assert.equal(payosRuns.status, 200);

    const itemsRes = await getRunItems(
      makeReq(`/api/admin/reconciliation/runs/${RUN_ID}/items?page=1&page_size=250`),
      { params: Promise.resolve({ id: RUN_ID }) }
    );
    assert.equal(itemsRes.status, 200);
    assert.equal(itemsRes.headers.get("cache-control"), "no-store");
    const itemsCall = calls.find(
      (c) => c.pathname === `/api/v1/admin/reconciliation/runs/${RUN_ID}/items`
    );
    assert.deepEqual(itemsCall?.params, { page: "1", page_size: "100" });

    // Invalid UUID run id -> 400
    const badRunRes = await getRunItems(
      makeReq("/api/admin/reconciliation/runs/not-a-uuid/items"),
      {
        params: Promise.resolve({ id: "not-a-uuid" }),
      }
    );
    assert.equal(badRunRes.status, 400);

    // 404 RECONCILIATION_RUN_NOT_FOUND mapped to Vietnamese
    missingRun = true;
    const notFoundRes = await getRunItems(
      makeReq(`/api/admin/reconciliation/runs/${RUN_ID}/items`),
      { params: Promise.resolve({ id: RUN_ID }) }
    );
    assert.equal(notFoundRes.status, 404);
    const nfBody = await notFoundRes.json();
    assert.equal(nfBody.error.code, "RECONCILIATION_RUN_NOT_FOUND");
    assert.match(nfBody.error.message, /phiên đối soát/);
  } finally {
    globalThis.fetch = origFetch;
  }
});
