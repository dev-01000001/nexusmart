// Chạy: node --test web/src/features/account/ (Node 22, type stripping).
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolvePostLoginPath } from "./authRedirect.ts";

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
