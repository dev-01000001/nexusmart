// Chạy: node --test web/src/features/account/ (Node 22, type stripping).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  resolvePostLoginPath,
  resolvePostRegisterPath,
  resolvePostVerifyLoginHref,
  shouldProbeMyShopAfterLogin,
} from "./authRedirect.ts";

test("site variant keeps a safe next path and falls back to the account page", () => {
  assert.equal(resolvePostLoginPath("site", "buyer", "/checkout"), "/checkout");
  assert.equal(resolvePostLoginPath("site", "buyer", "/orders/abc"), "/orders/abc");
  assert.equal(resolvePostLoginPath("site", "buyer", null), "/account");
  assert.equal(resolvePostLoginPath("site", "buyer", "https://evil.example"), "/account");
  assert.equal(resolvePostLoginPath("site", "buyer", "//evil.example"), "/account");
  assert.equal(resolvePostLoginPath("site", "seller", "/login"), "/account");
});

test("platform variant routes all 6 admin staff roles and sellers to their own area only", () => {
  assert.equal(resolvePostLoginPath("platform", "admin", null), "/admin");
  assert.equal(resolvePostLoginPath("platform", "super_admin", "/admin/sites"), "/admin/sites");
  assert.equal(resolvePostLoginPath("platform", "moderator", null), "/admin");
  assert.equal(resolvePostLoginPath("platform", "cskh", "/admin/disputes"), "/admin/disputes");
  assert.equal(resolvePostLoginPath("platform", "accountant", "/admin/reconciliation"), "/admin/reconciliation");
  assert.equal(resolvePostLoginPath("platform", "ops", "/admin/van-chuyen"), "/admin/van-chuyen");
  assert.equal(resolvePostLoginPath("platform", "admin", "/seller"), "/admin");
  assert.equal(resolvePostLoginPath("platform", "admin", "/administrator"), "/admin");
  assert.equal(resolvePostLoginPath("platform", "seller", "/seller/site"), "/seller/site");
  assert.equal(resolvePostLoginPath("platform", "seller", "/admin"), "/seller");
  assert.equal(resolvePostLoginPath("platform", "seller", "/account"), "/seller");
  assert.equal(resolvePostLoginPath("platform", "seller", "//evil.example/seller"), "/seller");
});

test("platform variant routes onboarding buyers with a shop to /seller", () => {
  assert.equal(resolvePostLoginPath("platform", "buyer", null, "/", { hasShop: true }), "/seller");
  assert.equal(
    resolvePostLoginPath("platform", "buyer", "/seller/site", "/", { hasShop: true }),
    "/seller/site"
  );
  assert.equal(
    resolvePostLoginPath("platform", "buyer", "/admin", "/", { hasShop: true }),
    "/seller"
  );
});

test("platform variant sends buyers to valid same-host root next or home '/' instead of /shops", () => {
  assert.equal(resolvePostLoginPath("platform", "buyer", null), "/");
  assert.equal(resolvePostLoginPath("platform", "buyer", "/account"), "/");
  assert.equal(resolvePostLoginPath("platform", "buyer", "/admin/moderation"), "/");
  assert.equal(resolvePostLoginPath("platform", "buyer", "/seller/products"), "/");
  assert.equal(resolvePostLoginPath("platform", "buyer", "https://evil.example"), "/");
  assert.equal(resolvePostLoginPath("platform", "buyer", "//evil.example"), "/");
  assert.equal(resolvePostLoginPath("platform", "buyer", "/shops"), "/shops");
  assert.equal(resolvePostLoginPath("platform", "buyer", "/about"), "/about");
  assert.equal(resolvePostLoginPath("platform", "buyer", "/seller"), "/seller");
  assert.equal(resolvePostLoginPath("platform", "buyer", null, "/#cua-hang"), "/#cua-hang");
});

