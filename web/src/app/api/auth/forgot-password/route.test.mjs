// Route tests for POST /api/auth/forgot-password (UC-B11):
// forwards normalized site_host on tenant storefront hosts (subdomain + custom domain),
// omits site_host on root/reserved/malformed hosts, and ignores untrusted X-Forwarded-Host / body.site_host.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();
const { POST } = await import("./route.ts");

function makePostReq(body, { host, extraHeaders = {} }) {
  mockState.cookieJar.clear();
  const headers = new Headers({
    host,
    origin: `http://${host}`,
    "content-type": "application/json",
    ...extraHeaders,
  });
  mockState.headers = headers;
  const req = new Request(`http://${host}/api/auth/forgot-password`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  return Object.assign(req, { nextUrl: new URL(`http://${host}/api/auth/forgot-password`) });
}

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("UC-B11: POST /api/auth/forgot-password sends normalized site_host on subdomain and custom hosts", async () => {
  const origFetch = globalThis.fetch;
  const sentBodies = [];

  globalThis.fetch = async (rawUrl, init) => {
    const url = new URL(String(rawUrl));
    assert.equal(url.pathname, "/api/v1/auth/forgot-password");
    sentBodies.push(JSON.parse(String(init?.body ?? "{}")));
    return jsonRes({ sent: true });
  };

  try {
    // 1. Subdomain site host with uppercase + port -> normalized lowercase hostname without port
    const subRes = await POST(
      makePostReq(
        { email: "buyer@example.com", site_host: "evil-body.example.com" },
        {
          host: "BACH-DANG.NEXUSMART.LOCALHOST:3300",
          extraHeaders: { "x-forwarded-host": "spoofed.nexusmart.localhost" },
        }
      )
    );
    assert.equal(subRes.status, 200);
    assert.deepEqual(sentBodies[0], {
      email: "buyer@example.com",
      site_host: "bach-dang.nexusmart.localhost",
    });

    // 2. Custom domain site host -> normalized lowercase hostname
    const customRes = await POST(
      makePostReq({ email: "buyer@example.com" }, { host: "Shop.HanoiKnit.VN:443" })
    );
    assert.equal(customRes.status, 200);
    assert.deepEqual(sentBodies[1], {
      email: "buyer@example.com",
      site_host: "shop.hanoiknit.vn",
    });
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("UC-B11: POST /api/auth/forgot-password omits site_host on root host and ignores X-Forwarded-Host", async () => {
  const origFetch = globalThis.fetch;
  const sentBodies = [];

  globalThis.fetch = async (rawUrl, init) => {
    const url = new URL(String(rawUrl));
    assert.equal(url.pathname, "/api/v1/auth/forgot-password");
    sentBodies.push(JSON.parse(String(init?.body ?? "{}")));
    return jsonRes({ sent: true });
  };

  try {
    // Root platform host even with spoofed X-Forwarded-Host and body.site_host -> NO site_host forwarded
    const rootRes = await POST(
      makePostReq(
        { email: "buyer@example.com", site_host: "bach-dang.nexusmart.localhost" },
        {
          host: "nexusmart.localhost:3300",
          extraHeaders: { "x-forwarded-host": "bach-dang.nexusmart.localhost" },
        }
      )
    );
    assert.equal(rootRes.status, 200);
    assert.deepEqual(sentBodies[0], { email: "buyer@example.com" });
    assert.equal("site_host" in sentBodies[0], false);

    // Localhost root -> NO site_host forwarded
    const localhostRes = await POST(
      makePostReq({ email: "buyer@example.com" }, { host: "localhost:3300" })
    );
    assert.equal(localhostRes.status, 200);
    assert.deepEqual(sentBodies[1], { email: "buyer@example.com" });
    assert.equal("site_host" in sentBodies[1], false);

    // Reserved subdomain -> NO site_host forwarded
    const reservedRes = await POST(
      makePostReq({ email: "buyer@example.com" }, { host: "admin.nexusmart.localhost:3300" })
    );
    assert.equal(reservedRes.status, 200);
    assert.deepEqual(sentBodies[2], { email: "buyer@example.com" });
    assert.equal("site_host" in sentBodies[2], false);
  } finally {
    globalThis.fetch = origFetch;
  }
});
