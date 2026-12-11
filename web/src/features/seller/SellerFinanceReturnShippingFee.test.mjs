// Unit test for UC-SHIP08 seller ledger reference_type label `return_shipping_fee`.
// Run: cd web && node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test src/features/seller/SellerFinanceReturnShippingFee.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { formatLedgerReferenceTypeLabel } from "./SellerFinancePayoutHelpers.ts";

test("UC-SHIP08: formatLedgerReferenceTypeLabel maps return_shipping_fee to Vietnamese label", () => {
  assert.equal(formatLedgerReferenceTypeLabel("return_shipping_fee"), "Phí vận chuyển trả hàng");
  assert.equal(formatLedgerReferenceTypeLabel(" RETURN_SHIPPING_FEE "), "Phí vận chuyển trả hàng");
  assert.equal(formatLedgerReferenceTypeLabel("unknown_code"), "Khác");
});
