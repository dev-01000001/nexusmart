// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/admin/AdminAuditDiff.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildAuditJsonDiff } from "./AdminAuditHelpers.ts";

test("M3 UC-A11: diffs flat services/user before_json and after_json with changed fields sorted first", () => {
  const before = JSON.stringify({
    id: "user-1",
    role: "buyer",
    status: "ACTIVE",
    legacy_flag: true,
  });
  const after = JSON.stringify({
    id: "user-1",
    role: "moderator",
    status: "ACTIVE",
    approved_by: "admin-1",
  });

  const diff = buildAuditJsonDiff(before, after);
  assert.equal(diff.hasBefore, true);
  assert.equal(diff.hasAfter, true);
  assert.equal(diff.changedCount, 1);
  assert.equal(diff.addedCount, 1);
  assert.equal(diff.removedCount, 1);
  assert.equal(diff.unchangedCount, 2);

  // Changed, removed, and added rows come before unchanged rows
  assert.deepEqual(
    diff.rows.map((r) => [r.key, r.kind]),
    [
      ["role", "changed"],
      ["legacy_flag", "removed"],
      ["approved_by", "added"],
      ["id", "unchanged"],
      ["status", "unchanged"],
    ]
  );
  assert.equal(diff.rows[0].before, "buyer");
  assert.equal(diff.rows[0].after, "moderator");
  assert.equal(diff.rows[1].before, "true");
  assert.equal(diff.rows[1].after, null);
  assert.equal(diff.rows[2].before, null);
  assert.equal(diff.rows[2].after, "admin-1");
});

test("M3 UC-A11: unwraps gateway {request, response} envelope against flat SetAuditBefore snapshot", () => {
  const before = JSON.stringify({
    id: "cat-1",
    name: "Thời trang",
    commission_rate_bps: 500,
    is_prohibited: false,
  });
  const after = JSON.stringify({
    request: { name: "Thời trang nam", commission_rate_bps: 650 },
    response: {
      category: {
        id: "cat-1",
        name: "Thời trang nam",
        commission_rate_bps: 650,
        is_prohibited: false,
      },
    },
  });

  const diff = buildAuditJsonDiff(before, after);
  assert.equal(diff.changedCount, 2);
  assert.equal(diff.addedCount, 0);
  assert.equal(diff.removedCount, 0);
  assert.equal(diff.unchangedCount, 2);
  assert.deepEqual(
    diff.rows.map((r) => [r.key, r.kind, r.before, r.after]),
    [
      ["name", "changed", "Thời trang", "Thời trang nam"],
      ["commission_rate_bps", "changed", "500", "650"],
      ["id", "unchanged", "cat-1", "cat-1"],
      ["is_prohibited", "unchanged", "false", "false"],
    ]
  );
});

test("M3 UC-A11: treats nested objects with reordered keys as unchanged and formats empty strings clearly", () => {
  const before = JSON.stringify({
    meta: { b: 2, a: 1 },
    rejection_reason: "",
  });
  const after = JSON.stringify({
    meta: { a: 1, b: 2 },
    rejection_reason: "Thiếu giấy phép",
  });

  const diff = buildAuditJsonDiff(before, after);
  assert.equal(diff.changedCount, 1);
  assert.equal(diff.unchangedCount, 1);
  assert.equal(diff.rows[0].key, "rejection_reason");
  assert.equal(diff.rows[0].kind, "changed");
  assert.equal(diff.rows[0].before, "(trống)");
  assert.equal(diff.rows[0].after, "Thiếu giấy phép");
  assert.equal(diff.rows[1].key, "meta");
  assert.equal(diff.rows[1].kind, "unchanged");
});

test("M3 UC-A11: handles after-only creation logs, before-only delete logs, and empty/invalid JSON safely", () => {
  const createDiff = buildAuditJsonDiff(
    "{}",
    JSON.stringify({
      request: { term: "hang gia" },
      response: { keyword: { id: "kw-1", term: "hang gia", is_active: true } },
    })
  );
  assert.equal(createDiff.hasBefore, false);
  assert.equal(createDiff.hasAfter, true);
  assert.equal(createDiff.addedCount, 3);
  assert.deepEqual(
    createDiff.rows.map((r) => r.key),
    ["id", "term", "is_active"]
  );

  const deleteDiff = buildAuditJsonDiff(JSON.stringify({ id: "kw-1", term: "hang gia" }), "{}");
  assert.equal(deleteDiff.hasBefore, true);
  assert.equal(deleteDiff.hasAfter, false);
  assert.equal(deleteDiff.removedCount, 2);

  const emptyDiff = buildAuditJsonDiff("{}", "invalid-json");
  assert.equal(emptyDiff.rows.length, 0);
  assert.equal(emptyDiff.hasBefore, false);
  assert.equal(emptyDiff.hasAfter, false);
});