test("shouldProbeMyShopAfterLogin only probes for platform buyer sessions without a shopId or explicit /seller next", () => {
  assert.equal(
    shouldProbeMyShopAfterLogin({ variant: "site", role: "buyer", shopId: null, next: null }),
    false
  );
  assert.equal(
    shouldProbeMyShopAfterLogin({ variant: "platform", role: "seller", shopId: null, next: null }),
    false
  );
  assert.equal(
    shouldProbeMyShopAfterLogin({ variant: "platform", role: "admin", shopId: null, next: null }),
    false
  );
  assert.equal(
    shouldProbeMyShopAfterLogin({
      variant: "platform",
      role: "buyer",
      shopId: "shop-1",
      next: null,
    }),
    false
  );
  assert.equal(
    shouldProbeMyShopAfterLogin({
      variant: "platform",
      role: "buyer",
      shopId: null,
      next: "/seller",
    }),
    false
  );
  assert.equal(
    shouldProbeMyShopAfterLogin({ variant: "platform", role: "buyer", shopId: null, next: null }),
    true
  );
  assert.equal(
    shouldProbeMyShopAfterLogin({
      variant: "platform",
      role: "buyer",
      shopId: null,
      next: "/shops",
    }),
    true
  );
});

test("resolvePostRegisterPath preserves suggested shop name onto /seller and rejects unsafe redirects", () => {
  assert.equal(
    resolvePostRegisterPath({
      afterRegisterHref: "/seller",
      fallbackDest: "/",
      suggestedShopName: "Cửa Hàng Gốm QA dff446",
    }),
    "/seller?name=C%E1%BB%ADa+H%C3%A0ng+G%E1%BB%91m+QA+dff446"
  );
  assert.equal(
    resolvePostRegisterPath({
      afterRegisterHref: "/seller?name=G%E1%BB%91m+S%E1%BB%A9",
      fallbackDest: "/",
      suggestedShopName: "Khác",
    }),
    "/seller?name=G%E1%BB%91m+S%E1%BB%A9"
  );
  assert.equal(
    resolvePostRegisterPath({
      afterRegisterHref: undefined,
      fallbackDest: "/",
      suggestedShopName: "Cửa Hàng Gốm QA",
    }),
    "/"
  );
  assert.equal(
    resolvePostRegisterPath({
      afterRegisterHref: "https://evil.example/seller",
      fallbackDest: "/",
      suggestedShopName: "Cửa Hàng Gốm QA",
    }),
    "/"
  );
});

test("resolvePostVerifyLoginHref keeps afterRegisterHref (including ?name=) even when nextParam is present or absent", () => {
  const fromAfterOnly = new URL(
    resolvePostVerifyLoginHref({
      loginHref: "/login",
      email: "seller@example.com",
      nextParam: null,
      afterRegisterHref: "/seller?name=G%E1%BB%91m+QA",
      suggestedShopName: "",
    }),
    "http://local.invalid"
  );
  assert.equal(fromAfterOnly.pathname, "/login");
  assert.equal(fromAfterOnly.searchParams.get("verified"), "1");
  assert.equal(fromAfterOnly.searchParams.get("email"), "seller@example.com");
  assert.equal(fromAfterOnly.searchParams.get("next"), "/seller?name=G%E1%BB%91m+QA");

  // Even if nextParam was /seller (without ?name=) or /, afterRegisterHref wins and preserves ?name=
  const afterWinsOverNext = new URL(
    resolvePostVerifyLoginHref({
      loginHref: "/login",
      email: "seller@example.com",
      nextParam: "/seller",
      afterRegisterHref: "/seller?name=G%E1%BB%91m+QA",
      suggestedShopName: "Gốm QA",
    }),
    "http://local.invalid"
  );
  assert.equal(afterWinsOverNext.searchParams.get("next"), "/seller?name=G%E1%BB%91m+QA");

  // Falls back to safe nextParam when afterRegisterHref is absent; drops unsafe nextParam
  const fromNextParam = new URL(
    resolvePostVerifyLoginHref({
      loginHref: "/login",
      email: "buyer@example.com",
      nextParam: "/checkout",
      afterRegisterHref: undefined,
    }),
    "http://local.invalid"
  );
  assert.equal(fromNextParam.searchParams.get("next"), "/checkout");

  const unsafeNextDropped = new URL(
    resolvePostVerifyLoginHref({
      loginHref: "/login",
      email: "buyer@example.com",
      nextParam: "https://evil.example",
      afterRegisterHref: undefined,
    }),
    "http://local.invalid"
  );
  assert.equal(unsafeNextDropped.searchParams.has("next"), false);
});
