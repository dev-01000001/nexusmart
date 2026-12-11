import assert from "node:assert/strict";
import test from "node:test";
import {
  ADDRESS_SURCHARGE_EXPIRED_MESSAGE,
  TOPUP_EXPIRED_MESSAGE,
  getSyntheticPaymentKind,
  resolveRetryPaymentBoxViewState,
  resolveRetryPaymentSwitchState,
} from "./helpers.ts";

test("A14 / B26 synthetic payments hide retry and method-switch buttons and show order context + expiry copy", () => {
  const topupPayment = {
    order_id: "reconciliation-topup:11111111-2222-3333-4444-555555555555",
    order_group_id: "reconciliation-topup:11111111-2222-3333-4444-555555555555",
    status: "PENDING",
    method: "VIETQR",
    shop_allocations: [],
  };
  assert.equal(getSyntheticPaymentKind(topupPayment), "topup");

  const pendingTopup = resolveRetryPaymentBoxViewState({
    payment: topupPayment,
    fallbackOrderId: "ord-real-213",
    fallbackOrderCode: "NM-20261211-00213",
    enabledMethods: ["VIETQR", "ZALOPAY", "COD"],
  });
  assert.equal(pendingTopup.syntheticPayment, true);
  assert.equal(pendingTopup.syntheticKind, "topup");
  assert.equal(pendingTopup.canRetry, false);
  assert.deepEqual(pendingTopup.switchableMethods, []);
  assert.equal(pendingTopup.codBlockedReason, null);
  assert.equal(pendingTopup.showQrOrWallet, true);
  assert.equal(pendingTopup.syntheticContextText, "Chuyển bù cho đơn NM-20261211-00213");
  assert.equal(pendingTopup.primaryOrderHref, "/orders/ord-real-213");

  // Expired top-up hides QR, hides retry/switch, does NOT show "Đặt lại từ giỏ hàng", and shows exact copy.
  const expiredTopup = resolveRetryPaymentBoxViewState({
    payment: { ...topupPayment, status: "EXPIRED" },
    fallbackOrderId: "ord-real-213",
    fallbackOrderCode: "NM-20261211-00213",
    enabledMethods: ["VIETQR", "ZALOPAY", "COD"],
  });
  assert.equal(expiredTopup.isExpiredState, true);
  assert.equal(expiredTopup.showQrOrWallet, false);
  assert.equal(expiredTopup.canRetry, false);
  assert.deepEqual(expiredTopup.switchableMethods, []);
  assert.equal(expiredTopup.showReorderFromCart, false);
  assert.equal(expiredTopup.expiredStatusNote, TOPUP_EXPIRED_MESSAGE);

  // Address surcharge synthetic payment also disables retry/switch controls and points back to order detail.
  const surchargePayment = {
    order_id: "address-surcharge:chg-999",
    order_group_id: "address-surcharge:chg-999",
    status: "PENDING",
    method: "VIETQR",
    shop_allocations: [{ order_id: "address-surcharge:chg-999" }],
  };
  assert.equal(getSyntheticPaymentKind(surchargePayment), "address_surcharge");

  const pendingSurcharge = resolveRetryPaymentBoxViewState({
    payment: surchargePayment,
    fallbackOrderId: "ord-addr-1",
    enabledMethods: ["VIETQR", "ZALOPAY", "COD"],
  });
  assert.equal(pendingSurcharge.syntheticPayment, true);
  assert.equal(pendingSurcharge.canRetry, false);
  assert.deepEqual(pendingSurcharge.switchableMethods, []);
  assert.equal(pendingSurcharge.primaryOrderHref, "/orders/ord-addr-1");

  const expiredSurcharge = resolveRetryPaymentBoxViewState({
    payment: { ...surchargePayment, status: "EXPIRED" },
    fallbackOrderId: "ord-addr-1",
    enabledMethods: ["VIETQR", "ZALOPAY", "COD"],
  });
  assert.equal(expiredSurcharge.showReorderFromCart, false);
  assert.equal(expiredSurcharge.expiredStatusNote, ADDRESS_SURCHARGE_EXPIRED_MESSAGE);
});

test("A14 original payment with awaiting_topup hides QR/retry/switch and exposes received amount + top-up CTA", () => {
  const switchWhileTopup = resolveRetryPaymentSwitchState({
    currentMethod: "VIETQR",
    enabledMethods: ["VIETQR", "ZALOPAY", "COD"],
    isAwaitingTopup: true,
  });
  assert.equal(switchWhileTopup.canRetry, false);
  assert.deepEqual(switchWhileTopup.switchableMethods, []);
  assert.equal(switchWhileTopup.codBlockedReason, null);

  const origPayment = {
    order_id: "ord-orig-213",
    order_group_id: "grp-orig-213",
    status: "PENDING",
    method: "VIETQR",
    shop_allocations: [{ order_id: "ord-orig-213" }],
    awaiting_topup: {
      topup_payment_id: "pay-topup-13k",
      received_vnd: 200_000,
      shortfall_vnd: 13_000,
    },
  };

  // Even if the original payment's nominal countdown elapsed, expiry is held while awaiting_topup.
  const view = resolveRetryPaymentBoxViewState({
    payment: origPayment,
    enabledMethods: ["VIETQR", "ZALOPAY", "COD"],
    countdownExpired: true,
  });
  assert.equal(view.syntheticPayment, false);
  assert.equal(view.isExpiredState, false);
  assert.equal(view.showQrOrWallet, false);
  assert.equal(view.canRetry, false);
  assert.deepEqual(view.switchableMethods, []);
  assert.equal(view.showWaitingPageLink, false);
  assert.ok(view.awaitingTopup);
  assert.equal(view.awaitingTopup.topupPaymentId, "pay-topup-13k");
  assert.equal(view.awaitingTopup.receivedVnd, 200_000);
  assert.equal(view.awaitingTopup.shortfallVnd, 13_000);
  assert.equal(view.awaitingTopup.topupHref, "/checkout/pending/pay-topup-13k?order=ord-orig-213");
  assert.equal(view.awaitingTopup.summaryText, "Đã nhận 200.000₫ · Cần chuyển bù 13.000₫");
  assert.equal(view.awaitingTopup.ctaLabel, "Chuyển bù 13.000₫");

  // Regular pending payment without awaiting_topup still shows QR and retry/switch buttons.
  const regularView = resolveRetryPaymentBoxViewState({
    payment: {
      ...origPayment,
      awaiting_topup: null,
    },
    enabledMethods: ["VIETQR", "ZALOPAY", "COD"],
    countdownExpired: false,
  });
  assert.equal(regularView.awaitingTopup, null);
  assert.equal(regularView.showQrOrWallet, true);
  assert.equal(regularView.canRetry, true);
  assert.deepEqual(regularView.switchableMethods, ["ZALOPAY", "COD"]);
  assert.equal(regularView.showWaitingPageLink, true);
});
