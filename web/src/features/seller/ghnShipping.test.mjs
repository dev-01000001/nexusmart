import test from "node:test";
import assert from "node:assert/strict";
import { buildGhnLabelHref, canRequestGhnReturn, isGhn } from "./ghnShipping.ts";
import { carrierRetriesDelivery, localizeTimelineNote } from "../account/orderMeta.ts";

test("a return can be asked for only while GHN holds a parcel it could not deliver", () => {
  const failed = { carrier_code: "ghn", status: "FAILED" };
  assert.equal(canRequestGhnReturn(failed), true);
  assert.equal(canRequestGhnReturn({ ...failed, status: "DELIVERING" }), false);
  assert.equal(canRequestGhnReturn({ ...failed, status: "RETURNING" }), false);
  assert.equal(canRequestGhnReturn({ ...failed, carrier_code: "mock_express" }), false);
  assert.equal(canRequestGhnReturn({ ...failed, exception_kind: "LOST" }), false);
  assert.equal(canRequestGhnReturn(null), false);
  assert.equal(isGhn(" GHN "), true);
});

test("the label link carries the waybill code and paper size", () => {
  assert.equal(
    buildGhnLabelHref(" LY3RUK ", "80x80"),
    "/api/shipping/labels/ghn?code=LY3RUK&size=80x80"
  );
});

test("the buyer is offered a redelivery only after GHN stopped trying by itself", () => {
  const ghn = { carrier_code: "ghn" };
  const failed = (raw_status) => ({ status: "FAILED", raw_status });
  assert.equal(carrierRetriesDelivery(ghn, [failed("delivery_fail")]), true);
  assert.equal(
    carrierRetriesDelivery(ghn, [failed("delivery_fail"), failed("waiting_to_return")]),
    false
  );
  assert.equal(carrierRetriesDelivery(ghn, []), false);
  assert.equal(
    carrierRetriesDelivery({ carrier_code: "mock_express" }, [failed("delivery_fail")]),
    false
  );
});

test("the buyer reads GHN's reason once, without the repeated title", () => {
  assert.equal(
    localizeTimelineNote("[failed] Giao thất bại: Người nhận hẹn lại ngày giao"),
    "Người nhận hẹn lại ngày giao"
  );
  assert.equal(
    localizeTimelineNote("[cancelled] Đơn vị vận chuyển đã hủy vận đơn: Hàng cấm gửi"),
    "Đơn vị vận chuyển đã hủy vận đơn: Hàng cấm gửi"
  );
});
