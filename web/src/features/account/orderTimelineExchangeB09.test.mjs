import assert from "node:assert/strict";
import test from "node:test";
import { getTimelineEventTitle } from "./orderMeta.ts";
import {
  buildMapGatewayOrderOptions,
  mapGatewayOrder,
  orderNeedsReturnContext,
} from "./orderView.ts";

const emptyLookups = {
  product: () => undefined,
  shop: () => ({ id: "shop-1", name: "Cửa hàng thử nghiệm", slug: "shop-1" }),
};

function makeOrder(overrides = {}) {
  return {
    id: "ord-ex-1",
    order_code: "NM-20261211-F202B2FA",
    checkout_group_id: "cg-1",
    shop_id: "shop-1",
    status: "COMPLETED",
    payment_method: "VIETQR",
    payment_id: "pay-1",
    payment_status: "SUCCEEDED",
    subtotal_vnd: 250000,
    flash_sale_discount_vnd: 0,
    shop_voucher_discount_vnd: 0,
    platform_voucher_discount_vnd: 0,
    freeship_discount_vnd: 0,
    coins_discount_vnd: 0,
    shipping_fee_vnd: 30000,
    total_payable_vnd: 280000,
    tracking_code: "MOCK-1",
    carrier_code: "GHN",
    cancel_reason: "",
    created_at: "2026-12-11T08:00:00Z",
    updated_at: "2026-12-11T10:00:00Z",
    items: [],
    timeline: [
      {
        id: "t-1",
        from_status: "SHIPPING",
        to_status: "DELIVERED",
        actor_role: "system",
        note: "",
        created_at: "2026-12-11T08:30:00Z",
      },
      {
        id: "t-2",
        from_status: "DELIVERED",
        to_status: "RETURN_REQUESTED",
        actor_role: "buyer",
        note: "Return requested: Đổi size S sang M",
        created_at: "2026-12-11T09:00:00Z",
      },
      {
        id: "t-3",
        from_status: "RETURN_REQUESTED",
        to_status: "COMPLETED",
        actor_role: "seller",
        note: "Đã duyệt đổi hàng",
        created_at: "2026-12-11T10:00:00Z",
      },
    ],
    ...overrides,
  };
}

test("B09 getTimelineEventTitle adapts RETURN_REQUESTED title for EXCHANGE, REFUND, and unknown type", () => {
  const ev = {
    from_status: "DELIVERED",
    to_status: "RETURN_REQUESTED",
    note: "Return requested: Đổi size S sang M",
  };

  assert.equal(getTimelineEventTitle(ev, "VIETQR", "EXCHANGE"), "Đã gửi yêu cầu đổi hàng");
  assert.equal(
    getTimelineEventTitle(ev, "VIETQR", "RETURN_TYPE_EXCHANGE"),
    "Đã gửi yêu cầu đổi hàng"
  );
  assert.equal(getTimelineEventTitle(ev, "VIETQR", "REFUND"), "Đã gửi yêu cầu trả hàng/hoàn tiền");
  assert.equal(
    getTimelineEventTitle(ev, "VIETQR", "RETURN_TYPE_REFUND"),
    "Đã gửi yêu cầu trả hàng/hoàn tiền"
  );

  // When returnType is unknown/omitted, title must be neutral and not promise a refund.
  for (const unknownType of [undefined, null, "", "UNSPECIFIED"]) {
    const title = getTimelineEventTitle(ev, "VIETQR", unknownType);
    assert.equal(title, "Đã gửi yêu cầu trả hàng/đổi hàng");
    assert.doesNotMatch(title, /hoàn tiền/i);
  }
});

test("B09 buildMapGatewayOrderOptions forwards return_type and orderNeedsReturnContext catches COMPLETED exchange orders", () => {
  const exchangeOpts = buildMapGatewayOrderOptions({
    status: "EXCHANGED",
    goods_received: false,
    return_tracking_code: "",
    return_type: "EXCHANGE",
    events: [{ to_status: "PENDING" }, { to_status: "EXCHANGED" }],
  });
  assert.deepEqual(exchangeOpts, {
    isRefundOnly: false,
    returnStatus: "EXCHANGED",
    returnType: "EXCHANGE",
  });

  const refundOpts = buildMapGatewayOrderOptions({
    status: "PENDING",
    goods_received: false,
    return_tracking_code: "",
    return_type: "REFUND",
    events: [{ to_status: "PENDING" }],
  });
  assert.deepEqual(refundOpts, {
    isRefundOnly: false,
    returnStatus: "PENDING",
    returnType: "REFUND",
  });

  assert.deepEqual(buildMapGatewayOrderOptions(null), {
    isRefundOnly: undefined,
    returnStatus: undefined,
  });

  // Approved exchange transitions original order to COMPLETED with RETURN_REQUESTED in timeline
  assert.equal(orderNeedsReturnContext(makeOrder()), true);
  assert.equal(
    orderNeedsReturnContext(
      makeOrder({
        timeline: [
          {
            id: "t-1",
            from_status: "DELIVERED",
            to_status: "COMPLETED",
            actor_role: "buyer",
            note: "",
          },
        ],
      })
    ),
    false
  );
});

test("B09 mapGatewayOrder renders exchange timeline title when returnType is EXCHANGE and neutral copy when unknown", () => {
  const exchangeOpts = buildMapGatewayOrderOptions({
    status: "EXCHANGED",
    goods_received: false,
    return_tracking_code: "",
    return_type: "EXCHANGE",
    events: [{ to_status: "PENDING" }, { to_status: "EXCHANGED" }],
  });

  const exchangeOrder = mapGatewayOrder(makeOrder(), emptyLookups, exchangeOpts);
  assert.equal(exchangeOrder.timeline[1].title, "Đã gửi yêu cầu đổi hàng");
  assert.equal(exchangeOrder.timeline[1].note, "Đổi size S sang M");

  // Same-status RETURN_REQUESTED note (e.g. added evidence) also uses exchange title
  const evidenceOrder = mapGatewayOrder(
    makeOrder({
      status: "RETURN_REQUESTED",
      timeline: [
        {
          id: "t-ev",
          from_status: "RETURN_REQUESTED",
          to_status: "RETURN_REQUESTED",
          actor_role: "buyer",
          note: "Buyer added evidence",
          created_at: "2026-12-11T09:10:00Z",
        },
      ],
    }),
    emptyLookups,
    { returnType: "EXCHANGE" }
  );
  assert.equal(evidenceOrder.timeline[0].title, "Đã gửi yêu cầu đổi hàng");

  // Explicit REFUND preserves trả hàng/hoàn tiền
  const refundOrder = mapGatewayOrder(makeOrder(), emptyLookups, {
    returnType: "REFUND",
  });
  assert.equal(refundOrder.timeline[1].title, "Đã gửi yêu cầu trả hàng/hoàn tiền");

  // Unknown returnType (e.g. list view without returnRequest) stays neutral without promising refund
  const unknownOrder = mapGatewayOrder(makeOrder(), emptyLookups);
  assert.equal(unknownOrder.timeline[1].title, "Đã gửi yêu cầu trả hàng/đổi hàng");
  assert.doesNotMatch(unknownOrder.timeline[1].title, /hoàn tiền/i);
});
