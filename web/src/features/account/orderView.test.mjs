// Chạy: node --test web/src/features/account/ (Node 22, type stripping).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  backendStatusesFor,
  buildMapGatewayOrderOptions,
  countOrdersByBackendStatus,
  filterOrdersByBackendStatus,
  searchOrders,
  mapGatewayOrder,
  mapOrderStatus,
  mapPaymentStatus,
  orderHasFlashSaleItem,
  orderNeedsReturnContext,
} from "./orderView.ts";
import { reorderLines } from "./orderReorderHelpers.ts";
import {
  ORDER_FILTER_TABS,
  collapseConsecutivePublicTimeline,
  getBuyerOrderDetailStatusMeta,
  getOrderStatusInfo,
  getPaymentStatusInfo,
  getReturnLifecycleProgress,
  getShopStatusInfo,
  getTimelineEventTitle,
  isRefundOnlyReturn,
  localizeTimelineNote,
  parseShipmentStatusTimelinePrefix,
  shouldShowSeparatePaymentBadge,
} from "./orderMeta.ts";

const lookups = {
  product: (id) =>
    id === "p-1"
      ? {
          slug: "ao-thun-cotton-compact-trang",
          name: "Áo thun Cotton Compact 220gsm Trắng",
          image: "/products/ao-thun-cotton-trang.png",
          colors: [{ code: "TRANG", name: "Trắng tinh", image: "/products/trang.png" }],
          skus: [{ skuId: "s-1", skuCode: "BD-AT01-TRANG-L", colorCode: "TRANG", size: "L" }],
        }
      : undefined,
  shop: (id) =>
    id === "shop-1" ? { slug: "xuong-det-bach-dang", name: "Xưởng Dệt Bạch Đằng" } : undefined,
};

function gwOrder(overrides = {}) {
  return {
    id: "o-1",
    order_code: "NM-0001",
    checkout_group_id: "g-1",
    shop_id: "shop-1",
    status: "CONFIRMED",
    payment_method: "COD",
    payment_id: "",
    payment_status: "COD_PENDING",
    subtotal_vnd: 358000,
    flash_sale_discount_vnd: 0,
    shop_voucher_discount_vnd: 20000,
    platform_voucher_discount_vnd: 0,
    freeship_discount_vnd: 22000,
    coins_discount_vnd: 0,
    shipping_fee_vnd: 22000,
    total_payable_vnd: 338000,
    carrier_code: "ghn",
    tracking_code: "",
    cancel_reason: "",
    shipping_address: {
      recipient_name: "Nguyễn Minh Quân",
      recipient_phone: "0912486305",
      province_code: "79",
      province_name: "Thành phố Hồ Chí Minh",
      ward_name: "Phường Xuân Hòa",
      street_address: "Số 248 Võ Văn Tần",
    },
    items: [
      {
        id: "i-1",
        sku_id: "s-1",
        product_id: "p-1",
        product_name: "Áo thun",
        sku_name: "Trắng L",
        unit_price_vnd: 179000,
        effective_unit_price_vnd: 179000,
        quantity: 2,
        line_total_vnd: 358000,
      },
    ],
    timeline: [
      {
        id: "t-1",
        from_status: "",
        to_status: "CONFIRMED",
        actor_role: "buyer",
        note: "Order created and confirmed (COD)",
        created_at: "2026-11-20T09:00:00Z",
      },
    ],
    created_at: "2026-11-20T09:00:00Z",
    updated_at: "2026-11-20T09:00:00Z",
    ...overrides,
  };
}

test("maps a COD order with catalog presentation data", () => {
  const v = mapGatewayOrder(gwOrder(), lookups);
  assert.equal(v.status, "cho_xac_nhan");
  assert.equal(v.paymentStatus, "cod_cho_thu");
  assert.equal(v.paymentMethod, "cod");
  assert.equal(v.isPaid, false);
  assert.equal(v.shopName, "Xưởng Dệt Bạch Đằng");
  assert.equal(v.shopSlug, "xuong-det-bach-dang");
  assert.equal(v.carrier, "Giao Hàng Nhanh (GHN)");
  assert.equal(v.shippingAddress, "Số 248 Võ Văn Tần, Phường Xuân Hòa, Thành phố Hồ Chí Minh");
  assert.deepEqual(v.items[0], {
    skuCode: "BD-AT01-TRANG-L",
    productId: "p-1",
    productSlug: "ao-thun-cotton-compact-trang",
    productName: "Áo thun Cotton Compact 220gsm Trắng",
    colorName: "Trắng tinh",
    size: "L",
    variantLabel: "Màu sắc: Trắng tinh · Kích cỡ: L",
    image: "/products/trang.png",
    unitPrice: 179000,
    quantity: 2,
    lineTotal: 358000,
    isGift: false,
  });
  assert.equal(v.total, 338000);
  assert.equal(v.canCancel, true);
  assert.equal(v.canConfirmReceived, false);
  // Không để lộ ghi chú kỹ thuật tiếng Anh của backend.
  assert.equal(v.timeline[0].title, "Đặt hàng thành công");
  assert.equal(
    v.timeline[0].note,
    "Thanh toán khi nhận hàng (COD), cửa hàng sẽ sớm chuẩn bị hàng."
  );
  assert.doesNotMatch(v.timeline[0].note, /Order created|sẽ xác nhận/i);
});

test("falls back to backend names when the product is unknown to the catalog", () => {
  const v = mapGatewayOrder(
    gwOrder({
      shop_id: "shop-x",
      items: [{ ...gwOrder().items[0], product_id: "p-x", sku_id: "s-x" }],
    }),
    lookups
  );
  assert.equal(v.shopName, "Cửa hàng NexusMart");
  assert.equal(v.items[0].productName, "Áo thun");
  assert.equal(v.items[0].colorName, "Trắng L");
  assert.equal(v.items[0].variantLabel, "Trắng L");
  assert.equal(v.items[0].productSlug, "");
  assert.equal(v.items[0].image, "");
});

test("formats custom non-garment SKU attributes via shared variant formatter without uppercasing", () => {
  const customLookups = {
    product: () => undefined,
    shop: () => ({ slug: "gom-bat-trang", name: "Gốm Bát Tràng" }),
    skuAttributes: (skuId) =>
      skuId === "s-ceramic" ? { "Màu men": "Men lam", "Quy cách": "Bộ 7 món" } : undefined,
  };
  const v = mapGatewayOrder(
    gwOrder({
      items: [
        {
          ...gwOrder().items[0],
          sku_id: "s-ceramic",
          product_id: "p-ceramic",
          product_name: "Ấm trà gốm vẽ tay",
          sku_name: "Men lam / Bộ 7 món",
        },
      ],
    }),
    customLookups
  );
  assert.equal(v.items[0].variantLabel, "Màu men: Men lam · Quy cách: Bộ 7 món");
});

test("subtotal shown excludes the flash sale discount already applied to line prices", () => {
  const v = mapGatewayOrder(
    gwOrder({ subtotal_vnd: 400000, flash_sale_discount_vnd: 42000 }),
    lookups
  );
  assert.equal(v.subtotal, 358000);
});

test("VietQR pending order exposes payment due time and retry state", () => {
  const v = mapGatewayOrder(
    gwOrder({
      status: "PENDING",
      payment_method: "VIETQR",
      payment_id: "pay-1",
      payment_status: "PENDING",
      payment_expires_at: "2026-11-20T09:15:00Z",
      timeline: [{ id: "t", from_status: "", to_status: "PENDING", actor_role: "buyer", note: "" }],
    }),
    lookups
  );
  assert.equal(v.paymentStatus, "cho_thanh_toan");
  assert.equal(v.paymentDueAt, "2026-11-20T09:15:00Z");
  assert.equal(v.paymentId, "pay-1");
  assert.equal(v.timeline[0].timestamp, "2026-11-20T09:00:00Z");
});

