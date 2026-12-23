import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

setupRouteTestLoader();
const { POST } = await import("./route.ts");

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const BODY = '{"id":92704,"transferType":"in","content":"NM0123ABCDEF","transferAmount":530000}';

/** SePay sends no Origin and no cookies: only its body and the key. */
function webhook(headers = {}, body = BODY) {
  return new Request("http://nexusmart.localhost/api/webhooks/vietqr", {
    method: "POST",
    headers: { host: "nexusmart.localhost", "content-type": "application/json", ...headers },
    body,
  });
}

test("a SePay webhook reaches the gateway unchanged and SePay reads the upstream answer", async () => {
  const calls = [];
  for (const [status, answer] of [
    [200, '{"status":"processed","success":true}'],
    [401, '{"error":{"code":"UNAUTHORIZED"}}'],
    [500, '{"error":{"code":"INTERNAL"}}'],
  ]) {
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), init });
      return new Response(answer, { status });
    };
    const res = await POST(webhook({ Authorization: "Apikey k-1", "X-Signature": "forged" }));
    assert.equal(res.status, status);
    assert.equal(await res.text(), answer);
  }
  const sent = new Headers(calls[0].init.headers);
  assert.match(calls[0].url, /\/webhooks\/vietqr$/);
  assert.equal(calls[0].init.body, BODY);
  assert.equal(sent.get("authorization"), "Apikey k-1");
  assert.equal(sent.get("x-signature"), null);
});

test("no key, a huge body and an unreachable gateway never answer success", async () => {
  globalThis.fetch = async () => {
    throw new TypeError("connect ECONNREFUSED");
  };
  const auth = { Authorization: "Apikey k-1" };
  for (const [req, status] of [
    [webhook(), 401],
    [webhook(auth, "x".repeat(64 * 1024 + 1)), 413],
    [webhook(auth), 503],
  ]) {
    const res = await POST(req);
    assert.equal(res.status, status);
    assert.deepEqual(await res.json(), { success: false });
  }
});
