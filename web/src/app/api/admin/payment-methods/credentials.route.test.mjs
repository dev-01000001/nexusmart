// BFF route behavioral tests for UC-A13 write-only payment method credentials.
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/admin/payment-methods/credentials.route.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();
const { PUT } = await import("./[method]/route.ts");

const HOST = "nexusmart.localhost";

function makeJwt(role = "admin") {
  const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(
    JSON.stringify({ sub: "admin-1", role, exp: Math.floor(Date.now() / 1000) + 3600 })
  ).toString("base64url");
  return `${h}.${p}.sig`;
}

function makeReq(methodCode, body, role = "admin") {
  mockState.cookieJar.clear();
  mockState.cookieJar.set("nm_at", makeJwt(role));
  const reqHeaders = new Headers({
    host: HOST,
    origin: `http://${HOST}`,
    "content-type": "application/json",
  });
  mockState.headers = reqHeaders;
  const rawUrl = `http://${HOST}/api/admin/payment-methods/${methodCode}`;
  const req = new Request(rawUrl, {
    method: "PUT",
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

test("UC-A13: PUT /api/admin/payment-methods/[method] forwards write-only credentials and returns only masked previews", async () => {
  const origFetch = globalThis.fetch;
  let capturedBody = null;

  try {
    globalThis.fetch = async (input, init) => {
      const url = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      );
      if (url.pathname === "/api/v1/users/me") {
        return jsonRes({ user: { id: "admin-1", role: "accountant", status: "ACTIVE" } });
      }
      capturedBody = JSON.parse(String(init?.body ?? "{}"));
      return jsonRes({
        method: {
          method: "VIETQR",
          enabled: true,
          min_order_vnd: 0,
          max_order_vnd: 50_000_000,
          expiry_minutes: 15,
          credentials_configured: true,
          credential_previews: { api_key: "••••1a2b" },
          credentials_updated_at: "2026-12-11T05:00:00Z",
          version: 4,
        },
      });
    };

    const res = await PUT(
      makeReq(
        "VIETQR",
        {
          enabled: true,
          min_order_vnd: 0,
          max_order_vnd: 50_000_000,
          expiry_minutes: 15,
          note: "Xoay khóa định kỳ",
          expected_version: 3,
          credentials: { api_key: "live_secret_value_1a2b", checksum_key: "   " },
        },
        "accountant"
      ),
      { params: Promise.resolve({ method: "VIETQR" }) }
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.deepEqual(capturedBody.credentials, { api_key: "live_secret_value_1a2b" });

    const text = await res.text();
    assert.equal(text.includes("live_secret_value_1a2b"), false);
    const data = JSON.parse(text);
    assert.deepEqual(data.method.credential_previews, { api_key: "••••1a2b" });
    assert.equal(data.method.credentials_updated_at, "2026-12-11T05:00:00Z");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("UC-A13: rejects unknown key before calling gateway and maps CREDENTIALS_ENCRYPTION_UNAVAILABLE", async () => {
  const origFetch = globalThis.fetch;
  let gatewayPutCalls = 0;

  try {
    globalThis.fetch = async (input) => {
      const url = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      );
      if (url.pathname === "/api/v1/users/me") {
        return jsonRes({ user: { id: "admin-1", role: "admin", status: "ACTIVE" } });
      }
      gatewayPutCalls += 1;
      return jsonRes(
        {
          error: {
            code: "CREDENTIALS_ENCRYPTION_UNAVAILABLE",
            message: "CREDENTIALS_ENCRYPTION_UNAVAILABLE: key missing",
          },
        },
        503
      );
    };

    // Unknown key rejected with 400 before hitting gateway
    const badKeyRes = await PUT(
      makeReq("ZALOPAY", {
        enabled: true,
        min_order_vnd: 0,
        max_order_vnd: 0,
        expiry_minutes: 15,
        expected_version: 1,
        credentials: { unknown_key: "TOP_SECRET" },
      }),
      { params: Promise.resolve({ method: "ZALOPAY" }) }
    );
    assert.equal(badKeyRes.status, 400);
    assert.equal(gatewayPutCalls, 0);
    const badBody = await badKeyRes.text();
    assert.equal(badBody.includes("TOP_SECRET"), false);

    // 503 CREDENTIALS_ENCRYPTION_UNAVAILABLE surfaces friendly Vietnamese message
    const encRes = await PUT(
      makeReq("ZALOPAY", {
        enabled: true,
        min_order_vnd: 0,
        max_order_vnd: 0,
        expiry_minutes: 15,
        expected_version: 1,
        credentials: { key1: "secret_k1" },
      }),
      { params: Promise.resolve({ method: "ZALOPAY" }) }
    );
    assert.equal(encRes.status, 503);
    assert.equal(gatewayPutCalls, 1);
    const encBody = await encRes.json();
    assert.equal(encBody.error.code, "CREDENTIALS_ENCRYPTION_UNAVAILABLE");
    assert.match(encBody.error.message, /khóa bảo mật/i);
  } finally {
    globalThis.fetch = origFetch;
  }
});