test("cancel reason is shown only when the buyer cancelled", () => {
  const buyer = mapGatewayOrder(
    gwOrder({
      status: "CANCELLED",
      timeline: [
        {
          id: "t",
          from_status: "CONFIRMED",
          to_status: "CANCELLED",
          actor_role: "buyer",
          note: "Đặt trùng",
        },
      ],
    }),
    lookups
  );
  assert.equal(buyer.status, "da_huy");
  assert.equal(buyer.cancelReason, "Lý do: Đặt trùng");
  assert.equal(buyer.canCancel, false);

  const system = mapGatewayOrder(
    gwOrder({
      status: "CANCELLED",
      payment_method: "VIETQR",
      timeline: [
        {
          id: "t",
          from_status: "PENDING",
          to_status: "CANCELLED",
          actor_role: "system",
          note: "payment expired",
        },
      ],
    }),
    lookups
  );
  assert.doesNotMatch(system.cancelReason, /payment expired/);
});

test("buyer cancel with a backend default reason code hides the raw code", () => {
  for (const note of [
    "buyer_cancelled",
    "seller_cancelled",
    "admin_cancelled",
    "Cancelled by buyer",
  ]) {
    const v = mapGatewayOrder(
      gwOrder({
        status: "CANCELLED",
        timeline: [
          { id: "t", from_status: "CONFIRMED", to_status: "CANCELLED", actor_role: "buyer", note },
        ],
      }),
      lookups
    );
    assert.equal(v.cancelReason, "Đơn hàng đã được hủy trước khi bàn giao vận chuyển.", note);
    assert.doesNotMatch(
      v.timeline.map((e) => e.note ?? "").join(" "),
      /Lý do|_cancelled|Cancelled by/
    );
  }
});

test("return request reason strips the backend prefix; delivered allows confirm/return", () => {
  const delivered = mapGatewayOrder(gwOrder({ status: "DELIVERED" }), lookups);
  assert.equal(delivered.status, "da_giao");
  assert.equal(delivered.canConfirmReceived, true);
  assert.equal(delivered.canRequestReturn, true);

  const ret = mapGatewayOrder(
    gwOrder({
      status: "RETURN_REQUESTED",
      timeline: [
        {
          id: "t",
          from_status: "DELIVERED",
          to_status: "RETURN_REQUESTED",
          actor_role: "buyer",
          note: "Return requested: Cần đổi size",
        },
      ],
    }),
    lookups
  );
  assert.equal(ret.status, "yeu_cau_tra_hang");
  assert.equal(ret.returnReason, "Cần đổi size");
});

test("status helpers", () => {
  assert.equal(mapOrderStatus("SHIPPING"), "dang_giao");
  assert.equal(mapOrderStatus("completed"), "da_giao");
  assert.equal(mapPaymentStatus("EXPIRED"), "thanh_toan_that_bai");
  assert.equal(mapPaymentStatus("REFUNDED"), "da_hoan_tien");
  assert.deepEqual(backendStatusesFor("da_giao"), ["DELIVERED", "COMPLETED"]);
});

test("preserves sales_channel and storefront_shop_id with legacy MARKETPLACE default", () => {
  const legacy = mapGatewayOrder(gwOrder(), lookups);
  assert.equal(legacy.salesChannel, "MARKETPLACE");
  assert.equal(legacy.sales_channel, "MARKETPLACE");
  assert.equal(legacy.storefrontShopId, "");
  assert.equal(legacy.storefront_shop_id, "");

  const storefront = mapGatewayOrder(
    gwOrder({ sales_channel: "STOREFRONT", storefront_shop_id: "shop-1" }),
    lookups
  );
  assert.equal(storefront.salesChannel, "STOREFRONT");
  assert.equal(storefront.sales_channel, "STOREFRONT");
  assert.equal(storefront.storefrontShopId, "shop-1");
  assert.equal(storefront.storefront_shop_id, "shop-1");
});

test("maps real gateway COD payment_status (PENDING/CANCELLED/DELIVERED), carriers (GHN/GHTK/mock_express), and shared labels", () => {
  // Real gateway COD checkout creates status=CONFIRMED, payment_status=PENDING (checkout.go:460-462)
  const codNew = mapGatewayOrder(
    gwOrder({
      status: "CONFIRMED",
      payment_method: "COD",
      payment_status: "PENDING",
      carrier_code: "ghtk",
    }),
    lookups
  );
  assert.equal(codNew.paymentStatus, "cod_cho_thu");
  assert.equal(codNew.paymentDueAt, undefined);
  assert.equal(codNew.isPaid, false);
  assert.equal(codNew.carrier, "Giao Hàng Tiết Kiệm (GHTK)");
  assert.deepEqual(
    getPaymentStatusInfo(codNew.paymentStatusRaw, codNew.paymentMethodRaw, codNew.backendStatus),
    { label: "Thu hộ khi giao", tone: "neutral" }
  );
  assert.equal(getOrderStatusInfo(codNew.backendStatus).label, "Đã xác nhận");

  // Real gateway cancelled COD sets payment_status=CANCELLED (postgres.go:1418-1425)
  const codCancelled = mapGatewayOrder(
    gwOrder({
      status: "CANCELLED",
      payment_method: "COD",
      payment_status: "CANCELLED",
      carrier_code: "mock_express",
    }),
    lookups
  );
  assert.equal(codCancelled.paymentStatus, undefined);
  assert.equal(codCancelled.carrier, "Chuyển phát Nexus");
  assert.deepEqual(
    getPaymentStatusInfo(
      codCancelled.paymentStatusRaw,
      codCancelled.paymentMethodRaw,
      codCancelled.backendStatus
    ),
    { label: "Không thu hộ", tone: "neutral" }
  );

  // Real gateway delivered/completed COD + GHN carrier label
  const codCompleted = mapGatewayOrder(
    gwOrder({
      status: "COMPLETED",
      payment_method: "COD",
      payment_status: "PENDING",
      carrier_code: "ghn",
    }),
    lookups
  );
  assert.equal(codCompleted.isPaid, true);
  assert.equal(codCompleted.carrier, "Giao Hàng Nhanh (GHN)");
  assert.equal(getOrderStatusInfo(codCompleted.backendStatus).label, "Hoàn tất");
  assert.deepEqual(
    getPaymentStatusInfo(
      codCompleted.paymentStatusRaw,
      codCompleted.paymentMethodRaw,
      codCompleted.backendStatus
    ),
    { label: "Đã thu hộ COD", tone: "pos" }
  );

  // Fallback carrier code is hidden from buyer UI
  const fallbackCarrier = mapGatewayOrder(gwOrder({ carrier_code: "fallback" }), lookups);
  assert.equal(fallbackCarrier.carrier, undefined);

  // RETURNED and SHIPPING use unified GATEWAY_ORDER_STATUS_LABELS
  assert.equal(getOrderStatusInfo("RETURNED").label, "Trả hàng/Hoàn tiền");
  assert.equal(getOrderStatusInfo("SHIPPING").label, "Đang giao");
  assert.equal(getOrderStatusInfo("DELIVERED").label, "Đã giao");
});

