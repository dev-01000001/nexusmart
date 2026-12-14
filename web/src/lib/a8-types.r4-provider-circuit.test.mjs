// Unit tests for round-4 R1-pay-04: translateAddressUpdateError handles PROVIDER_CIRCUIT_OPEN.
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/lib/a8-types.r4-provider-circuit.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "./api.ts";
import { translateAddressUpdateError } from "./a8-types.ts";

const CANONICAL_CIRCUIT_OPEN_MSG =
  "Cổng thanh toán đang tạm gián đoạn. Vui lòng thử lại sau ít phút.";

test("R1-pay-04 (round 4): translateAddressUpdateError maps PROVIDER_CIRCUIT_OPEN to canonical Vietnamese copy", () => {
  assert.equal(
    translateAddressUpdateError(
      new ApiError(503, "PROVIDER_CIRCUIT_OPEN", CANONICAL_CIRCUIT_OPEN_MSG)
    ),
    CANONICAL_CIRCUIT_OPEN_MSG
  );

  // Empty or raw upstream message still returns canonical copy without leaking internals
  assert.equal(
    translateAddressUpdateError(new ApiError(503, "PROVIDER_CIRCUIT_OPEN", "")),
    CANONICAL_CIRCUIT_OPEN_MSG
  );
  assert.equal(
    translateAddressUpdateError(
      new ApiError(503, "PROVIDER_CIRCUIT_OPEN", "upstream circuit breaker open")
    ),
    CANONICAL_CIRCUIT_OPEN_MSG
  );
  assert.equal(
    translateAddressUpdateError({ code: "UNAVAILABLE", message: "PROVIDER_CIRCUIT_OPEN: open" }),
    CANONICAL_CIRCUIT_OPEN_MSG
  );

  // Existing address-update errors and generic fallback remain intact
  assert.equal(
    translateAddressUpdateError(new ApiError(409, "ADDRESS_FEE_CHANGED", "fee changed")),
    "Phí vận chuyển vừa thay đổi theo báo giá mới nhất. Vui lòng xem lại mức phí mới và xác nhận lại."
  );
  assert.equal(
    translateAddressUpdateError(new ApiError(503, "UNAVAILABLE", "Hệ thống đang bận.")),
    "Không thể cập nhật địa chỉ giao hàng. Vui lòng thử lại."
  );
});
