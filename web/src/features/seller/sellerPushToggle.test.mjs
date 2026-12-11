// Unit tests for UC-B14 seller browser Web Push toggle orchestration.
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/sellerPushToggle.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  PUSH_SW_URL,
  detectSellerPushSubscribed,
  isSellerPushToggleVisible,
  toggleSellerBrowserPush,
} from "./sellerPushToggle.ts";

// Valid base64url VAPID public key (65 bytes)
const VAPID_KEY = "B".repeat(87);

test("UC-B14: isSellerPushToggleVisible hides toggle when push config is disabled or missing key", () => {
  assert.equal(isSellerPushToggleVisible(null), false);
  assert.equal(isSellerPushToggleVisible({ enabled: false, vapid_public_key: VAPID_KEY }), false);
  assert.equal(isSellerPushToggleVisible({ enabled: true, vapid_public_key: "" }), false);
  assert.equal(isSellerPushToggleVisible({ enabled: true, vapid_public_key: "   " }), false);
  assert.equal(isSellerPushToggleVisible({ enabled: true, vapid_public_key: VAPID_KEY }), true);
});

test("UC-B14: detectSellerPushSubscribed inspects active SW subscription safely", async () => {
  assert.equal(
    await detectSellerPushSubscribed({
      getRegistration: async () => null,
    }),
    false
  );
  assert.equal(
    await detectSellerPushSubscribed({
      getRegistration: async (swUrl) => {
        assert.equal(swUrl, PUSH_SW_URL);
        return {
          pushManager: {
            getSubscription: async () => ({
              endpoint: "https://fcm.googleapis.com/fcm/send/sub-1",
              unsubscribe: async () => true,
            }),
            subscribe: async () => {
              throw new Error("not used");
            },
          },
          unregister: async () => true,
        };
      },
    }),
    true
  );
  assert.equal(
    await detectSellerPushSubscribed({
      getRegistration: async () => {
        throw new Error("sw error");
      },
    }),
    false
  );
});

test("UC-B14: toggleSellerBrowserPush enables and disables subscription via pushSubscription helpers", async () => {
  const registered = [];
  const unsubscribed = [];
  let swUnregistered = false;

  const mockSub = {
    endpoint: "https://fcm.googleapis.com/fcm/send/seller-1",
    toJSON: () => ({
      endpoint: "https://fcm.googleapis.com/fcm/send/seller-1",
      keys: { p256dh: "p256dh-key-val", auth: "auth-key-val" },
    }),
    unsubscribe: async () => true,
  };
  const mockReg = {
    pushManager: {
      getSubscription: async () => mockSub,
      subscribe: async () => mockSub,
    },
    unregister: async () => {
      swUnregistered = true;
      return true;
    },
  };

  // Disabled config fails closed
  const disabledRes = await toggleSellerBrowserPush({
    enable: true,
    config: { enabled: false, vapid_public_key: "" },
    browserSupported: true,
    requestPermission: async () => "granted",
    registerSw: async () => mockReg,
    getRegistration: async () => mockReg,
    subscribeApi: async (p) => {
      registered.push(p);
    },
    unsubscribeApi: async (ep) => {
      unsubscribed.push(ep);
    },
  });
  assert.equal(disabledRes.ok, false);
  assert.equal(disabledRes.subscribed, false);
  assert.equal(registered.length, 0);

  // Unsupported browser fails gracefully
  const unsupportedRes = await toggleSellerBrowserPush({
    enable: true,
    config: { enabled: true, vapid_public_key: VAPID_KEY },
    browserSupported: false,
    requestPermission: async () => "granted",
    registerSw: async () => mockReg,
    getRegistration: async () => mockReg,
    subscribeApi: async (p) => {
      registered.push(p);
    },
    unsubscribeApi: async (ep) => {
      unsubscribed.push(ep);
    },
  });
  assert.equal(unsupportedRes.ok, false);
  assert.match(unsupportedRes.message, /không hỗ trợ/i);

  // Enable succeeds and sends subscription payload
  const enableRes = await toggleSellerBrowserPush({
    enable: true,
    config: { enabled: true, vapid_public_key: VAPID_KEY },
    browserSupported: true,
    userAgent: "TestAgent/1.0",
    requestPermission: async () => "granted",
    registerSw: async (swUrl) => {
      assert.equal(swUrl, PUSH_SW_URL);
      return mockReg;
    },
    getRegistration: async () => mockReg,
    subscribeApi: async (p) => {
      registered.push(p);
    },
    unsubscribeApi: async (ep) => {
      unsubscribed.push(ep);
    },
  });
  assert.equal(enableRes.ok, true);
  assert.equal(enableRes.subscribed, true);
  assert.deepEqual(registered, [
    {
      endpoint: "https://fcm.googleapis.com/fcm/send/seller-1",
      p256dh: "p256dh-key-val",
      auth: "auth-key-val",
      user_agent: "TestAgent/1.0",
    },
  ]);

  // Disable unsubscribes via API + SW
  const disableRes = await toggleSellerBrowserPush({
    enable: false,
    config: { enabled: true, vapid_public_key: VAPID_KEY },
    browserSupported: true,
    requestPermission: async () => "granted",
    registerSw: async () => mockReg,
    getRegistration: async () => mockReg,
    subscribeApi: async () => {},
    unsubscribeApi: async (ep) => {
      unsubscribed.push(ep);
    },
  });
  assert.equal(disableRes.ok, true);
  assert.equal(disableRes.subscribed, false);
  assert.deepEqual(unsubscribed, ["https://fcm.googleapis.com/fcm/send/seller-1"]);
  assert.equal(swUnregistered, true);
});