test("countOrdersByBackendStatus and filterOrdersByBackendStatus separate PENDING from CONFIRMED without double-counting", () => {
  const orders = [
    mapGatewayOrder(
      gwOrder({
        id: "o-pending-qr",
        status: "PENDING",
        payment_method: "VIETQR",
        payment_id: "pay-1",
        payment_status: "PENDING",
      }),
      lookups
    ),
    mapGatewayOrder(
      gwOrder({
        id: "o-confirmed-cod",
        status: "CONFIRMED",
        payment_method: "COD",
        payment_status: "PENDING",
      }),
      lookups
    ),
    mapGatewayOrder(gwOrder({ id: "o-delivered", status: "DELIVERED" }), lookups),
    mapGatewayOrder(gwOrder({ id: "o-completed", status: "COMPLETED" }), lookups),
    mapGatewayOrder(gwOrder({ id: "o-returned", status: "RETURNED" }), lookups),
  ];

  const counts = countOrdersByBackendStatus(orders);
  assert.equal(counts[""], 5);
  assert.equal(counts.PENDING, 1);
  assert.equal(counts.CONFIRMED, 1);
  assert.equal(counts.DELIVERED, 1);
  assert.equal(counts.COMPLETED, 1);
  assert.equal(counts.RETURNED, 1);
  assert.equal(counts.RETURN_REQUESTED, 0);

  // Sum of individual status buckets equals total (zero double-counting)
  const bucketSum =
    counts.PENDING +
    counts.CONFIRMED +
    counts.PREPARING +
    counts.SHIPPING +
    counts.DELIVERED +
    counts.COMPLETED +
    counts.RETURN_REQUESTED +
    counts.RETURNED +
    counts.CANCELLED;
  assert.equal(bucketSum, counts[""]);

  assert.deepEqual(
    filterOrdersByBackendStatus(orders, "PENDING").map((o) => o.id),
    ["o-pending-qr"]
  );
  assert.deepEqual(
    filterOrdersByBackendStatus(orders, "CONFIRMED").map((o) => o.id),
    ["o-confirmed-cod"]
  );
  assert.deepEqual(
    filterOrdersByBackendStatus(orders, "COMPLETED").map((o) => o.id),
    ["o-completed"]
  );
  assert.deepEqual(
    filterOrdersByBackendStatus(orders, "RETURNED").map((o) => o.id),
    ["o-returned"]
  );
});

test("COD payment status labels accurately reflect RETURN_REQUESTED and RETURNED states", () => {
  // Real gateway COD order in RETURN_REQUESTED (only allowed from DELIVERED -> cash already collected)
  const codReturnRequested = mapGatewayOrder(
    gwOrder({
      status: "RETURN_REQUESTED",
      payment_method: "COD",
      payment_status: "PENDING",
    }),
    lookups
  );
  assert.equal(codReturnRequested.paymentStatus, "da_thanh_toan");
  assert.equal(codReturnRequested.isPaid, true);
  assert.deepEqual(
    getPaymentStatusInfo(
      codReturnRequested.paymentStatusRaw,
      codReturnRequested.paymentMethodRaw,
      codReturnRequested.backendStatus
    ),
    { label: "Đã thu hộ COD", tone: "pos" }
  );

  // Legacy COD_PENDING in RETURN_REQUESTED
  assert.equal(mapPaymentStatus("COD_PENDING", "COD", "RETURN_REQUESTED"), "da_thanh_toan");
  assert.deepEqual(getPaymentStatusInfo("COD_PENDING", "COD", "RETURN_REQUESTED"), {
    label: "Đã thu hộ COD",
    tone: "pos",
  });

  // Post-delivery returned COD where COD settlement already succeeded (awaiting bank refund)
  const codReturnedCollected = mapGatewayOrder(
    gwOrder({
      status: "RETURNED",
      payment_method: "COD",
      payment_status: "SUCCEEDED",
    }),
    lookups
  );
  assert.equal(codReturnedCollected.paymentStatus, "da_thanh_toan");
  assert.equal(codReturnedCollected.isPaid, true);
  assert.deepEqual(
    getPaymentStatusInfo(
      codReturnedCollected.paymentStatusRaw,
      codReturnedCollected.paymentMethodRaw,
      codReturnedCollected.backendStatus
    ),
    { label: "Đang hoàn tiền", tone: "warn" }
  );

  // Forward delivery failure SHIPPING -> RETURNED sets payment_status = CANCELLED (never collected)
  const codReturnedFailedDelivery = mapGatewayOrder(
    gwOrder({
      status: "RETURNED",
      payment_method: "COD",
      payment_status: "CANCELLED",
    }),
    lookups
  );
  assert.equal(codReturnedFailedDelivery.paymentStatus, undefined);
  assert.equal(codReturnedFailedDelivery.isPaid, false);
  assert.deepEqual(
    getPaymentStatusInfo(
      codReturnedFailedDelivery.paymentStatusRaw,
      codReturnedFailedDelivery.paymentMethodRaw,
      codReturnedFailedDelivery.backendStatus
    ),
    { label: "Không thu hộ", tone: "neutral" }
  );

  // Post-delivery returned COD after bank refund finished
  const codReturnedRefunded = mapGatewayOrder(
    gwOrder({
      status: "RETURNED",
      payment_method: "COD",
      payment_status: "REFUNDED",
    }),
    lookups
  );
  assert.equal(codReturnedRefunded.paymentStatus, "da_hoan_tien");
  assert.deepEqual(
    getPaymentStatusInfo(
      codReturnedRefunded.paymentStatusRaw,
      codReturnedRefunded.paymentMethodRaw,
      codReturnedRefunded.backendStatus
    ),
    { label: "Đã hoàn tiền", tone: "neutral" }
  );
});

test("timeline titles distinguish switched-to-COD confirmations and shipment creation events for both buyer and seller", () => {
  // Real gateway JSON for ZaloPay -> COD switch followed by seller confirm and shipment creation
  const switchedCodOrder = gwOrder({
    status: "PREPARING",
    payment_method: "COD",
    payment_status: "PENDING",
    carrier_code: "ghn",
    tracking_code: "GHN-20261126-001",
    timeline: [
      {
        id: "t-1",
        from_status: "",
        to_status: "PENDING",
        actor_role: "buyer",
        note: "Order created awaiting payment",
        created_at: "2026-11-26T02:00:00Z",
      },
      {
        id: "t-2",
        from_status: "PENDING",
        to_status: "CONFIRMED",
        actor_role: "buyer",
        note: "Switched payment method from ZALOPAY to COD; order confirmed",
        created_at: "2026-11-26T02:03:00Z",
      },
      {
        id: "t-3",
        from_status: "CONFIRMED",
        to_status: "PREPARING",
        actor_role: "seller",
        note: "Seller confirmed order and began preparation",
        created_at: "2026-11-26T02:05:00Z",
      },
      {
        id: "t-4",
        from_status: "PREPARING",
        to_status: "PREPARING",
        actor_role: "seller",
        note: "Shipment created via ghn (tracking: GHN-20261126-001)",
        created_at: "2026-11-26T02:06:00Z",
      },
    ],
  });

  // Seller / shared getTimelineEventTitle
  assert.equal(
    getTimelineEventTitle(switchedCodOrder.timeline[1], switchedCodOrder.payment_method),
    "Đơn hàng đã xác nhận"
  );
  // Even without payment_method arg, switch-to-COD note prevents misleading "Thanh toán thành công"
  assert.equal(getTimelineEventTitle(switchedCodOrder.timeline[1]), "Đơn hàng đã xác nhận");
  // Even with empty note, payment_method="COD" prevents misleading "Thanh toán thành công"
  assert.equal(
    getTimelineEventTitle({ from_status: "PENDING", to_status: "CONFIRMED", note: "" }, "COD"),
    "Đơn hàng đã xác nhận"
  );
  assert.equal(
    getTimelineEventTitle(switchedCodOrder.timeline[2], switchedCodOrder.payment_method),
    "Cửa hàng đang chuẩn bị đơn hàng"
  );
  assert.equal(
    getTimelineEventTitle(switchedCodOrder.timeline[3], switchedCodOrder.payment_method),
    "Đã tạo vận đơn"
  );

  // Async shipment created and queued/failed distinction
  assert.equal(
    getTimelineEventTitle(
      {
        from_status: "PREPARING",
        to_status: "PREPARING",
        note: "Shipment created asynchronously via ghtk (tracking: GHTK-99)",
      },
      "COD"
    ),
    "Đã tạo vận đơn"
  );
  assert.equal(
    getTimelineEventTitle(
      {
        from_status: "PREPARING",
        to_status: "PREPARING",
        note: "Shipment creation queued for async retry",
      },
      "COD"
    ),
    "Cửa hàng đang chuẩn bị đơn hàng"
  );

  // Buyer mapGatewayOrder timeline
  const buyerView = mapGatewayOrder(switchedCodOrder, lookups);
  assert.equal(buyerView.timeline[1].title, "Đơn hàng đã xác nhận");
  assert.match(buyerView.timeline[1].note, /COD/);
  assert.doesNotMatch(buyerView.timeline[1].note, /Thanh toán thành công/);
  assert.equal(buyerView.timeline[2].title, "Cửa hàng đang chuẩn bị đơn hàng");
  assert.equal(buyerView.timeline[3].title, "Đã tạo vận đơn");
  assert.match(buyerView.timeline[3].note, /GHN-20261126-001/);

  // Online payment (VietQR / ZaloPay) keeps existing "Thanh toán thành công" titles
  const paidOnline = gwOrder({
    status: "CONFIRMED",
    payment_method: "VIETQR",
    payment_status: "SUCCEEDED",
    timeline: [
      {
        id: "t-1",
        from_status: "",
        to_status: "PENDING",
        actor_role: "buyer",
        note: "Order created awaiting payment",
        created_at: "2026-11-26T02:00:00Z",
      },
      {
        id: "t-2",
        from_status: "PENDING",
        to_status: "CONFIRMED",
        actor_role: "system",
        note: "Payment succeeded",
        created_at: "2026-11-26T02:02:00Z",
      },
    ],
  });
  assert.equal(
    getTimelineEventTitle(paidOnline.timeline[1], paidOnline.payment_method),
    "Thanh toán thành công · Đơn hàng đã xác nhận"
  );
  assert.equal(
    getTimelineEventTitle(paidOnline.timeline[1], "ZALOPAY"),
    "Thanh toán thành công · Đơn hàng đã xác nhận"
  );
  const buyerOnline = mapGatewayOrder(paidOnline, lookups);
  assert.equal(buyerOnline.timeline[1].title, "Đã nhận thanh toán");
});

