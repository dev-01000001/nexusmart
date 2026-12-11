import assert from "node:assert/strict";
import test from "node:test";
import * as orderMeta from "./orderMeta.ts";

test("SHIP08 resolveBuyerReturnRefundSummary deducts buyer-borne return fee pre-REFUNDING and avoids double-deducting in REFUNDING/REFUNDED", () => {
  assert.equal(typeof orderMeta.resolveBuyerReturnRefundSummary, "function");

  // Pre-REFUNDING (AWAITING_SHIPMENT / IN_TRANSIT / RECEIVED): refund_amount_vnd is gross
  const preRefunding = orderMeta.resolveBuyerReturnRefundSummary({
    status: "IN_TRANSIT",
    refund_amount_vnd: 220000,
    return_fee_vnd: 30000,
    return_fee_bearer: "BUYER",
  });
  assert.equal(preRefunding.buyerPaysReturnFee, true);
  assert.equal(preRefunding.returnFeeVnd, 30000);
  assert.equal(preRefunding.netRefundAmountVnd, 190000);
  assert.equal(preRefunding.isNetFinalized, false);

  // REFUNDING / REFUNDED: backend already net-adjusted refund_amount_vnd (must NOT double-subtract)
  const refunding = orderMeta.resolveBuyerReturnRefundSummary({
    status: "REFUNDING",
    refund_amount_vnd: 190000,
    return_fee_vnd: 30000,
    return_fee_bearer: "BUYER",
  });
  assert.equal(refunding.buyerPaysReturnFee, true);
  assert.equal(refunding.returnFeeVnd, 30000);
  assert.equal(refunding.netRefundAmountVnd, 190000);
  assert.equal(refunding.isNetFinalized, true);

  const refundedZeroNet = orderMeta.resolveBuyerReturnRefundSummary({
    status: "REFUNDED",
    refund_amount_vnd: 0,
    return_fee_vnd: 30000,
    return_fee_bearer: "RETURN_FEE_BEARER_BUYER",
  });
  assert.equal(refundedZeroNet.buyerPaysReturnFee, true);
  assert.equal(refundedZeroNet.netRefundAmountVnd, 0);

  // Pre-REFUNDING where return_fee_vnd exceeds gross refund clamps net refund at 0
  const feeExceedsGross = orderMeta.resolveBuyerReturnRefundSummary({
    status: "RECEIVED",
    refund_amount_vnd: 20000,
    return_fee_vnd: 35000,
    return_fee_bearer: "BUYER",
  });
  assert.equal(feeExceedsGross.buyerPaysReturnFee, true);
  assert.equal(feeExceedsGross.netRefundAmountVnd, 0);

  // SELLER / PLATFORM bearer: buyer does NOT pay return fee, full refund stays intact
  const sellerPays = orderMeta.resolveBuyerReturnRefundSummary({
    status: "IN_TRANSIT",
    refund_amount_vnd: 220000,
    return_fee_vnd: 30000,
    return_fee_bearer: "SELLER",
  });
  assert.equal(sellerPays.buyerPaysReturnFee, false);
  assert.equal(sellerPays.returnFeeVnd, 30000);
  assert.equal(sellerPays.netRefundAmountVnd, 220000);

  // Missing DTO fields (backward compatibility before backend deploys fields)
  const missingFields = orderMeta.resolveBuyerReturnRefundSummary({
    status: "PENDING",
    refund_amount_vnd: 220000,
  });
  assert.equal(missingFields.buyerPaysReturnFee, false);
  assert.equal(missingFields.returnFeeVnd, 0);
  assert.equal(missingFields.returnFeeBearer, "");
  assert.equal(missingFields.netRefundAmountVnd, 220000);

  // EXCHANGE return with BUYER bearer shows fee without fabricating a refund amount
  const exchangeBuyerFee = orderMeta.resolveBuyerReturnRefundSummary({
    status: "IN_TRANSIT",
    return_type: "EXCHANGE",
    refund_amount_vnd: 0,
    return_fee_vnd: 25000,
    return_fee_bearer: "BUYER",
  });
  assert.equal(exchangeBuyerFee.buyerPaysReturnFee, true);
  assert.equal(exchangeBuyerFee.returnFeeVnd, 25000);
  assert.equal(exchangeBuyerFee.netRefundAmountVnd, null);
});
