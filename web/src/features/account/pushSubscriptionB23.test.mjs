import assert from "node:assert/strict";
import test from "node:test";
import {
  disableBrowserPushSubscription,
  enableBrowserPushSubscription,
  isSafeSameOriginPushLink,
  shouldShowPushColumn,
  urlBase64ToUint8Array,
} from "./pushSubscription.ts";

test("B23 Web Push helpers: VAPID decode, same-origin link guard, subscribe and unregister flow", async () => {
  assert.equal(shouldShowPushColumn({ enabled: false, vapid_public_key: "abc" }), false);
  assert.equal(shouldShowPushColumn({ enabled: true, vapid_public_key: "" }), false);
  assert.equal(shouldShowPushColumn({ enabled: true, vapid_public_key: "AQID" }), true);

  const bytes = urlBase64ToUint8Array("AQID");
  assert.deepEqual(Array.from(bytes), [1, 2, 3]);

  // Same-origin link guard rejects cross-origin, protocol-relative, javascript:
  assert.equal(
    isSafeSameOriginPushLink("/orders/ord-1", "https://shop.nexusmart.vn"),
    "/orders/ord-1"
  );
  assert.equal(
    isSafeSameOriginPushLink(
      "https://shop.nexusmart.vn/account?tab=notifications",
      "https://shop.nexusmart.vn"
    ),
    "/account?tab=notifications"
  );
  assert.equal(
    isSafeSameOriginPushLink("https://evil.example.com/phish", "https://shop.nexusmart.vn"),
    "/"
  );
  assert.equal(
    isSafeSameOriginPushLink("//evil.example.com/phish", "https://shop.nexusmart.vn"),
    "/"
  );
  assert.equal(isSafeSameOriginPushLink("javascript:alert(1)", "https://shop.nexusmart.vn"), "/");

  // Subscribe flow registers SW, creates subscription, posts keys
  let registeredUrl = "";
  let subscribedKeyLen = 0;
  let postedPayload = null;
  const fakeSub = {
    endpoint: "https://fcm.googleapis.com/fcm/send/tok-1",
    toJSON() {
      return {
        endpoint: "https://fcm.googleapis.com/fcm/send/tok-1",
        keys: { p256dh: "p256-val", auth: "auth-val" },
      };
    },
    async unsubscribe() {
      return true;
    },
  };
  let unregistered = false;
  const fakeReg = {
    pushManager: {
      async getSubscription() {
        return null;
      },
      async subscribe(opts) {
        subscribedKeyLen = opts.applicationServerKey.length;
        return fakeSub;
      },
    },
    async unregister() {
      unregistered = true;
      return true;
    },
  };

  const enableRes = await enableBrowserPushSubscription({
    vapidPublicKey: "AQID",
    userAgent: "TestAgent",
    requestPermission: async () => "granted",
    registerSw: async (url) => {
      registeredUrl = url;
      return fakeReg;
    },
    subscribeApi: async (payload) => {
      postedPayload = payload;
    },
  });
  assert.equal(enableRes.ok, true);
  assert.equal(registeredUrl, "/sw-push.js");
  assert.equal(subscribedKeyLen, 3);
  assert.deepEqual(postedPayload, {
    endpoint: "https://fcm.googleapis.com/fcm/send/tok-1",
    p256dh: "p256-val",
    auth: "auth-val",
    user_agent: "TestAgent",
  });

  // Disable flow deletes endpoint on backend, unsubscribes, and unregisters SW
  let deletedEndpoint = "";
  let unsubscribed = false;
  const activeReg = {
    pushManager: {
      async getSubscription() {
        return {
          endpoint: "https://fcm.googleapis.com/fcm/send/tok-1",
          async unsubscribe() {
            unsubscribed = true;
            return true;
          },
        };
      },
    },
    async unregister() {
      unregistered = true;
      return true;
    },
  };
  await disableBrowserPushSubscription({
    getRegistration: async () => activeReg,
    unsubscribeApi: async (endpoint) => {
      deletedEndpoint = endpoint;
    },
  });
  assert.equal(deletedEndpoint, "https://fcm.googleapis.com/fcm/send/tok-1");
  assert.equal(unsubscribed, true);
  assert.equal(unregistered, true);
});
