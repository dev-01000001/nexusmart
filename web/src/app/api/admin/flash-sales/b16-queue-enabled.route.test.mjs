// Unit + BFF route behavioral tests for UC-B16 (admin flash sale queue_enabled).
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/admin/flash-sales/b16-queue-enabled.route.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";
import { validateCreateFlashSaleInput } from "../../../../features/admin/AdminFlashSaleHelpers.ts";

const mockState = setupRouteTestLoader();
const { POST: postFlashSale } = await import("./route.ts");

const HOST = "nexusmart.localhost";

function makeJwt(role = "ops") {
  const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(
    JSON.stringify({ sub: "ops-1", role, exp: Math.floor(Date.now() / 1000) + 3600 })
  ).toString("base64url");
  return `${h}.${p}.sig`;
}

function makeReq(body, role = "ops") {
  mockState.cookieJar.clear();
  mockState.cookieJar.set("nm_at", makeJwt(role));
  const reqHeaders = new Headers({
    host: HOST,
    origin: `http://${HOST}`,
    "content-type": "application/json",
  });
  mockState.headers = reqHeaders;
  const rawUrl = `http://${HOST}/api/admin/flash-sales`;
  const req = new Request(rawUrl, {
    method: "POST",
    headers: reqHeaders,
    body: JSON.stringify(body),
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

test("UC-B16: validateCreateFlashSaleInput parses queue_enabled boolean and rejects invalid types", () => {
  const withQueue = validateCreateFlashSaleInput({
    name: "Flash Sale 12h",
    starts_at: "2026-12-12T05:00:00Z",
    ends_at: "2026-12-12T07:00:00Z",
    min_discount_percent: 20,
    queue_enabled: true,
  });
  assert.equal(withQueue.ok, true);
  if (withQueue.ok) assert.equal(withQueue.value.queue_enabled, true);

  const defaultQueue = validateCreateFlashSaleInput({
    name: "Flash Sale 15h",
    starts_at: "2026-12-12T08:00:00Z",
    ends_at: "2026-12-12T10:00:00Z",
  });
  assert.equal(defaultQueue.ok, true);
  if (defaultQueue.ok) assert.equal(defaultQueue.value.queue_enabled, false);

  const invalidQueue = validateCreateFlashSaleInput({
    name: "Flash Sale sai kiểu",
    starts_at: "2026-12-12T08:00:00Z",
    ends_at: "2026-12-12T10:00:00Z",
    queue_enabled: "true",
  });
  assert.equal(invalidQueue.ok, false);
  if (!invalidQueue.ok) assert.equal(invalidQueue.code, "INVALID_QUEUE_ENABLED");
});

test("UC-B16: POST /api/admin/flash-sales forwards queue_enabled to gateway and enforces flash_sales.write", async () => {
  const origFetch = globalThis.fetch;
  const capturedBodies = [];

  try {
    globalThis.fetch = async (input, init) => {
      const url = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      );
      if (url.pathname === "/api/v1/users/me") {
        return jsonRes({ user: { id: "ops-1", role: "ops", status: "ACTIVE" } });
      }
      const body = JSON.parse(String(init?.body ?? "{}"));
      capturedBodies.push(body);
      return jsonRes(
        {
          flash_sale: {
            id: "fs-new-1",
            ...body,
            items: [],
          },
        },
        201
      );
    };

    const res = await postFlashSale(
      makeReq({
        name: "Flash Sale 20h Hàng Chờ",
        starts_at: "2026-12-12T13:00:00Z",
        ends_at: "2026-12-12T15:00:00Z",
        min_discount_percent: 15,
        queue_enabled: true,
      })
    );
    assert.equal(res.status, 201);
    assert.equal(capturedBodies[0].queue_enabled, true);
    const data = await res.json();
    assert.equal(data.flash_sale.queue_enabled, true);

    const badRes = await postFlashSale(
      makeReq({
        name: "Flash Sale lỗi",
        starts_at: "2026-12-12T13:00:00Z",
        ends_at: "2026-12-12T15:00:00Z",
        queue_enabled: 1,
      })
    );
    assert.equal(badRes.status, 400);
    assert.equal(capturedBodies.length, 1);
  } finally {
    globalThis.fetch = origFetch;
  }
});
