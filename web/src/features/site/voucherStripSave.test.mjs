// Unit tests for Task 2 (UC-B22): inline voucher save flow shared by homepage voucher_strip and PDP.
// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/site/voucherStripSave.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { executeInlineVoucherSave } from "./pdpVoucherHelpers.ts";

test("UC-B22: executeInlineVoucherSave redirects unauthenticated guests to /login?next=<pathname> without calling API", async () => {
  let called = 0;
  const res = await executeInlineVoucherSave({
    voucher: { id: "v-1", code: "GIAM20", remainingUses: 10 },
    isAuthenticated: false,
    previewMode: false,
    pathname: "/",
    saveVoucher: async () => {
      called += 1;
      return { ok: true };
    },
  });
  assert.equal(called, 0);
  assert.deepEqual(res, { outcome: "login", href: "/login?next=%2F" });
});

test("UC-B22: executeInlineVoucherSave calls shared saveVoucher and returns saved keys on success", async () => {
  const receivedIds = [];
  const res = await executeInlineVoucherSave({
    voucher: { id: "v-99", code: "chao20", remainingUses: 5 },
    isAuthenticated: true,
    previewMode: false,
    pathname: "/",
    saveVoucher: async (idOrCode) => {
      receivedIds.push(idOrCode);
      return { ok: true };
    },
  });
  assert.deepEqual(receivedIds, ["v-99"]);
  assert.equal(res.outcome, "saved");
  if (res.outcome === "saved") {
    assert.ok(res.addedKeys.includes("v-99"));
    assert.ok(res.addedKeys.includes("CHAO20"));
  }
});

test("UC-B22: executeInlineVoucherSave handles 401 session expiry, failure, and previewMode cleanly", async () => {
  const expired = await executeInlineVoucherSave({
    voucher: { id: "v-2", code: "GIAM50", remainingUses: 3 },
    isAuthenticated: true,
    previewMode: false,
    pathname: "/about",
    saveVoucher: async () => ({ ok: false, unauthenticated: true }),
  });
  assert.deepEqual(expired, { outcome: "login", href: "/login?next=%2Fabout" });

  const failed = await executeInlineVoucherSave({
    voucher: { id: "v-3", code: "HETLUOT", remainingUses: 1 },
    isAuthenticated: true,
    previewMode: false,
    pathname: "/",
    saveVoucher: async () => ({ ok: false, message: "Mã giảm giá đã hết lượt sử dụng." }),
  });
  assert.deepEqual(failed, { outcome: "failed" });

  let previewCalls = 0;
  const preview = await executeInlineVoucherSave({
    voucher: { id: "v-4", code: "DEMO", remainingUses: 10 },
    isAuthenticated: false,
    previewMode: true,
    pathname: "/",
    saveVoucher: async () => {
      previewCalls += 1;
      return { ok: true };
    },
  });
  assert.equal(previewCalls, 0);
  assert.deepEqual(preview, { outcome: "noop" });
});
