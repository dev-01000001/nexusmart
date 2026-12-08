// Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/admin/AdminFlashSaleReview.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { getFlashSaleItemReviewState } from "./AdminFlashSaleHelpers.ts";

const NOW = Date.parse("2026-12-09T06:00:00Z");

const UPCOMING_WINDOW = {
  status: "UPCOMING",
  starts_at: "2026-12-09T08:00:00Z",
  ends_at: "2026-12-09T10:00:00Z",
};

const ACTIVE_WINDOW = {
  status: "ACTIVE",
  starts_at: "2026-12-09T05:00:00Z",
  ends_at: "2026-12-09T07:00:00Z",
};

const ENDED_BY_STATUS_WINDOW = {
  status: "ENDED",
  starts_at: "2026-12-09T05:00:00Z",
  ends_at: "2026-12-09T09:00:00Z",
};

const ENDED_BY_CLOCK_WINDOW = {
  status: "ACTIVE",
  starts_at: "2026-12-09T04:00:00Z",
  ends_at: "2026-12-09T06:00:00Z", // ends_at === NOW matches backend !EndsAt.After(now)
};

test("M1 UC-A07: allows approve/reject only when slot is PENDING and window has not ended", () => {
  assert.deepEqual(getFlashSaleItemReviewState({ status: "PENDING" }, UPCOMING_WINDOW, NOW), {
    canReview: true,
    canApprove: true,
    canReject: true,
    windowEnded: false,
    statusLabel: "Chờ duyệt",
  });

  assert.deepEqual(getFlashSaleItemReviewState({ status: " pending " }, ACTIVE_WINDOW, NOW), {
    canReview: true,
    canApprove: true,
    canReject: true,
    windowEnded: false,
    statusLabel: "Chờ duyệt",
  });
});

test("M1 UC-A07: blocks review on APPROVED and REJECTED slots to prevent backend 409", () => {
  const approved = getFlashSaleItemReviewState({ status: "APPROVED" }, UPCOMING_WINDOW, NOW);
  assert.equal(approved.canReview, false);
  assert.equal(approved.canApprove, false);
  assert.equal(approved.canReject, false);
  assert.equal(approved.windowEnded, false);
  assert.equal(approved.statusLabel, "Đã duyệt");

  const rejected = getFlashSaleItemReviewState({ status: "rejected" }, ACTIVE_WINDOW, NOW);
  assert.equal(rejected.canReview, false);
  assert.equal(rejected.canApprove, false);
  assert.equal(rejected.canReject, false);
  assert.equal(rejected.windowEnded, false);
  assert.equal(rejected.statusLabel, "Đã từ chối");
});

test("M1 UC-A07: blocks review on PENDING slots once window is ENDED by status or ends_at <= now", () => {
  const endedByStatus = getFlashSaleItemReviewState(
    { status: "PENDING" },
    ENDED_BY_STATUS_WINDOW,
    NOW
  );
  assert.equal(endedByStatus.canReview, false);
  assert.equal(endedByStatus.canApprove, false);
  assert.equal(endedByStatus.canReject, false);
  assert.equal(endedByStatus.windowEnded, true);
  assert.equal(endedByStatus.statusLabel, "Khung giờ đã kết thúc");

  const endedByClock = getFlashSaleItemReviewState(
    { status: "PENDING" },
    ENDED_BY_CLOCK_WINDOW,
    NOW
  );
  assert.equal(endedByClock.canReview, false);
  assert.equal(endedByClock.canApprove, false);
  assert.equal(endedByClock.canReject, false);
  assert.equal(endedByClock.windowEnded, true);
  assert.equal(endedByClock.statusLabel, "Khung giờ đã kết thúc");
});

test("M1 UC-A07: blocks review for unknown or empty slot status", () => {
  const unknown = getFlashSaleItemReviewState({ status: "" }, UPCOMING_WINDOW, NOW);
  assert.equal(unknown.canReview, false);
  assert.equal(unknown.canApprove, false);
  assert.equal(unknown.canReject, false);
  assert.equal(unknown.statusLabel, "Đang xử lý");
});
