// BFF route behavioral tests for UC-A06 (long-range admin reports + product_stats) & UC-A07 (flash sale report).
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/admin/reports/a06-a07-routes.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();
const { GET: getAdminReports } = await import("./route.ts");
const { GET: getAdminReportsExport } = await import("./export/route.ts");
const { GET: getFlashSaleReport } = await import("../flash-sales/[id]/report/route.ts");

const HOST = "nexusmart.localhost";

function makeJwt(role = "admin") {
  const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(
    JSON.stringify({ sub: "admin-1", role, exp: Math.floor(Date.now() / 1000) + 3600 })
  ).toString("base64url");
  return `${h}.${p}.sig`;
}

function makeReq(pathAndQuery, role = "admin") {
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

test("UC-A06: GET /api/admin/reports & /export accept ranges >366d up to 1825d, pass through product_stats, and reject >1825d", async () => {
  const origFetch = globalThis.fetch;
  const calls = [];

  try {
    globalThis.fetch = async (input) => {
      const url = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      );
      if (url.pathname === "/api/v1/users/me") {
        return jsonRes({ user: { id: "admin-1", role: "admin", status: "ACTIVE" } });
      }
      calls.push({ pathname: url.pathname, params: Object.fromEntries(url.searchParams) });
      if (url.pathname === "/api/v1/admin/reports/export") {
        return new Response("\uFEFFdate,gmv_vnd\r\n2025-01-01,100000\r\n", {
          status: 200,
          headers: { "Content-Type": "text/csv; charset=utf-8" },
        });
      }
      return jsonRes({
        report: {
          from_date: "2024-01-01",
          to_date: "2026-12-10",
          gmv_vnd: 9_000_000,
          product_stats: {
            active_products: 420,
            new_products_in_range: 55,
            pending_moderation: 4,
            total_products: 500,
          },
        },
      });
    };

    // ~1075 days (> 366d, <= 1825d) -> accepted!
    const res = await getAdminReports(
      makeReq("/api/admin/reports?from_date=2024-01-01&to_date=2026-12-10")
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.report.product_stats.active_products, 420);
    assert.equal(body.report.product_stats.new_products_in_range, 55);

    const exportRes = await getAdminReportsExport(
      makeReq("/api/admin/reports/export?from_date=2024-01-01&to_date=2026-12-10")
    );
    assert.equal(exportRes.status, 200);

    // 1826 days -> rejected with 400 before calling gateway
    const beforeCalls = calls.length;
    const tooLong = await getAdminReports(
      makeReq("/api/admin/reports?from_date=2021-12-11&to_date=2026-12-10")
    );
    assert.equal(tooLong.status, 400);
    assert.equal(calls.length, beforeCalls);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("UC-A07: GET /api/admin/flash-sales/[id]/report enforces flash_sales.read and forwards backend report", async () => {
  const origFetch = globalThis.fetch;
  let role = "moderator";
  let gatewayHits = 0;

  try {
    globalThis.fetch = async (input) => {
      const url = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      );
      if (url.pathname === "/api/v1/users/me") {
        return jsonRes({ user: { id: "staff-1", role, status: "ACTIVE" } });
      }
      gatewayHits += 1;
      assert.equal(url.pathname, "/api/v1/admin/flash-sales/fs-123/report");
      return jsonRes({
        campaign: {
          total_items: 2,
          approved_items: 2,
          total_slots: 50,
          sold_slots: 20,
          remaining_slots: 30,
          items: [],
        },
        orders: {
          orders_count: 15,
          units_sold: 18,
          gross_vnd: 2_000_000,
          net_vnd: 1_800_000,
          unique_buyers: 14,
          subsidy_vnd: 200_000,
          items: [],
        },
      });
    };

    const okRes = await getFlashSaleReport(
      makeReq("/api/admin/flash-sales/fs-123/report", "moderator"),
      {
        params: Promise.resolve({ id: "fs-123" }),
      }
    );
    assert.equal(okRes.status, 200);
    const data = await okRes.json();
    assert.equal(data.orders.net_vnd, 1_800_000);
    assert.equal(data.orders.unique_buyers, 14);
    assert.equal(gatewayHits, 1);

    // accountant lacks flash_sales.read -> 403 without hitting gateway
    role = "accountant";
    const denied = await getFlashSaleReport(
      makeReq("/api/admin/flash-sales/fs-123/report", "accountant"),
      {
        params: Promise.resolve({ id: "fs-123" }),
      }
    );
    assert.equal(denied.status, 403);
    assert.equal(gatewayHits, 1);
  } finally {
    globalThis.fetch = origFetch;
  }
});
