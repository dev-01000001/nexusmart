import assert from "node:assert/strict";
import test from "node:test";
import {
  SLOT_EDGE_REFRESH_DELAYS_MS,
  computeLiveNowMs,
  decideSlotEdgeRefresh,
  resolveSlotEdgeKey,
} from "./slotRefresh.ts";

test("UC-B16 resolveSlotEdgeKey identifies upcoming/live transition edges and ignores ended or invalid slots", () => {
  const upcoming = {
    id: "fs-16",
    status: "upcoming",
    startsAt: "2026-12-11T09:00:00Z",
    endsAt: "2026-12-11T10:00:00Z",
  };
  const live = {
    id: "fs-16",
    status: "live",
    startsAt: "2026-12-11T09:00:00Z",
    endsAt: "2026-12-11T10:00:00Z",
  };
  const ended = {
    id: "fs-16",
    status: "ended",
    startsAt: "2026-12-11T09:00:00Z",
    endsAt: "2026-12-11T10:00:00Z",
  };

  assert.equal(resolveSlotEdgeKey(upcoming), "fs-16:upcoming:2026-12-11T09:00:00Z");
  assert.equal(resolveSlotEdgeKey(live), "fs-16:live:2026-12-11T10:00:00Z");
  assert.notEqual(resolveSlotEdgeKey(upcoming), resolveSlotEdgeKey(live));
  assert.equal(resolveSlotEdgeKey(ended), null);
  assert.equal(resolveSlotEdgeKey(null), null);
  assert.equal(resolveSlotEdgeKey({ id: "fs-bad", status: "upcoming", startsAt: "" }), null);
  assert.equal(
    resolveSlotEdgeKey({ id: "fs-bad2", status: "live", endsAt: "not-a-timestamp" }),
    null
  );
});

test("UC-B16 decideSlotEdgeRefresh triggers bounded delayed refresh at countdown 0 for upcoming and live slots only", () => {
  const upcomingSlot = {
    id: "fs-16",
    status: "upcoming",
    startsAt: "2026-12-11T09:00:00Z",
    endsAt: "2026-12-11T10:00:00Z",
  };
  const liveSlot = { ...upcomingSlot, status: "live" };
  const endedSlot = { ...upcomingSlot, status: "ended" };

  // Still counting down -> never refresh
  const waiting = decideSlotEdgeRefresh({
    slot: upcomingSlot,
    secondsLeft: 1,
    attemptsForEdge: 0,
  });
  assert.equal(waiting.shouldSchedule, false);

  // Disabled state (loading/error/empty) -> never refresh
  const disabled = decideSlotEdgeRefresh({
    slot: upcomingSlot,
    secondsLeft: 0,
    attemptsForEdge: 0,
    disabled: true,
  });
  assert.equal(disabled.shouldSchedule, false);

  // Ended slot -> never refresh
  const ended = decideSlotEdgeRefresh({
    slot: endedSlot,
    secondsLeft: 0,
    attemptsForEdge: 0,
  });
  assert.equal(ended.shouldSchedule, false);

  // Reached 0 on upcoming slot -> schedules bounded retries with >= 1s initial buffer
  assert.ok(SLOT_EDGE_REFRESH_DELAYS_MS.length >= 2);
  assert.ok(SLOT_EDGE_REFRESH_DELAYS_MS[0] >= 1000);

  let attempts = 0;
  for (let i = 0; i < SLOT_EDGE_REFRESH_DELAYS_MS.length; i += 1) {
    const d = decideSlotEdgeRefresh({
      slot: upcomingSlot,
      secondsLeft: 0,
      attemptsForEdge: attempts,
    });
    assert.equal(d.shouldSchedule, true);
    assert.equal(d.delayMs, SLOT_EDGE_REFRESH_DELAYS_MS[i]);
    assert.equal(d.nextAttempt, i + 1);
    attempts = d.nextAttempt;
  }

  // Once max retries reached for the same edge -> stops (prevents infinite refresh loop)
  const exhausted = decideSlotEdgeRefresh({
    slot: upcomingSlot,
    secondsLeft: 0,
    attemptsForEdge: attempts,
  });
  assert.equal(exhausted.shouldSchedule, false);

  // After transitioning upcoming -> live, the live end edge gets a fresh retry budget
  const liveEnd = decideSlotEdgeRefresh({
    slot: liveSlot,
    secondsLeft: 0,
    attemptsForEdge: 0,
  });
  assert.equal(liveEnd.shouldSchedule, true);
  assert.equal(liveEnd.edgeKey, "fs-16:live:2026-12-11T10:00:00Z");
  assert.equal(liveEnd.nextAttempt, 1);
});

test("UC-B16 computeLiveNowMs resets stale offset immediately when serverNowMs updates after router.refresh()", () => {
  assert.equal(computeLiveNowMs(1000_000, { anchorMs: 1000_000, offsetSec: 15 }), 1015_000);
  // New serverNowMs after refresh ignores old offsetSec immediately on first render
  assert.equal(computeLiveNowMs(1016_000, { anchorMs: 1000_000, offsetSec: 15 }), 1016_000);
});
