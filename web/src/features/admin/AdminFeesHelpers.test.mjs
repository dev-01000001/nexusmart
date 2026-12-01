// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/admin/AdminFeesHelpers.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveFeeScheduleStatuses } from "./AdminFeesHelpers.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));

test("resolveFeeScheduleStatuses marks only latest past schedule per category active, older expired, future upcoming", () => {
  const nowMs = Date.parse("2026-12-02T03:00:00Z");
  const schedules = [
    // Category A: 1 future + 3 past (backend returns effective_from DESC)
    { id: "a-future", category_id: "cat-a", effective_from: "2026-12-10T00:00:00Z" },
    { id: "a-latest", category_id: "cat-a", effective_from: "2026-12-02T03:00:00Z" }, // == now -> active
    { id: "a-old-1", category_id: "cat-a", effective_from: "2026-11-01T00:00:00Z" },
    { id: "a-old-2", category_id: "cat-a", effective_from: "2026-10-01T00:00:00Z" },
    // Category B: only future schedules -> none active
    { id: "b-future-2", category_id: "cat-b", effective_from: "2027-01-01T00:00:00Z" },
    { id: "b-future-1", category_id: "cat-b", effective_from: "2026-12-05T00:00:00Z" },
  ];

  const statuses = resolveFeeScheduleStatuses(schedules, {
    groupKey: (s) => s.category_id,
    nowMs,
  });

  assert.equal(statuses.get("a-future")?.label, "Chờ hiệu lực");
  assert.equal(statuses.get("a-future")?.tone, "attention");

  assert.equal(statuses.get("a-latest")?.label, "Đang áp dụng");
  assert.equal(statuses.get("a-latest")?.tone, "success");

  assert.equal(statuses.get("a-old-1")?.label, "Hết hiệu lực");
  assert.equal(statuses.get("a-old-1")?.tone, "neutral");

  assert.equal(statuses.get("a-old-2")?.label, "Hết hiệu lực");
  assert.equal(statuses.get("a-old-2")?.tone, "neutral");

  // Category with only future schedules must have 0 active entries
  assert.equal(statuses.get("b-future-1")?.label, "Chờ hiệu lực");
  assert.equal(statuses.get("b-future-2")?.label, "Chờ hiệu lực");
});

test("resolveFeeScheduleStatuses breaks identical effective_from ties matching backend (effective_from DESC, seq DESC)", () => {
  const nowMs = Date.parse("2026-12-02T03:00:00Z");

  // Case 1: Backend list order without explicit seq field -> first entry wins (higher seq in SQL ORDER BY effective_from DESC, seq DESC)
  const orderedWithoutSeq = [
    { id: "tie-winner", category_id: "cat-a", effective_from: "2026-12-01T00:00:00Z" },
    { id: "tie-older", category_id: "cat-a", effective_from: "2026-12-01T00:00:00Z" },
  ];
  const resNoSeq = resolveFeeScheduleStatuses(orderedWithoutSeq, {
    groupKey: (s) => s.category_id,
    nowMs,
  });
  assert.equal(resNoSeq.get("tie-winner")?.status, "active");
  assert.equal(resNoSeq.get("tie-older")?.status, "expired");

  // Case 2: Explicit seq field present in any order -> higher seq wins
  const unsortedWithSeq = [
    { id: "seq-5", category_id: "cat-a", effective_from: "2026-12-01T00:00:00Z", seq: 5 },
    { id: "seq-12", category_id: "cat-a", effective_from: "2026-12-01T00:00:00Z", seq: 12 },
  ];
  const resWithSeq = resolveFeeScheduleStatuses(unsortedWithSeq, {
    groupKey: (s) => s.category_id,
    nowMs,
  });
  assert.equal(resWithSeq.get("seq-12")?.status, "active");
  assert.equal(resWithSeq.get("seq-5")?.status, "expired");
});

test("resolveFeeScheduleStatuses honors backend explicitActiveIds for payment fees", () => {
  const nowMs = Date.parse("2026-12-02T03:00:00Z");
  const paymentFees = [
    { id: "qr-future", payment_method: "VIETQR", effective_from: "2026-12-15T00:00:00Z" },
    { id: "qr-active", payment_method: "VIETQR", effective_from: "2026-11-20T00:00:00Z" },
    { id: "qr-expired", payment_method: "VIETQR", effective_from: "2026-10-01T00:00:00Z" },
  ];

  const statuses = resolveFeeScheduleStatuses(paymentFees, {
    groupKey: (c) => c.payment_method,
    nowMs,
    explicitActiveIds: new Set(["qr-active"]),
  });
  assert.equal(statuses.get("qr-future")?.label, "Chờ hiệu lực");
  assert.equal(statuses.get("qr-active")?.label, "Đang áp dụng");
  assert.equal(statuses.get("qr-expired")?.label, "Hết hiệu lực");
});

test("AdminFeesPanel uses resolveFeeScheduleStatuses for category and payment fee badges", () => {
  const src = readFileSync(resolve(__dirname, "AdminFeesPanel.tsx"), "utf8");
  assert.ok(
    src.includes("resolveFeeScheduleStatuses"),
    "AdminFeesPanel must classify fee schedules via resolveFeeScheduleStatuses"
  );
  assert.equal(
    src.includes('upcoming ? "Chờ hiệu lực" : "Đang áp dụng"'),
    false,
    "AdminFeesPanel must not binary-label all non-future category schedules as Đang áp dụng"
  );
});
