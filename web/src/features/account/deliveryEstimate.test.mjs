import assert from "node:assert/strict";
import { test } from "node:test";
import { describeDeliveryEstimate } from "./deliveryEstimate.ts";

const now = Date.parse("2026-12-22T05:00:00Z"); // 12:00 on 22/12 in Vietnam

test("delivery estimate is worded by Vietnam calendar day", () => {
  const text = (iso) => describeDeliveryEstimate(iso, now)?.text;
  assert.equal(text("2026-12-26T05:00:00Z"), "Dự kiến giao thứ bảy, 26/12");
  assert.equal(text("2026-12-27T05:00:00Z"), "Dự kiến giao chủ nhật, 27/12");
  assert.equal(text("2026-12-23T05:00:00Z"), "Dự kiến giao ngày mai, 23/12");
  // 17:30 UTC is already the next day in Vietnam
  assert.equal(text("2026-12-22T17:30:00Z"), "Dự kiến giao ngày mai, 23/12");
  assert.equal(text("2026-12-22T01:00:00Z"), "Dự kiến giao hôm nay");
});

test("an estimate is late only from the next day on, and unknown dates say nothing", () => {
  assert.deepEqual(describeDeliveryEstimate("2026-12-21T05:00:00Z", now), {
    text: "Giao chậm hơn dự kiến (21/12)",
    late: true,
  });
  assert.equal(describeDeliveryEstimate("2026-12-22T01:00:00Z", now)?.late, false);
  for (const missing of [undefined, null, "", "không rõ"]) {
    assert.equal(describeDeliveryEstimate(missing, now), null);
  }
});
