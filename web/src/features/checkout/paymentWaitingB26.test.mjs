import assert from "node:assert/strict";
import test from "node:test";
import * as checkoutHelpers from "./helpers.ts";
import { mapGatewayOrder } from "../account/orderView.ts";
import * as addrB26 from "../account/orderAddressUpdateB26.ts";
import { getPaymentStatusView } from "./messages.ts";

const emptyLookups = {
  product: () => undefined,
  shop: () => ({ slug: "shop-test", name: "Cửa hàng thử nghiệm" }),
};

test("B26 synthetic order IDs (address-surcharge, reconciliation-topup) fall back to real order ID and hide COD switch", () => {
  assert.equal(typeof checkoutHelpers.isSyntheticPaymentOrderId, "function");
  assert.equal(typeof checkoutHelpers.isSyntheticPayment, "function");
  assert.equal(typeof checkoutHelpers.resolvePrimaryPaymentOrderId, "function");
  assert.equal(typeof checkoutHelpers.resolveRealPaymentOrderIds, "function");
  assert.equal(typeof checkoutHelpers.resolvePaymentOrderHref, "function");

  assert.equal(checkoutHelpers.isSyntheticPaymentOrderId("address-surcharge:chg-123"), true);
  assert.equal(checkoutHelpers.isSyntheticPaymentOrderId("reconciliation-topup:item-99"), true);
  assert.equal(checkoutHelpers.isSyntheticPaymentOrderId("ord-real-001"), false);
  assert.equal(checkoutHelpers.isSyntheticPaymentOrderId(""), false);

  const surchargePayment = {
    order_id: "address-surcharge:chg-123",
    shop_allocations: [{ order_id: "address-surcharge:chg-123" }],
  };
  assert.equal(checkoutHelpers.isSyntheticPayment(surchargePayment), true);
  assert.equal(
    checkoutHelpers.resolvePrimaryPaymentOrderId(surchargePayment, "ord-real-001"),
    "ord-real-001"
  );
  assert.deepEqual(checkoutHelpers.resolveRealPaymentOrderIds(surchargePayment, "ord-real-001"), [
    "ord-real-001",
  ]);
  assert.equal(
    checkoutHelpers.resolvePaymentOrderHref("address-surcharge:chg-123", "ord-real-001"),
    "/orders/ord-real-001"
  );
  assert.equal(checkoutHelpers.resolvePaymentOrderHref("address-surcharge:chg-123", ""), "/orders");

  const topupPayment = {
    order_id: "reconciliation-topup:item-99",
    shop_allocations: [{ order_id: "reconciliation-topup:item-99" }],
  };
  assert.equal(checkoutHelpers.isSyntheticPayment(topupPayment), true);
  assert.equal(
    checkoutHelpers.resolvePrimaryPaymentOrderId(topupPayment, "ord-real-002"),
    "ord-real-002"
  );
  assert.equal(
    checkoutHelpers.resolvePaymentOrderHref("reconciliation-topup:item-99", "ord-real-002"),
    "/orders/ord-real-002"
  );

  // Regular payment still uses real allocation order_id
  const regularPayment = {
    order_id: "ord-real-003",
    shop_allocations: [{ order_id: "ord-real-003" }],
  };
  assert.equal(checkoutHelpers.isSyntheticPayment(regularPayment), false);
  assert.equal(
    checkoutHelpers.resolvePrimaryPaymentOrderId(regularPayment, "ord-fallback"),
    "ord-real-003"
  );
  assert.equal(
    checkoutHelpers.resolvePaymentOrderHref("ord-real-003", "ord-fallback"),
    "/orders/ord-real-003"
  );

  // Synthetic payments (address surcharge / reconciliation top-up) must hide ALL retry and switch controls
  const syntheticSwitch = checkoutHelpers.resolveRetryPaymentSwitchState({
    currentMethod: "VIETQR",
    enabledMethods: ["VIETQR", "ZALOPAY", "COD"],
    isSyntheticPayment: true,
  });
  assert.equal(syntheticSwitch.canRetry, false);
  assert.deepEqual(syntheticSwitch.switchableMethods, []);
  assert.equal(syntheticSwitch.codBlockedReason, null);
});

test("B26 mapGatewayOrder preserves pending_address_change_payment_id and builds reload surcharge href", () => {
  const mapped = mapGatewayOrder(
    {
      id: "ord-reload-1",
      order_code: "NM-2026-0001",
      checkout_group_id: "grp-1",
      shop_id: "shop-1",
      status: "CONFIRMED",
      payment_method: "VIETQR",
      payment_id: "pay-orig-1",
      payment_status: "SUCCEEDED",
      subtotal_vnd: 200000,
      flash_sale_discount_vnd: 0,
      shop_voucher_discount_vnd: 0,
      platform_voucher_discount_vnd: 0,
      freeship_discount_vnd: 0,
      coins_discount_vnd: 0,
      shipping_fee_vnd: 20000,
      total_payable_vnd: 220000,
      carrier_code: "mock_express",
      tracking_code: "",
      cancel_reason: "",
      items: [],
      timeline: [],
      pending_address_change_payment_id: "pay-surcharge-reload-1",
    },
    emptyLookups
  );

  assert.equal(mapped.pendingAddressChangePaymentId, "pay-surcharge-reload-1");
  assert.equal(typeof addrB26.buildPendingAddressSurchargeHref, "function");
  assert.equal(
    addrB26.buildPendingAddressSurchargeHref(mapped),
    "/checkout/pending/pay-surcharge-reload-1?order=ord-reload-1"
  );

  // Absent/empty pending_address_change_payment_id returns undefined & null href
  const mappedNone = mapGatewayOrder(
    {
      id: "ord-reload-2",
      order_code: "NM-2026-0002",
      checkout_group_id: "grp-2",
      shop_id: "shop-1",
      status: "CONFIRMED",
      payment_method: "VIETQR",
      payment_id: "pay-orig-2",
      payment_status: "SUCCEEDED",
      subtotal_vnd: 200000,
      flash_sale_discount_vnd: 0,
      shop_voucher_discount_vnd: 0,
      platform_voucher_discount_vnd: 0,
      freeship_discount_vnd: 0,
      coins_discount_vnd: 0,
      shipping_fee_vnd: 20000,
      total_payable_vnd: 220000,
      carrier_code: "mock_express",
      tracking_code: "",
      cancel_reason: "",
      items: [],
      timeline: [],
    },
    emptyLookups
  );
  assert.equal(mappedNone.pendingAddressChangePaymentId, undefined);
  assert.equal(addrB26.buildPendingAddressSurchargeHref(mappedNone), null);
});

test("direct-to-shop VietQR never promises automatic confirmation", () => {
  const pending = getPaymentStatusView("PENDING", "VIETQR", true).description;
  assert.doesNotMatch(pending, /tự động xác nhận/);
  assert.match(pending, /cửa hàng/);
  assert.match(getPaymentStatusView("EXPIRED", "VIETQR", true).description, /hoàn tiền/);
  assert.match(getPaymentStatusView("PENDING", "VIETQR").description, /tự động xác nhận/);
});