test("mapGatewayOrder never exposes raw SKU sentinel Default and getShopStatusInfo follows canonical labels", () => {
  const orderWithDefaultSku = gwOrder({
    items: [
      {
        sku_id: "sku-def",
        product_id: "prod-unlisted",
        product_name: "Đèn bàn",
        sku_name: "Default",
        quantity: 1,
        unit_price_vnd: 250000,
        effective_unit_price_vnd: 250000,
        line_total_vnd: 250000,
      },
    ],
  });
  const view = mapGatewayOrder(orderWithDefaultSku, lookups);
  assert.equal(view.items[0].variantLabel, "Mặc định");
  assert.equal(view.items[0].colorName, "Mặc định");
  assert.equal(view.items[0].variantLabel.includes("Default"), false);

  assert.equal(getShopStatusInfo("PENDING", "").label, "Chờ duyệt");
  assert.equal(getShopStatusInfo("REJECTED").label, "Đã từ chối");
  assert.equal(getShopStatusInfo("SUSPENDED").label, "Tạm khóa");
});

test("return shipment update note (new Vietnamese and legacy English) shows the shipment status label, never the raw code", () => {
  assert.equal(
    localizeTimelineNote("Cập nhật vận đơn trả hàng: DELIVERING"),
    "Cập nhật vận đơn hoàn trả: Đang vận chuyển."
  );
  assert.equal(
    localizeTimelineNote("Return shipment update: DELIVERING"),
    "Cập nhật vận đơn hoàn trả: Đang vận chuyển."
  );
  assert.doesNotMatch(localizeTimelineNote("Cập nhật vận đơn trả hàng: IN_TRANSIT"), /IN_TRANSIT/);
});

