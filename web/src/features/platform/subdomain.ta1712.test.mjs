// Regression tests for M4: homepage subdomain preview must use isReservedSubdomain
// and report an error when non-blank input sanitizes to an empty label.
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/platform/subdomain.ta1712.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { checkSubdomain, checkSubdomainInput } from "./subdomain.ts";

test("M4: checkSubdomain blocks forbidden brand prefixes and xn-- punycode labels", () => {
  assert.equal(checkSubdomain("vietcombank-uudai"), "reserved");
  assert.equal(checkSubdomain("xn--abc"), "reserved");
  assert.equal(checkSubdomain("thoi-trang-an"), "ok");
});

test("M4: checkSubdomainInput reports error for punctuation-only input like ---", () => {
  assert.deepEqual(checkSubdomainInput("---"), { suggested: "", status: "short" });
  assert.deepEqual(checkSubdomainInput("   "), { suggested: "", status: "empty" });
  assert.deepEqual(checkSubdomainInput("Vietcombank ưu đãi"), {
    suggested: "vietcombank-uu-dai",
    status: "reserved",
  });
  assert.deepEqual(checkSubdomainInput("xn--abc"), {
    suggested: "xn-abc",
    status: "reserved",
  });
  assert.deepEqual(checkSubdomainInput("Thời trang An"), {
    suggested: "thoi-trang-an",
    status: "ok",
  });
});
