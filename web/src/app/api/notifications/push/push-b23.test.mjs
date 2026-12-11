import assert from "node:assert/strict";
import test from "node:test";
import { setupRouteTestLoader } from "../../../../test-utils/routeLoader.mjs";

const loaderState = setupRouteTestLoader();

test("B23 Web Push config and subscriptions BFF routes", async (t) => {
  const { GET: getConfig } = await import("./config/route.ts");
  const { POST: postSub, DELETE: deleteSub } = await import("./subscriptions/route.ts");
  const { ACCESS_COOKIE } = await import("@/lib/server/config");

  const origFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  const headers = {
    host: "bach-dang.nexusmart.localhost:3300",
    origin: "http://bach-dang.nexusmart.localhost:3300",
    "content-type": "application/json",
  };

  await t.test(
    "GET /api/notifications/push/config returns enabled and vapid_public_key",
    async () => {
      loaderState.cookieJar.clear();
      loaderState.cookieJar.set(ACCESS_COOKIE, "buyer-jwt");
      loaderState.headers = new Headers({ host: headers.host });

      globalThis.fetch = async (url) => {
        if (String(url).endsWith("/api/v1/notifications/push/config")) {
          return new Response(
            JSON.stringify({ enabled: true, vapid_public_key: "BEl62iUYgUivxIkv69yViEuiBIa" }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        throw new Error(`unexpected fetch: ${url}`);
      };

      const req = new Request(
        "http://bach-dang.nexusmart.localhost:3300/api/notifications/push/config",
        {
          headers: { host: headers.host },
        }
      );
      const res = await getConfig(req, {});
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.enabled, true);
      assert.equal(body.vapid_public_key, "BEl62iUYgUivxIkv69yViEuiBIa");
    }
  );

  await t.test(
    "POST /api/notifications/push/subscriptions validates https endpoint and forwards payload",
    async () => {
      loaderState.cookieJar.clear();
      loaderState.cookieJar.set(ACCESS_COOKIE, "buyer-jwt");
      loaderState.headers = new Headers(headers);

      let capturedBody = null;
      globalThis.fetch = async (url, init = {}) => {
        if (
          String(url).endsWith("/api/v1/notifications/push/subscriptions") &&
          init.method === "POST"
        ) {
          capturedBody = JSON.parse(String(init.body));
          return new Response(
            JSON.stringify({
              subscription: {
                id: "sub-1",
                user_id: "u-1",
                endpoint: capturedBody.endpoint,
                user_agent: capturedBody.user_agent,
              },
            }),
            { status: 201, headers: { "Content-Type": "application/json" } }
          );
        }
        throw new Error(`unexpected fetch: ${url}`);
      };

      // Reject non-https endpoint
      const badReq = new Request(
        "http://bach-dang.nexusmart.localhost:3300/api/notifications/push/subscriptions",
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            endpoint: "http://insecure.example.com/push",
            p256dh: "key-p256",
            auth: "key-auth",
          }),
        }
      );
      const badRes = await postSub(badReq, {});
      assert.equal(badRes.status, 400);
      assert.equal((await badRes.json()).error.code, "INVALID_PUSH_ENDPOINT");

      const okReq = new Request(
        "http://bach-dang.nexusmart.localhost:3300/api/notifications/push/subscriptions",
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            endpoint: "https://fcm.googleapis.com/fcm/send/abc123",
            p256dh: "p256-secret-value",
            auth: "auth-secret-value",
            user_agent: "Mozilla/5.0",
          }),
        }
      );
      const okRes = await postSub(okReq, {});
      assert.equal(okRes.status, 201);
      assert.equal(capturedBody.endpoint, "https://fcm.googleapis.com/fcm/send/abc123");
      assert.equal(capturedBody.p256dh, "p256-secret-value");
      assert.equal(capturedBody.auth, "auth-secret-value");
    }
  );

  await t.test(
    "POST maps PUSH_SUBSCRIPTION_LIMIT_REACHED and DELETE sends endpoint in JSON body",
    async () => {
      loaderState.cookieJar.clear();
      loaderState.cookieJar.set(ACCESS_COOKIE, "buyer-jwt");
      loaderState.headers = new Headers(headers);

      let deleteBody = null;
      globalThis.fetch = async (url, init = {}) => {
        if (
          String(url).endsWith("/api/v1/notifications/push/subscriptions") &&
          init.method === "POST"
        ) {
          return new Response(
            JSON.stringify({
              error: {
                code: "FAILED_PRECONDITION",
                message: "PUSH_SUBSCRIPTION_LIMIT_REACHED: max 20 devices",
              },
            }),
            { status: 409, headers: { "Content-Type": "application/json" } }
          );
        }
        if (
          String(url).endsWith("/api/v1/notifications/push/subscriptions") &&
          init.method === "DELETE"
        ) {
          deleteBody = JSON.parse(String(init.body));
          return new Response(JSON.stringify({ ok: true, removed: true }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        throw new Error(`unexpected fetch: ${url}`);
      };

      const limitReq = new Request(
        "http://bach-dang.nexusmart.localhost:3300/api/notifications/push/subscriptions",
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            endpoint: "https://fcm.googleapis.com/fcm/send/overlimit",
            p256dh: "p256-key",
            auth: "auth-key",
          }),
        }
      );
      const limitRes = await postSub(limitReq, {});
      assert.equal(limitRes.status, 409);
      const limitJson = await limitRes.json();
      assert.equal(limitJson.error.code, "PUSH_SUBSCRIPTION_LIMIT_REACHED");
      assert.match(limitJson.error.message, /20 thiết bị/);

      const delReq = new Request(
        "http://bach-dang.nexusmart.localhost:3300/api/notifications/push/subscriptions",
        {
          method: "DELETE",
          headers,
          body: JSON.stringify({ endpoint: "https://fcm.googleapis.com/fcm/send/abc123" }),
        }
      );
      const delRes = await deleteSub(delReq, {});
      assert.equal(delRes.status, 200);
      assert.deepEqual(deleteBody, { endpoint: "https://fcm.googleapis.com/fcm/send/abc123" });
    }
  );
});
