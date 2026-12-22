import assert from "node:assert/strict";
import test from "node:test";
import {
  canRequestRedelivery,
  getShipmentStatusInfo,
  getTimelineEventTitle,
  localizeTimelineNote,
} from "./orderMeta.ts";
import { withPickupEvent } from "./parcelTimeline.ts";

const at = (minute) => `2026-12-22T08:${String(minute).padStart(2, "0")}:00Z`;

test("pickup is added once, in time order, and bad events are ignored", () => {
  const timeline = [
    { timestamp: at(0), title: "Đặt hàng thành công", note: "" },
    { timestamp: at(30), title: "Đã bàn giao vận chuyển", note: "" },
  ];
  const ev = (status, occurred_at) => ({ status, occurred_at, raw_status: "x", description: "" });
  const titles = (events) => withPickupEvent(timeline, events).map((e) => e.title);
  assert.deepEqual(
    titles([
      ev("CREATED", at(5)),
      ev("PICKING", at(20)),
      ev("PICKING", at(10)),
      ev("DELIVERING", at(30)),
      ev("PICKING", "not a date"),
      ev("WHATEVER", at(1)),
    ]),
    ["Đặt hàng thành công", "Đang lấy hàng", "Đã bàn giao vận chuyển"]
  );
  assert.equal(
    withPickupEvent(timeline, [ev("PICKING", at(20)), ev("PICKING", at(10))])[1].timestamp,
    at(10)
  );
  for (const none of [undefined, null, [], [ev("PICKING", undefined)]]) {
    assert.equal(withPickupEvent(timeline, none), timeline);
  }
});

test("a lost or damaged parcel is named and cannot be redelivered", () => {
  const failed = { status: "FAILED", direction: "FORWARD", redelivery_count: 0 };
  assert.equal(canRequestRedelivery(failed), true);
  assert.equal(canRequestRedelivery({ ...failed, exception_kind: "LOST" }), false);
  assert.equal(getShipmentStatusInfo("FAILED", "LOST").label, "Kiện hàng bị thất lạc");
  assert.equal(getShipmentStatusInfo("FAILED", "DAMAGED").label, "Kiện hàng bị hư hỏng");
  assert.equal(getShipmentStatusInfo("FAILED").label, "Giao thất bại");
});

test("COMPLETED says who completed the order", () => {
  const title = (from_status, actor_role) =>
    getTimelineEventTitle({ from_status, to_status: "COMPLETED", note: "", actor_role });
  assert.equal(title("DELIVERED", "buyer"), "Khách hàng đã xác nhận nhận hàng");
  assert.equal(title("DELIVERED", "system"), "Đơn hàng tự động hoàn tất");
  assert.match(title("RETURN_REQUESTED", "system"), /^Đã đóng yêu cầu trả hàng/);
});

test("seller_ship_timeout never reaches the reader as a code", () => {
  assert.match(localizeTimelineNote("seller_ship_timeout"), /quá thời hạn bàn giao/);
});
