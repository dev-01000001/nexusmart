// Unit tests for GET /api/shops/locations Cache-Control safety (v-32).
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/shops/locations/route.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const { cookieJar } = setupRouteTestLoader();
const { GET } = await import("./route.ts");

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeNextReq(rawUrl, headers = {}) {
  const req = new Request(rawUrl, { headers });
  Object.defineProperty(req, "nextUrl", { value: new URL(rawUrl) });
  return req;
}

test("v-32 authenticated GET /api/shops/locations returns Cache-Control: private, no-store (provinces and wards)", async () => {
  const origFetch = globalThis.fetch;
  cookieJar.clear();
  cookieJar.set("nm_at", "valid-access-token");

  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    if (url.pathname === "/api/v1/users/me") {
      return jsonRes({ user: { id: "u-1", role: "buyer", status: "ACTIVE" } });
    }
    if (url.pathname === "/api/v1/shipping/provinces") {
      return jsonRes({ provinces: [{ code: "01", name: "Hà Nội" }] });
    }
    if (url.pathname === "/api/v1/shipping/provinces/01/wards") {
      return jsonRes({ wards: [{ code: "00001", name: "Phường Phúc Xá" }] });
    }
    return jsonRes({ error: { code: "NOT_FOUND", message: "unexpected" } }, 404);
  };

  try {
    const provRes = await GET(makeNextReq("http://nexusmart.localhost/api/shops/locations"));
    assert.equal(provRes.status, 200);
    assert.equal(provRes.headers.get("cache-control"), "private, no-store");
    const provBody = await provRes.json();
    assert.equal(provBody.provinces.length, 1);

    const wardRes = await GET(
      makeNextReq("http://nexusmart.localhost/api/shops/locations?province_code=01")
    );
    assert.equal(wardRes.status, 200);
    assert.equal(wardRes.headers.get("cache-control"), "private, no-store");
    const wardBody = await wardRes.json();
    assert.equal(wardBody.wards.length, 1);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("v-32 GET /api/shops/locations with expired access token triggering refresh Set-Cookie emits Cache-Control: private, no-store", async () => {
  const origFetch = globalThis.fetch;
  cookieJar.clear();
  cookieJar.set("nm_at", "expired-access-token");
  cookieJar.set("nm_rt", "valid-refresh-token-v32");

  let meAttempts = 0;
  let refreshCalled = false;
  globalThis.fetch = async (rawUrl, init) => {
    const url = new URL(String(rawUrl));
    if (url.pathname === "/api/v1/users/me") {
      meAttempts += 1;
      if (meAttempts === 1) {
        return jsonRes({ error: { code: "UNAUTHENTICATED", message: "token expired" } }, 401);
      }
      return jsonRes({ user: { id: "u-1", role: "buyer", status: "ACTIVE" } });
    }
    if (url.pathname === "/api/v1/auth/refresh" && init?.method === "POST") {
      refreshCalled = true;
      return jsonRes({
        access_token: "rotated-access-token-v32",
        refresh_token: "rotated-refresh-token-v32",
      });
    }
    if (url.pathname === "/api/v1/shipping/provinces") {
      return jsonRes({ provinces: [{ code: "79", name: "TP. Hồ Chí Minh" }] });
    }
    return jsonRes({ error: { code: "NOT_FOUND", message: "unexpected" } }, 404);
  };

  try {
    const res = await GET(makeNextReq("http://nexusmart.localhost/api/shops/locations"));
    assert.equal(res.status, 200);
    assert.equal(refreshCalled, true, "expired access token must rotate via /api/v1/auth/refresh");
    assert.equal(cookieJar.get("nm_at"), "rotated-access-token-v32");
    assert.equal(cookieJar.get("nm_rt"), "rotated-refresh-token-v32");
    assert.equal(
      res.headers.get("cache-control"),
      "private, no-store",
      "response carrying rotated session cookies must never be publicly cached"
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("v-32 unauthenticated GET /api/shops/locations keeps Cache-Control: public, max-age=300 without setting cookies", async () => {
  const origFetch = globalThis.fetch;
  cookieJar.clear();
  const seenPaths = [];

  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    seenPaths.push(url.pathname);
    if (url.pathname === "/api/v1/shipping/provinces") {
      return jsonRes({ provinces: [{ code: "01", name: "Hà Nội" }] });
    }
    if (url.pathname === "/api/v1/shipping/provinces/01/wards") {
      return jsonRes({ wards: [{ code: "00001", name: "Phường Phúc Xá" }] });
    }
    return jsonRes({ error: { code: "NOT_FOUND", message: "unexpected" } }, 404);
  };

  try {
    const provRes = await GET(makeNextReq("http://nexusmart.localhost/api/shops/locations"));
    assert.equal(provRes.status, 200);
    assert.equal(provRes.headers.get("cache-control"), "public, max-age=300");
    assert.equal(cookieJar.size, 0, "unauthenticated request must not write cookies");
    assert.equal(seenPaths.includes("/api/v1/users/me"), false);

    const wardRes = await GET(
      makeNextReq("http://nexusmart.localhost/api/shops/locations?province_code=01")
    );
    assert.equal(wardRes.status, 200);
    assert.equal(wardRes.headers.get("cache-control"), "public, max-age=300");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("v-32 GET /api/shops/locations with revoked/expired session cookie and no refresh returns 401 no-store", async () => {
  const origFetch = globalThis.fetch;
  cookieJar.clear();
  cookieJar.set("nm_at", "revoked-access-token");

  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    if (url.pathname === "/api/v1/users/me") {
      return jsonRes({ error: { code: "UNAUTHENTICATED", message: "revoked" } }, 401);
    }
    return jsonRes({ error: { code: "NOT_FOUND", message: "unexpected" } }, 404);
  };

  try {
    const res = await GET(makeNextReq("http://nexusmart.localhost/api/shops/locations"));
    assert.equal(res.status, 401);
    assert.equal(res.headers.get("cache-control"), "no-store");
  } finally {
    globalThis.fetch = origFetch;
  }
});