test("manager-04: site order code headings prevent mid-code line breaks at hyphens via whitespace-nowrap", () => {
  const featuresDir = resolve(fileURLToPath(new URL("..", import.meta.url)));
  const detailSrc = readFileSync(resolve(featuresDir, "account/OrderDetailClientView.tsx"), "utf8");
  const lookupSrc = readFileSync(resolve(featuresDir, "commerce/OrderLookupView.tsx"), "utf8");
  const listSrc = readFileSync(resolve(featuresDir, "account/OrdersClientView.tsx"), "utf8");
  const assistantSrc = readFileSync(
    resolve(featuresDir, "assistant/SiteAssistantWidget.tsx"),
    "utf8"
  );

  assert.match(
    detailSrc,
    /Chi tiết đơn hàng(?:\{" "\}|\s)+<span className="whitespace-nowrap">\{order\.orderCode\}<\/span>/
  );
  assert.match(detailSrc, /whitespace-nowrap[^>]*>\s*\{order\?\.orderCode \?\? orderId\}/);
  assert.match(
    detailSrc,
    /Đơn(?:\{" "\}|\s)+<span className="whitespace-nowrap">\{order\.orderCode\}<\/span>/
  );
  assert.match(lookupSrc, /<h2[^>]*whitespace-nowrap[^>]*>\s*\{foundOrder\.order_code\}\s*<\/h2>/);
  assert.match(listSrc, /whitespace-nowrap[^>]*>\s*\{order\.orderCode\}\s*<\/Link>/);
  assert.match(assistantSrc, /<span className="whitespace-nowrap">#\{order\.orderCode\}<\/span>/);
});

test("manager-07 (buyer): CONFIRMED COD order note tells buyer shop will prepare soon and PREPARING never repeats 'đã xác nhận'", () => {
  const codConfirmed = mapGatewayOrder(
    gwOrder({
      status: "CONFIRMED",
      payment_method: "COD",
      timeline: [
        {
          id: "t-1",
          from_status: "",
          to_status: "CONFIRMED",
          actor_role: "buyer",
          note: "Order created and confirmed (COD)",
          created_at: "2026-12-02T05:00:00Z",
        },
        {
          id: "t-2",
          from_status: "CONFIRMED",
          to_status: "PREPARING",
          actor_role: "seller",
          note: "Seller confirmed order",
          created_at: "2026-12-02T05:10:00Z",
        },
      ],
    }),
    lookups
  );
  assert.equal(
    codConfirmed.timeline[0].note,
    "Thanh toán khi nhận hàng (COD), cửa hàng sẽ sớm chuẩn bị hàng."
  );
  assert.doesNotMatch(codConfirmed.timeline[0].note, /sẽ xác nhận/i);
  assert.equal(codConfirmed.timeline[1].title, "Cửa hàng đang chuẩn bị đơn hàng");
  assert.doesNotMatch(codConfirmed.timeline[1].title, /đã xác nhận/i);
});

test("qa-order4-02: OrderDetailClientView reloads order after payment replacement/switch so header CTA, payment card, and timeline stay in sync", () => {
  const featuresDir = resolve(fileURLToPath(new URL("..", import.meta.url)));
  const detailSrc = readFileSync(resolve(featuresDir, "account/OrderDetailClientView.tsx"), "utf8");
  const retrySrc = readFileSync(resolve(featuresDir, "commerce/RetryPaymentBox.tsx"), "utf8");

  assert.match(detailSrc, /onPaymentReplaced=\{\(\) => void reloadOrder\(\)\}/);
  assert.match(detailSrc, /\/api\/orders\/\$\{encodeURIComponent\(/);
  assert.match(retrySrc, /if \(nextId === activePaymentIdRef\.current\) return;/);
});

test("qa-order4-03: shouldShowSeparatePaymentBadge hides duplicate 'Chờ thanh toán' badge while keeping distinct order/payment labels", () => {
  // Identical labels (e.g. PENDING order + PENDING VietQR/ZaloPay) -> hide duplicate payment badge
  assert.equal(shouldShowSeparatePaymentBadge("Chờ thanh toán", "Chờ thanh toán"), false);
  assert.equal(shouldShowSeparatePaymentBadge("Chờ thanh toán", "  chờ thanh toán  "), false);
  assert.equal(shouldShowSeparatePaymentBadge("Đã hủy", null), false);
  assert.equal(shouldShowSeparatePaymentBadge("Đã hủy", ""), false);

  // Distinct labels -> keep both badges
  assert.equal(shouldShowSeparatePaymentBadge("Chờ thanh toán", "Thanh toán thất bại"), true);
  assert.equal(shouldShowSeparatePaymentBadge("Đã xác nhận", "Chờ thu hộ COD"), true);
  assert.equal(shouldShowSeparatePaymentBadge("Đã xác nhận", "Đã thanh toán"), true);
  assert.equal(shouldShowSeparatePaymentBadge("Đã giao", "Đã thu hộ COD"), true);

  // All 3 buyer header views use shouldShowSeparatePaymentBadge
  const featuresDir = resolve(fileURLToPath(new URL("..", import.meta.url)));
  for (const rel of [
    "account/OrderDetailClientView.tsx",
    "account/OrdersClientView.tsx",
    "commerce/OrderLookupView.tsx",
  ]) {
    const src = readFileSync(resolve(featuresDir, rel), "utf8");
    assert.ok(
      src.includes("shouldShowSeparatePaymentBadge"),
      `${rel} must deduplicate identical order & payment status badges`
    );
  }
});

test("qa-order4-04: orderHasFlashSaleItem detects flash sale orders via discount or flash_sale_item_id and mapGatewayOrder exposes it", () => {
  assert.equal(orderHasFlashSaleItem(gwOrder({ flash_sale_discount_vnd: 0 })), false);
  assert.equal(orderHasFlashSaleItem(gwOrder({ flash_sale_discount_vnd: 25000 })), true);
  assert.equal(
    orderHasFlashSaleItem(
      gwOrder({
        flash_sale_discount_vnd: 0,
        items: [{ ...gwOrder().items[0], flash_sale_item_id: "fsi-1" }],
      })
    ),
    true
  );
  assert.equal(orderHasFlashSaleItem(null), false);

  const flashView = mapGatewayOrder(gwOrder({ flash_sale_discount_vnd: 30000 }), lookups);
  assert.equal(flashView.hasFlashSaleItem, true);
  const normalView = mapGatewayOrder(gwOrder({ flash_sale_discount_vnd: 0 }), lookups);
  assert.equal(normalView.hasFlashSaleItem, false);
});

test("qa-order4-09: timeline strips [<shipment_status>] prefix and uses shipment status title (fallback to current title for unknown status)", () => {
  // Known lowercase & uppercase prefixes
  assert.deepEqual(parseShipmentStatusTimelinePrefix("[failed] Khách không nghe máy lần 1"), {
    status: "FAILED",
    title: "Giao hàng thất bại",
    rest: "Khách không nghe máy lần 1",
  });
  assert.equal(
    getTimelineEventTitle({
      from_status: "SHIPPING",
      to_status: "SHIPPING",
      note: "[failed] Khách không nghe máy lần 1",
    }),
    "Giao hàng thất bại"
  );
  assert.equal(
    localizeTimelineNote("[failed] Khách không nghe máy lần 1"),
    "Khách không nghe máy lần 1"
  );

  assert.equal(
    getTimelineEventTitle({
      from_status: "SHIPPING",
      to_status: "SHIPPING",
      note: "[delivering] Bưu tá đang giao hàng",
    }),
    "Đang giao hàng"
  );
  assert.equal(localizeTimelineNote("[delivering] Bưu tá đang giao hàng"), "Bưu tá đang giao hàng");

  assert.equal(
    getTimelineEventTitle({
      from_status: "SHIPPING",
      to_status: "SHIPPING",
      note: "[returning] Hàng đang chuyển hoàn",
    }),
    "Đang hoàn hàng"
  );
  assert.equal(
    getTimelineEventTitle({
      from_status: "SHIPPING",
      to_status: "SHIPPING",
      note: "[returned] Hàng đã về kho cửa hàng",
    }),
    "Đã hoàn về kho"
  );
  assert.equal(
    getTimelineEventTitle({
      from_status: "PREPARING",
      to_status: "PREPARING",
      note: "[PICKING] Shipment update: PICKING",
    }),
    "Đang lấy hàng"
  );
  assert.equal(
    localizeTimelineNote("[PICKING] Shipment update: PICKING"),
    "Cập nhật vận chuyển: Đang lấy hàng."
  );

  // Empty detail after prefix still strips raw prefix cleanly
  assert.equal(localizeTimelineNote("[failed]"), "");

  // Unknown prefix: strip prefix from note, keep existing status title
  assert.equal(
    getTimelineEventTitle({
      from_status: "SHIPPING",
      to_status: "SHIPPING",
      note: "[custom_carrier_hold] Địa chỉ hẹn giao lại chiều nay",
    }),
    "Đã bàn giao cho đơn vị vận chuyển"
  );
  assert.equal(
    localizeTimelineNote("[custom_carrier_hold] Địa chỉ hẹn giao lại chiều nay"),
    "Địa chỉ hẹn giao lại chiều nay"
  );

  // End-to-end buyer mapGatewayOrder timeline
  const failedOrder = mapGatewayOrder(
    gwOrder({
      status: "SHIPPING",
      timeline: [
        {
          id: "t-1",
          from_status: "PREPARING",
          to_status: "SHIPPING",
          actor_role: "system",
          note: "Đơn vị vận chuyển đã lấy hàng và đang giao.",
          created_at: "2026-12-02T07:00:00Z",
        },
        {
          id: "t-2",
          from_status: "SHIPPING",
          to_status: "SHIPPING",
          actor_role: "system",
          note: "[failed] Khách không nghe máy lần 1",
          created_at: "2026-12-02T08:00:00Z",
        },
      ],
    }),
    lookups
  );
  assert.equal(failedOrder.timeline[1].title, "Giao hàng thất bại");
  assert.equal(failedOrder.timeline[1].note, "Khách không nghe máy lần 1");
});

test("qa-order4-11: collapseConsecutivePublicTimeline removes adjacent duplicate statuses on /track-order while keeping latest timestamp and non-adjacent revisits", () => {
  const collapsed = collapseConsecutivePublicTimeline([
    { to_status: "CONFIRMED", created_at: "2026-12-02T07:30:00Z" },
    { to_status: "PREPARING", created_at: "2026-12-02T07:34:01Z" },
    { to_status: "PREPARING", created_at: "2026-12-02T07:34:15Z" },
    { to_status: "SHIPPING", created_at: "2026-12-02T08:00:00Z" },
    { to_status: "SHIPPING", created_at: "2026-12-02T09:00:00Z" },
    { to_status: "DELIVERED", created_at: "2026-12-02T10:00:00Z" },
  ]);
  assert.deepEqual(collapsed, [
    { to_status: "DELIVERED", created_at: "2026-12-02T10:00:00Z" },
    { to_status: "SHIPPING", created_at: "2026-12-02T09:00:00Z" },
    { to_status: "PREPARING", created_at: "2026-12-02T07:34:15Z" },
    { to_status: "CONFIRMED", created_at: "2026-12-02T07:30:00Z" },
  ]);

  // Same-millisecond duplicate status collapses; non-adjacent revisit is preserved
  const nonAdjacent = collapseConsecutivePublicTimeline([
    { to_status: "PENDING", created_at: "2026-12-02T07:00:00Z" },
    { to_status: "PREPARING", created_at: "2026-12-02T07:34:00Z" },
    { to_status: "preparing", created_at: "2026-12-02T07:34:00Z" },
    { to_status: "SHIPPING", created_at: "2026-12-02T08:00:00Z" },
    { to_status: "PREPARING", created_at: "2026-12-02T09:00:00Z" },
  ]);
  assert.deepEqual(
    nonAdjacent.map((ev) => ev.to_status.toUpperCase()),
    ["PREPARING", "SHIPPING", "PREPARING", "PENDING"]
  );

  // OrderLookupView wires collapseConsecutivePublicTimeline without exposing ev.note
  const featuresDir = resolve(fileURLToPath(new URL("..", import.meta.url)));
  const lookupSrc = readFileSync(resolve(featuresDir, "commerce/OrderLookupView.tsx"), "utf8");
  assert.ok(lookupSrc.includes("collapseConsecutivePublicTimeline"));
  assert.equal(lookupSrc.includes("ev.note"), false);
});

test("qa-order4-06: pending refund keeps REFUNDING labels (never 'Đã hoàn tiền'), only REFUNDED shows 'Đã hoàn tiền', and RETURNED alone never implies refunded", () => {
  const pendingBankRefund = [{ status: "PENDING", provider_m_refund_id: "" }];
  const manualReviewRefund = [{ status: "MANUAL_REVIEW", provider_m_refund_id: "" }];
  const pendingWalletRefund = [{ status: "PENDING", provider_m_refund_id: "zp-ref-1" }];
  const pendingApprovalRefund = [{ status: "PENDING_APPROVAL", provider_m_refund_id: "" }];
  const settledRefund = [{ status: "COMPLETED", provider_m_refund_id: "" }];

  // VietQR order with REFUNDING return + pending bank transfer refund -> "Chờ chuyển khoản hoàn tiền"
  assert.deepEqual(
    getPaymentStatusInfo("SUCCEEDED", "VIETQR", "RETURNED", {
      returnStatus: "REFUNDING",
      refunds: pendingBankRefund,
    }),
    { label: "Chờ chuyển khoản hoàn tiền", tone: "warn" }
  );
  assert.deepEqual(
    getPaymentStatusInfo("SUCCEEDED", "VIETQR", "RETURNED", {
      returnStatus: "REFUNDING",
      refunds: manualReviewRefund,
    }),
    { label: "Chờ chuyển khoản hoàn tiền", tone: "warn" }
  );

  // Even if stale payment_status says REFUNDED while return is still REFUNDING -> never "Đã hoàn tiền"
  assert.deepEqual(
    getPaymentStatusInfo("REFUNDED", "VIETQR", "RETURNED", {
      returnStatus: "REFUNDING",
      refunds: pendingBankRefund,
    }),
    { label: "Chờ chuyển khoản hoàn tiền", tone: "warn" }
  );

  // REFUNDING with wallet refund, approval pending, or no refund row yet -> "Đang hoàn tiền"
  assert.deepEqual(
    getPaymentStatusInfo("SUCCEEDED", "ZALOPAY", "RETURNED", {
      returnStatus: "REFUNDING",
      refunds: pendingWalletRefund,
    }),
    { label: "Đang hoàn tiền", tone: "warn" }
  );
  assert.deepEqual(
    getPaymentStatusInfo("SUCCEEDED", "VIETQR", "RETURNED", {
      returnStatus: "REFUNDING",
      refunds: pendingApprovalRefund,
    }),
    { label: "Đang hoàn tiền", tone: "warn" }
  );
  assert.deepEqual(
    getPaymentStatusInfo("SUCCEEDED", "VIETQR", "RETURNED", {
      returnStatus: "REFUNDING",
      refunds: [],
    }),
    { label: "Đang hoàn tiền", tone: "warn" }
  );

  // Only settled REFUNDED shows "Đã hoàn tiền"
  assert.deepEqual(
    getPaymentStatusInfo("REFUNDED", "VIETQR", "RETURNED", {
      returnStatus: "REFUNDED",
      refunds: settledRefund,
    }),
    { label: "Đã hoàn tiền", tone: "neutral" }
  );
  assert.deepEqual(
    getPaymentStatusInfo("SUCCEEDED", "COD", "RETURNED", {
      returnStatus: "REFUNDED",
      refunds: settledRefund,
    }),
    { label: "Đã hoàn tiền", tone: "neutral" }
  );

  // orders.status = RETURNED with prepaid SUCCEEDED (awaiting refund settlement, e.g. /orders or /track-order)
  // shows "Đang hoàn tiền" (warn), NEVER "Đã hoàn tiền" and NEVER "Đã thanh toán"
  assert.deepEqual(getPaymentStatusInfo("SUCCEEDED", "VIETQR", "RETURNED"), {
    label: "Đang hoàn tiền",
    tone: "warn",
  });
  assert.deepEqual(getPaymentStatusInfo("SUCCEEDED", "ZALOPAY", "RETURNED"), {
    label: "Đang hoàn tiền",
    tone: "warn",
  });
  assert.deepEqual(getPaymentStatusInfo("SUCCEEDED", "COD", "RETURNED"), {
    label: "Đang hoàn tiền",
    tone: "warn",
  });
  assert.deepEqual(getPaymentStatusInfo("PENDING", "COD", "RETURNED"), {
    label: "Không thu hộ",
    tone: "neutral",
  });

  // Order detail status header for REFUNDING never claims "Đã hoàn tiền"
  const detailRefundingOnly = getBuyerOrderDetailStatusMeta("RETURNED", {
    returnStatus: "REFUNDING",
    isRefundOnly: true,
    refunds: pendingBankRefund,
  });
  assert.equal(detailRefundingOnly.label, "Đang hoàn tiền");
  assert.doesNotMatch(detailRefundingOnly.description, /Đã hoàn tiền/i);

  const detailRefundingPhysical = getBuyerOrderDetailStatusMeta("RETURNED", {
    returnStatus: "REFUNDING",
    isRefundOnly: false,
    refunds: pendingBankRefund,
  });
  assert.equal(detailRefundingPhysical.label, "Trả hàng/Hoàn tiền");
  assert.doesNotMatch(detailRefundingPhysical.description, /Đã hoàn tiền/i);

  const detailRefundedOnly = getBuyerOrderDetailStatusMeta("RETURNED", {
    returnStatus: "REFUNDED",
    isRefundOnly: true,
    refunds: settledRefund,
  });
  assert.equal(detailRefundedOnly.label, "Đã hoàn tiền");

  // Return progress bar at REFUNDING does not mark final "Đã hoàn tiền" milestone done
  const fullRefundingProg = getReturnLifecycleProgress("REFUNDING", { isRefundOnly: false });
  assert.equal(fullRefundingProg.milestones.length, 6);
  assert.equal(fullRefundingProg.stepIndex, 4);
  assert.ok(fullRefundingProg.percent < 100);
  assert.equal(fullRefundingProg.milestones[5].key, "REFUNDED");

  // Settled refund timeline notes map to "Đã hoàn tiền"; admin refund-only note translates cleanly
  assert.equal(
    getTimelineEventTitle({
      from_status: "RETURNED",
      to_status: "RETURNED",
      note: "Refund rf-1 processed: 489000 VND (Order return refund)",
    }),
    "Đã hoàn tiền"
  );
  assert.equal(
    getTimelineEventTitle({
      from_status: "RETURNED",
      to_status: "RETURNED",
      note: "Return refund and compensations completed",
    }),
    "Đã hoàn tiền"
  );
  assert.equal(
    localizeTimelineNote("Admin approved refund without return shipment"),
    "Quản trị viên đã phê duyệt hoàn tiền không cần gửi trả hàng."
  );
});

test("qa-order4-07: isRefundOnlyReturn hides return-shipping milestones and replaces returned-goods timeline copy", () => {
  // Exact boolean predicate checks
  assert.equal(
    isRefundOnlyReturn({
      status: "REFUNDING",
      goods_received: false,
      return_tracking_code: "",
      events: [{ to_status: "PENDING" }, { to_status: "REFUNDING" }],
    }),
    true
  );
  assert.equal(
    isRefundOnlyReturn({
      status: "RETURN_STATUS_REFUNDED",
      goods_received: false,
      return_tracking_code: "   ",
      events: [
        { to_status: "PENDING" },
        { to_status: "REJECTED" },
        { to_status: "ESCALATED" },
        { to_status: "REFUNDING" },
        { to_status: "REFUNDED" },
      ],
    }),
    true
  );
  assert.equal(
    isRefundOnlyReturn({
      status: "PENDING",
      goods_received: false,
      return_tracking_code: "",
      events: [{ to_status: "PENDING" }],
    }),
    false
  );
  assert.equal(
    isRefundOnlyReturn({
      status: "REFUNDED",
      goods_received: true,
      return_tracking_code: "",
      events: [{ to_status: "REFUNDED" }],
    }),
    false
  );
  assert.equal(
    isRefundOnlyReturn({
      status: "REFUNDING",
      goods_received: false,
      return_tracking_code: "MOCK-RET-123",
      events: [{ to_status: "REFUNDING" }],
    }),
    false
  );
  for (const shipState of ["AWAITING_SHIPMENT", "IN_TRANSIT", "RECEIVED"]) {
    assert.equal(
      isRefundOnlyReturn({
        status: "REFUNDED",
        goods_received: false,
        return_tracking_code: "",
        events: [{ to_status: "PENDING" }, { to_status: shipState }, { to_status: "REFUNDED" }],
      }),
      false,
      `event ${shipState} must disqualify isRefundOnlyReturn`
    );
  }
  assert.equal(isRefundOnlyReturn(null), false);

  // Progress bar hides 3 return-shipping milestones when isRefundOnly is true
  const refundOnlyRefunding = getReturnLifecycleProgress("REFUNDING", { isRefundOnly: true });
  assert.deepEqual(
    refundOnlyRefunding.milestones.map((m) => m.key),
    ["PENDING", "REFUNDING", "REFUNDED"]
  );
  assert.equal(refundOnlyRefunding.stepIndex, 1);
  assert.equal(refundOnlyRefunding.percent, 67);

  const refundOnlyDone = getReturnLifecycleProgress("REFUNDED", { isRefundOnly: true });
  assert.equal(refundOnlyDone.stepIndex, 2);
  assert.equal(refundOnlyDone.percent, 100);

  // orderView.ts case "RETURNED" never says goods were received when isRefundOnly is true
  const rawRefundOnlyOrder = gwOrder({
    status: "RETURNED",
    payment_method: "VIETQR",
    payment_status: "SUCCEEDED",
    timeline: [
      {
        id: "t-1",
        from_status: "DELIVERED",
        to_status: "RETURN_REQUESTED",
        actor_role: "buyer",
        note: "Return requested: Hàng lỗi",
        created_at: "2026-12-02T07:00:00Z",
      },
      {
        id: "t-2",
        from_status: "RETURN_REQUESTED",
        to_status: "RETURNED",
        actor_role: "admin",
        note: "Admin custom refund note",
        created_at: "2026-12-02T07:05:00Z",
      },
    ],
  });

  const mappedRefundingOnly = mapGatewayOrder(rawRefundOnlyOrder, lookups, {
    isRefundOnly: true,
    returnStatus: "REFUNDING",
  });
  assert.equal(mappedRefundingOnly.timeline[1].title, "Đang xử lý hoàn tiền");
  assert.equal(mappedRefundingOnly.timeline[1].note, "Hoàn tiền không cần gửi trả hàng.");

  const mappedRefundedOnly = mapGatewayOrder(rawRefundOnlyOrder, lookups, {
    isRefundOnly: true,
    returnStatus: "REFUNDED",
  });
  assert.equal(mappedRefundedOnly.timeline[1].title, "Hoàn tiền không cần trả hàng");
  assert.equal(mappedRefundedOnly.timeline[1].note, "Hoàn tiền không cần gửi trả hàng.");

  // Even without explicit opts, backend default "without return shipment" note avoids goods-received copy
  const mappedViaNoteFallback = mapGatewayOrder(
    gwOrder({
      status: "RETURNED",
      timeline: [
        {
          id: "t-2",
          from_status: "RETURN_REQUESTED",
          to_status: "RETURNED",
          actor_role: "seller",
          note: "Seller accepted refund without return shipment",
          created_at: "2026-12-02T07:05:00Z",
        },
      ],
    }),
    lookups
  );
  assert.equal(mappedViaNoteFallback.timeline[0].note, "Hoàn tiền không cần gửi trả hàng.");

  // Physical return keeps "Hàng trả đã được cửa hàng nhận lại."
  const mappedPhysicalReturn = mapGatewayOrder(
    gwOrder({
      status: "RETURNED",
      timeline: [
        {
          id: "t-2",
          from_status: "RETURN_REQUESTED",
          to_status: "RETURNED",
          actor_role: "seller",
          note: "Seller confirmed returned goods received",
          created_at: "2026-12-02T07:05:00Z",
        },
      ],
    }),
    lookups,
    { isRefundOnly: false, returnStatus: "REFUNDED" }
  );
  assert.equal(mappedPhysicalReturn.timeline[0].title, "Đã hoàn tất trả hàng");
  assert.equal(mappedPhysicalReturn.timeline[0].note, "Hàng trả đã được cửa hàng nhận lại.");
});

test("qa-recheck5-02: shared orderMeta helpers use neutral 'Trả hàng/Hoàn tiền' label, 'Đang hoàn tiền' for unpaid-refund prepaid RETURNED orders, and neutral approval timeline title", () => {
  // Neutral RETURNED order label & filter tab per glossary:105
  assert.equal(getOrderStatusInfo("RETURNED").label, "Trả hàng/Hoàn tiền");
  assert.equal(ORDER_FILTER_TABS.find((t) => t.key === "RETURNED")?.label, "Trả hàng/Hoàn tiền");

  // List-level payment status (without returnRequest): prepaid RETURNED + SUCCEEDED/PAID -> "Đang hoàn tiền" (warn)
  assert.deepEqual(getPaymentStatusInfo("SUCCEEDED", "VIETQR", "RETURNED"), {
    label: "Đang hoàn tiền",
    tone: "warn",
  });
  assert.deepEqual(getPaymentStatusInfo("PAID", "ZALOPAY", "RETURNED"), {
    label: "Đang hoàn tiền",
    tone: "warn",
  });
  // Once settled (REFUNDED) -> "Đã hoàn tiền"
  assert.deepEqual(getPaymentStatusInfo("REFUNDED", "VIETQR", "RETURNED"), {
    label: "Đã hoàn tiền",
    tone: "neutral",
  });
  // Unpaid COD RETURNED stays "Không thu hộ"
  assert.deepEqual(getPaymentStatusInfo("PENDING", "COD", "RETURNED"), {
    label: "Không thu hộ",
    tone: "neutral",
  });
  assert.deepEqual(getPaymentStatusInfo("CANCELLED", "COD", "RETURNED"), {
    label: "Không thu hộ",
    tone: "neutral",
  });

  // getTimelineEventTitle default for RETURNED is neutral approval title, never "Hoàn tất trả hàng"
  assert.equal(
    getTimelineEventTitle({
      from_status: "RETURN_REQUESTED",
      to_status: "RETURNED",
      note: "Seller accepted refund without return shipment",
    }),
    "Đã chấp thuận trả hàng/hoàn tiền"
  );
  assert.equal(
    getTimelineEventTitle({
      from_status: "RETURN_REQUESTED",
      to_status: "RETURNED",
      note: "",
    }),
    "Đã chấp thuận trả hàng/hoàn tiền"
  );
  // Settled refund notes keep "Đã hoàn tiền"
  assert.equal(
    getTimelineEventTitle({
      from_status: "RETURNED",
      to_status: "RETURNED",
      note: "Refund rf-1 processed: 537000 VND (Order return refund)",
    }),
    "Đã hoàn tiền"
  );
  assert.equal(
    getTimelineEventTitle({
      from_status: "RETURNED",
      to_status: "RETURNED",
      note: "Return refund and compensations completed",
    }),
    "Đã hoàn tiền"
  );
});

test("review-run12 #2 & #3: COD RETURNED SUCCEEDED and paid prepaid CANCELLED show 'Đang hoàn tiền' (warn) including empty-refunds fallback, while REFUNDED and unpaid COD keep canonical labels", () => {
  // #2: Post-delivery COD returned while awaiting bank refund (list & empty-refunds fallback)
  assert.deepEqual(getPaymentStatusInfo("SUCCEEDED", "COD", "RETURNED"), {
    label: "Đang hoàn tiền",
    tone: "warn",
  });
  assert.deepEqual(getPaymentStatusInfo("PAID", "COD", "RETURNED"), {
    label: "Đang hoàn tiền",
    tone: "warn",
  });
  assert.deepEqual(
    getPaymentStatusInfo("SUCCEEDED", "COD", "RETURNED", { returnStatus: undefined, refunds: [] }),
    { label: "Đang hoàn tiền", tone: "warn" }
  );
  assert.deepEqual(getPaymentStatusInfo("REFUNDED", "COD", "RETURNED"), {
    label: "Đã hoàn tiền",
    tone: "neutral",
  });
  assert.deepEqual(getPaymentStatusInfo("CANCELLED", "COD", "RETURNED"), {
    label: "Không thu hộ",
    tone: "neutral",
  });
  assert.deepEqual(getPaymentStatusInfo("PENDING", "COD", "RETURNED"), {
    label: "Không thu hộ",
    tone: "neutral",
  });

  // #3: Paid VietQR/ZaloPay cancelled while awaiting refund settlement (list & empty-refunds detail fallback)
  assert.deepEqual(getPaymentStatusInfo("SUCCEEDED", "VIETQR", "CANCELLED"), {
    label: "Đang hoàn tiền",
    tone: "warn",
  });
  assert.deepEqual(getPaymentStatusInfo("PAID", "ZALOPAY", "CANCELLED"), {
    label: "Đang hoàn tiền",
    tone: "warn",
  });
  assert.deepEqual(
    getPaymentStatusInfo("SUCCEEDED", "VIETQR", "CANCELLED", {
      returnStatus: undefined,
      refunds: [],
    }),
    { label: "Đang hoàn tiền", tone: "warn" }
  );
  assert.deepEqual(getPaymentStatusInfo("REFUNDED", "VIETQR", "CANCELLED"), {
    label: "Đã hoàn tiền",
    tone: "neutral",
  });
  assert.deepEqual(getPaymentStatusInfo("CANCELLED", "VIETQR", "CANCELLED"), {
    label: "Đã hủy thanh toán",
    tone: "neutral",
  });
  assert.deepEqual(getPaymentStatusInfo("PENDING", "COD", "CANCELLED"), {
    label: "Không thu hộ",
    tone: "neutral",
  });
});

test("review-run12 #8: shared buildMapGatewayOrderOptions and orderNeedsReturnContext preserve refund-only timeline mapping across SSR and BFF reload", () => {
  const refundOnlyReturn = {
    status: "REFUNDING",
    goods_received: false,
    return_tracking_code: "",
    events: [{ to_status: "PENDING" }, { to_status: "REFUNDING" }],
  };
  const optsRefundOnly = buildMapGatewayOrderOptions(refundOnlyReturn);
  assert.deepEqual(optsRefundOnly, { isRefundOnly: true, returnStatus: "REFUNDING" });

  // Timeline event without literal "without return shipment" stays refund-only when mapped with shared opts
  const reloadedOrder = mapGatewayOrder(
    gwOrder({
      status: "RETURNED",
      payment_method: "VIETQR",
      payment_status: "SUCCEEDED",
      timeline: [
        {
          id: "t-ret",
          from_status: "RETURN_REQUESTED",
          to_status: "RETURNED",
          actor_role: "admin",
          note: "Admin approved refund",
          created_at: "2026-12-02T09:00:00Z",
        },
      ],
    }),
    lookups,
    optsRefundOnly
  );
  assert.equal(reloadedOrder.timeline[0].title, "Đang xử lý hoàn tiền");
  assert.equal(reloadedOrder.timeline[0].note, "Hoàn tiền không cần gửi trả hàng.");

  const physicalOpts = buildMapGatewayOrderOptions({
    status: "REFUNDED",
    goods_received: true,
    return_tracking_code: "MOCK-RET-1",
    events: [
      { to_status: "AWAITING_SHIPMENT" },
      { to_status: "RECEIVED" },
      { to_status: "REFUNDED" },
    ],
  });
  assert.deepEqual(physicalOpts, { isRefundOnly: false, returnStatus: "REFUNDED" });
  assert.deepEqual(buildMapGatewayOrderOptions(null), {
    isRefundOnly: undefined,
    returnStatus: undefined,
  });

  // orderNeedsReturnContext triggers only when return context can affect mapping
  assert.equal(orderNeedsReturnContext({ status: "RETURNED", timeline: [] }), true);
  assert.equal(orderNeedsReturnContext({ status: "RETURN_REQUESTED", timeline: [] }), true);
  assert.equal(
    orderNeedsReturnContext({
      status: "COMPLETED",
      timeline: [
        {
          to_status: "RETURNED",
          from_status: "RETURN_REQUESTED",
          id: "1",
          actor_role: "admin",
          note: "",
        },
      ],
    }),
    true
  );
  assert.equal(orderNeedsReturnContext({ status: "PENDING", timeline: [] }), false);
  assert.equal(orderNeedsReturnContext({ status: "DELIVERED", timeline: [] }), false);
  assert.equal(orderNeedsReturnContext(null), false);
});

test("gift rows never replace the bought row of the same SKU, for reviews or for reorder", () => {
  const bought = gwOrder().items[0];
  const order = mapGatewayOrder(
    gwOrder({
      items: [
        bought,
        {
          ...bought,
          id: "i-gift",
          quantity: 1,
          effective_unit_price_vnd: 0,
          line_total_vnd: 0,
          gift_program_id: "gp-1",
        },
        {
          id: "i-bag",
          sku_id: "s-bag",
          product_id: "p-bag",
          product_name: "Túi vải",
          sku_name: "Default",
          unit_price_vnd: 50000,
          effective_unit_price_vnd: 0,
          quantity: 1,
          line_total_vnd: 0,
          gift_program_id: "gp-2",
        },
      ],
    }),
    lookups
  );
  assert.deepEqual(
    order.items.map((i) => [i.isGift, i.unitPrice, i.lineTotal]),
    [
      [false, 179000, 358000],
      [true, 179000, 0],
      [true, 50000, 0],
    ]
  );
  assert.deepEqual(order.itemOrderIds, { "BD-AT01-TRANG-L": "i-1" });
  assert.deepEqual(
    reorderLines(order).map((l) => [l.skuId, l.quantity]),
    [["s-1", 2]]
  );
});

test("searchOrders matches order code, tracking code and unaccented product names", () => {
  const orders = [
    { id: "a", orderCode: "NM-20261222-ABC", items: [{ productName: "Áo thun Đỏ đậm" }] },
    {
      id: "b",
      orderCode: "NM-20261222-XYZ",
      trackingCode: "GHN-77",
      items: [{ productName: "Quần" }],
    },
  ];
  const ids = (query) => searchOrders(orders, query).map((o) => o.id);
  assert.deepEqual(ids("  "), ["a", "b"]);
  assert.deepEqual(ids("abc"), ["a"]);
  assert.deepEqual(ids("ao thun do"), ["a"]);
  assert.deepEqual(ids("ghn-77"), ["b"]);
  assert.deepEqual(ids("giày"), []);
});
