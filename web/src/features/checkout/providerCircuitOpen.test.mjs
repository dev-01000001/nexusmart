// Unit tests for round-3 R1-pay-04 client error handling of 503 PROVIDER_CIRCUIT_OPEN.
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/checkout/providerCircuitOpen.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError, getErrorMessage } from "../../lib/api.ts";
import {
  AMBIGUOUS_CHECKOUT_MESSAGE,
  isAmbiguousCheckoutSubmitError,
  translateCheckoutError,
} from "./messages.ts";
import {
  classifyCheckoutSubmitError,
  isFlashLimitOrSlotError,
  resolveCheckoutVoucherFailure,
} from "./helpers.ts";

const EXPECTED_MSG = "Cổng thanh toán đang tạm gián đoạn. Vui lòng thử lại sau ít phút.";

test("R1-pay-04 (round 3): translateCheckoutError surfaces PROVIDER_CIRCUIT_OPEN copy instead of swallowing into AMBIGUOUS_CHECKOUT_MESSAGE", () => {
  const err = new ApiError(503, "PROVIDER_CIRCUIT_OPEN", EXPECTED_MSG);
  assert.equal(translateCheckoutError(err, { paymentMethod: "ZALOPAY" }), EXPECTED_MSG);

  // Empty message fallback still surfaces specific payment-gateway outage copy.
  const errEmpty = new ApiError(503, "PROVIDER_CIRCUIT_OPEN", "");
  assert.equal(translateCheckoutError(errEmpty, { paymentMethod: "VIETQR" }), EXPECTED_MSG);

  // Generic 503 UNAVAILABLE still maps to AMBIGUOUS_CHECKOUT_MESSAGE.
  const generic503 = new ApiError(503, "UNAVAILABLE", "Hệ thống đang bận. Vui lòng thử lại sau.");
  assert.equal(translateCheckoutError(generic503), AMBIGUOUS_CHECKOUT_MESSAGE);

  // RetryPaymentBox & admin refund client path via getErrorMessage also preserves copy verbatim.
  assert.equal(getErrorMessage(err, "fallback"), EXPECTED_MSG);
});

test("R1-pay-04 (round 3): 503 PROVIDER_CIRCUIT_OPEN keeps Idempotency-Key ambiguity guard without blaming Flash Sale or dropping vouchers", () => {
  const err = new ApiError(503, "PROVIDER_CIRCUIT_OPEN", EXPECTED_MSG);
  assert.equal(isAmbiguousCheckoutSubmitError(err), true);
  assert.equal(
    classifyCheckoutSubmitError(err, { hasFlashSaleItem: true, paymentMethod: "ZALOPAY" }),
    "ambiguous_created"
  );
  assert.equal(isFlashLimitOrSlotError(err, true, "ZALOPAY"), false);

  const voucherRes = resolveCheckoutVoucherFailure({
    error: err,
    selectedVoucherId: "11111111-1111-4111-8111-111111111111",
    vouchers: [{ id: "11111111-1111-4111-8111-111111111111", code: "SHOP10" }],
  });
  assert.equal(voucherRes.shouldDropVoucher, false);
});
