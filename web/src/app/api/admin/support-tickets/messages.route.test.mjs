// BFF route behavioral tests for UC-AI12 support ticket chat messages.
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/admin/support-tickets/messages.route.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();
const { GET, POST } = await import("./[id]/messages/route.ts");
const { GET: GET_TICKET } = await import("./[id]/route.ts");

const HOST = "nexusmart.localhost";
const TICKET_ID = "11111111-2222-4333-8444-555555555555";

function makeJwt(role = "cskh") {
  const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const p = Buffer.from(
    JSON.stringify({ sub: "cskh-1", role, exp: Math.floor(Date.now() / 1000) + 3600 })
  ).toString("base64url");
  return `${h}.${p}.sig`;
}

function makeReq(pathAndQuery, { method = "GET", role = "cskh", body } = {}) {
  mockState.cookieJar.clear();
  mockState.cookieJar.set("nm_at", makeJwt(role));
  const reqHeaders = new Headers({
    host: HOST,
    ...(method !== "GET" ? { origin: `http://${HOST}`, "content-type": "application/json" } : {}),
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

test("UC-AI12: GET /api/admin/support-tickets/[id]/messages forwards cursors and maps SUPPORT_TICKET_NOT_ASSIGNED", async () => {
  const origFetch = globalThis.fetch;
  const calls = [];
  let errorCode = "";

  try {
    globalThis.fetch = async (input) => {
      const url = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      );
      if (url.pathname === "/api/v1/users/me") {
        return jsonRes({ user: { id: "cskh-1", role: "cskh", status: "ACTIVE" } });
      }
      calls.push({ pathname: url.pathname, params: Object.fromEntries(url.searchParams) });
      if (errorCode) {
        return jsonRes({ error: { code: errorCode, message: "not assigned" } }, 403);
      }
      return jsonRes({
        conversation: { id: "conv-1" },
        items: [
          {
            id: "m1",
            seq: 1,
            sender_id: "cskh-1",
            sender_role: "support",
            kind: "text",
            body: "Xin chào",
          },
        ],
        latest_cursor: "1",
        has_more: false,
      });
    };

    const res = await GET(
      makeReq(`/api/admin/support-tickets/${TICKET_ID}/messages?after=0&limit=30`),
      { params: Promise.resolve({ id: TICKET_ID }) }
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const data = await res.json();
    assert.equal(data.items.length, 1);
    assert.deepEqual(calls[0], {
      pathname: `/api/v1/admin/support/tickets/${TICKET_ID}/messages`,
      params: { after: "0", limit: "30" },
    });

    errorCode = "SUPPORT_TICKET_NOT_ASSIGNED";
    const errRes = await GET(makeReq(`/api/admin/support-tickets/${TICKET_ID}/messages`), {
      params: Promise.resolve({ id: TICKET_ID }),
    });
    assert.equal(errRes.status, 403);
    const errBody = await errRes.json();
    assert.equal(errBody.error.code, "SUPPORT_TICKET_NOT_ASSIGNED");
    assert.match(errBody.error.message, /phân công/);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("UC-AI12: POST /api/admin/support-tickets/[id]/messages enforces support_tickets.write and forwards payload", async () => {
  const origFetch = globalThis.fetch;
  let capturedBody = null;
  let role = "ops";

  try {
    globalThis.fetch = async (input, init) => {
      const url = new URL(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      );
      if (url.pathname === "/api/v1/users/me") {
        return jsonRes({ user: { id: "staff-1", role, status: "ACTIVE" } });
      }
      capturedBody = JSON.parse(String(init?.body ?? "{}"));
      return jsonRes(
        {
          message: {
            id: "m2",
            seq: 2,
            sender_id: "staff-1",
            sender_role: "support",
            kind: "text",
            body: capturedBody.body,
          },
        },
        201
      );
    };

    // ops only has support_tickets.read, not write -> 403
    const denied = await POST(
      makeReq(`/api/admin/support-tickets/${TICKET_ID}/messages`, {
        method: "POST",
        role: "ops",
        body: { kind: "text", body: "Xin chào" },
      }),
      { params: Promise.resolve({ id: TICKET_ID }) }
    );
    assert.equal(denied.status, 403);
    assert.equal(capturedBody, null);

    // cskh can send
    role = "cskh";
    const ok = await POST(
      makeReq(`/api/admin/support-tickets/${TICKET_ID}/messages`, {
        method: "POST",
        role: "cskh",
        body: { kind: "text", body: "  Đã kiểm tra đơn hàng cho bạn.  " },
      }),
      { params: Promise.resolve({ id: TICKET_ID }) }
    );
    assert.equal(ok.status, 201);
    assert.equal(capturedBody.kind, "text");
    assert.equal(capturedBody.body, "Đã kiểm tra đơn hàng cho bạn.");
    assert.ok(
      typeof capturedBody.client_msg_id === "string" && capturedBody.client_msg_id.length > 0
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("GET /api/admin/support-tickets/[id] returns the ticket a notification links to", async () => {
  const origFetch = globalThis.fetch;
  const paths = [];
  let role = "ops";
  try {
    globalThis.fetch = async (input) => {
      const url = new URL(typeof input === "string" ? input : (input.href ?? input.url));
      if (url.pathname === "/api/v1/users/me") {
        return jsonRes({ user: { id: "staff-1", role, status: "ACTIVE" } });
      }
      paths.push(url.pathname);
      return jsonRes({ ticket: { id: TICKET_ID, ticket_code: "HT-1" } });
    };
    const get = (id) =>
      GET_TICKET(makeReq(`/api/admin/support-tickets/${id}`, { role }), {
        params: Promise.resolve({ id }),
      });

    const res = await get(TICKET_ID);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).ticket.ticket_code, "HT-1");
    assert.equal((await get("not-a-ticket")).status, 400);
    role = "accountant";
    assert.equal((await get(TICKET_ID)).status, 403);
    assert.deepEqual(paths, [`/api/v1/admin/support-tickets/${TICKET_ID}`]);
  } finally {
    globalThis.fetch = origFetch;
  }
});
