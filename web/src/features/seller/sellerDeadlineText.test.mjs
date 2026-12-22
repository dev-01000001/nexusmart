import assert from "node:assert/strict";
import test from "node:test";
import { describeSellerDeadline } from "./sellerDeadlineText.ts";

const now = Date.parse("2026-12-22T00:00:00Z");
const describe = (status, hoursLeft) =>
  describeSellerDeadline(
    { status, action_deadline_at: new Date(now + hoursLeft * 3_600_000).toISOString() },
    now
  );

test("describeSellerDeadline", () => {
  assert.deepEqual(describe("PREPARING", 60), {
    text: "Còn 2 ngày để tạo vận đơn",
    tone: "neutral",
  });
  assert.deepEqual(describe("CONFIRMED", 47.9), {
    text: "Còn 47 giờ để chuẩn bị hàng",
    tone: "neutral",
  });
  assert.deepEqual(describe("CONFIRMED", 5.5), {
    text: "Còn 5 giờ để chuẩn bị hàng",
    tone: "warning",
  });
  assert.equal(describe("PREPARING", 0.5).text, "Còn 30 phút để tạo vận đơn");
  assert.equal(describe("PREPARING", 0.001).text, "Còn 1 phút để tạo vận đơn");
  assert.deepEqual(describe("PREPARING", 0), { text: "Quá hạn xử lý", tone: "critical" });
  for (const action_deadline_at of [undefined, "", "bad"]) {
    assert.equal(describeSellerDeadline({ status: "SHIPPING", action_deadline_at }, now), null);
  }
});
