import assert from "node:assert/strict";
import test from "node:test";
import {
  canBuyerUpdateOrderAddressB26,
  classifyAddressUpdatePreviewB26,
  extractSurchargePaymentInfo,
} from "./orderAddressUpdateB26.ts";

test("B26 allows PENDING address edits, classifies prepaid surcharge choice, and parses surcharge payment info", () => {
  // PENDING allowed (previously blocked by canBuyerUpdateOrderAddress)
  assert.equal(canBuyerUpdateOrderAddressB26({ status: "PENDING", shipment_job_status: "" }), true);
  assert.equal(
    canBuyerUpdateOrderAddressB26({ status: "CONFIRMED", shipment_job_status: "" }),
    true
  );
  assert.equal(
    canBuyerUpdateOrderAddressB26({ status: "PREPARING", shipment_job_status: "" }),
    true
  );
  assert.equal(
    canBuyerUpdateOrderAddressB26({ status: "PREPARING", shipment_job_status: "QUEUED" }),
    false
  );
  assert.equal(
    canBuyerUpdateOrderAddressB26({ status: "SHIPPING", shipment_job_status: "" }),
    false
  );

  // Paid prepaid order with fee increase offers surcharge choice instead of hard block
  assert.equal(
    classifyAddressUpdatePreviewB26({
      paymentMethod: "VIETQR",
      paymentStatus: "SUCCEEDED",
      orderStatus: "CONFIRMED",
      preview: {
        fee_delta_vnd: 15000,
        requires_fee_confirmation: true,
        blocked_prepaid_increase: false,
      },
    }),
    "prepaid_surcharge_required"
  );

  // Unpaid PENDING online order with fee increase updates directly with confirmation
  assert.equal(
    classifyAddressUpdatePreviewB26({
      paymentMethod: "VIETQR",
      paymentStatus: "PENDING",
      orderStatus: "PENDING",
      preview: {
        fee_delta_vnd: 10000,
        requires_fee_confirmation: true,
        blocked_prepaid_increase: false,
      },
    }),
    "pending_online_increase"
  );

  // Extracts surcharge payment details safely
  const surcharge = extractSurchargePaymentInfo({
    address_change_payment_id: "pay-sur-1",
    surcharge_amount_vnd: 15000,
    surcharge_qr_url: "https://img.vietqr.io/qr/pay-sur-1.png",
    surcharge_qr_code: "NM-SUR-1",
    surcharge_pay_url: "javascript:alert(1)",
    surcharge_expires_at: "2026-12-11T15:00:00Z",
  });
  assert.deepEqual(surcharge, {
    paymentId: "pay-sur-1",
    amountVnd: 15000,
    qrUrl: "https://img.vietqr.io/qr/pay-sur-1.png",
    qrCode: "NM-SUR-1",
    payUrl: "",
    expiresAt: "2026-12-11T15:00:00Z",
  });
});
