// Route tests for POST /api/chat/conversations/[id]/read (S3 / UC-B14).
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/chat/chat-read-route.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();
const { POST } = await import("./conversations/[id]/read/route.ts");

const SITE_A_HOST = "shop-a.nexusmart.localhost";
const ROOT_HOST = "nexusmart.localhost";

function makeFakeJwt() {
  const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(
    JSON.stringify({ sub: "buyer-1", role: "buyer", exp: Math.floor(Date.now() / 1000) + 3600 })
  ).toString("base64url");
  return `${h}.${p}.sig`;
}

function makeNextReq(path, { body, authed = true, host = SITE_A_HOST } = {}) {
  mockState.cookieJar.clear();
  if (authed) {
    mockState.cookieJar.set("nm_at", makeFakeJwt());
    mockState.cookieJar.set("nm_rt", "refresh-chat-1");
  }
  const reqHeaders = new Headers({
    host,
    origin: `http://${host}`,
    ...(body !== undefined ? { "content-type": "application/json" } : {}),
  });
  mockState.headers = reqHeaders;
  const req = new Request(`http://${host}${path}`, {
    method: "POST",
    headers: reqHeaders,
    body: body !== undefined ? body : undefined,
  });
  return Object.assign(req, { nextUrl: new URL(`http://${host}${path}`) });
}

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("S3 (UC-B14): POST /api/chat/conversations/[id]/read forwards mark-read on same shop and enforces cross-shop isolation", async () => {
  const origFetch = globalThis.fetch;
  const calls = [];

  globalThis.fetch = async (rawUrl, init) => {
    const url = new URL(String(rawUrl));
    const method = (init?.method ?? "GET").toUpperCase();
    calls.push({
      method,
      pathname: url.pathname,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });

    if (url.pathname === "/api/v1/sites/by-host") {
      return jsonRes({
        site: {
          id: "site-a",
          shop_id: "shop-a",
          status: "PUBLISHED",
          subdomain: "shop-a",
          custom_domain: "",
        },
        shop: { id: "shop-a", name: "Shop A", status: "ACTIVE" },
        config: { version: 2, theme: { brand_name: "Shop A" }, sections: [] },
      });
    }
    if (url.pathname === "/api/v1/chat/conversations/conv-a/messages") {
      return jsonRes({
        conversation: { id: "conv-a", buyer_id: "buyer-1", shop_id: "shop-a", unread_count: 2 },
        items: [],
      });
    }
    if (url.pathname === "/api/v1/chat/conversations/conv-b/messages") {
      return jsonRes({
        conversation: { id: "conv-b", buyer_id: "buyer-1", shop_id: "shop-b", unread_count: 1 },
        items: [],
      });
    }
    if (url.pathname === "/api/v1/chat/conversations/conv-a/read" && method === "POST") {
      return jsonRes({
        conversation_id: "conv-a",
        last_read_seq: 11,
        unread_count: 0,
      });
    }
    throw new Error(`Unexpected upstream call: ${method} ${url.pathname}`);
  };

  try {
    // 1. Valid mark-read on same shop with payload
    const okRes = await POST(
      makeNextReq("/api/chat/conversations/conv-a/read", {
        body: JSON.stringify({ last_read_seq: 11, message_id: "msg-11" }),
      }),
      { params: Promise.resolve({ id: "conv-a" }) }
    );
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get("cache-control"), "no-store");
    assert.deepEqual(await okRes.json(), {
      conversation_id: "conv-a",
      last_read_seq: 11,
      unread_count: 0,
    });
    const readCall = calls.find((c) => c.pathname === "/api/v1/chat/conversations/conv-a/read");
    assert.deepEqual(readCall?.body, { last_read_seq: 11, message_id: "msg-11" });

    // 2. Empty body allowed
    const emptyBodyRes = await POST(makeNextReq("/api/chat/conversations/conv-a/read"), {
      params: Promise.resolve({ id: "conv-a" }),
    });
    assert.equal(emptyBodyRes.status, 200);

    // 3. Cross-shop conversation -> 404 BEFORE calling gateway /read
    const foreignRes = await POST(
      makeNextReq("/api/chat/conversations/conv-b/read", {
        body: JSON.stringify({ last_read_seq: 5 }),
      }),
      { params: Promise.resolve({ id: "conv-b" }) }
    );
    assert.equal(foreignRes.status, 404);
    assert.equal(
      calls.some((c) => c.pathname === "/api/v1/chat/conversations/conv-b/read"),
      false
    );

    // 4. Invalid body -> 400 INVALID_READ_PAYLOAD
    const badBody = await POST(
      makeNextReq("/api/chat/conversations/conv-a/read", {
        body: JSON.stringify({ last_read_seq: -3 }),
      }),
      { params: Promise.resolve({ id: "conv-a" }) }
    );
    assert.equal(badBody.status, 400);

    // 5. Unauthenticated -> 401
    const unauth = await POST(
      makeNextReq("/api/chat/conversations/conv-a/read", { authed: false }),
      { params: Promise.resolve({ id: "conv-a" }) }
    );
    assert.equal(unauth.status, 401);

    // 6. Root host -> 404 (buyer chat BFF only on published site host)
    const rootRes = await POST(
      makeNextReq("/api/chat/conversations/conv-a/read", { host: ROOT_HOST }),
      { params: Promise.resolve({ id: "conv-a" }) }
    );
    assert.equal(rootRes.status, 404);
  } finally {
    globalThis.fetch = origFetch;
  }
});
