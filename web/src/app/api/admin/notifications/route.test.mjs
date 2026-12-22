// Staff read their own notifications through these routes (the bell in the admin top bar).
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/app/api/admin/notifications/route.test.mjs
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();
const { GET } = await import("./route.ts");
const { POST } = await import("./read/route.ts");

const HOST = "nexusmart.localhost";
const origFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = origFetch;
});

/** Signs in as `role` ("" = nobody) and records what reaches the gateway. */
function signIn(role) {
  const calls = [];
  mockState.cookieJar.clear();
  if (role) {
    const part = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
    const exp = Math.floor(Date.now() / 1000) + 3600;
    mockState.cookieJar.set(
      "nm_at",
      `${part({ alg: "HS256" })}.${part({ sub: "u-1", role, exp })}.sig`
    );
  }
  globalThis.fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : (input.href ?? input.url));
    if (url.pathname === "/api/v1/users/me") {
      return Response.json({ user: { id: "u-1", role, status: "ACTIVE" } });
    }
    calls.push({
      call: `${init?.method ?? "GET"} ${url.pathname}${url.search}`,
      ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}),
    });
    return Response.json(
      url.pathname.endsWith("/read")
        ? { updated_count: 1, unread_count: 4 }
        : { items: [{ id: "n-1", title: "Phiếu hỗ trợ mới" }], unread_count: 5, total: 71 }
    );
  };
  return calls;
}

function request(path, body) {
  const headers = new Headers({
    host: HOST,
    ...(body ? { origin: `http://${HOST}`, "content-type": "application/json" } : {}),
  });
  mockState.headers = headers;
  const url = `http://${HOST}${path}`;
  const req = new Request(url, {
    headers,
    ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
  });
  Object.defineProperty(req, "nextUrl", { value: new URL(url) });
  return req;
}

test("every staff role can list its notifications and mark them read", async () => {
  for (const role of ["super_admin", "admin", "moderator", "cskh", "accountant", "ops"]) {
    const calls = signIn(role);

    const list = await GET(request("/api/admin/notifications?page=2&page_size=50"));
    assert.equal(list.status, 200, role);
    assert.equal(list.headers.get("cache-control"), "no-store");
    const { items, unread_count, total } = await list.json();
    assert.deepEqual([items[0].id, unread_count, total], ["n-1", 5, 71]);

    const one = await POST(
      request("/api/admin/notifications/read", { notification_ids: ["n-1"], user_id: "someone" })
    );
    assert.equal(one.status, 200, role);
    assert.deepEqual(await one.json(), { updated_count: 1, unread_count: 4 });
    await POST(request("/api/admin/notifications/read", { mark_all: true }));

    assert.deepEqual(calls, [
      { call: "GET /api/v1/notifications?page=2&page_size=50" },
      { call: "POST /api/v1/notifications/read", body: { notification_ids: ["n-1"] } },
      { call: "POST /api/v1/notifications/read", body: { mark_all: true } },
    ]);
  }
});

test("shoppers, sellers and signed-out visitors are turned away before the gateway is asked", async () => {
  for (const [role, status] of [
    ["buyer", 403],
    ["seller", 403],
    ["", 401],
  ]) {
    const calls = signIn(role);
    assert.equal((await GET(request("/api/admin/notifications"))).status, status, role);
    const read = await POST(request("/api/admin/notifications/read", { mark_all: true }));
    assert.equal(read.status, status, role);
    assert.deepEqual(calls, []);
  }
});
