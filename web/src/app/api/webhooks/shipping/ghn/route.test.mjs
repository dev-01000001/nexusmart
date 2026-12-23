import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { setupRouteTestLoader } from "../../../../../test-utils/routeLoader.mjs";

const mockState = setupRouteTestLoader();
const { POST } = await import("./route.ts");
const { GET: openLabel } = await import("../../../shipping/labels/ghn/route.ts");

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** GHN sends no Origin, no Referer and no cookies: only its body and the header set in its portal. */
function callback(headers = {}) {
  return new Request("http://nexusmart.localhost/api/webhooks/shipping/ghn", {
    method: "POST",
    headers: { host: "nexusmart.localhost", "content-type": "application/json", ...headers },
    body: '{"OrderCode":"LY3RUK","Status":"delivered","Type":"switch_status"}',
  });
}

test("a GHN callback reaches the gateway unchanged and GHN gets the same status back", async () => {
  const calls = [];
  for (const status of [200, 401, 503]) {
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), init });
      return new Response('{"error":{"message":"internal detail"}}', { status });
    };
    const res = await POST(callback({ "X-GHN-Webhook-Token": "secret-token" }));
    assert.equal(res.status, status);
    assert.equal(await res.text(), "");
  }
  assert.match(calls[0].url, /\/webhooks\/shipping\/ghn$/);
  assert.equal(new Headers(calls[0].init.headers).get("x-ghn-webhook-token"), "secret-token");
  assert.equal(
    calls[0].init.body,
    '{"OrderCode":"LY3RUK","Status":"delivered","Type":"switch_status"}'
  );
});

test("a callback without the token is refused, and an unreachable gateway asks GHN to retry", async () => {
  globalThis.fetch = async () => {
    throw new TypeError("connect ECONNREFUSED");
  };
  assert.equal((await POST(callback())).status, 401);
  assert.equal((await POST(callback({ "X-GHN-Webhook-Token": "secret-token" }))).status, 503);
});

test("the GHN label opens GHN's page, or says in Vietnamese why it cannot", async () => {
  const jwt = [
    { alg: "EdDSA", typ: "JWT" },
    {
      sub: "seller-1",
      role: "seller",
      shop_id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
      exp: Math.floor(Date.now() / 1000) + 3600,
    },
  ]
    .map((part) => Buffer.from(JSON.stringify(part)).toString("base64url"))
    .concat("sig")
    .join(".");
  const open = (query) => {
    const req = new Request(`http://nexusmart.localhost/api/shipping/labels/ghn?${query}`, {
      headers: { host: "nexusmart.localhost" },
    });
    req.nextUrl = new URL(req.url);
    mockState.cookieJar.clear();
    mockState.cookieJar.set("nm_at", jwt);
    mockState.headers = new Headers(req.headers);
    return openLabel(req);
  };
  let answer;
  const bodies = [];
  globalThis.fetch = async (url, init) => {
    if (!String(url).endsWith("/shipping/labels/carrier")) {
      return Response.json({ user: { id: "seller-1", role: "seller" } });
    }
    bodies.push(JSON.parse(init.body));
    return answer();
  };

  answer = () => Response.json({ url: "https://ghn.example/a5?token=t" });
  const ok = await open("code=LY3RUK&size=A5");
  assert.equal(ok.status, 303);
  assert.equal(ok.headers.get("location"), "https://ghn.example/a5?token=t");
  assert.deepEqual(bodies, [{ tracking_codes: ["LY3RUK"], size: "A5" }]);

  answer = () => Response.json({ error: "ghn has no such label" }, { status: 409 });
  const none = await open("code=LY3RUK&size=52x70");
  assert.equal(none.status, 409);
  assert.match(await none.text(), /không có nhãn cho vận đơn này/);

  assert.equal((await open("code=LY3RUK&size=../evil")).status, 404);
  assert.equal(bodies.length, 2);
});
